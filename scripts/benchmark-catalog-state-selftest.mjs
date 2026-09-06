import assert from 'node:assert/strict'
import fs from 'node:fs'
import { catalogSummary, continuationSummaries } from './benchmark-catalog-state.mjs'
const record = { id: 1, status: 'ok', title: 'Example', productionSelection: {
 selected: {title:'Example 01'}, hugeEvidence: { toJSON () { throw Error('Must not serialize evidence into catalog') } }
} }
const entries = Object.fromEntries(Array.from({length:10000}, (_, i) => [i + 1, catalogSummary({...record,id:i + 1})]))
assert.ok(JSON.stringify(entries).length < 2000000)
assert.equal(entries[1].productionSelection.selected.title, 'Example 01')
const library = JSON.parse(fs.readFileSync('.local/downloads/mal-top-recovery/library-all.json'))
const receipt = JSON.parse(fs.readFileSync('.local/downloads/mal-top-recovery/continuation.json'))
assert.equal(Object.keys(continuationSummaries(library, receipt)).length, receipt.checkpoints.length)
const changed = structuredClone(receipt)
changed.checkpoints[0].sha256 = '0'.repeat(64)
assert.throws(() => continuationSummaries(library, changed), /continuation_checkpoint_changed/)
console.log('PASS compact 10,000-entry catalog, original checkpoint hashes, and changed-checkpoint refusal')
