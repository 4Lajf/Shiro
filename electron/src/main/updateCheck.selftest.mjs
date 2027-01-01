// Shiro's own check of an update (updateCheck.js): an installer is taken only with a note signed by one of the app's keys
// that names this version, this file, its size and its hash. With no key in the app the check is off and reads nothing.
// Every key here is a throwaway made by this test; no real key is ever in a test.
// Run: node --experimental-default-type=module electron/src/main/updateCheck.selftest.mjs
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { UPDATE_KEYS } from './updateKeys.js'
import { hashFile, makeUpdateGate, noteAddress, noteLines, NOTE_LIMIT, parseNote, publicKeyOf, UPDATE_REFUSED, verifyNote } from './updateCheck.js'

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

const root = mkdtempSync(path.join(tmpdir(), 'shiro-update-check-'))
process.on('exit', () => rmSync(root, { recursive: true, force: true }))

/** A throwaway key pair: the public half as the app holds it, and a signer. */
function throwawayKey () {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return {
    publicText: publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64'),
    note: (fields) => { const lines = noteLines(fields); return `${lines}---\n${sign(null, Buffer.from(lines), privateKey).toString('base64')}\n` }
  }
}
const everyday = throwawayKey()
const spare = throwawayKey()
const stranger = throwawayKey()

let n = 0
/** An installer on disk and what a true note says of it. */
function installer (name = 'win-Shiro-v6.5.0-installer.exe', bytes = Buffer.from('the installer ' + (++n))) {
  const folder = mkdtempSync(path.join(root, 'pending-'))
  const file = path.join(folder, name)
  writeFileSync(file, bytes)
  return { file, name, fields: { version: '6.5.0', file: name, size: bytes.length, sha512: createHash('sha512').update(bytes).digest('hex') } }
}
/** A gate over these keys whose notes come from `notes` (address -> text); what it asked for and deleted is kept. */
function gateWith (keys, notes = {}) {
  const asked = []
  const removed = []
  const gate = makeUpdateGate({
    keys,
    fetchNote: async (address) => { asked.push(address); if (!(address in notes)) throw Object.assign(new Error('no note (404)'), { answered: true }); return notes[address] },
    remove: async (file) => { removed.push(file); rmSync(file, { force: true }) }
  })
  return { gate, asked, removed }
}
const keys = [everyday.publicText, spare.publicText]

console.log('the note')
await ok('a note is read back as written, and only in its exact form', () => {
  const fields = { version: '6.5.0-beta.2', file: 'linux-Shiro-v6.5.0-beta.2.AppImage', size: 123456789, sha512: 'ab'.repeat(64) }
  const text = everyday.note(fields)
  const read = parseNote(text)
  assert.deepEqual({ version: read.version, file: read.file, size: read.size, sha512: read.sha512 }, fields)
  assert.deepEqual(verifyNote(text, keys), fields)
  assert.deepEqual(verifyNote(text, [spare.publicText, everyday.publicText]), fields, 'whichever place the key has in the list')
  for (const [why, bad] of [
    ['Windows line ends', text.replace(/\n/g, '\r\n')],
    ['a line added', text.replace('size ', 'extra 1\nsize ')],
    ['a line missing', text.replace(/size [0-9]+\n/, '')],
    ['text after the signature', text + 'more\n'],
    ['text before the head', ' ' + text],
    ['another head', text.replace('shiro-update 1', 'shiro-update 2')],
    ['a folder in the name', everyday.note({ ...fields, file: '../' + fields.file })],
    ['a Windows folder in the name', everyday.note({ ...fields, file: 'x\\' + fields.file })],
    ['a size that is no number', everyday.note({ ...fields, size: '12x' })],
    ['a size with a leading zero', everyday.note({ ...fields, size: '0123' })],
    ['a short hash', everyday.note({ ...fields, sha512: 'ab'.repeat(32) })],
    ['a hash in capitals', everyday.note({ ...fields, sha512: 'AB'.repeat(64) })],
    ['cut off', text.slice(0, text.length - 30)],
    ['nothing', ''],
    ['longer than a note', text + ' '.repeat(NOTE_LIMIT)]
  ]) {
    assert.equal(parseNote(bad), null, why)
    assert.equal(verifyNote(bad, keys), null, why)
  }
})

await ok('a note counts only when one of the app\'s keys signed exactly these lines', () => {
  const fields = { version: '6.5.0', file: 'a.exe', size: 10, sha512: 'cd'.repeat(64) }
  assert.equal(verifyNote(stranger.note(fields), keys), null, 'signed by another key')
  assert.equal(verifyNote(everyday.note(fields), []), null, 'no key, no yes')
  const text = everyday.note(fields)
  for (const [why, changed] of [['the version', text.replace('version 6.5.0', 'version 6.5.1')], ['the name', text.replace('file a.exe', 'file b.exe')], ['the size', text.replace('size 10', 'size 11')], ['the hash', text.replace('cd'.repeat(64), 'ce' + 'cd'.repeat(63))]]) {
    assert.ok(parseNote(changed), why + ': still a note in form')
    assert.equal(verifyNote(changed, keys), null, why + ' changed after signing')
  }
  // A key text that is not a key is skipped, not trusted and not an error.
  assert.equal(publicKeyOf('not a key'), null)
  assert.equal(publicKeyOf(everyday.publicText + 'AAAA'), null)
  assert.deepEqual(verifyNote(text, ['not a key', '', everyday.publicText]), fields)
  assert.equal(verifyNote(text, ['not a key', '']), null)
})

console.log('with no key in the app')
await ok('the check is off: nothing is fetched, read or deleted, and every answer is yes', async () => {
  const { gate, asked, removed } = gateWith([])
  assert.equal(gate.active, false)
  const { file } = installer()
  assert.deepEqual(await gate.downloaded({ version: '6.5.0', downloadedFile: file }), { ok: true, checked: false })
  assert.deepEqual(await gate.downloaded({ version: '6.5.0', downloadedFile: path.join(root, 'not there.exe') }), { ok: true, checked: false }, 'not even a look at the file')
  assert.deepEqual(await gate.downloaded({}), { ok: true, checked: false })
  assert.deepEqual(await gate.beforeInstall(), { ok: true, checked: false })
  assert.deepEqual([asked, removed], [[], []])
  assert.ok(existsSync(file))
  // The app as committed: its gate is on exactly when its key list holds a key.
  assert.equal(makeUpdateGate().active, UPDATE_KEYS.length > 0)
})

console.log('with keys in the app')
await ok('an installer with a true note passes, at download and again before the install', async () => {
  const { file, name, fields } = installer()
  const { gate, asked, removed } = gateWith(keys, { [noteAddress('6.5.0', name)]: everyday.note(fields) })
  assert.equal(gate.active, true)
  assert.deepEqual(await gate.downloaded({ version: '6.5.0', downloadedFile: file }), { ok: true, checked: true })
  assert.deepEqual(await gate.beforeInstall(), { ok: true, checked: true })
  assert.deepEqual(asked, ['https://github.com/4Lajf/Shiro/releases/download/v6.5.0/win-Shiro-v6.5.0-installer.exe.sig'])
  assert.deepEqual(removed, [])
  assert.ok(existsSync(file))
})

await ok('the spare key\'s note passes too', async () => {
  const { file, name, fields } = installer()
  const { gate } = gateWith(keys, { [noteAddress('6.5.0', name)]: spare.note(fields) })
  assert.equal((await gate.downloaded({ version: '6.5.0', downloadedFile: file })).ok, true)
})

/** Refused: the answer is no, with a reason, and the installer is gone. */
async function refused (gate, removed, file, version, why) {
  const answer = await gate.downloaded({ version, downloadedFile: file })
  assert.equal(answer.ok, false, why)
  assert.equal(typeof answer.why, 'string')
  assert.deepEqual(removed, [file], why + ': deleted')
  assert.ok(!existsSync(file), why + ': gone from the disk')
  assert.equal((await gate.beforeInstall()).ok, false, why + ': and nothing can be installed')
}

await ok('no note beside the installer: refused and deleted', async () => {
  const { file } = installer()
  const { gate, removed } = gateWith(keys)
  await refused(gate, removed, file, '6.5.0', 'no note')
})

// The real fetch of a note, over a stand-in for the network.
await ok('a note that could not be fetched now: nothing passes, nothing is deleted, and the next check can pass', async () => {
  const { file, name, fields } = installer()
  const removed = []
  const gate = makeUpdateGate({ keys, remove: async (one) => { removed.push(one) } })
  const realFetch = globalThis.fetch
  let answer = null
  globalThis.fetch = async (address) => { assert.equal(address, noteAddress('6.5.0', name)); return answer() }
  try {
    for (const now of [() => { throw new TypeError('fetch failed') }, () => new Response('', { status: 503 }), () => new Response('', { status: 429 })]) {
      answer = now
      const said = await gate.downloaded({ version: '6.5.0', downloadedFile: file })
      assert.deepEqual([said.ok, said.later], [false, true])
      assert.equal((await gate.beforeInstall()).ok, false, 'never installed unchecked')
    }
    assert.ok(existsSync(file))
    assert.deepEqual(removed, [])
    answer = () => new Response(everyday.note(fields))
    assert.deepEqual(await gate.downloaded({ version: '6.5.0', downloadedFile: file }), { ok: true, checked: true })
    assert.equal((await gate.beforeInstall()).ok, true)
    // An answer that there is no note, or something that is none, is refused.
    for (const bad of [() => new Response('', { status: 404 }), () => new Response('x'.repeat(NOTE_LIMIT + 1)), () => new Response(stranger.note(fields))]) {
      answer = bad
      removed.length = 0
      const said = await gate.downloaded({ version: '6.5.0', downloadedFile: file })
      assert.deepEqual([said.ok, said.later, removed], [false, undefined, [file]])
    }
  } finally { globalThis.fetch = realFetch }
})

await ok('a note signed by somebody else: refused and deleted', async () => {
  const { file, name, fields } = installer()
  const { gate, removed } = gateWith(keys, { [noteAddress('6.5.0', name)]: stranger.note(fields) })
  await refused(gate, removed, file, '6.5.0', 'a stranger\'s note')
})

await ok('a changed installer under a true note: refused and deleted', async () => {
  const { file, name, fields } = installer()
  const { gate, removed } = gateWith(keys, { [noteAddress('6.5.0', name)]: everyday.note(fields) })
  writeFileSync(file, 'something else of the same name')
  await refused(gate, removed, file, '6.5.0', 'a changed file')
  // The same length, one byte different.
  const second = installer(undefined, Buffer.from('AAAAAAAAAA'))
  const two = gateWith(keys, { [noteAddress('6.5.0', second.name)]: everyday.note(second.fields) })
  writeFileSync(second.file, 'AAAAAAAAAB')
  await refused(two.gate, two.removed, second.file, '6.5.0', 'one byte changed')
})

await ok('an old signed installer offered as a new version: refused and deleted', async () => {
  // The true 6.5.0 installer and its true note, served where the update list says version 6.6.0 is.
  const { file, name, fields } = installer()
  const { gate, removed } = gateWith(keys, { [noteAddress('6.6.0', name)]: everyday.note(fields) })
  await refused(gate, removed, file, '6.6.0', 'an old version\'s note')
})

await ok('another file\'s note under this file\'s address: refused and deleted', async () => {
  const other = installer('win-Shiro-v6.5.0-portable.exe')
  const { file, name } = installer('win-Shiro-v6.5.0-installer.exe', Buffer.from('the same bytes'))
  writeFileSync(other.file, 'the same bytes')
  const otherFields = { ...other.fields, size: 14, sha512: createHash('sha512').update('the same bytes').digest('hex') }
  // Even with the very same bytes: the note names the portable file, and this is the installer.
  const { gate, removed } = gateWith(keys, { [noteAddress('6.5.0', name)]: everyday.note(otherFields) })
  await refused(gate, removed, file, '6.5.0', 'another file\'s note')
})

await ok('a cut-off, an oversized and an empty note: refused and deleted', async () => {
  for (const make of [(text) => text.slice(0, 80), (text) => text + 'x'.repeat(NOTE_LIMIT), () => '', () => '<html>Not Found</html>']) {
    const { file, name, fields } = installer()
    const { gate, removed } = gateWith(keys, { [noteAddress('6.5.0', name)]: make(everyday.note(fields)) })
    await refused(gate, removed, file, '6.5.0', 'a broken note')
  }
})

await ok('an update that names no file or no version: refused', async () => {
  const { file } = installer()
  const { gate, removed } = gateWith(keys)
  assert.equal((await gate.downloaded({ version: '6.5.0' })).ok, false)
  assert.equal((await gate.downloaded({ downloadedFile: file })).ok, false)
  assert.deepEqual(removed, [file], 'the file it did name is deleted')
  assert.equal((await gate.downloaded(undefined)).ok, false)
})

await ok('the installer is changed after it passed: the install is refused and the file deleted', async () => {
  const { file, name, fields } = installer()
  const { gate, removed } = gateWith(keys, { [noteAddress('6.5.0', name)]: everyday.note(fields) })
  assert.equal((await gate.downloaded({ version: '6.5.0', downloadedFile: file })).ok, true)
  writeFileSync(file, 'swapped while it lay on the disk')
  const answer = await gate.beforeInstall()
  assert.equal(answer.ok, false)
  assert.deepEqual(removed, [file])
  assert.ok(!existsSync(file))
  assert.equal((await gate.beforeInstall()).ok, false, 'and it stays refused')
  // Deleted by somebody in between: refused as well.
  const second = installer()
  const two = gateWith(keys, { [noteAddress('6.5.0', second.name)]: everyday.note(second.fields) })
  assert.equal((await two.gate.downloaded({ version: '6.5.0', downloadedFile: second.file })).ok, true)
  rmSync(second.file)
  assert.equal((await two.gate.beforeInstall()).ok, false)
})

await ok('nothing has passed yet: the install is refused', async () => {
  const { gate } = gateWith(keys)
  assert.equal((await gate.beforeInstall()).ok, false)
})

await ok('a file is hashed from its bytes, whatever its size', async () => {
  const big = Buffer.alloc(3 * 1024 * 1024 + 7, 'q')
  const { file } = installer('big.exe', big)
  assert.deepEqual(await hashFile(file), { size: big.length, sha512: createHash('sha512').update(big).digest('hex') })
  await assert.rejects(hashFile(path.join(root, 'none.exe')))
})

assert.equal(UPDATE_REFUSED, 'This update could not be checked and was not installed.')
console.log(`update check selftest: ${passed} passed`)
