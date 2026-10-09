// Build the corpus-witnessed release-group registry consumed by the benchmark verifier.
//
//   node --import ./scripts/shiru-node-hooks.mjs scripts/build-release-group-registry.mjs \
//     --ledger <full-mal-ledger.json> --library <library-all.json> --exclude-ids <holdout.json> \
//     --out common/modules/seasonal/grab/releaseGroupRegistry.js [--witness-cache <file.json>]
//
// Offline and deterministic. A bracket string qualifies only when
//   1. it is the LEADING `[...]` bracket of a candidate title in the retained candidate pool
//      (`strictReplay.cascade.candidatePool`) of at least MIN_WITNESS_WORKS distinct works,
//      read from each ledger row's hash-checked baseline probe (excluded ids are never read);
//   2. its alphanumeric fold is at least MIN_KEY_LENGTH characters (shorter brackets are already
//      inert in the verifier);
//   3. it is not technical metadata, does not name a separate work kind (OVA, Movie, Part 2…)
//      or a content/cut kind (creditless, preview, recap, fan edit, version…), is not a bare
//      distributor name (Netflix, Crunchyroll… stay identity-bearing, as in the verifier) and
//      contains no bare year;
//   4. its fold equals no catalog alias of any work and no single word of any catalog alias,
//      and contains no catalog alias of six or more folded characters (`OnePieceBD`, or a work
//      title such as `Mobile Suit Gundam SEED Destiny HD Remaster`). The catalog is the
//      library's titles and synonyms plus every relation node's titles and synonyms.
// Ids passed with --exclude-ids (the reserved evaluation holdout) are never read; only the
// SHA-256 of that file is recorded, so the list itself stays out of the tree.
// The output lists only folded keys, sorted, with a SHA-256 over `keys.join('\n')`.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { foldAlnum } from '../common/modules/seasonal/grab/titleNormalize.js'
import { isTechnicalBracketContent, bracketNamesSeparateWork } from '../common/modules/seasonal/grab/benchmarkVerifier.js'

export const REGISTRY_VERSION = 'corpus-group-registry-v1'
const MIN_WITNESS_WORKS = 3
const MIN_KEY_LENGTH = 4
const MIN_CONTAINED_ALIAS_LENGTH = 6
// Distributor names alone stay identity-bearing in `isTechnicalBracketContent`.
const SERVICE_KEYS = new Set(['netflix', 'amzn', 'amazon', 'amazonprime', 'primevideo', 'disney', 'disneyplus', 'dsnp',
  'hulu', 'crunchyroll', 'crunchy', 'funimation', 'funi', 'hidive', 'bilibili', 'youtube', 'iqiyi', 'abema', 'abematv',
  'wakanim', 'animax', 'animaxasia', 'aniplus', 'shahid', 'wetv', 'tencent', 'museasia', 'anione', 'catchplay', 'hbomax',
  'appletv', 'kktv', 'bahamut', 'niconico', 'nicovideo', 'danime', 'unext', 'telasa', 'lemino', 'vrv', 'adn', 'viki'])
// Content and cut kinds that change what a file contains rather than who released it.
const CONTENT_KIND = /\b(?:credit[-\s]?less|nc(?:op|ed)|opening|ending|preview|trailer|teaser|pv|cm|menu|bonus|extras?|omake|recap|digest|summary|fan[-\s]?edit|edit(?:ed|s)?|cut|uncut|director'?s|extended|theatrical|versions?|ver\.?|alternate|alt|drama|specials?|sp|ost|soundtrack|music|karaoke|amv|parody|abridged|live[-\s]?action|episodes?|eps?|vol(?:ume)?\.?|disc|box|chapter|arc|prologue|epilogue|pilot)\b/i

const args = process.argv.slice(2)
const opt = name => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : null }
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const ledgerFile = opt('ledger')
const libraryFile = opt('library')
const excludeFile = opt('exclude-ids')
const outFile = opt('out')
const cacheFile = opt('witness-cache')
if (!ledgerFile || !libraryFile || !outFile) throw new Error('Usage: --ledger <json> --library <json> [--exclude-ids <json>] --out <module.js> [--witness-cache <json>]')

const ledgerBytes = fs.readFileSync(ledgerFile)
const libraryBytes = fs.readFileSync(libraryFile)
const excludeBytes = excludeFile ? fs.readFileSync(excludeFile) : null
const exclude = excludeBytes ? JSON.parse(excludeBytes) : { malIds: [], anilistIds: [] }
const excludedMal = new Set(exclude.malIds || [])
const excludedAnilist = new Set(exclude.anilistIds || [])
const ledger = JSON.parse(ledgerBytes)
const probes = ledger.rows
  .filter(row => row.baseline?.probePath && row.baseline?.probeSha256 &&
    !excludedMal.has(row.malId) && !excludedAnilist.has(row.anilistId))
  .map(row => ({ id: row.anilistId, file: row.baseline.probePath, sha256: row.baseline.probeSha256 }))
  .sort((a, b) => a.id - b.id)
const probeSetSha256 = sha(probes.map(p => `${p.id}:${p.sha256}`).join('\n'))

/** key -> Set(anilistId) of works whose retained pool led a title with that bracket. */
let witnesses
/** key -> Set(raw spelling), so word-boundary checks see the original text. */
let spellings
if (cacheFile && fs.existsSync(cacheFile)) {
  const cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8'))
  if (cache.probeSetSha256 !== probeSetSha256) throw new Error('Witness cache was built from different probes')
  witnesses = new Map(Object.entries(cache.witnesses).map(([key, ids]) => [key, new Set(ids)]))
  spellings = new Map(Object.entries(cache.spellings).map(([key, raw]) => [key, new Set(raw)]))
} else {
  witnesses = new Map()
  spellings = new Map()
  for (const [index, probe] of probes.entries()) {
    const bytes = fs.readFileSync(probe.file)
    if (sha(bytes) !== probe.sha256) throw new Error(`probe_digest_mismatch ${probe.file}`)
    const pool = JSON.parse(bytes).strictReplay?.cascade?.candidatePool || []
    for (const item of pool) {
      const lead = /^\s*\[([^\]]+)\]/u.exec(String(item?.title || '').replace(/[「『]/g, '[').replace(/[」』]/g, ']'))
      if (!lead) continue
      const key = foldAlnum(lead[1])
      if (!key) continue
      if (!witnesses.has(key)) witnesses.set(key, new Set())
      witnesses.get(key).add(probe.id)
      if (!spellings.has(key)) spellings.set(key, new Set())
      spellings.get(key).add(lead[1].trim())
    }
    if ((index + 1) % 500 === 0) console.error(`${index + 1}/${probes.length}`)
  }
  if (cacheFile) {
    fs.writeFileSync(cacheFile, JSON.stringify({ probeSetSha256,
      witnesses: Object.fromEntries([...witnesses].sort(([a], [b]) => a < b ? -1 : 1).map(([key, ids]) => [key, [...ids].sort((a, b) => a - b)])),
      spellings: Object.fromEntries([...spellings].sort(([a], [b]) => a < b ? -1 : 1).map(([key, raw]) => [key, [...raw].sort()])) }))
  }
}

// Every catalog alias and every single alias word, folded. Relation nodes include
// manga/novel sources and works outside the 10k universe.
const aliasKeys = new Set()
const tokenKeys = new Set()
const addTitle = value => {
  const text = String(value || '').trim()
  if (!text) return
  const key = foldAlnum(text)
  if (key) aliasKeys.add(key)
  for (const word of text.split(/[\s\-–—_:;,.!?/\\|~()[\]{}"'“”‘’]+/u)) {
    const token = foldAlnum(word)
    if (token) tokenKeys.add(token)
  }
}
const addMedia = media => {
  for (const value of Object.values(media?.title || {})) addTitle(value)
  for (const value of media?.synonyms || []) addTitle(value)
}
const library = JSON.parse(libraryBytes)
for (const entry of library.entries || []) {
  addMedia(entry)
  for (const edge of entry.relations?.edges || []) addMedia(edge.node)
}

// Shape checks run on every witnessed raw spelling, so word-boundary markers such as
// `OVA`, `Movie` or `Part 2` and technical-only text are judged as written.
const rejected = { fewWitnesses: 0, short: 0, technical: 0, separateWork: 0, contentKind: 0, service: 0, year: 0,
  catalogAlias: 0, catalogToken: 0, catalogAliasContained: 0 }
const containsCatalogAlias = key => {
  for (let start = 0; start + MIN_CONTAINED_ALIAS_LENGTH <= key.length; start++) {
    for (let end = start + MIN_CONTAINED_ALIAS_LENGTH; end <= key.length; end++) {
      if (aliasKeys.has(key.slice(start, end))) return true
    }
  }
  return false
}
const keys = []
for (const [key, ids] of [...witnesses].sort(([a], [b]) => a < b ? -1 : 1)) {
  if (ids.size < MIN_WITNESS_WORKS) { rejected.fewWitnesses++; continue }
  if (key.length < MIN_KEY_LENGTH) { rejected.short++; continue }
  const raw = [...spellings.get(key)]
  if (raw.some(value => isTechnicalBracketContent(value))) { rejected.technical++; continue }
  if (raw.some(value => bracketNamesSeparateWork(value) || /\b(?:season|gaiden|recap)\b/i.test(value))) { rejected.separateWork++; continue }
  if (raw.some(value => CONTENT_KIND.test(value))) { rejected.contentKind++; continue }
  if (SERVICE_KEYS.has(key)) { rejected.service++; continue }
  if (raw.some(value => /(?:^|\D)(?:19|20)\d{2}(?:\D|$)/.test(value))) { rejected.year++; continue }
  if (aliasKeys.has(key)) { rejected.catalogAlias++; continue }
  if (tokenKeys.has(key)) { rejected.catalogToken++; continue }
  if (containsCatalogAlias(key)) { rejected.catalogAliasContained++; continue }
  keys.push(key)
}
const keysSha256 = sha(keys.join('\n'))
const provenance = {
  builder: 'scripts/build-release-group-registry.mjs',
  source: 'leading [group] bracket of strictReplay.cascade.candidatePool titles in each ledger row\'s baseline probe',
  ledgerSha256: sha(ledgerBytes),
  librarySha256: sha(libraryBytes),
  excludedIdsSha256: excludeBytes ? sha(excludeBytes) : null,
  probeCount: probes.length,
  probeSetSha256,
  minWitnessWorks: MIN_WITNESS_WORKS,
  minKeyLength: MIN_KEY_LENGTH,
  minContainedAliasLength: MIN_CONTAINED_ALIAS_LENGTH,
  witnessedKeys: witnesses.size,
  rejected
}
const body = `// GENERATED by scripts/build-release-group-registry.mjs. Do not edit by hand; rebuild instead.
// Corpus-witnessed release-group keys (alphanumeric folds). See the builder header for the rules.
export const RELEASE_GROUP_REGISTRY_VERSION = '${REGISTRY_VERSION}'
export const RELEASE_GROUP_REGISTRY_SHA256 = '${keysSha256}'
export const RELEASE_GROUP_REGISTRY_PROVENANCE = Object.freeze(${JSON.stringify(provenance, null, 2)})
export const RELEASE_GROUP_KEYS = Object.freeze(${JSON.stringify(keys)})
`
fs.writeFileSync(outFile, body)
console.log(JSON.stringify({ out: path.resolve(outFile), keys: keys.length, keysSha256, ...provenance }, null, 2))
