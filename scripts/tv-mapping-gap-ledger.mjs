// Keep unmapped MAL rows outside the mapped-TV denominator; never infer exact IDs from titles.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

const directory = path.resolve(process.argv[2] || '.local/tv-remediation-2026-09-09')
const output = path.resolve(process.argv[3] || path.join(directory, 'mapping-gap-dispositions-v1.json'))
const inputs = []
function read (name) {
  const file = path.join(directory, name)
  const bytes = fs.readFileSync(file)
  inputs.push({ file, sha256: createHash('sha256').update(bytes).digest('hex') })
  return JSON.parse(bytes)
}
const source = read('mapping-gaps.json')
const exact = read('tv-mapping-gap-authenticated-check.json')
const search = read('tv-mapping-gap-authenticated-search.json')
const aniZip = read('tv-mapping-gap-anizip-check.json')
if (search.rows.find(row => row.key === 'control')?.result?.data?.Media?.id !== 1) throw Error('Missing authenticated control')
const exactById = new Map(exact.rows.map(row => [row.malId, row]))
const zipById = new Map(aniZip.rows.map(row => [row.malId, row]))
const followups = {
  59989: 'Review a range mapping into AniList 153406 (26 episodes, MAL 52635); exact MAL ID is absent. A title match does not establish an episode offset.',
  37651: 'Review a range mapping into AniList 21717 (13 episodes, MAL 33047); keep its distinct MAL entry until exact episode boundaries are established.',
  38020: 'Review a range mapping into AniList 100245 (24 episodes, MAL 36516); independently establish episode boundaries before mapping.',
  64847: 'Review the unreleased sequel candidate AniList 209984, whose MAL ID is absent; wait for an exact catalog mapping or independently reviewed identity.',
  63129: 'Refine authenticated search for season 4 part 2 and establish an exact catalog entry or independently reviewed range mapping.',
  22013: 'No exact mapping or matching authenticated search result retained; inspect catalog coverage and preserve this source entry.',
  37448: 'No exact mapping or matching authenticated search result retained; inspect catalog coverage and preserve this source entry.'
}
const counts = {}
const rows = source.rows.map(row => {
  const format = String(row.type || '').trim() || 'UNKNOWN'
  const tv = format === 'TV'
  const anilist = exactById.get(row.malId)
  const zip = zipById.get(row.malId)
  if (tv && (!anilist || !zip || anilist.result.http !== 404 || anilist.result.body?.data?.Media != null || zip.result.body?.mappings?.anilist_id)) throw Error(`Unreviewed TV lookup: ${row.malId}`)
  const disposition = tv ? 'external_catalog_mapping_dependency' : format === 'UNKNOWN' ? 'unknown_format_requires_classification' : 'deferred_other_format'
  counts[disposition] = (counts[disposition] || 0) + 1
  return { malId: row.malId, title: row.title, sourceFormat: format, tvPriority: tv, disposition,
    originalMappingReason: row.anizipResolution?.reason || null,
    authenticatedExactLookup: tv ? { capturedAt: anilist.capturedAt, http: anilist.result.http, responseSha256: anilist.result.sha256 } : null,
    refreshedAniZip: tv ? { capturedAt: zip.capturedAt, http: zip.result.http, responseSha256: zip.result.sha256 } : null,
    nextAction: tv ? followups[row.malId] : format === 'UNKNOWN' ? 'Establish format before assigning a remediation phase.' : 'Retain for the separately measured format phase after TV.' }
})
if (rows.length !== 345 || new Set(rows.map(row => row.malId)).size !== rows.length || rows.filter(row => row.tvPriority).length !== 7) throw Error('Mapping denominator mismatch')
fs.writeFileSync(output, JSON.stringify({ version: 'tv-mapping-gap-dispositions-v1', createdAt: new Date().toISOString(),
  note: 'All source gaps retained. Range/merged-work suggestions are unresolved hypotheses, not accepted mappings. No mapping is added to the benchmark library.', inputs, count: rows.length, counts, rows }, null, 2), { flag: 'wx' })
console.log(JSON.stringify({ output, count: rows.length, counts }))
