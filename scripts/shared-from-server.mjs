// The files the app shares with the release index server are owned by the server repo (coordinator decision #387, 2026-11-11):
// its gate certifies them, and the app takes them byte for byte. This copies them from a commit of the server repo
// (`src/shiru/<path>`) into the app and records that commit and each file's fingerprint in scripts/shared-with-server.json, which
// scripts/shared-with-server-selftest.mjs checks on every `pnpm test`. A change to one of these files is made in the server repo
// first, then copied here; never edited only in the app.
//
//   node scripts/shared-from-server.mjs <server checkout> [<server commit>=HEAD]
//
// Line endings do not count (the fingerprint is of the text with CRLF read as LF).
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const listFile = join(root, 'scripts/shared-with-server.json')
const [server, commitArg = 'HEAD'] = process.argv.slice(2)
if (!server) {
  console.error('usage: node scripts/shared-from-server.mjs <server checkout> [<server commit>]')
  process.exit(2)
}
const git = (...args) => execFileSync('git', ['-C', server, ...args], { encoding: 'utf8', maxBuffer: 64 << 20 })
const commit = git('rev-parse', '--verify', `${commitArg}^{commit}`).trim()
export const fingerprint = (text) => createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex')

const list = JSON.parse(readFileSync(listFile, 'utf8'))
const files = {}
for (const path of Object.keys(list.files)) {
  const text = git('show', `${commit}:src/shiru/${path}`).replace(/\r\n/g, '\n')
  writeFileSync(join(root, path), text)
  files[path] = fingerprint(text)
  console.log(`copied ${path}`)
}
writeFileSync(listFile, JSON.stringify({ ...list, serverCommit: commit, files }, null, 2) + '\n')
console.log(`${Object.keys(files).length} files from the server's ${commit.slice(0, 8)}; scripts/shared-with-server.json updated`)
