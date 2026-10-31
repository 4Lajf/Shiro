/**
 * Build the known-fansub-group list from the fansubdb.com season archive.
 *
 * The app gives real fansub groups a reserved slot at the head of the search results, and
 * asks nyaa for each group that subbed a show when its episode is missing. Both need a list
 * of who the real groups *are*; fansubdb publishes exactly that, one page per season, with
 * the meaning carried in CSS:
 *
 *   <span style="color:green; text-decoration:line-through;">Kaleido-subs</span>
 *   <span style="color:darkblue">Simulcast: Crunchyroll</span>
 *
 * from the site's own legend:
 *   Black      planned          Black?  rumour
 *   Red        promo/trailer    Green   released at least 1 episode
 *   Dark blue  English simulcast        Purple  non-English CR simulcast
 *   Strikeout  dropped after releasing something
 *
 * Owner rule (C2): Green only, no Simulcast, not crossed out. So a span counts only when it
 * is green and does not name a simulcast; a struck-through group is dropped for that show
 * unless every group for the show is struck (then those are the only fansub releases that
 * exist, and they stay). Placeholder names (`Anonymous`, `Unknown`, `N/A`, ...) are not
 * groups and are dropped.
 *
 * This must parse raw HTML: a markdown conversion drops both the colour and the
 * strikethrough, which is every bit of signal the page carries.
 *
 * Source pages: `https://fansubdb.com/wiki/<Season>_<Year>`. When the live site does not
 * answer (it served HTTP 500 for every page on 2026-10-31), the page is read from the
 * Wayback Machine's raw copy (`web.archive.org/web/<now>id_/<url>`, the `id_` form returns
 * the original HTML untouched, colours and strikeouts included). `--cache-dir` keeps every
 * page read (first line: its source), so a re-run or a parser change works offline from
 * that archive. The output records how many pages came from each source.
 *
 * Writes `common/modules/seasonal/grab/fansubGroups.json` (the bundled payload the app loads
 * at start) and `fansubGroups.js` (a data-only wrapper that imports it). Refuses to write
 * when more season pages are missing than `--max-missing` allows, so a half-failed scrape
 * cannot silently shrink the committed list.
 *
 * Usage (repo root):
 *   node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/scrape-fansubdb.mjs
 *   ... scripts/scrape-fansubdb.mjs --from 2024 --to 2026 --max-missing 2
 *   ... scripts/scrape-fansubdb.mjs --dry-run      # print counts, write nothing
 *   ... scripts/scrape-fansubdb.mjs --cache-dir <dir>   # keep raw pages; re-runs read them
 *   ... scripts/scrape-fansubdb.mjs --out-dir <dir>     # write the pair elsewhere
 *   ... scripts/scrape-fansubdb.mjs --merge-missing-from <old fansubGroups.json>
 *       # shows no archived page covers, kept from an earlier scrape (see mergeMissingShows)
 *
 * How the committed list was built (2026-10-31; fansubdb.com answered HTTP 500 throughout):
 *   ... scripts/scrape-fansubdb.mjs --wayback-only --max-missing 3 --cache-dir <pages>
 *       --merge-missing-from <fansubGroups.json as of fe110004>
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'
// The app folds titles the same way to look a show up. Importing the real function rather
// than copying it is what keeps the generated keys and the runtime lookup from drifting.
import { foldedTitleKeys } from '../common/modules/seasonal/grab/titleNormalize.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const OUT = path.join(ROOT, 'common', 'modules', 'seasonal', 'grab', 'fansubGroups.js')
/** Same payload as the module, fetched at startup. JSON, so the refresh never evaluates code. */
const OUT_JSON = path.join(ROOT, 'common', 'modules', 'seasonal', 'grab', 'fansubGroups.json')
const UA = 'Shiru-FansubDB-Scrape/1.1'
const GAP_MS = 400
/** The Wayback Machine rate-limits hard (429 after a short burst); give it room. */
const WAYBACK_GAP_MS = 2500
const FETCH_TIMEOUT_MS = 45_000

export const SEASONS = ['Winter', 'Spring', 'Summer', 'Autumn']

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export const stripTags = (html) => String(html)
  .replace(/<[^>]*>/g, '')
  .replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ')
  /**
   * Zero-width marks, and the mojibake they turn into.
   *
   * The page carries stray BOMs inside group spans. Left alone they produced `ANBU-umai` with
   * `EF BB BF` read as latin1 glued on, a name that cannot match any release ever posted.
   * Strip both the real characters and the corrupted rendering.
   */
  .replace(/[﻿​-‍⁠]/g, '')
  .replace(/Ã¯Â»Â¿|Ôªø/g, '')
  .replace(/\s+/g, ' ')
  .trim()

/**
 * Names fansubdb uses where no group is known. They are not a release group: a release
 * tagged `[Anonymous]` is not the fansub the slot is for, and asking nyaa for "Anonymous"
 * returns whatever happens to carry the word.
 */
const PLACEHOLDER_GROUPS = new Set([
  'anonymous', 'anon', 'unknown', 'unknown group', 'n/a', 'n.a.', 'na', 'none', 'tba', 'tbd',
  'various', 'various groups', 'misc', 'other', 'others', 'someone', 'nobody'
])

/**
 * Compared on case and spacing only, not on a full alphanumeric fold: `/a/nonymous` is a
 * real group whose name folds to `anonymous`.
 * @param {string} name
 */
export function isPlaceholderGroup (name) {
  const key = String(name || '').toLowerCase().replace(/\s+/g, ' ').trim().replace(/[?!]+$/, '').trim()
  return !key || !/[a-z0-9]/.test(key) || PLACEHOLDER_GROUPS.has(key)
}

/**
 * Groups for one show cell: green, not a simulcast, not a placeholder, each with whether it
 * was struck through, so the caller can apply the strikeout rule with the whole row in view.
 *
 * @param {string} cellHtml
 * @returns {Array<{ name: string, struck: boolean }>}
 */
export function parseGroupCell (cellHtml) {
  /** @type {Array<{ name: string, struck: boolean }>} */
  const out = []
  const re = /<span\s+style="([^"]*)"\s*>([\s\S]*?)<\/span>/gi
  let m
  while ((m = re.exec(cellHtml))) {
    const style = m[1].toLowerCase()
    const name = stripTags(m[2])
    if (!name) continue
    // Only "released at least 1 episode" counts. Black (planned), red (promo), dark blue and
    // purple (simulcasts) are not a fansub release anyone could find.
    if (!/color:\s*green/.test(style)) continue
    // Belt and braces: the simulcast rows are coloured, but the text says so too.
    if (/^simulcast\b/i.test(name)) continue
    const struck = /line-through/.test(style)
    /**
     * One span often lists several groups: "Commie, Cynic, Derp" or "$tore & Bakemono".
     * Split on comma, ampersand and a spaced plus only. Hyphens are load-bearing in real names
     * (`Kaleido-subs`) and in joint releases (`Tortoise-Commie`).
     */
    for (const part of name.split(/\s*[,&]\s*|\s+\+\s+/)) {
      // Strip a trailing annotation, then any bracket left unbalanced by the split.
      const clean = part
        .replace(/\([^)]*\)\s*$/, '')
        .replace(/^[\s)\]}]+|[\s([{]+$/g, '')
        .replace(/^[-–—\s]+|[-–—\s]+$/g, '')
        .replace(/[)\]}]+$/, (mm, off, s) => (s.slice(0, off).match(/[([{]/) ? mm : ''))
        .trim()
      // Single characters and pure symbol fragments are punctuation left by the split.
      if (clean.length < 2) continue
      if (!/[a-z0-9]/i.test(clean)) continue
      if (isPlaceholderGroup(clean)) continue
      const seen = out.find((g) => g.name === clean)
      if (!seen) out.push({ name: clean, struck })
      else if (!struck) seen.struck = false
    }
  }
  return out
}

/**
 * The strikeout rule for one show: crossed-out groups are dropped, unless every group for
 * the show is crossed out — then those are the only fansub releases that exist, and they
 * are kept.
 *
 * @param {Array<{ name: string, struck: boolean }>} found
 * @returns {string[]}
 */
export function keptGroups (found) {
  const live = found.filter((g) => !g.struck)
  return (live.length ? live : found).map((g) => g.name)
}

/**
 * Every live group on one season page, and who subbed each show.
 *
 * Row layout is stable across the archive: the title is cell 1, the groups are the last
 * cell. Header/segment rows carry fewer cells and yield no title.
 *
 * @param {string} html
 * @returns {{ groups: string[], shows: Array<{ title: string, groups: string[] }> }}
 */
export function parseSeasonPage (html) {
  /** @type {Set<string>} */
  const groups = new Set()
  /** @type {Array<{ title: string, groups: string[] }>} */
  const shows = []
  const rows = String(html).match(/<tr>[\s\S]*?<\/tr>/gi) || []
  for (const row of rows) {
    const cells = row.match(/<td[^>]*>[\s\S]*?<\/td>/gi) || []
    if (!cells.length) continue
    const found = keptGroups(parseGroupCell(cells[cells.length - 1]))
    if (!found.length) continue
    for (const g of found) groups.add(g)
    const title = cells.length >= 4 ? stripTags(cells[1]) : ''
    if (title) shows.push({ title, groups: found })
  }
  return { groups: [...groups], shows }
}

const byName = (a, b) => a.toLowerCase().localeCompare(b.toLowerCase()) || a.localeCompare(b)

/**
 * Fold parsed season pages into the committed payload.
 *
 * Every strip level of a title is indexed, because fansubdb's annotations ("(TV)",
 * "(Series remake)") are not on AniList's titles. Levels that collide across shows union
 * their groups. `groups` is exactly the union of the per-show lists, so the two cannot
 * disagree.
 *
 * @param {Array<{ groups: string[], shows: Array<{ title: string, groups: string[] }> }>} pages
 * @returns {{ groups: string[], shows: Record<string, string[]> }}
 */
export function buildPayload (pages) {
  /** @type {Set<string>} */
  const all = new Set()
  /** @type {Map<string, Set<string>>} */
  const showMap = new Map()
  for (const page of pages) {
    for (const g of page.groups) all.add(g)
    for (const show of page.shows) {
      for (const key of foldedTitleKeys(show.title)) {
        if (!key) continue
        const set = showMap.get(key) || new Set()
        for (const g of show.groups) set.add(g)
        showMap.set(key, set)
      }
    }
  }
  /** @type {Record<string, string[]>} */
  const shows = {}
  for (const key of [...showMap.keys()].sort()) shows[key] = [...showMap.get(key)].sort(byName)
  return { groups: [...all].sort(byName), shows }
}

/**
 * A body the Wayback Machine stored still compressed (it replays the original bytes under
 * `id_`, and some captures were zstd or gzip on the wire). Decoded by magic number.
 * @param {Buffer} buf
 */
export function decodeBody (buf) {
  if (buf[0] === 0x28 && buf[1] === 0xb5 && buf[2] === 0x2f && buf[3] === 0xfd && typeof zlib.zstdDecompressSync === 'function') {
    buf = zlib.zstdDecompressSync(buf)
  } else if (buf[0] === 0x1f && buf[1] === 0x8b) {
    buf = zlib.gunzipSync(buf)
  }
  return buf.toString('utf8')
}

/**
 * Fill shows the archive has no page for from an earlier scrape's payload.
 *
 * Some season pages exist in no archive (the live site is down, and the Wayback Machine holds
 * no usable capture: Autumn 2012 answers 502, Winter 2026 was only captured before the season
 * started). An earlier run of this scraper read them live, under the same rules (green only,
 * no simulcast, struck kept only when every group of the show is struck). For a show key the
 * new run does not have, that earlier entry is the only record, so it is kept — minus
 * placeholder names. A key the new run does have is the new run's verdict alone.
 *
 * @param {{ groups: string[], shows: Record<string, string[]> }} payload
 * @param {{ shows?: Record<string, string[]> } | null | undefined} previous
 * @returns {{ payload: { groups: string[], shows: Record<string, string[]> }, merged: string[] }}
 */
export function mergeMissingShows (payload, previous) {
  const shows = { ...payload.shows }
  const groups = new Set(payload.groups)
  /** @type {string[]} */
  const merged = []
  for (const [key, list] of Object.entries(previous?.shows || {})) {
    if (shows[key]) continue
    const kept = [...new Set((list || []).filter((g) => typeof g === 'string' && g && !isPlaceholderGroup(g)))]
    if (!kept.length) continue
    shows[key] = kept.sort(byName)
    for (const g of kept) groups.add(g)
    merged.push(key)
  }
  /** @type {Record<string, string[]>} */
  const sorted = {}
  for (const key of Object.keys(shows).sort()) sorted[key] = shows[key]
  return { payload: { groups: [...groups].sort(byName), shows: sorted }, merged }
}

async function get (url) {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
    return { status: res.status, text: res.ok ? decodeBody(Buffer.from(await res.arrayBuffer())) : '' }
  } catch (e) {
    return { status: 0, text: '', error: e?.message }
  }
}

const waybackStamp = () => new Date().toISOString().replace(/\D/g, '').slice(0, 14)

/**
 * One season page: the live site first, then the Wayback Machine's raw copy.
 * @returns {Promise<{ html: string, source: 'live' | 'wayback' } | null>}
 */
async function fetchSeason (season, year, opts) {
  const url = `https://fansubdb.com/wiki/${season}_${year}`
  // `--cache-dir`: raw pages kept between runs, so a parser change re-runs offline.
  const cached = opts.cacheDir && path.join(opts.cacheDir, `${season}_${year}.html`)
  if (cached && fs.existsSync(cached)) {
    const [source, ...rest] = fs.readFileSync(cached, 'utf8').split('\n')
    return { html: rest.join('\n'), source: source === 'live' ? 'live' : 'wayback' }
  }
  const keep = (hit) => {
    if (cached) {
      fs.mkdirSync(opts.cacheDir, { recursive: true })
      fs.writeFileSync(cached, `${hit.source}\n${hit.html}`)
    }
    return hit
  }
  if (!opts.waybackOnly) {
    const live = await get(url)
    await sleep(GAP_MS)
    if (live.text && parseSeasonPage(live.text).groups.length) return keep({ html: live.text, source: 'live' })
    process.stdout.write(`  live ${season} ${year}: HTTP ${live.status}${live.error ? ` ${live.error}` : ''}\n`)
  }
  if (opts.noWayback) return null
  const archived = `https://web.archive.org/web/${waybackStamp()}id_/${url}`
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await get(archived)
    await sleep(WAYBACK_GAP_MS)
    if (res.text) return keep({ html: res.text, source: 'wayback' })
    process.stdout.write(`  wayback ${season} ${year}: HTTP ${res.status}${res.error ? ` ${res.error}` : ''}\n`)
    if (res.status === 404) return null
    // 429 / 5xx / network: back off and retry.
    await sleep(5000 * (attempt + 1))
  }
  return null
}

/** Data-only wrapper module. Logic lives in fansubTier.js; this file is regenerated. */
export function moduleSource (payload, meta) {
  return `/**
 * Known fansub groups, generated — do not edit by hand.
 *
 * Source: https://fansubdb.com/wiki/Archive, seasons ${meta.fromYear}–${meta.toYear}
 * (${meta.live} pages live, ${meta.wayback} from the Wayback Machine's raw copy${meta.missingPages?.length ? `; no usable page: ${meta.missingPages.join(', ')}` : ''}).${meta.mergedShows ? `
 * ${meta.mergedShows} show keys no archived page covers come from the previous scrape (same rules).` : ''}
 * Regenerate with:
 *   node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/scrape-fansubdb.mjs
 *
 * Owner rule (C2): green only ("released at least 1 episode"), no simulcasts, nothing crossed
 * out. A group struck through ("dropped after releasing something") is dropped for that show
 * unless every group for the show is struck, and placeholder names (Anonymous, Unknown, N/A)
 * are not groups.
 *
 * FANSUB_SHOWS maps a folded show title (\`foldAlnum\`) to the groups that subbed it, for the
 * targeted follow-up query. Written by the same run from the same rows as FANSUB_GROUPS, so
 * the two cannot disagree.
 *
 * ${payload.groups.length} groups and ${Object.keys(payload.shows).length} shows across ${meta.pages} season pages.
 */

import data from './fansubGroups.json' with { type: 'json' }

/** @type {ReadonlySet<string>} */
export const FANSUB_GROUPS = new Set(data.groups)

/** Show title → groups mapping. */
export const FANSUB_SHOWS = data.shows
`
}

const isMain = !!process.argv[1] &&
  path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()

if (isMain) {
  const args = process.argv.slice(2)
  const argOf = (name, fallback) => {
    const i = args.indexOf(name)
    return i >= 0 && args[i + 1] != null ? args[i + 1] : fallback
  }
  const fromYear = Number(argOf('--from', 2010))
  const toYear = Number(argOf('--to', 2026))
  const maxMissing = Number(argOf('--max-missing', 2))
  const dryRun = args.includes('--dry-run')
  const opts = {
    waybackOnly: args.includes('--wayback-only'),
    noWayback: args.includes('--no-wayback'),
    cacheDir: argOf('--cache-dir', '') ? path.resolve(argOf('--cache-dir', '')) : ''
  }

  const pages = []
  const missingPages = []
  let live = 0
  let wayback = 0
  for (let year = fromYear; year <= toYear; year++) {
    for (const season of SEASONS) {
      const label = `${season} ${year}`
      const hit = await fetchSeason(season, year, opts)
      const found = hit ? parseSeasonPage(hit.html) : null
      if (!found?.groups.length) {
        missingPages.push(label)
        process.stdout.write(`${label.padEnd(13)} missing\n`)
        continue
      }
      if (hit.source === 'live') live++
      else wayback++
      pages.push(found)
      process.stdout.write(`${label.padEnd(13)} ${String(found.groups.length).padStart(3)} groups  ${String(found.shows.length).padStart(3)} shows  (${hit.source})\n`)
    }
  }

  let payload = buildPayload(pages)
  // `--merge-missing-from <json>`: shows no archived page covers, from an earlier scrape.
  const previousPath = argOf('--merge-missing-from', '')
  let mergedShows = 0
  if (previousPath) {
    const previous = JSON.parse(fs.readFileSync(path.resolve(previousPath), 'utf8'))
    const res = mergeMissingShows(payload, previous)
    payload = res.payload
    mergedShows = res.merged.length
    console.log(`merged ${mergedShows} show keys no archived page covers from ${previousPath}: ${res.merged.join(', ')}`)
  }
  const meta = { fromYear, toYear, pages: pages.length, live, wayback, mergedShows, missingPages }
  console.log(`\n${payload.groups.length} groups, ${Object.keys(payload.shows).length} shows from ${pages.length} pages (${live} live, ${wayback} wayback; missing: ${missingPages.join(', ') || 'none'})`)
  if (missingPages.length > maxMissing) {
    console.error(`refusing to write: ${missingPages.length} pages missing (> --max-missing ${maxMissing})`)
    process.exit(2)
  }
  // `--out-dir`: write the pair somewhere else (to compare a run against the committed list).
  const outDir = argOf('--out-dir', '')
  const outJson = outDir ? path.join(path.resolve(outDir), 'fansubGroups.json') : OUT_JSON
  const outJs = outDir ? path.join(path.resolve(outDir), 'fansubGroups.js') : OUT
  if (dryRun) {
    console.log('dry run: nothing written')
  } else {
    if (outDir) fs.mkdirSync(path.resolve(outDir), { recursive: true })
    fs.writeFileSync(outJson, `${JSON.stringify(payload, null, 2)}\n`)
    fs.writeFileSync(outJs, moduleSource(payload, meta))
    console.log(`written: ${outJson}`)
    console.log(`written: ${outJs}`)
  }
}
