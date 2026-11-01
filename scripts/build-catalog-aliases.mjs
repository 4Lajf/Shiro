// Builds common/modules/seasonal/grab/catalogAliases.json: the alternate titles other catalogs give a work that AniList and
// ani.zip do not (see `catalogAliasesFor` in catalogAliases.js), for match and proof only, never for search.
//
//   node scripts/build-catalog-aliases.mjs --library <library-all.json[.gz]> --anidb <anime-titles-YYYY-MM-DD.xml.gz>
//     --manami <anime-offline-database(-minified).json> [--anizip <dir of <anilistId>.json>] [--out <file>]
//
// Sources: AniDB's daily title dump (main, official and synonym titles; never its short titles), and the manami
// anime-offline-database, whose synonyms merge MyAnimeList, Kitsu, anime-planet, aniSearch, LiveChart, notify.moe,
// Simkl and AniDB. The catalog is every library entry plus every direct ANIME relation node, as build-shared-names
// reads it.
//
// A title is kept for a work only when it names that work and no other, read as the verifier reads a title:
// - no other work of any source (another AniDB anime, another manami entry, another catalog entry's AniList titles) has a
//   title that is it or holds it as a run of words (`Gundam 0083` inside `Mobile Suit Gundam 0083: The Afterglow of Zeon`);
// - nor any name the verifier derives from it (its main name before a colon, its spelled-out subtitle, its openings:
//   `Pokemon Movie 14` of `Pokemon Movie 14: White Version`), unless one of the work's own titles holds that name already;
// - it brings in no other work's whole title as a run of its words that the work's own titles do not hold already
//   (`Kenshin le vagabond` inside `Kenshin le vagabond - Le chapitre de l'expiation`, the series' French title);
// - it is a strong name on its own (the verifier's `isStrongAlias` length rule) and Latin-searchable;
// - for a work of several episodes, it holds none of its own episode titles (`TO: Symbiotic Planet` names episode 2);
// - it is not already one of its AniList or ani.zip titles.
// An AniDB anime two catalog works map to, or a manami entry naming two AniList works, gives no titles.
import fs from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { foldAlnum, foldPunctuation, isLatinSearchable, spelledOutTitle, stripSeasonWords } from '../common/modules/seasonal/grab/titleNormalize.js'
import { mainTitle, titleOpeningCuts } from '../common/modules/seasonal/grab/aliasOwnership.js'
import { isStrongCatalogAlias } from '../common/modules/seasonal/grab/catalogAliases.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null }
const read = (file) => { const raw = fs.readFileSync(file); return String(file.endsWith('.gz') ? gunzipSync(raw) : raw) }
const libraryPath = arg('--library')
const anidbPath = arg('--anidb')
const manamiPath = arg('--manami')
const anizipDir = arg('--anizip')
const outPath = path.resolve(arg('--out') || path.join(ROOT, 'common/modules/seasonal/grab/catalogAliases.json'))
if (!libraryPath || !anidbPath || !manamiPath) {
  console.error('usage: build-catalog-aliases.mjs --library <file> --anidb <anime-titles-YYYY-MM-DD.xml.gz> --manami <file> [--anizip <dir>] [--out <file>]')
  process.exit(2)
}

// —— the catalog ——
const library = JSON.parse(read(libraryPath))
const entries = (Array.isArray(library) ? library : library.entries || []).filter(Boolean)
const catalog = new Map()
const episodeCount = new Map()
for (const m of [...entries, ...entries.flatMap((entry) => (entry?.relations?.edges || [])
  .filter((edge) => edge?.node && String(edge.node.type || '') === 'ANIME').map((edge) => edge.node))]) {
  const id = Number(m?.id)
  if (!Number.isSafeInteger(id) || id <= 0) continue
  const titles = catalog.get(id) || new Set()
  for (const title of [m?.title?.romaji, m?.title?.english, m?.title?.userPreferred, m?.title?.native, ...(m?.synonyms || [])]) {
    if (String(title || '').trim()) titles.add(String(title).trim())
  }
  catalog.set(id, titles)
  if (Number(m?.episodes) > 0) episodeCount.set(id, Number(m.episodes))
}

// —— AniDB: <anime aid="N"><title type=".." xml:lang="..">..</title>... (attributes in either order) ——
const entity = (s) => s.replace(/&(amp|lt|gt|quot|apos|#(\d+)|#x([0-9a-f]+));/gi, (m, name, dec, hex) =>
  dec ? String.fromCodePoint(Number(dec)) : hex ? String.fromCodePoint(parseInt(hex, 16)) : { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[name.toLowerCase()])
const attr = (attrs, name) => new RegExp(`\\b${name}="([^"]*)"`).exec(attrs)?.[1] ?? ''
const anidb = new Map()
for (const anime of read(anidbPath).matchAll(/<anime aid="(\d+)">([\s\S]*?)<\/anime>/g)) {
  anidb.set(anime[1], [...anime[2].matchAll(/<title\s([^>]*)>([^<]*)<\/title>/g)]
    .map(([, attrs, title]) => ({ lang: attr(attrs, 'xml:lang'), type: attr(attrs, 'type'), title: entity(title).trim() })))
}
const anidbDate = /(\d{4}-\d{2}-\d{2})/.exec(path.basename(anidbPath))?.[1] || null

// —— manami ——
const manamiDoc = JSON.parse(read(manamiPath))
const manami = manamiDoc.data || []
const sourceIds = (entry, host) => (entry.sources || []).map((url) => new RegExp(`^https://${host.replace('.', '\\.')}/anime/(\\d+)$`).exec(url)?.[1])
  .filter(Boolean)
const manamiByAnilist = new Map()
const aidAnilist = new Map()
for (const [index, entry] of manami.entries()) {
  const anilist = sourceIds(entry, 'anilist.co')
  for (const aid of sourceIds(entry, 'anidb.net')) aidAnilist.set(aid, new Set([...(aidAnilist.get(aid) || []), ...anilist]))
  if (anilist.length === 1) manamiByAnilist.set(Number(anilist[0]), index)
}

// —— every title of every work, by owner (`a:<aid>`, `m:<index>`, `l:<anilist id>`) ——
/** @type {Array<[string, string]>} */
const owned = []
for (const [aid, titles] of anidb) for (const { title } of titles) owned.push([`a:${aid}`, title])
for (const [index, entry] of manami.entries()) for (const title of [entry.title, ...(entry.synonyms || [])]) owned.push([`m:${index}`, title])
for (const [id, titles] of catalog) for (const title of titles) owned.push([`l:${id}`, title])

const words = (title) => foldPunctuation(title).replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean)
const runOf = (title) => words(title).join(' ')
/** Every run of words of a title. */
const runsOf = (title) => {
  const w = words(title)
  const out = []
  for (let i = 0; i < w.length; i++) for (let n = i + 1; n <= w.length; n++) out.push(w.slice(i, n).join(' '))
  return out
}
/** A work's ani.zip record: its titles as the target carries them (`x-jat`, `en`, `ja-latn`) and its episode titles. */
const anizipOf = (id) => {
  if (!anizipDir) return { titles: [], episodes: [] }
  try {
    const doc = JSON.parse(fs.readFileSync(path.join(anizipDir, `${id}.json`), 'utf8'))
    return {
      titles: Object.entries(doc?.titles || {}).filter(([lang]) => /^(?:x-jat|en|ja-latn)/i.test(lang)).map(([, title]) => String(title || '').trim()).filter(Boolean),
      episodes: [...new Set(Object.values(doc?.episodes || {}).flatMap((ep) => Object.values(ep?.title || {})).map(runOf)
        .filter((run) => run.replace(/ /g, '').length >= 4))]
    }
  } catch { return { titles: [], episodes: [] } }
}
/** Words naming a kind of work or of extra, which the matcher reads beside a franchise head (`Blood Lad - EX`, `Megalo Box Shorts`). */
const KIND = 'movies?|films?|gekijou?ban|ova|oavs?|oads?|ona|specials?|sp|tv|series|shorts?|ex|extras?|omake|bonus|recaps?|' +
  '(?:picture |audio )?dramas?|mini(?: anime)?|chibi|petit|prologue|epilogue|theat(?:er|re)|pilot|pv|previews?|cm|nc(?:op|ed)|creditless'
const CLOSING_KIND = new RegExp(String.raw`[\s:~-]+(?:the\s+)?(?:${KIND})(?:\s*\d+)?\s*$`, 'i')
/** A name with its closing kind words and year taken off (`Megalobox Shorts` is `Megalobox`, `Slayers Special` is `Slayers`). */
const kindCore = (title) => {
  let core = String(title)
  for (let previous = ''; previous !== core;) {
    previous = core
    core = core.replace(/\s*[([]?\b(?:19|20)\d{2}\b[)\]]?\s*$/, '').replace(CLOSING_KIND, '').replace(/[\s:~\-–—.,!]+$/, '').trim()
  }
  return core
}
/**
 * The name a title is read as with its installment words taken off, as the resolver reads a release against it: its season or
 * part (`Komyushou Desu. Part 2` is `Komyushou Desu`, inside the first season's `Komi-san wa, Komyushou Desu.`), a closing year
 * (`Aggressive Retsuko (2019)`), a closing kind word and its number (`Legend of the Galactic Heroes Movie 3`, `... OVA (1992)`,
 * `Blood Lad Ex`, an extra named by its franchise's head and a kind word, which the verifier holds as no identity on its own).
 */
const coreName = (title) => {
  let core = stripSeasonWords(String(title)).body || String(title)
  for (let previous = ''; previous !== core;) {
    previous = core
    core = kindCore(core).replace(/\s+\d+\s*$/, '').replace(/[\s:~\-–—.,!]+$/, '').trim()
  }
  return core
}
/**
 * The names the verifier derives from a title of the target's: main name, spelled-out subtitle, openings, its core name, and its
 * main name's kind core (`Slayers` of `Slayers Special - The Book of Spells`).
 */
const derivedNames = (title) => {
  const main = mainTitle(title)
  return [main, spelledOutTitle(title), ...titleOpeningCuts(title), coreName(title), main && kindCore(main)]
    .filter((name) => name && foldAlnum(name) !== foldAlnum(title) && foldAlnum(name).length >= 3)
}

// —— whole titles of every owner, by run of words ——
/** @type {Map<string, Set<string>>} */
const wholeTitleOwners = new Map()
// The same by the folded key, blind to spacing (`Nitengo Jigen no Ririsa` is `Nitengojigen no Ririsa`).
/** @type {Map<string, Set<string>>} */
const keyOwners = new Map()
const addOwner = (map, key, owner) => { const set = map.get(key) || new Set(); set.add(owner); map.set(key, set) }
for (const [owner, title] of owned) {
  const run = runOf(title)
  if (run.replace(/ /g, '').length < 4) continue
  addOwner(wholeTitleOwners, run, owner)
  addOwner(keyOwners, foldAlnum(title), owner)
}

// Candidates per catalog work.
/** @type {Map<number, Array<{ title: string, src: string }>>} */
const candidates = new Map()
/** @type {Map<number, { own: Set<string>, ownText: string }>} */
const workOwn = new Map()
const wanted = new Set()
for (const [id, titles] of catalog) {
  const ownKeys = new Set([...titles].map(foldAlnum))
  const index = manamiByAnilist.get(id)
  const entry = index != null ? manami[index] : null
  const aids = entry ? sourceIds(entry, 'anidb.net').filter((aid) => (aidAnilist.get(aid) || new Set()).size === 1) : []
  const own = new Set([`l:${id}`, ...(index != null ? [`m:${index}`] : []), ...aids.map((aid) => `a:${aid}`)])
  // The work's own titles are the ones its target carries: AniList's and ani.zip's.
  const zip = anizipOf(id)
  const ownTitles = [...titles, ...zip.titles]
  for (const title of zip.titles) ownKeys.add(foldAlnum(title))
  const episodes = (episodeCount.get(id) || 0) > 1 ? zip.episodes : []
  const found = new Map()
  const offer = (title, src) => {
    const key = foldAlnum(title)
    if (!key || ownKeys.has(key) || found.has(key)) return
    if (!isLatinSearchable(title) || !isStrongCatalogAlias(title)) return
    const run = runOf(title)
    if (episodes.some((ep) => ` ${run} `.includes(` ${ep} `))) return
    found.set(key, { title, src })
    for (const name of [title, ...derivedNames(title)]) wanted.add(runOf(name))
  }
  for (const aid of aids) for (const t of anidb.get(aid) || []) if (['main', 'official', 'syn'].includes(t.type)) offer(t.title, 'anidb')
  if (entry) for (const title of [entry.title, ...(entry.synonyms || [])]) offer(title, 'manami')
  if (found.size) {
    candidates.set(id, [...found.values()])
    workOwn.set(id, {
      own,
      ownText: ownTitles.map((title) => ` ${runOf(title)} `).join('|')
    })
  }
}

// Which owners hold each wanted run inside one of their titles, indexed by the run's first word.
/** @type {Map<string, Set<number>>} */
const lengthsByFirst = new Map()
for (const run of wanted) {
  const w = run.split(' ')
  const set = lengthsByFirst.get(w[0]) || new Set()
  set.add(w.length)
  lengthsByFirst.set(w[0], set)
}
/** @type {Map<string, Set<string>>} */
const holders = new Map()
for (const [owner, title] of owned) {
  const w = words(title)
  for (let i = 0; i < w.length; i++) {
    for (const n of lengthsByFirst.get(w[i]) || []) {
      if (i + n > w.length) continue
      const run = w.slice(i, i + n).join(' ')
      if (!wanted.has(run)) continue
      const set = holders.get(run) || new Set()
      set.add(owner)
      holders.set(run, set)
    }
  }
}

const aliases = {}
const stats = { works: catalog.size, offered: 0, kept: 0, held: 0, derivedHeld: 0, bringsName: 0, keptBySource: { anidb: 0, manami: 0 } }
for (const [id, found] of [...candidates].sort((a, b) => a[0] - b[0])) {
  const { own, ownText } = workOwn.get(id)
  const ownHolds = (run) => ownText.includes(` ${run} `)
  const others = (set) => [...(set || [])].some((owner) => !own.has(owner))
  const heldElsewhere = (name) => others(holders.get(runOf(name))) || others(keyOwners.get(foldAlnum(name)))
  const kept = []
  for (const { title, src } of found) {
    stats.offered++
    if (heldElsewhere(title)) { stats.held++; continue }
    // A derived name another work holds rejects the name, though the work's own titles derive it too: the matcher reads its own
    // titles under rules of their own (a film's main name is none of its names), never the alias's (`Legend of the Galactic
    // Heroes` of Golden Wings' own English title, and of `Legend of the Galactic Heroes Movie 3`).
    if (derivedNames(title).some((name) => runOf(name) && heldElsewhere(name))) { stats.derivedHeld++; continue }
    if (runsOf(title).some((run) => !ownHolds(run) && [...(wholeTitleOwners.get(run) || [])].some((owner) => !own.has(owner)))) {
      stats.bringsName++
      continue
    }
    kept.push([title, src === 'anidb' ? 'a' : 'm'])
    stats.kept++
    stats.keptBySource[src]++
  }
  if (kept.length) aliases[id] = kept
}
// Last, no key under two works whatever the sources' cross-references said (two catalog works one manami entry or AniDB anime
// links to each other's names).
const keyWorks = new Map()
for (const [id, rows] of Object.entries(aliases)) for (const [title] of rows) addOwner(keyWorks, foldAlnum(title), id)
for (const [id, rows] of Object.entries(aliases)) {
  const unique = rows.filter(([title]) => keyWorks.get(foldAlnum(title)).size === 1)
  stats.crossListed = (stats.crossListed || 0) + rows.length - unique.length
  stats.kept -= rows.length - unique.length
  if (unique.length) aliases[id] = unique
  else delete aliases[id]
}

const out = {
  note: 'Generated by scripts/build-catalog-aliases.mjs; do not edit by hand. aliases: AniList id -> [[title, source]] with source a = AniDB title dump, m = manami anime-offline-database; each title names its work and no other work of any source. Sources: AniDB anime-titles dump (anidb.net, daily dump, attribution AniDB); manami-project anime-offline-database, ODbL 1.0 + DbCL 1.0 (github.com/manami-project/anime-offline-database).',
  sources: { anidb: anidbDate, manami: manamiDoc.lastUpdate || null, catalog: catalog.size },
  aliases
}
fs.writeFileSync(outPath, JSON.stringify(out) + '\n')
console.log(JSON.stringify(stats))
