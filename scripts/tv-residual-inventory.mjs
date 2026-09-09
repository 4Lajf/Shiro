// Read-only inventory of unresolved retained inputs. This does not relabel outcomes.
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const args = process.argv.slice(2)
const options = Object.fromEntries(args.filter((_, i) => !(i % 2)).map((key, i) => [key.slice(2), args[i * 2 + 1]]))
assert(options.ledger && options.output)
assert(!fs.existsSync(options.output))
const ledgerBytes = fs.readFileSync(options.ledger)
const ledger = JSON.parse(ledgerBytes)
const rows = []
for (const row of ledger.rows.filter(item => item.primaryDisposition === 'still_unresolved')) {
  const bytes = fs.readFileSync(row.sourceFile)
  assert.equal(sha(bytes), row.probeSha256)
  const probe = JSON.parse(bytes)
  const t = probe.targetSnapshot
  const target = Object.fromEntries(['displayTitle', 'english', 'titles', 'rawSearchTitles', 'mappingTitles', 'nativeTitles',
    'format', 'episodes', 'seasonHint', 'partHint', 'year', 'nextEpisode', 'mappedEpisode', 'absoluteEpisode',
    'absoluteEpisodePrior', 'tvSlotEpisode', 'episodeNumbering', 'episodeOffset', 'allowedEpisodes', 'anidbAid',
    'relatedTitles', 'collidedAliasKeys'].map(key => [key, t[key]]))
  const selection = probe.productionSelection
  const attempts = selection?.deliverySelection?.attempts?.length ? selection.deliverySelection.attempts
    : selection?.selected ? [{ selected: selection.selected, pick: selection.pick, selectedFileVerification: selection.selectedFileVerification }] : []
  rows.push({ id: row.id, title: row.title, sourceFile: row.sourceFile, sourceSha256: row.probeSha256,
    unresolvedFamily: row.unresolvedFamily, partition: row.partition, target,
    finalSelector: row.components.selector.delivery, attempts: attempts.map((a, i) => {
      const replay = row.components.files.attempts.find(item => item.attempt === i + 1)
      const v = a.selectedFileVerification
      return { attempt: i + 1, candidate: a.selected, matchedEpisode: a.pick?.winner?.matchedEpisode,
        replay, catalogReference: v?.catalogReference || null,
        manifest: v?.manifest ? { name: v.manifest.name, infoHash: v.manifest.infoHash,
          manifestSha256: sha(JSON.stringify(v.manifest)), files: v.manifest.files } : null }
    }) })
}
fs.mkdirSync(path.dirname(path.resolve(options.output)), { recursive: true })
fs.writeFileSync(options.output, JSON.stringify({ diagnosticOnly: true, method: 'Hash-checked original probe inputs; exact candidate titles, target aliases/relations, manifests and retained catalog references. No production-derived warning is an independent label.',
  input: { file: path.resolve(options.ledger), sha256: sha(ledgerBytes) }, rows }, null, 2), { flag: 'wx' })
console.log(JSON.stringify({ output: options.output, targets: rows.length, attempts: rows.reduce((n, row) => n + row.attempts.length, 0),
  noAttempts: rows.filter(row => !row.attempts.length).length }))
