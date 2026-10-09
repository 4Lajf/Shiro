/**
 * Corpus-wide alias ownership for one-entry extras (OVA / ONA / SPECIAL).
 *
 * The benchmark verifier normally asks an extra for its parent season, because an OVA's
 * own title usually reuses the parent's name (`Show OVA`) and a release cannot otherwise say
 * which season's OVA it carries. A work with no PARENT relation has no parent season to
 * prove, but only a whole-corpus view can show that nothing else answers to its name: a
 * related entry is one hop away, a same-title remake or another season's OVA may be several.
 *
 * This module holds that view. It is built deterministically from the frozen benchmark
 * library (every library entry plus every typed ANIME relation node it names) and installed
 * explicitly by offline replays and the strict report. Nothing installs it at runtime, so
 * production AutoGrab keeps the conservative behaviour unchanged.
 *
 * The module is deliberately policy-free: it answers "who else owns this name" and "what
 * does this entry's relation record say". The verifier decides what that proves.
 */
import { foldAlnum, stripSeasonWords } from './titleNormalize.js'
import { extrasRelationStatus } from './episodeMapping.js'

export const STANDALONE_EXTRA_INDEX_VERSION = 'standalone-extra-alias-index-v1'

/** Formats whose entries can be confused with another work's extra of the same name. */
const EXTRA_LIKE_FORMATS = new Set(['OVA', 'ONA', 'SPECIAL', 'MOVIE', 'MUSIC'])

// Season/installment syntax. Removing it makes `Show 2nd Season OVA`, `Show II OVA` and
// `Show OVA 2` collide with `Show OVA`: a release naming either is not unique evidence.
const SEASON_TOKENS = new Set([
  'season', 'seasons', 'part', 'parts', 'cour', 'first', 'second', 'third', 'fourth', 'fifth',
  'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'final', 'ii', 'iii', 'iv', 'vi', 'vii', 'viii', 'ix'
])

// Format / packaging words. A markerless OVA alias (`Show`) must not be distinguishable from
// `Show (TV)`, `Show Movie` or `Gekijouban Show` merely by those words.
const FORMAT_TOKENS = new Set([
  'the', 'tv', 'ova', 'ovas', 'oad', 'oads', 'oav', 'oavs', 'ona', 'onas', 'special', 'specials',
  'sp', 'sps', 'movie', 'movies', 'film', 'films', 'gekijouban', 'gekijoban', 'gekijou', 'recap',
  'recaps', 'summary', 'digest', 'compilation', 'omake', 'extra', 'extras', 'bonus', 'picture',
  'drama', 'episode', 'episodes', 'anime'
])

function tokens (title) {
  const body = stripSeasonWords(String(title || '')).body || String(title || '')
  return body.toLocaleLowerCase('en-US').split(/[^\p{L}\p{N}]+/u)
    .map((word) => foldAlnum(word))
    .filter((key) => key &&
      !/^\d+$/.test(key) &&
      !/^\d+(?:st|nd|rd|th)$/.test(key) &&
      !SEASON_TOKENS.has(key))
}

/**
 * Installment-insensitive key that keeps format words: `Show OVA 2` and `Show 2nd Season OVA`
 * both read `showova`; `Show` (TV) reads `show`.
 * @param {string} title
 */
export function extraFamilyKey (title) {
  return tokens(title).join('')
}

/**
 * Installment- and format-insensitive key: `Show OVA`, `Show (TV)`, `Gekijouban Show` and
 * `Show: Recap` all read `show`.
 * @param {string} title
 */
export function extraBaseKey (title) {
  return extraBaseTokens(title).join('')
}

/**
 * The words behind `extraBaseKey`, for word-boundary comparisons: `Show: Next` extends `Show`,
 * `Showdown` does not.
 * @param {string} title
 */
export function extraBaseTokens (title) {
  return tokens(title).filter((key) => !FORMAT_TOKENS.has(key))
}

function aliasesOf (media) {
  return [
    media?.title?.romaji,
    media?.title?.english,
    media?.title?.userPreferred,
    media?.title?.native,
    ...(Array.isArray(media?.synonyms) ? media.synonyms : [])
  ].map((value) => String(value || '').trim()).filter(Boolean)
}

function sortedObject (map, value) {
  return Object.fromEntries([...map.keys()].sort().map((key) => [key, value(map.get(key))]))
}

/**
 * Build the index from frozen library entries. Pure and deterministic: the same entries in
 * the same order always serialize to the same bytes, so callers can hash-pin the result.
 *
 * @param {any[]} entries frozen library entries (AniList media objects with `relations`)
 */
export function buildStandaloneExtraIndex (entries) {
  const list = Array.isArray(entries) ? entries : []
  const aliasesById = new Map()
  const formatById = new Map()
  const libraryIds = new Set()
  const note = (id, format, media) => {
    if (!Number.isSafeInteger(id) || id <= 0) return
    const known = formatById.get(id)
    const value = String(format || '').toUpperCase() || null
    // Two different formats for one ID means the evidence disagrees: record it as unknown,
    // which every caller treats as extra-like (the conservative reading).
    formatById.set(id, known === undefined ? value : known === value ? known : null)
    const aliases = aliasesById.get(id) || new Set()
    for (const alias of aliasesOf(media)) aliases.add(alias)
    aliasesById.set(id, aliases)
  }
  const inbound = new Map()
  for (const entry of list) {
    const id = Number(entry?.id)
    if (!Number.isSafeInteger(id) || id <= 0) continue
    libraryIds.add(id)
    note(id, entry?.format, entry)
    for (const edge of Array.isArray(entry?.relations?.edges) ? entry.relations.edges : []) {
      const node = edge?.node
      const nodeId = Number(node?.id)
      if (!Number.isSafeInteger(nodeId) || nodeId <= 0 || nodeId === id) continue
      const sources = inbound.get(nodeId) || new Set()
      sources.add(id)
      inbound.set(nodeId, sources)
      // Source material (manga, novels) always shares the anime's name; it cannot be the
      // bytes of a video release, so only anime nodes enter the ownership universe.
      if (String(node?.type || '').toUpperCase() === 'ANIME') note(nodeId, node?.format, node)
    }
  }
  const family = new Map()
  const base = new Map()
  const own = (map, key, id) => {
    if (!key) return
    const owners = map.get(key) || new Set()
    owners.add(id)
    map.set(key, owners)
  }
  for (const [id, aliases] of aliasesById) {
    for (const alias of aliases) {
      own(family, extraFamilyKey(alias), id)
      own(base, extraBaseKey(alias), id)
    }
  }
  const extras = new Map()
  for (const entry of list) {
    const id = Number(entry?.id)
    if (!libraryIds.has(id) || extras.has(id)) continue
    let relations = extrasRelationStatus(entry)
    if (!relations) continue
    if (relations === 'standalone') {
      // AniList relations are reciprocal (99.6% within this corpus). An edge pointing at this
      // entry that its own record does not mirror means the record is incomplete: unknown.
      const own = new Set(entry.relations.edges.map((edge) => Number(edge?.node?.id)))
      if ([...(inbound.get(id) || [])].some((source) => !own.has(source))) relations = 'unknown'
    }
    extras.set(id, { format: String(entry.format).toUpperCase(), relations })
  }
  const ids = new Map([...formatById.entries()].map(([id, format]) => [String(id), format]))
  return {
    version: STANDALONE_EXTRA_INDEX_VERSION,
    libraryEntries: libraryIds.size,
    universeIds: formatById.size,
    extras: sortedObject(new Map([...extras.entries()].map(([id, value]) => [String(id), value])), (value) => value),
    formats: sortedObject(ids, (value) => value),
    familyOwners: sortedObject(family, (owners) => [...owners].sort((a, b) => a - b)),
    baseOwners: sortedObject(base, (owners) => [...owners].sort((a, b) => a - b))
  }
}

let installed = null
let generation = 0

/** Changes whenever an index is installed or reset, so callers can drop cached readings. */
export function standaloneExtraIndexGeneration () {
  return generation
}

function validOwners (record) {
  return record && typeof record === 'object' && !Array.isArray(record) &&
    Object.values(record).every((owners) => Array.isArray(owners) && owners.length > 0 &&
      owners.every((id) => Number.isSafeInteger(id) && id > 0))
}

/**
 * Install a built index for this process. Callers are responsible for hash-pinning the bytes
 * they parsed (see `scripts/standalone-extra-index.mjs`); this only checks shape and version.
 *
 * @param {any} index
 * @returns {{ ok: boolean, reason?: string }}
 */
export function installStandaloneExtraIndex (index) {
  if (index?.version !== STANDALONE_EXTRA_INDEX_VERSION) return { ok: false, reason: 'version_mismatch' }
  if (!index.extras || typeof index.extras !== 'object' || !index.formats || typeof index.formats !== 'object' ||
      !validOwners(index.familyOwners) || !validOwners(index.baseOwners)) return { ok: false, reason: 'invalid_shape' }
  const extras = new Map()
  for (const [id, value] of Object.entries(index.extras)) {
    if (!['standalone', 'parent', 'unknown'].includes(value?.relations) ||
        !['OVA', 'ONA', 'SPECIAL'].includes(value?.format)) return { ok: false, reason: 'invalid_extra_record' }
    extras.set(Number(id), Object.freeze({ format: value.format, relations: value.relations }))
  }
  generation++
  installed = {
    extras,
    formats: new Map(Object.entries(index.formats).map(([id, format]) => [Number(id), format])),
    family: new Map(Object.entries(index.familyOwners)),
    base: new Map(Object.entries(index.baseOwners)),
    // Sorted base keys, for prefix-range lookups (see `standaloneExtraBaseExtensionOwners`).
    baseKeys: Object.keys(index.baseOwners).sort()
  }
  return { ok: true }
}

/** Uninstall: every extra reads as unproven again, and cached readings are dropped. */
export function clearStandaloneExtraIndex () {
  generation++
  installed = null
}

export const resetStandaloneExtraIndexForTest = clearStandaloneExtraIndex

export function standaloneExtraIndexInstalled () {
  return !!installed
}

/**
 * The library's own relation reading for one extra, or `null` when no index is installed or
 * the entry is outside the frozen library.
 * @param {number} anilistId
 */
export function standaloneExtraRelationFacts (anilistId) {
  return installed?.extras.get(Number(anilistId)) || null
}

/**
 * Every corpus owner of the alias's family / base key, with each owner's format. `null` when
 * no index is installed (unknown, never "unique").
 * @param {string} alias
 */
export function standaloneExtraAliasOwners (alias) {
  if (!installed) return null
  const familyKey = extraFamilyKey(alias)
  const baseKey = extraBaseKey(alias)
  const describe = (ids) => (ids || []).map((id) => ({ id, format: installed.formats.get(id) ?? null }))
  return {
    familyKey,
    baseKey,
    familyOwners: describe(installed.family.get(familyKey)),
    baseOwners: describe(installed.base.get(baseKey))
  }
}

/**
 * Every corpus owner of a base key that strictly extends `baseKey` as a string: for
 * `aoharuride`, the owners of `aoharuridepage` (Ao Haru Ride PAGE.13). A franchise-generic
 * name (`Show OVA`) is what release groups write for any of the franchise's extras, however
 * many relation hops apart they sit. String extension is a superset of word extension
 * (`showdown` extends `show`), which only ever withholds a proof. `null` when no index is
 * installed.
 * @param {string} baseKey
 */
export function standaloneExtraBaseExtensionOwners (baseKey) {
  if (!installed) return null
  const key = String(baseKey || '')
  if (!key) return []
  const keys = installed.baseKeys
  let lo = 0
  let hi = keys.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (keys[mid] <= key) lo = mid + 1
    else hi = mid
  }
  const owners = new Map()
  for (let i = lo; i < keys.length && keys[i].startsWith(key); i++) {
    for (const id of installed.base.get(keys[i]) || []) owners.set(id, installed.formats.get(id) ?? null)
  }
  return [...owners].map(([id, format]) => ({ id, format }))
}

/** Unknown formats count as extra-like: they could be another work's OVA. */
export function extraLikeFormat (format) {
  return !format || EXTRA_LIKE_FORMATS.has(String(format).toUpperCase())
}
