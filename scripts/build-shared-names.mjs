// Builds common/modules/seasonal/grab/sharedNames.json: the catalog-wide shared-name index shipped
// with the app (see `listAliasOwnershipIndex` in aliasOwnership.js).
//
//   node --experimental-default-type=module scripts/build-shared-names.mjs --library <library-all.json[.gz]> [--out <file>]
//
// The input is an AniList list export: `{ entries: [media...] }` or a bare array of media, each with
// `title`, `synonyms`, `format`, `episodes`, `startDate`/`seasonYear` and `relations.edges` (the
// benchmark corpus's library-all.json has this shape). The catalog is every entry plus every direct
// ANIME relation node, read exactly as the list ledger reads the user's list.
//
// Only names more than one work answers to are kept: a key two or more works own by a title, or a key one
// work owns while another work's title names it as its main name (`X` of `X: Subtitle`, which the verifier
// reads as a name of that work). Per owner: id, format, start year (and start date when its month is known), episode count,
// spellings, numbering reach and chain (serial owners), whether the work answers to the key only
// through a title that is its own main name (a franchise name kept as a synonym of `X: Subtitle`), and
// its native title (a line spelling the target's own native title beside the name separates the two).
import fs from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { aliasOwnershipIndex, canonicalTitle, mainTitle, openingKey, ownershipKey, ownershipReadings, titleOpeningCuts, workOwnershipKeys } from '../common/modules/seasonal/grab/aliasOwnership.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null }
const libraryPath = arg('--library')
const outPath = path.resolve(arg('--out') || path.join(ROOT, 'common/modules/seasonal/grab/sharedNames.json'))
if (!libraryPath) {
  console.error('usage: build-shared-names.mjs --library <library-all.json[.gz]> [--out <file>]')
  process.exit(2)
}

const raw = fs.readFileSync(libraryPath)
const library = JSON.parse(String(libraryPath.endsWith('.gz') ? gunzipSync(raw) : raw))
const entries = (Array.isArray(library) ? library : library.entries || []).filter(Boolean)
const media = [...entries]
for (const entry of entries) {
  for (const edge of entry?.relations?.edges || []) {
    if (edge?.node && String(edge.node.type || '') === 'ANIME') media.push(edge.node)
  }
}
// A music clip collection lists its songs as synonyms (`Kimi to Boku`): no episode release is one of them.
const index = aliasOwnershipIndex(media.filter((m) => String(m?.format || '').toUpperCase() !== 'MUSIC'))

const titlesById = new Map()
for (const m of media) {
  const id = Number(m?.id)
  if (!Number.isSafeInteger(id) || id <= 0) continue
  const titles = titlesById.get(id) || []
  for (const title of [m?.title?.romaji, m?.title?.english, m?.title?.userPreferred, ...(m?.synonyms || [])]) {
    if (String(title || '').trim() && !titles.includes(title)) titles.push(title)
  }
  titlesById.set(id, titles)
}

const fold = (s) => String(s || '').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
// Keys a work reaches only through a title that is the main name of another of its own titles, and
// keys works claim only through a main name.
const mainOnly = new Set()
const claimants = new Map()
for (const [id, titles] of titlesById) {
  const mains = titles.map(mainTitle).filter(Boolean)
  const mainFolds = new Set(mains.map(fold))
  const literal = workOwnershipKeys(titles.filter((title) => !mainFolds.has(fold(title))))
  for (const key of workOwnershipKeys(titles).keys()) if (!literal.has(key)) mainOnly.add(`${id}|${key}`)
  for (const name of mains) {
    for (const c of ownershipReadings(name)) {
      if (!c.base) continue
      const key = ownershipKey(c)
      const set = claimants.get(key) || new Set()
      set.add(id)
      claimants.set(key, set)
    }
  }
}

// A work's own facts, as its literal rows carry them.
const factsById = new Map()
for (const rows of index.values()) for (const owner of rows) if (!factsById.has(owner.id)) factsById.set(owner.id, owner)
// The works each work follows (PREQUEL edges, and SEQUEL edges read backwards), through any format.
const prequels = new Map()
const follows = (later, earlier) => { if (later !== earlier) prequels.set(later, (prequels.get(later) || new Set()).add(earlier)) }
for (const entry of entries) {
  for (const edge of entry?.relations?.edges || []) {
    const node = Number(edge?.node?.id)
    if (String(edge?.node?.type || '') !== 'ANIME' || !(node > 0)) continue
    if (edge.relationType === 'PREQUEL') follows(Number(entry.id), node)
    if (edge.relationType === 'SEQUEL') follows(node, Number(entry.id))
  }
}
const earlierWorks = (id) => {
  const seen = new Set()
  let frontier = [id]
  for (let hop = 0; hop < 12 && frontier.length; hop++) {
    frontier = frontier.flatMap((work) => [...(prequels.get(work) || [])]).filter((work) => !seen.has(work) && work !== id)
    for (const work of frontier) seen.add(work)
  }
  return seen
}
const keys = {}
const shipped = new Set()
let owners = 0
for (const key of [...new Set([...index.keys(), ...claimants.keys()])].sort()) {
  const rows = index.get(key) || []
  const ids = new Set(rows.map((owner) => owner.id))
  // A work naming the key only as its main name makes the key shared (a target reading its own main name
  // meets the literal owners), but it is no owner: the verifier reads main names off the target only.
  const claimed = [...(claimants.get(key) || [])].filter((id) => !ids.has(id))
  if (!rows.length || ids.size + claimed.length < 2) continue
  // `id`, `id/spellings` or `id/spellings/flags`: spellings `0` and no flags are left out. Flags: `m` the work answers
  // only through its own main name; `l` it follows (PREQUEL edges, any format, `Show.` two hops after `Show` past an
  // OVA) another owner of the key, so it is a later installment of that name, not its first.
  const cell = (owner) => {
    const flags = `${mainOnly.has(`${owner.id}|${key}`) ? 'm' : ''}${[...earlierWorks(owner.id)].some((id) => ids.has(id)) ? 'l' : ''}`
    const spellings = owner.spellings.join(',')
    return `${owner.id}${spellings !== '0' || flags ? `/${spellings}` : ''}${flags ? `/${flags}` : ''}`
  }
  keys[key] = rows.slice().sort((a, b) => a.id - b.id).map((owner) => { shipped.add(owner.id); return cell(owner) }).join(' ')
  owners += rows.length
}
// Per work: [format, year, episodes, reach (-1: not serial), chain (0: none), native key (0: none)], then its start date
// (`premiereStamp`: YYYYMMDD, day 00 when unknown) when its month is known.
const works = {}
for (const id of [...shipped].sort((a, b) => a - b)) {
  const owner = factsById.get(id)
  works[id] = [owner.format || 0, owner.year || 0, owner.episodes || 0, owner.reach === undefined ? -1 : owner.reach ?? 0,
    owner.chain?.length ? owner.chain : 0, owner.native || 0, ...(owner.premiered ? [owner.premiered] : [])]
}
// Openings (`titleOpeningCuts`) two or more works' titles or title segments open with (or are): a weekly line filed under one
// names neither work (`sharedOpening`). Shipped as `openingKey` hashes, each with the start years two or more of those works
// share (`hash/2016.2019`): a year stated beside the opening names none of them (`sameYearOpening`).
const yearById = new Map()
for (const m of media) {
  const id = Number(m?.id)
  const year = Number(m?.startDate?.year || m?.seasonYear)
  if (id > 0 && year > 0 && !yearById.has(id)) yearById.set(id, year)
}
const titleFolds = []
for (const [id, titles] of titlesById) {
  for (const title of titles) {
    for (const segment of [title, ...String(title).split(/\s*(?:[:：|/~]|\s[-–—]\s)\s*/).slice(1)]) {
      const f = fold(segment)
      if (f) titleFolds.push([f, id])
    }
  }
}
titleFolds.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1])
const firstAtLeast = (key) => { let lo = 0; let hi = titleFolds.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (titleFolds[mid][0] < key) lo = mid + 1; else hi = mid } return lo }
const openings = new Map()
for (const titles of titlesById.values()) {
  for (const opening of titles.flatMap((title) => titleOpeningCuts(title))) {
    const hash = openingKey(opening)
    if (openings.has(hash)) continue
    const key = fold(opening)
    const owning = new Set()
    for (let i = firstAtLeast(key); i < titleFolds.length && titleFolds[i][0].startsWith(key); i++) owning.add(titleFolds[i][1])
    if (owning.size < 2) continue
    // A work's own full title that only its later installments run on past, by one word or with a season or part of their own
    // (`Kuma Kuma Kuma Bear` of `Kuma Kuma Kuma Bear Punch!` / `... 2nd Season`, `Bouken Ou Beet` of `... Excellion`), names that
    // work: no shared opening.
    const whole = [...owning].filter((id) => titlesById.get(id).some((title) => fold(title) === key))
    const words = (title) => (String(title).match(/[\p{L}\p{N}]+/gu) || []).length
    if (whole.length && [...owning].every((id) => whole.includes(id) || (whole.some((w) => earlierWorks(id).has(w)) &&
      titlesById.get(id).every((title) => !fold(title).startsWith(key) || words(title) === words(opening) + 1 ||
        canonicalTitle(title).season > 1 || canonicalTitle(title).part > 1)))) continue
    const perYear = new Map()
    for (const id of owning) if (yearById.has(id)) perYear.set(yearById.get(id), (perYear.get(yearById.get(id)) || 0) + 1)
    openings.set(hash, [...perYear].filter(([, n]) => n >= 2).map(([year]) => year).sort((a, b) => a - b))
  }
}
const out = {
  note: 'Generated by scripts/build-shared-names.mjs; do not edit by hand. keys: key -> owners `id[/spellings[/flags: m main name only, l later installment]]`; works: id -> [format, year, episodes, reach (-1 not serial, 0 unknown), chain, native key, start date YYYYMMDD when its month is known]; openings: title openings two or more works open with, as openingKey hashes, each with the start years two or more of them share (`hash/2016.2019`).',
  catalog: titlesById.size,
  works,
  keys,
  openings: [...openings].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([hash, years]) => years.length ? `${hash}/${years.join('.')}` : hash).join(' ')
}
fs.writeFileSync(outPath, JSON.stringify(out) + '\n')
console.log(JSON.stringify({ catalog: titlesById.size, works: shipped.size, keys: Object.keys(keys).length, owners, openings: openings.size, bytes: fs.statSync(outPath).size }))
