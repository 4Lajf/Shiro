import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { canonicalTargetIds, readTargetedScope, targetedScopeIssues, assertTargetedProbeIds } from './benchmark-targeted-scope.mjs'
const sha = value => createHash('sha256').update(value).digest('hex')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-targeted-scope-'))
let passed = 0
const check = (name, fn) => { fn(); passed++; console.log(`✓ ${name}`) }
try {
  const library = { entries: [{ id: 1 }, { id: 2 }, { id: 3 }], malRanking: { requestedLimit: 10000, sourceRows: Array(10000).fill(null) } }
  const libraryPath = path.join(dir, 'library.json')
  const idsPath = path.join(dir, 'ids.json')
  fs.writeFileSync(libraryPath, JSON.stringify(library))
  fs.writeFileSync(idsPath, '[3,1]')
  const scope = readTargetedScope(idsPath, libraryPath, library)
  const context = { library, librarySha256: sha(fs.readFileSync(libraryPath)), ids: [3, 1], idsFileSha256: sha(fs.readFileSync(idsPath)) }
  check('canonical scope keeps full universe and sorted exact IDs', () => assert.deepEqual(scope.ids, [1, 3]))
  check('matching report roster validates', () => assert.deepEqual(targetedScopeIssues(scope, context), []))
  for (const [name, ids] of [['empty', []], ['duplicate', [1, 1]], ['string', ['1']], ['fraction', [1.5]], ['outside', [4]]]) {
    check(`${name} IDs refused`, () => assert.throws(() => canonicalTargetIds(ids, library)))
  }
  for (const [name, patch] of [['count', { count: 1 }], ['ID digest', { idsSha256: '0'.repeat(64) }], ['library', { sourceLibrarySha256: '0'.repeat(64) }], ['version', { version: 'x' }], ['unknown field', { extra: true }]]) {
    check(`forged ${name} refused`, () => assert.ok(targetedScopeIssues({ ...scope, ...patch }, context).length))
  }
  check('report subset refused', () => assert.ok(targetedScopeIssues(scope, { ...context, ids: [1] }).length))
  check('missing report roster refused', () => assert.ok(targetedScopeIssues(scope, { ...context, ids: null }).length))
  check('resume permits only completed in-scope subset', () => assert.doesNotThrow(() => assertTargetedProbeIds(scope, [1])))
  check('resume cannot include unrelated completed checkpoint', () => assert.throws(() => assertTargetedProbeIds(scope, [1, 2]), /extra_probe/))
  check('completion refuses missing checkpoint', () => assert.throws(() => assertTargetedProbeIds(scope, [1], { requireComplete: true }), /missing_probe/))
  check('complete exact checkpoints pass', () => assert.doesNotThrow(() => assertTargetedProbeIds(scope, [3, 1], { requireComplete: true })))
  fs.writeFileSync(idsPath, '[1,3]')
  check('scope file byte change alters resume fingerprint', () => assert.notDeepEqual(readTargetedScope(idsPath, libraryPath, library), scope))
  fs.writeFileSync(idsPath, '[1,2]')
  check('scope membership change alters resume fingerprint', () => assert.notDeepEqual(readTargetedScope(idsPath, libraryPath, library), scope))
  check('truncated universe cannot create targeted scope', () => assert.throws(() => readTargetedScope(idsPath, libraryPath, { ...library, malRanking: { requestedLimit: 10000, sourceRows: [] } })))
  console.log(`${passed} targeted scope invariant checks passed`)
} finally { fs.rmSync(dir, { recursive: true, force: true }) }
