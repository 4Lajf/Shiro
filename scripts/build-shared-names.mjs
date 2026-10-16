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
// reads as a name of that work). Per owner: id, format, start year, episode count,
// spellings, numbering reach and chain (serial owners), whether the work answers to the key only
// through a title that is its own main name (a franchise name kept as a synonym of `X: Subtitle`), and
// its native title (a line spelling the target's own native title beside the name separates the two).
import fs from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { aliasOwnershipIndex, mainTitle, ownershipKey, ownershipReadings, workOwnershipKeys } from '../common/modules/seasonal/grab/aliasOwnership.js'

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
const index = aliasOwnershipIndex(media)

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
  // `id`, `id/spellings` or `id/spellings/1` (main): spellings `0` and main 0 are left out.
  const cell = (owner, main) => `${owner.id}${owner.spellings.join(',') !== '0' || main ? `/${owner.spellings.join(',')}` : ''}${main ? '/1' : ''}`
  keys[key] = rows.slice().sort((a, b) => a.id - b.id).map((owner) => { shipped.add(owner.id); return cell(owner, mainOnly.has(`${owner.id}|${key}`)) }).join(' ')
  owners += rows.length
}
// Per work: [format, year, episodes, reach (-1: not serial), chain (0: none), native key (0: none)].
const works = {}
for (const id of [...shipped].sort((a, b) => a - b)) {
  const owner = factsById.get(id)
  works[id] = [owner.format || 0, owner.year || 0, owner.episodes || 0, owner.reach === undefined ? -1 : owner.reach ?? 0,
    owner.chain?.length ? owner.chain : 0, owner.native || 0]
}
const out = {
  note: 'Generated by scripts/build-shared-names.mjs; do not edit by hand. keys: key -> owners `id[/spellings[/1 main only]]`; works: id -> [format, year, episodes, reach (-1 not serial, 0 unknown), chain, native key].',
  catalog: titlesById.size,
  works,
  keys
}
fs.writeFileSync(outPath, JSON.stringify(out) + '\n')
console.log(JSON.stringify({ catalog: titlesById.size, works: shipped.size, keys: Object.keys(keys).length, owners, bytes: fs.statSync(outPath).size }))
