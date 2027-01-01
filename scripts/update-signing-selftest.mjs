// The owner's two commands for signing updates, run for real on throwaway files: scripts/update-key.mjs makes a key file,
// scripts/sign-release.mjs writes the notes, and the app's own check (electron/src/main/updateCheck.js) accepts exactly the
// files they were written for. Also what the commands refuse: a build server, a key inside a repository, a weak or mistyped
// passphrase, an existing key, a release whose update list names another version.
// Every key here is made by this test in the system's temporary folder and deleted with it.
// NOT covered here: the GitHub half of sign-release.mjs (reading a draft release, downloading its files, uploading the notes).
// Run: node --experimental-default-type=module scripts/update-signing-selftest.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeUpdateGate, publicKeyOf, verifyNote } from '../electron/src/main/updateCheck.js'
import { makeAndroidUpdateGate, verifyUpdateNote as verifyAndroidUpdateNote } from '../capacitor/src/main/updaterCore.js'
import { createHash } from 'node:crypto'
import { repositoryInUse, repositoryOf } from './update-signing-lib.mjs'

let passed = 0
async function ok (name, fn) {
  try {
    await fn()
    passed++
    console.log(`  ok  ${name}`)
  } catch (error) {
    console.error(`  FAIL ${name}`)
    throw error
  }
}

const here = path.dirname(fileURLToPath(import.meta.url))
const root = mkdtempSync(path.join(tmpdir(), 'shiro-signing-'))
process.on('exit', () => rmSync(root, { recursive: true, force: true }))
// The temporary folder is outside every repository, or (a home folder that once had "git init" run in it) inside one that was
// never used.
const around = repositoryOf(root)
assert.ok(!around || !repositoryInUse(around), 'the temporary folder is in no repository that is in use')

/** A made-up repository: `used` gives it a branch with a commit's name in it, as a real one has. */
function madeUpRepository (name, used) {
  const repo = path.join(root, name)
  mkdirSync(path.join(repo, '.git', 'refs', 'heads'), { recursive: true })
  writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n')
  writeFileSync(path.join(repo, '.git', 'config'), '[core]\n\trepositoryformatversion = 0\n')
  if (used) writeFileSync(path.join(repo, '.git', 'refs', 'heads', 'main'), 'a'.repeat(40) + '\n')
  return repo
}

const PASS = 'correct horse battery'
/** Runs one of the two commands the way the owner does, the passphrase lines piped in. Never on a build server unless asked. */
function command (script, args, lines = [], env = {}) {
  const clean = { ...process.env, ...env }
  if (!('CI' in env)) { delete clean.CI; delete clean.GITHUB_ACTIONS }
  const out = spawnSync(process.execPath, [path.join(here, script), ...args], { input: lines.join('\n') + '\n', env: clean, encoding: 'utf8' })
  return { code: out.status, text: out.stdout + out.stderr }
}
const notDone = (out, pattern, why) => { assert.equal(out.code, 2, why + ': ' + out.text); assert.match(out.text, /NOT DONE: /); assert.match(out.text, pattern, why) }

const keys = path.join(root, 'keys')
const keyFile = path.join(keys, 'shiro-update-key-everyday.pem')
let publicText = ''

console.log('making a key')
await ok('a key file is made, protected by the passphrase, and its public half is printed for the app', () => {
  const out = command('update-key.mjs', ['new', keys], [PASS, PASS])
  assert.equal(out.code, 0, out.text)
  const pem = readFileSync(keyFile, 'utf8')
  assert.match(pem, /^-----BEGIN ENCRYPTED PRIVATE KEY-----/)
  publicText = /^ {4}'([A-Za-z0-9+/]{43}=)',$/m.exec(out.text)?.[1]
  assert.ok(publicText && publicKeyOf(publicText), 'the line for updateKeys.js is a key the app can read')
  assert.ok(!out.text.includes(PASS) && !pem.includes(PASS), 'the passphrase is shown and stored nowhere')
  assert.match(out.text, /Lose either one and this key can never sign again/)
  // Asked for again later, it prints the same public half.
  const shown = command('update-key.mjs', ['show', keyFile], [PASS])
  assert.equal(shown.code, 0, shown.text)
  assert.ok(shown.text.includes(`'${publicText}',`))
  // A second key (the spare) beside it, under its own name.
  const spare = command('update-key.mjs', ['new', keys, '--name', 'spare'], [PASS + ' 2', PASS + ' 2'])
  assert.equal(spare.code, 0, spare.text)
  assert.ok(existsSync(path.join(keys, 'shiro-update-key-spare.pem')))
  assert.ok(!spare.text.includes(`'${publicText}',`), 'another key, another public half')
})

await ok('no key is made on a build server, inside a repository, with a weak or mistyped passphrase, or over an existing one', () => {
  const fresh = path.join(root, 'fresh')
  notDone(command('update-key.mjs', ['new', fresh], [PASS, PASS], { CI: 'true' }), /build server/, 'a build server')
  notDone(command('update-key.mjs', ['new', fresh], ['short', 'short']), /at least 8 characters/, 'a short passphrase')
  notDone(command('update-key.mjs', ['new', fresh], [PASS, PASS + 'x']), /two passphrases differ/, 'two different passphrases')
  assert.ok(!existsSync(fresh), 'not even the folder is made')
  // A folder inside a repository: this one's own scripts folder, and a made-up repository.
  const inHere = path.join(here, 'keys-made-by-the-selftest')
  try {
    notDone(command('update-key.mjs', ['new', inHere], [PASS, PASS]), /inside a repository/, 'inside this repository')
    assert.ok(!existsSync(inHere))
  } finally {
    rmSync(inHere, { recursive: true, force: true }) // were the refusal ever broken, no key of this test stays in the repository
  }
  const repo = madeUpRepository('some-repo', true)
  notDone(command('update-key.mjs', ['new', path.join(repo, 'deep', 'keys')], [PASS, PASS]), /inside a repository/, 'inside a repository')
  assert.ok(!existsSync(path.join(repo, 'deep')))
  // One with somewhere to push to and no commit yet counts as used too.
  const cloned = madeUpRepository('just-cloned', false)
  writeFileSync(path.join(cloned, '.git', 'config'), '[core]\n\tbare = false\n[remote "origin"]\n\turl = https://example.invalid/x.git\n')
  notDone(command('update-key.mjs', ['new', path.join(cloned, 'keys')], [PASS, PASS]), /inside a repository/, 'inside a repository with a remote')
  // A folder that only ever had "git init" run in it (a home folder, by accident) refuses nothing below it: the key is made,
  // and the command says what it saw.
  const home = madeUpRepository('home', false)
  const made = command('update-key.mjs', ['new', path.join(home, 'Documents', 'keys')], [PASS, PASS])
  assert.equal(made.code, 0, made.text)
  assert.match(made.text, /is itself an empty git repository/)
  assert.ok(existsSync(path.join(home, 'Documents', 'keys', 'shiro-update-key-everyday.pem')))
  // The key that exists is kept as it is.
  const before = readFileSync(keyFile, 'utf8')
  notDone(command('update-key.mjs', ['new', keys], [PASS, PASS]), /never overwritten/, 'an existing key')
  assert.equal(readFileSync(keyFile, 'utf8'), before)
  notDone(command('update-key.mjs', ['new', keys, '--name', '../x'], [PASS, PASS]), /usage/, 'a name that is a path')
  notDone(command('update-key.mjs', ['show', keyFile], ['not the passphrase']), /does not open this key file/, 'a wrong passphrase')
  notDone(command('update-key.mjs', []), /usage/, 'no command')
})

/** A folder standing in for a release: two installers, the update list, a block map. */
function release (name, version = '6.5.0') {
  const folder = path.join(root, name)
  mkdirSync(folder)
  writeFileSync(path.join(folder, `win-Shiro-v${version}-installer.exe`), 'the Windows installer of ' + name)
  writeFileSync(path.join(folder, `linux-Shiro-v${version}.AppImage`), 'the Linux app image of ' + name)
  writeFileSync(path.join(folder, `win-Shiro-v${version}-installer.exe.blockmap`), 'block map')
  writeFileSync(path.join(folder, 'latest.yml'), `version: ${version}\nfiles:\n  - url: win-Shiro-v${version}-installer.exe\n    sha512: x\n    size: 1\npath: win-Shiro-v${version}-installer.exe\n`)
  return folder
}
/** The app's check with this public half in it, its notes read from the folder. */
const appGate = (folder, key = publicText) => makeUpdateGate({ keys: [key], fetchNote: async (address) => readFileSync(path.join(folder, decodeURIComponent(address.split('/').pop())), 'utf8'), remove: async () => {} })

console.log('signing a release')
await ok('each installer gets a note the app accepts; the update list and the block map get none', async () => {
  const folder = release('release-1')
  const out = command('sign-release.mjs', ['6.5.0', '--key', keyFile, '--dir', folder], [PASS])
  assert.equal(out.code, 0, out.text)
  assert.deepEqual(readdirSync(folder).filter((name) => name.endsWith('.sig')).sort(), ['linux-Shiro-v6.5.0.AppImage.sig', 'win-Shiro-v6.5.0-installer.exe.sig'])
  assert.match(out.text, /2 notes written beside the files/)
  assert.ok(out.text.includes(publicText), 'it says which key signed')
  assert.ok(!out.text.includes(PASS))
  for (const name of ['win-Shiro-v6.5.0-installer.exe', 'linux-Shiro-v6.5.0.AppImage']) {
    const note = verifyNote(readFileSync(path.join(folder, name + '.sig'), 'utf8'), [publicText])
    assert.deepEqual([note.version, note.file], ['6.5.0', name])
    // The app's own check, as it runs after a download and before an install.
    const gate = appGate(folder)
    assert.deepEqual(await gate.downloaded({ version: '6.5.0', downloadedFile: path.join(folder, name) }), { ok: true, checked: true }, name)
    assert.equal((await gate.beforeInstall()).ok, true)
  }
  // The same file offered as another version, or changed after signing: the app says no.
  assert.equal((await appGate(folder).downloaded({ version: '6.6.0', downloadedFile: path.join(folder, 'win-Shiro-v6.5.0-installer.exe') })).ok, false)
  writeFileSync(path.join(folder, 'linux-Shiro-v6.5.0.AppImage'), 'changed after it was signed')
  assert.equal((await appGate(folder).downloaded({ version: '6.5.0', downloadedFile: path.join(folder, 'linux-Shiro-v6.5.0.AppImage') })).ok, false)
  // An app that holds another key refuses these notes.
  const other = /^ {4}'([A-Za-z0-9+/]{43}=)',$/m.exec(command('update-key.mjs', ['show', path.join(keys, 'shiro-update-key-spare.pem')], [PASS + ' 2']).text)[1]
  assert.equal((await appGate(folder, other).downloaded({ version: '6.5.0', downloadedFile: path.join(folder, 'win-Shiro-v6.5.0-installer.exe') })).ok, false)
})

await ok('signing again writes the same notes and none for a note; "v6.5.0" is read as 6.5.0', () => {
  const folder = release('release-2')
  assert.equal(command('sign-release.mjs', ['v6.5.0', '--key', keyFile, '--dir', folder], [PASS]).code, 0)
  const first = readFileSync(path.join(folder, 'win-Shiro-v6.5.0-installer.exe.sig'), 'utf8')
  assert.equal(command('sign-release.mjs', ['6.5.0', '--dir', folder, '--key', keyFile], [PASS]).code, 0)
  assert.equal(readFileSync(path.join(folder, 'win-Shiro-v6.5.0-installer.exe.sig'), 'utf8'), first)
  assert.equal(readdirSync(folder).filter((name) => name.endsWith('.sig')).length, 2)
})

await ok('nothing is signed with a wrong passphrase, on a build server, with a key inside a repository, or for another version', () => {
  const noNotes = (folder) => assert.deepEqual(readdirSync(folder).filter((name) => name.endsWith('.sig')), [])
  const folder = release('release-3')
  notDone(command('sign-release.mjs', ['6.5.0', '--key', keyFile, '--dir', folder], ['not the passphrase']), /does not open this key file/, 'a wrong passphrase')
  notDone(command('sign-release.mjs', ['6.5.0', '--key', keyFile, '--dir', folder], [PASS], { CI: 'true' }), /build server/, 'a build server')
  const repo = path.join(root, 'some-repo') // the made-up repository in use, from above
  copyFileSync(keyFile, path.join(repo, 'key.pem'))
  notDone(command('sign-release.mjs', ['6.5.0', '--key', path.join(repo, 'key.pem'), '--dir', folder], [PASS]), /inside a repository/, 'a key inside a repository')
  notDone(command('sign-release.mjs', ['6.5.1', '--key', keyFile, '--dir', folder], [PASS]), /latest\.yml says this release is version 6\.5\.0, not 6\.5\.1/, 'the update list names another version')
  notDone(command('sign-release.mjs', ['6.5.0', '--key', path.join(keys, 'none.pem'), '--dir', folder], [PASS]), /no key file/, 'no key file')
  notDone(command('sign-release.mjs', ['latest', '--key', keyFile, '--dir', folder], [PASS]), /not a version/, 'no version')
  notDone(command('sign-release.mjs', ['6.5.0', '--dir', folder], [PASS]), /usage/, 'no key named')
  noNotes(folder)
  const empty = path.join(root, 'empty-release')
  mkdirSync(empty)
  writeFileSync(path.join(empty, 'latest.yml'), 'version: 6.5.0\n')
  notDone(command('sign-release.mjs', ['6.5.0', '--key', keyFile, '--dir', empty], [PASS]), /no file to sign/, 'no installer')
})

await ok('Android updaterCore verifies the same Ed25519 .sig notes and SHA-512 hash as Electron', async () => {
  const folder = release('release-android')
  const apkName = 'android-Shiro-v6.5.0-universal.apk'
  const apkPath = path.join(folder, apkName)
  const apkBody = Buffer.from('android apk payload for ' + apkName)
  writeFileSync(apkPath, apkBody)
  const out = command('sign-release.mjs', ['6.5.0', '--key', keyFile, '--dir', folder], [PASS])
  assert.equal(out.code, 0, out.text)
  const sigText = readFileSync(path.join(folder, apkName + '.sig'), 'utf8')
  const note = await verifyAndroidUpdateNote(sigText, [publicText])
  assert.deepEqual([note.version, note.file], ['6.5.0', apkName])
  const sha512 = createHash('sha512').update(apkBody).digest('hex')
  const androidGate = (key = publicText, hashOverride = null) => makeAndroidUpdateGate({
    keys: [key],
    fetchNote: async (address) => readFileSync(path.join(folder, decodeURIComponent(address.split('/').pop())), 'utf8'),
    hashApk: async () => hashOverride || { ok: true, sha512, size: apkBody.length },
    removeApk: async () => {}
  })
  const accepted = await androidGate().verifyDownloaded({
    version: '6.5.0',
    fileName: apkName
  })
  assert.equal(accepted.ok, true)
  // Tampered APK hash, wrong version, or wrong key must all be refused.
  const tampered = await androidGate(publicText, { ok: true, sha512: '0'.repeat(128), size: apkBody.length }).verifyDownloaded({
    version: '6.5.0',
    fileName: apkName
  })
  assert.equal(tampered.ok, false)
  const wrongVersion = await androidGate().verifyDownloaded({
    version: '6.6.0',
    fileName: apkName
  })
  assert.equal(wrongVersion.ok, false)
  const other = /^ {4}'([A-Za-z0-9+/]{43}=)',$/m.exec(command('update-key.mjs', ['show', path.join(keys, 'shiro-update-key-spare.pem')], [PASS + ' 2']).text)[1]
  const wrongKey = await androidGate(other).verifyDownloaded({
    version: '6.5.0',
    fileName: apkName
  })
  assert.equal(wrongKey.ok, false)

  // The real updater with the phone's parts stood in for: what could not be checked is kept, checked at the next press and not
  // downloaded again; what fails the check is removed and never installed.
  const phone = globalThis.__phone = { file: null, downloads: 0, installs: 0, said: [], key: publicText }
  const module = (code) => 'data:text/javascript,' + encodeURIComponent(code)
  const standIns = {
    'cordova-plugin-apkupdater': module(`const p = globalThis.__phone; export default {
      download: (url, opts, done) => { p.downloads++; p.file = { ok: true, name: url.split('/').pop(), size: p.served.length, sha512: p.hash(p.served) }; done() },
      reset: (done) => { p.file = null; done() }, stop () {}, install: (done) => { p.installs++; done() } }`),
    '@capacitor/browser': module('export const Browser = { open: async () => {} }'),
    '@capacitor/app': module("export const App = { getInfo: async () => ({ build: '1', version: '6.4.0' }), addListener: async () => ({ remove () {} }) }"),
    './util.js': module('export const development = false'),
    './support.js': module('export const SUPPORTS = {}'),
    './ipc.js': module("export const ipcWire = { on () {}, emit: (name, value) => { if (name === 'common:onUpdateRefused') globalThis.__phone.said.push(value) } }"),
    './plugin.js': module('export const FileManager = { hashDownloadedUpdate: async () => globalThis.__phone.file || { ok: false } }'),
    '../../../electron/src/main/updateKeys.js': module('export const UPDATE_KEYS = [globalThis.__phone.key]')
  }
  const { registerHooks } = await import('node:module')
  const hooks = registerHooks({
    resolve: (specifier, context, next) => context.parentURL?.endsWith('/capacitor/src/main/updater.js') && standIns[specifier]
      ? { url: standIns[specifier], shortCircuit: true }
      : next(specifier, context)
  })
  const realFetch = globalThis.fetch
  try {
    const { default: Updater } = await import('../capacitor/src/main/updater.js')
    const { UPDATE_LATER, UPDATE_REFUSED } = await import('../capacitor/src/main/updaterCore.js')
    phone.hash = (bytes) => createHash('sha512').update(bytes).digest('hex')
    phone.served = apkBody
    const updater = new Updater('4Lajf', 'Shiro')
    updater.latestRelease = '6.5.0'
    updater.latestAssetUrl = `https://github.com/4Lajf/Shiro/releases/download/v6.5.0/${apkName}`
    for (const answer of [() => { throw new TypeError('Failed to fetch') }, () => new Response('busy', { status: 503 })]) {
      globalThis.fetch = async () => answer()
      await updater.install(true)
      assert.deepEqual([phone.downloads, phone.installs, Boolean(phone.file), phone.said.pop()], [1, 0, true, UPDATE_LATER])
    }
    globalThis.fetch = async () => new Response(sigText)
    await updater.install(true)
    assert.deepEqual([phone.downloads, phone.installs, phone.said.length], [1, 1, 0], 'checked now, from the file it kept')

    // A file that is not the signed one: the kept one is loaded anew, and that one is removed too.
    updater.hasUpdate = false
    phone.served = Buffer.from('another file')
    phone.file = { ...phone.file, sha512: '0'.repeat(128) }
    await updater.install(true)
    assert.deepEqual([phone.downloads, phone.installs, phone.file, phone.said.pop()], [2, 1, null, UPDATE_REFUSED])
    // No note on the release page is an answer, too.
    updater.hasUpdate = false
    globalThis.fetch = async () => new Response('', { status: 404 })
    await updater.install(true)
    assert.deepEqual([phone.installs, phone.file, phone.said.pop()], [1, null, UPDATE_REFUSED])
  } finally {
    globalThis.fetch = realFetch
    hooks.deregister()
    delete globalThis.__phone
  }
})

console.log(`update signing commands: ${passed} passed`)
