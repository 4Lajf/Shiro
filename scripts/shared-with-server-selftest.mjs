// The files the app shares with the release index server are the server's, byte for byte (coordinator decision #387,
// 2026-11-11; scripts/shared-from-server.mjs copies them and records them in scripts/shared-with-server.json). Fails when one of
// them was changed only in the app: make the change in the server repo, then copy it here.
// Run: node scripts/shared-with-server-selftest.mjs
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const list = JSON.parse(readFileSync(join(root, 'scripts/shared-with-server.json'), 'utf8'))
const fingerprint = (text) => createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex')

let passed = 0
const ok = (name, fn) => { fn(); passed++; console.log(`  ok ${name}`) }

ok(`the ${Object.keys(list.files).length} shared files are the server's (${String(list.serverCommit).slice(0, 8)})`, () => {
  const changed = Object.entries(list.files).filter(([path, sum]) => !existsSync(join(root, path)) || fingerprint(readFileSync(join(root, path), 'utf8')) !== sum).map(([path]) => path)
  assert.deepEqual(changed, [], 'changed in the app only: make the change in the server repo, then run scripts/shared-from-server.mjs')
})

ok('a file is shared, waiting for the server, or not shared: never two of these', () => {
  const seen = [...Object.keys(list.files), ...Object.keys(list.waitingForServer || {}), ...Object.keys(list.notShared || {})]
  assert.equal(new Set(seen).size, seen.length, 'a path is listed twice')
  for (const path of seen) assert.ok(existsSync(join(root, path)), `${path} is listed and missing`)
})

console.log(`shared-with-server selftest: ${passed} passed`)
