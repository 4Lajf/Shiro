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
//      library's titles and synonyms plus every relation node's titles and synonyms;
//   5. (v2) no witnessed spelling carries a decade or broadcast-version phrase (`80s`,
//      `TV series`): those describe which version of a work a copy is, not who released it.
// v2 publishes the witnessed SPELLINGS (NFKC, lower-cased, whitespace-collapsed), not folds,
// so `[One Pace]`, `[DB Super]` or `[80s TV Series]` cannot fold onto a group key. The verifier
// also refuses a registry spelling whose words or initialisms overlap the target's own or
// related titles (`[DBSuper]` on Dragon Ball, `[GoldenKai]` on Dragon Ball Z, `[One Pace]` on
// One Piece): a real group name there is indistinguishable from a sibling or fan-edit claim.
//
// The same pass derives EDITION_WORK_BASE_KEYS: for every catalog title naming an edition
// (`HD Remaster`, `Remastered Edition`, `Chongzhi Ban`, `Weekly`, `4K`…), the fold of the
// title with the edition words removed, and of its part before a colon. A target whose alias
// equals such a base has a separately catalogued edition, so the verifier keeps edition words
// (`[Remastered]`, `[HD 1080p]`, `[Weekly]`, `[20th]`) as identity on it. Like the alias
// filter above, this reads catalog titles only (never probes or outcomes) and only makes the
// verifier stricter.
// Ids passed with --exclude-ids (the reserved evaluation holdout) are never read; only the
// SHA-256 of that file is recorded, so the list itself stays out of the tree.
// The output lists the sorted spellings and edition bases, each with a SHA-256 over its
// `join('\n')`.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { foldAlnum } from '../common/modules/seasonal/grab/titleNormalize.js'
import { isTechnicalBracketContent, bracketNamesSeparateWork } from '../common/modules/seasonal/grab/benchmarkVerifier.js'

export const REGISTRY_VERSION = 'corpus-group-registry-v2'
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

// Version phrases: a decade (`80s`, `1990s`, folded `80stv…`) or a broadcast-version label.
const VERSION_PHRASE = /(?:^|[^a-z0-9])(?:19|20)?\d0s(?:[^a-z0-9]|$)|^\d0s(?=tv|series|anime|ova|movie)|tv[\s_-]*series/i
// Edition words that make a catalogued work a separate edition of another title.
const EDITION_TRIGGER = /^(?:remaster(?:ed|s)?|hd|fhd|uhd|4k|weekly|chongzhi)$/
const EDITION_NOISE = /^(?:remaster(?:ed|s)?|hd|fhd|uhd|4k|weekly|chongzhi|edition|ban|version|ver|anniversary|\d+(?:st|nd|rd|th)|the)$/
const MIN_EDITION_BASE_LENGTH = 4
const WORD_SPLIT = /[\s\-–—_:;,.!?/\\|~()[\]{}"'“”‘’]+/u
/** Must equal `groupSpelling` in benchmarkVerifier.js. */
const normalizeGroupSpelling = value => String(value || '').normalize('NFKC').toLocaleLowerCase('en-US').replace(/\s+/g, ' ').trim()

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
  versionPhrase: 0, catalogAlias: 0, catalogToken: 0, catalogAliasContained: 0 }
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
  if (raw.some(value => VERSION_PHRASE.test(value)) || VERSION_PHRASE.test(key)) { rejected.versionPhrase++; continue }
  if (aliasKeys.has(key)) { rejected.catalogAlias++; continue }
  if (tokenKeys.has(key)) { rejected.catalogToken++; continue }
  if (containsCatalogAlias(key)) { rejected.catalogAliasContained++; continue }
  keys.push(key)
}
const groupSpellings = [...new Set(keys.flatMap(key => [...spellings.get(key)].map(normalizeGroupSpelling)))]
  .filter(Boolean).sort((a, b) => a < b ? -1 : a > b ? 1 : 0)
const spellingsSha256 = sha(groupSpellings.join('\n'))

// Separately catalogued editions (see header).
const editionBases = new Set()
const editionBase = part => foldAlnum(part.split(WORD_SPLIT).filter(word => word && !EDITION_NOISE.test(word)).join(' '))
const addEditionBase = value => {
  const text = String(value || '').normalize('NFKC').toLocaleLowerCase('en-US')
  if (!text.split(WORD_SPLIT).some(word => EDITION_TRIGGER.test(word))) return
  for (const base of [editionBase(text), text.includes(':') ? editionBase(text.split(':')[0]) : '']) {
    if (base.length >= MIN_EDITION_BASE_LENGTH) editionBases.add(base)
  }
}
for (const entry of library.entries || []) {
  for (const media of [entry, ...(entry.relations?.edges || []).map(edge => edge.node)]) {
    for (const value of Object.values(media?.title || {})) addEditionBase(value)
    for (const value of media?.synonyms || []) addEditionBase(value)
  }
}
const editionBaseKeys = [...editionBases].sort((a, b) => a < b ? -1 : a > b ? 1 : 0)
const editionBaseSha256 = sha(editionBaseKeys.join('\n'))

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
  acceptedKeys: keys.length,
  rejected,
  editionBaseSource: 'library and relation-node titles/synonyms containing an edition word',
  minEditionBaseLength: MIN_EDITION_BASE_LENGTH
}
const body = `// GENERATED by scripts/build-release-group-registry.mjs. Do not edit by hand; rebuild instead.
// Corpus-witnessed release-group spellings and catalogued edition bases. See the builder header.
export const RELEASE_GROUP_REGISTRY_VERSION = '${REGISTRY_VERSION}'
/** SHA-256 over RELEASE_GROUP_SPELLINGS.join('\\n'). */
export const RELEASE_GROUP_REGISTRY_SHA256 = '${spellingsSha256}'
/** SHA-256 over EDITION_WORK_BASE_KEYS.join('\\n'). */
export const EDITION_WORK_BASE_SHA256 = '${editionBaseSha256}'
export const RELEASE_GROUP_REGISTRY_PROVENANCE = Object.freeze(${JSON.stringify(provenance, null, 2)})
/** Witnessed group spellings (NFKC, lower-cased, whitespace-collapsed), compared verbatim. */
export const RELEASE_GROUP_SPELLINGS = Object.freeze(${JSON.stringify(groupSpellings)})
/** Folded titles that have a separately catalogued edition (HD Remaster, Remastered Edition…). */
export const EDITION_WORK_BASE_KEYS = Object.freeze(${JSON.stringify(editionBaseKeys)})
`
fs.writeFileSync(outFile, body)
console.log(JSON.stringify({ out: path.resolve(outFile), spellings: groupSpellings.length, spellingsSha256,
  editionBaseKeys: editionBaseKeys.length, editionBaseSha256, ...provenance }, null, 2))
