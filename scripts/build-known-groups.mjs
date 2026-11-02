// Builds common/modules/seasonal/grab/knownGroupEvidence.json: the release groups whose record makes them "known" for the
// standing step (`isKnownGroup` in knownGroup.js), from evidence rather than hand-picked names. Owner 2026-11-02: include every
// major group and fansub, re-encode groups too, and the people doing real Blu-ray encodes as a hobby, who are not powerhouses
// with thousands of releases and could otherwise look like random uploaders. One-off uploaders stay "named".
//
//   node scripts/build-known-groups.mjs --seadex <releases.moe entries?expand=trs dump .json>
//     [--index <anime-release-index/data>] [--nyaa <nyaasi_torrents.jsonl>] [--out <file>] [--report <candidates .json>]
//
// Sources: the Anime Tosho .org archive as the release index parsed it (releases, parsed names, AniDB mappings; frozen
// 2026-05-09), the Nyaa metadata dump joined by Nyaa id (flags: 4 trusted, 32 deleted), SeaDex's every listing (best or alt,
// any tracker), and the bundled fansubdb list. A group is promoted by any one signal (codes in `SIGNALS`); fansubdb groups
// are known already and are not written again. Nyaa's "remake" flag is reported but never vetoes: re-encode groups count.
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'
import { foldGroupName, isNoNameGroup } from '../common/modules/seasonal/grab/knownGroup.js'
import { isFansubGroup } from '../common/modules/seasonal/grab/fansubTier.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null }
const indexDir = path.resolve(arg('--index') || 'D:/Projekty/anime-release-index/data')
const nyaaPath = path.resolve(arg('--nyaa') || path.join(ROOT, '.local/at-data/index/nyaasi_torrents.jsonl'))
const seadexPath = arg('--seadex')
const outPath = path.resolve(arg('--out') || path.join(ROOT, 'common/modules/seasonal/grab/knownGroupEvidence.json'))
const reportPath = arg('--report')
if (!seadexPath) {
  console.error('usage: build-known-groups.mjs --seadex <entries.json> [--index <dir>] [--nyaa <file>] [--out <file>] [--report <file>]')
  process.exit(2)
}

/**
 * The thresholds. Round numbers, chosen so that a one-off uploader never passes and a hobby encoder with a handful of
 * shows does; the candidates report shows every group near them so the owner can move them.
 */
export const THRESHOLDS = Object.freeze({
  seadexListings: 1, // S: SeaDex listed the group at least once, best or alt
  trustedRows: 10, // T: Nyaa-trusted uploads, at least this many…
  trustedShare: 0.5, // …and at least this share of the group's Nyaa rows
  recordShows: 10, // R: distinct AniDB shows…
  recordMonths: 12, // …distinct months with an upload…
  namingShare: 0.8, // R, E: share of releases under the group's own usual spelling
  encoderShare: 0.5, // E: share of releases that are a Blu-ray/Remux source with 10-bit or FLAC…
  encoderShows: 3, // …across this many shows…
  encoderMonths: 3, // …in this many distinct months
  deletedShare: 0.1, // R, E veto: more than this share of the group's Nyaa rows deleted (judged on ≥ 20 rows)
  deletedMinRows: 20
})

/** Signal codes as written into the data file. */
export const SIGNALS = Object.freeze({ S: 'SeaDex listing', T: 'Nyaa-trusted uploads', R: 'track record', E: 'Blu-ray encoder' })

// A parsed "group" that is a tag, not a crew: a format word, a track list, or a streaming service a release names as its source.
const NOT_A_GROUP = /^(?:\d{3,4}p|\d+|x26[45]|h26[45]|hevcx26[45]|hevc|avc|av1|aac|flac|opus|ac3|eac3|dts|bd|bdmv|bdrip|bluray|remux|dvdiso|iso|web|webrip|webdl|dvd|dvdrip|hdtv|dual|dualaudio|tripleaudio|multiaudio|multi|multisubs?|multiplesubtitles?|batch|raw|raws|eng|english|engdub|englishdub|sub|subbed|dub|dubbed|v\d|10bit|8bit|hi10p|mkv|mp4|complete|uncensored|ova|tv|movie|cr|crunchyroll|amzn|amazon|nf|netflix|dsnp|disney|hidive|hidi|muse|museasia|yt|youtube|bglobal|bilibili|baha|adn|abema|iqiyi|aniplus|funimation|vrv)$/
// Track lists and hosts, not crews (`sub:eng,fre`, `MX-EN-PT`, `60mbAnime.com`).
const NOT_A_GROUP_NAME = /[:=]|\.(?:com|net|org)$|^(?:[A-Z]{2}-){2}/i
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/**
 * Whether the release names this group as its tag: a leading `[Group]` (or `(Group)`, `{Group}`) or a scene suffix `-Group`
 * (before an optional trailing `(...)` and extension). A show title the parser read as a group, or a tag in the middle of a
 * name (`Claymore [TV-1] [BDRemux]`), is not.
 */
const standsAsTag = (name, group) => {
  const g = escapeRe(group)
  return new RegExp(String.raw`^\s*[[({]\s*${g}\s*[\])}]`, 'i').test(name) ||
    new RegExp(String.raw`-${g}(?:\s*[[(][^\])]*[\])])*(?:\.[a-z0-9]{2,4})?\s*$`, 'i').test(name)
}

const ENCODE_TAG = /(?:10[\s._-]?bits?|hi10p?|yuv420p10|\bflac\b)/i
const DISC_SOURCE = /^(?:bd|bdrip|bdremux|blu-?ray|bluray|remux|bdmv|uhd ?bd)$/i

async function * lines (file) {
  const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity })
  for await (const line of rl) if (line) yield JSON.parse(line)
}

const t0 = Date.now()
const log = (...a) => console.error(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a)

/** id → [group, disc source, batch] */
const parsed = new Map()
for await (const o of lines(path.join(indexDir, 'parsed.jsonl'))) {
  const g = o?.name?.group
  if (!g) continue
  const disc = (o.name.source || []).some((s) => DISC_SOURCE.test(String(s).trim()))
  parsed.set(o.id, [String(g), disc])
}
log('parsed', parsed.size)

const aidOf = new Map()
for await (const o of lines(path.join(indexDir, 'truth.jsonl'))) if (o.aid) aidOf.set(o.id, o.aid)
log('truth', aidOf.size)

/** nyaa id → [flags, uploader] */
const nyaa = new Map()
for await (const o of lines(nyaaPath)) nyaa.set(o.id, [o.flags | 0, o.uploader_name || ''])
log('nyaa', nyaa.size)

let scrape = {}
try { scrape = JSON.parse(fs.readFileSync(path.join(indexDir, 'cloud/scrape.json'), 'utf8')) } catch { /* optional column */ }

const G = new Map()
const group = (key) => {
  let d = G.get(key)
  if (!d) {
    d = { spellings: new Map(), tagged: new Map(), releases: 0, months: new Set(), shows: new Set(), encodes: 0, nyaaRows: 0, trusted: 0, remake: 0, deleted: 0, uploaders: new Map(), completed: [], first: null, last: null }
    G.set(key, d)
  }
  return d
}
const bump = (map, k) => map.set(k, (map.get(k) || 0) + 1)
for await (const o of lines(path.join(indexDir, 'releases.jsonl'))) {
  const p = parsed.get(o.id)
  if (!p) continue
  const key = foldGroupName(p[0])
  if (!key) continue
  const d = group(key)
  d.releases++
  bump(d.spellings, p[0])
  if (standsAsTag(String(o.name || ''), p[0])) bump(d.tagged, p[0])
  if (o.uploaded) {
    const dt = new Date(o.uploaded * 1000)
    const ym = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`
    d.months.add(ym)
    if (!d.first || ym < d.first) d.first = ym
    if (!d.last || ym > d.last) d.last = ym
  }
  const aid = aidOf.get(o.id)
  if (aid) d.shows.add(aid)
  if (p[1] && ENCODE_TAG.test(String(o.name || ''))) d.encodes++
  const n = o.nyaa != null ? nyaa.get(o.nyaa) : null
  if (n) {
    d.nyaaRows++
    if (n[0] & 4) d.trusted++
    if (n[0] & 8) d.remake++
    if (n[0] & 32) d.deleted++
    if (n[1]) bump(d.uploaders, n[1])
  }
  const sc = scrape[o.btih]
  if (sc && sc.downloads != null) d.completed.push(Number(sc.downloads) || 0)
}
log('releases', G.size)

const seadex = new Map()
const entries = JSON.parse(fs.readFileSync(seadexPath, 'utf8'))
for (const e of Array.isArray(entries) ? entries : entries.items || []) {
  for (const t of e?.expand?.trs || []) {
    const key = foldGroupName(t.releaseGroup)
    if (!key) continue
    let s = seadex.get(key)
    if (!s) seadex.set(key, (s = { name: String(t.releaseGroup), listings: 0, best: 0, works: new Set(), trackers: new Set() }))
    s.listings++
    if (t.isBest) s.best++
    s.works.add(e.alID)
    if (t.tracker) s.trackers.add(String(t.tracker))
  }
}
log('seadex groups', seadex.size)

const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }
const top = (map) => [...map.entries()].sort((a, b) => b[1] - a[1])[0] || [null, 0]
const T = THRESHOLDS
const rows = []
for (const key of new Set([...G.keys(), ...seadex.keys()])) {
  if (key.length < 2 || NOT_A_GROUP.test(key)) continue
  const d = G.get(key)
  const s = seadex.get(key)
  const name = d ? top(d.spellings)[0] : s.name
  if (isNoNameGroup(name)) continue
  const releases = d?.releases || 0
  // Its usual spelling, standing as the release's own tag.
  const naming = releases && !NOT_A_GROUP_NAME.test(name) ? (d.tagged.get(name) || 0) / releases : null
  const nyaaRows = d?.nyaaRows || 0
  const deletedShare = nyaaRows ? d.deleted / nyaaRows : null
  const deletedVeto = nyaaRows >= T.deletedMinRows && deletedShare > T.deletedShare
  const r = {
    key,
    name,
    fansubdb: isFansubGroup(name),
    releases,
    shows: d?.shows.size || 0,
    months: d?.months.size || 0,
    first: d?.first || null,
    last: d?.last || null,
    naming: naming == null ? null : +naming.toFixed(3),
    encodeShare: releases ? +(d.encodes / releases).toFixed(3) : null,
    nyaaRows,
    trusted: d?.trusted || 0,
    remakeShare: nyaaRows ? +(d.remake / nyaaRows).toFixed(3) : null,
    deletedShare: deletedShare == null ? null : +deletedShare.toFixed(3),
    topUploaderShare: d && d.uploaders.size ? +(top(d.uploaders)[1] / nyaaRows).toFixed(3) : null,
    medianCompleted: d ? median(d.completed) : null,
    seadexListings: s?.listings || 0,
    seadexBest: s?.best || 0,
    seadexWorks: s ? s.works.size : 0,
    seadexTrackers: s ? [...s.trackers].sort() : [],
    signals: []
  }
  if (r.seadexListings >= T.seadexListings) r.signals.push('S')
  if (r.trusted >= T.trustedRows && r.trusted / nyaaRows >= T.trustedShare) r.signals.push('T')
  if (!deletedVeto && naming >= T.namingShare && r.shows >= T.recordShows && r.months >= T.recordMonths) r.signals.push('R')
  if (!deletedVeto && naming >= T.namingShare && r.encodeShare >= T.encoderShare && r.shows >= T.encoderShows && r.months >= T.encoderMonths) r.signals.push('E')
  r.deletedVeto = deletedVeto
  rows.push(r)
}
rows.sort((a, b) => b.signals.length - a.signals.length || b.shows + 4 * b.seadexWorks - (a.shows + 4 * a.seadexWorks) || a.key.localeCompare(b.key))

const promoted = rows.filter((r) => r.signals.length && !r.fansubdb)
const out = {
  generated: new Date().toISOString().slice(0, 10),
  sources: {
    index: 'Anime Tosho .org archive via anime-release-index (parsed, releases, truth); frozen 2026-05-09',
    nyaa: 'arcscrape nyaasi_torrents (flags 4 trusted, 8 remake, 32 deleted), joined by Nyaa id',
    seadex: `releases.moe entries?expand=trs (${path.basename(seadexPath)})`
  },
  thresholds: THRESHOLDS,
  signals: SIGNALS,
  // folded key → [display name, signal codes]
  groups: Object.fromEntries(promoted.map((r) => [r.key, [r.name, r.signals.join('')]]))
}
fs.writeFileSync(outPath, JSON.stringify(out, null, 0).replace(/\],"/g, '],\n"') + '\n')
log('wrote', outPath, Object.keys(out.groups).length, 'groups')
if (reportPath) fs.writeFileSync(reportPath, JSON.stringify(rows))
