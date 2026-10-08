import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createBenchmarkSubset, loadBenchmarkSubset, scopedBenchmarkLibrary, compactCatalogRecord } from './benchmark-scope.mjs'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-tv-scope-'))
try {
  const library = { count: 4, malRanking: { requestedLimit: 5 }, entries: [
    { id: 1, format: 'TV' }, { id: 2, format: 'TV_SHORT' }, { id: 3, format: 'OVA' }, { id: 4, format: 'TV' }
  ] }
  const libraryPath = path.join(dir, 'library-all.json')
  const bytes = Buffer.from(JSON.stringify(library))
  fs.writeFileSync(libraryPath, bytes)
  const receipt = createBenchmarkSubset(bytes, 'TV')
  assert.deepEqual(receipt.ids, [1, 4])
  assert.equal(receipt.sourceUniverseCount, 5)
  assert.throws(() => scopedBenchmarkLibrary(libraryPath, library, 'TV'), /flag_mismatch/)
  const receiptPath = path.join(dir, 'benchmark-subset.json')
  fs.writeFileSync(receiptPath, JSON.stringify(receipt))
  assert.deepEqual(scopedBenchmarkLibrary(libraryPath, library, 'TV').entries.map(e => e.id), [1, 4])
  assert.throws(() => scopedBenchmarkLibrary(libraryPath, library), /flag_mismatch/)
  assert.equal(loadBenchmarkSubset(libraryPath, library).count, 2)
  for (const bad of [{ ...receipt, ids: [1] }, { ...receipt, ids: [1,2,4] }, { ...receipt, sourceLibrarySha256: '0'.repeat(64) }]) {
    fs.writeFileSync(receiptPath, JSON.stringify(bad))
    assert.throws(() => loadBenchmarkSubset(libraryPath, library), /subset_mismatch/)
  }
  const evidence = { toJSON () { throw Error('large evidence must never enter derived catalog') } }
  const catalog = Object.fromEntries(Array.from({ length: 10_000 }, (_,i) => [i, compactCatalogRecord({ id:i,status:'ok',evidence,productionSelection:{ selected:{ title:'Example' },evidence } })]))
  assert.ok(JSON.stringify(catalog).length < 2_000_000)
  assert.equal(catalog[1].productionSelection.selected.title, 'Example')
  console.log('TV scope and bounded catalog selftests passed')
} finally {
  fs.rmSync(dir, { recursive: true, force: true })
}
