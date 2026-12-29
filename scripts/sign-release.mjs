// Signs the files of a Shiru release with the owner's key, on the owner's own computer, BEFORE the release is published.
// See docs/04 - Platforms & Operations/Update Signing.md.
//
//   node scripts/sign-release.mjs <version> --key <key file>                    the draft release v<version> on GitHub:
//                                                                              its files are downloaded with your own GitHub
//                                                                              login (the gh program), a note is made for each
//                                                                              and the notes are uploaded into the draft
//   node scripts/sign-release.mjs <version> --key <key file> --dir <folder>    the files in a folder instead: a note is
//                                                                              written beside each; nothing is uploaded
//   --published    allow a release that is already published (notes are meant to be there before)
//   --repo <owner/name>    another repository than 4Lajf/Shiro
//
// A note is `<file's name>.sig`: the version, the file's name, size and SHA-512, signed (electron/src/main/updateCheck.js is
// what reads it in the app). Update lists (.yml), .blockmap files and notes themselves get none.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { verifyNote } from '../electron/src/main/updateCheck.js'
import { UPDATE_KEYS } from '../electron/src/main/updateKeys.js'
import { askHidden, noteFor, openKey, Refused, refuseInsideRepository, refuseOnBuildServer, run } from './update-signing-lib.mjs'

const USAGE = 'usage: node scripts/sign-release.mjs <version> --key <key file> [--dir <folder>] [--published] [--repo <owner/name>]'
const NO_NOTE = /\.(sig|ya?ml|blockmap)$/i

function options (argv) {
  const out = { version: '', key: '', dir: '', published: false, repo: '4Lajf/Shiro' }
  const rest = [...argv]
  while (rest.length) {
    const arg = rest.shift()
    if (arg === '--published') out.published = true
    else if (arg === '--key' || arg === '--dir' || arg === '--repo') {
      if (!rest.length) throw new Refused(USAGE)
      out[arg.slice(2)] = rest.shift()
    } else if (!arg.startsWith('--') && !out.version) out.version = arg.replace(/^v/, '')
    else throw new Refused(USAGE)
  }
  if (!out.version || !out.key) throw new Refused(USAGE)
  if (!/^[0-9]+\.[0-9]+\.[0-9]+([.+-][0-9A-Za-z.+-]*)?$/.test(out.version) || out.version.length > 100) throw new Refused(`"${out.version}" is not a version like 6.5.0 or 6.5.0-beta.2.`)
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(out.repo)) throw new Refused(USAGE)
  return out
}

/** Your own GitHub login, through the gh program. */
function gh (args, what) {
  try {
    return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20 })
  } catch (error) {
    if (error?.code === 'ENOENT') throw new Refused('The gh program (GitHub\'s command line tool) is not installed or not on the path. Install it and run "gh auth login" once.')
    throw new Refused(`${what} did not work. GitHub said: ${String(error?.stderr || error?.message || error).trim().split('\n').slice(-3).join(' ')}`)
  }
}

/** The files of a folder that get a note, by name. Refuses a release whose update lists name another version. */
function filesToSign (folder, version) {
  let names
  try {
    names = readdirSync(folder).filter((name) => statSync(path.join(folder, name)).isFile()).sort()
  } catch {
    throw new Refused(`There is no folder at ${folder}.`)
  }
  for (const name of names.filter((n) => /\.ya?ml$/i.test(n))) {
    const listed = /^version:\s*['"]?([^'"\s]+)['"]?\s*$/m.exec(readFileSync(path.join(folder, name), 'utf8'))?.[1]
    if (listed && listed !== version) throw new Refused(`${name} says this release is version ${listed}, not ${version}. Nothing was signed.`)
  }
  const sign = names.filter((name) => !NO_NOTE.test(name))
  if (!sign.length) throw new Refused(`There is no file to sign in ${folder}.`)
  return sign
}

await run(async () => {
  const opts = options(process.argv.slice(2))
  refuseOnBuildServer()
  const keyFile = path.resolve(opts.key)
  const caution = refuseInsideRepository(keyFile, 'That key file')
  if (caution) console.log(caution)

  const tag = `v${opts.version}`
  let folder = opts.dir ? path.resolve(opts.dir) : ''
  let downloaded = ''
  if (!folder) {
    const release = JSON.parse(gh(['release', 'view', tag, '--repo', opts.repo, '--json', 'isDraft,tagName,assets'], `Reading the release ${tag} of ${opts.repo}`))
    if (!release.isDraft && !opts.published) throw new Refused(`The release ${tag} is already published. Notes belong in the draft, before Publish. To add notes to a published release anyway, run this again with --published.`)
    if (!release.assets?.length) throw new Refused(`The release ${tag} has no files yet. Wait until the build has finished.`)
  }

  // The passphrase is asked before anything is downloaded: a wrong one costs nothing.
  const { privateKey, publicText } = openKey(keyFile, await askHidden(`Passphrase of ${path.basename(keyFile)} (nothing you type is shown): `))

  try {
    if (!folder) {
      folder = downloaded = mkdtempSync(path.join(tmpdir(), 'shiru-sign-'))
      console.log(`Downloading the files of ${tag} ...`)
      gh(['release', 'download', tag, '--repo', opts.repo, '--dir', folder], `Downloading the files of ${tag}`)
    }
    const names = filesToSign(folder, opts.version)
    const notes = []
    for (const name of names) {
      const { fields, text } = await noteFor(path.join(folder, name), opts.version, privateKey)
      // Checked the way the app will check it, before it is written anywhere.
      if (JSON.stringify(verifyNote(text, [publicText])) !== JSON.stringify(fields)) throw new Error(`the note for ${name} does not check`)
      writeFileSync(path.join(folder, `${name}.sig`), text)
      notes.push(path.join(folder, `${name}.sig`))
      console.log(`  signed  ${name}   ${fields.size} bytes   sha512 ${fields.sha512.slice(0, 16)}...`)
    }
    if (downloaded) {
      gh(['release', 'upload', tag, ...notes, '--repo', opts.repo, '--clobber'], `Uploading the notes into ${tag}`)
      console.log(`\n${notes.length} notes are in the release ${tag}. Now you can press Publish.`)
    } else console.log(`\n${notes.length} notes written beside the files in ${folder}. Nothing was uploaded.`)

    console.log(`Signed as version ${opts.version} with the key whose public half is ${publicText}`)
    if (!UPDATE_KEYS.length) console.log('\nNOTE: the app in this checkout holds no key yet (electron/src/main/updateKeys.js is empty), so it does not check\nupdates. The notes do no harm; they start to count with the first version that carries a key.')
    else if (!UPDATE_KEYS.includes(publicText)) console.log('\nWARNING: this key\'s public half is NOT in electron/src/main/updateKeys.js of this checkout. An app built from it\nwill refuse every update signed with this key. Sign with a key the app holds, or add this public half first.')
  } finally {
    if (downloaded) rmSync(downloaded, { recursive: true, force: true })
  }
})
