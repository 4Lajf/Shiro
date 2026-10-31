/**
 * Release-picker bench: open the torrent modal against a fixed, category-spanning set of
 * shows, one at a time, so the picks can be eyeballed.
 *
 * The coverage audit answers "did any row resolve", which is a number. What it cannot show
 * is *which* row the picker put at the top, whether the alias tail was read, whether a
 * sibling season's episode 1 sneaked in. That needs the real modal against a real index.
 *
 * The list is deliberately hand-picked rather than sampled: every entry stands for a
 * distinct failure shape the matcher has been argued about, so a regression in any of them
 * shows up as a wrong pick in one of twenty windows instead of a decimal place in a report.
 */
import { anilistClient } from '@/modules/providers/anilist/anilist.js'
import { writable } from 'simple-store-svelte'
import Debug from 'debug'

const debug = Debug('ui:picker-bench')

/**
 * @typedef {{
 *   id: number,
 *   episode?: number,
 *   category: string,
 *   label: string,
 *   expect: string
 * }} BenchCase
 */

/**
 * One case per matcher shape. `expect` is what a correct picker does — read it before
 * judging the window, because several of these are supposed to come back empty.
 * @type {BenchCase[]}
 */
export const BENCH_CASES = [
  {
    id: 132034,
    category: 'Franchise head',
    label: 'Catch! Tiniping (season 1)',
    expect: 'Takes the ToonsHub S01E01 line whose tail says (Catch! Tiniping). This is the only Tiniping entry that may.'
  },
  {
    id: 157304,
    category: 'Franchise head',
    label: 'Twinkle Catch! Teenieping (S2)',
    expect: 'Must NOT take season 1 episode 1. Empty is correct until a Twinkle-named row exists.'
  },
  {
    id: 199603,
    category: 'Franchise head',
    label: 'Princess Catch! Teenieping (S6)',
    expect: 'Same: the bare head is a container, not this work. Empty is correct.'
  },
  {
    id: 182159,
    category: 'Alias tail',
    label: 'Shooting Star Catch! Tiniping',
    expect: 'Takes the row headlined Catch! Teenieping S02 whose tail names Shooting Star. The headline season tag is wrong and is meant to be ignored.'
  },
  {
    id: 130447,
    category: 'Alias tail',
    label: 'Fei Ren Zai: Xianzhi Pian',
    expect: 'Must refuse the Gecko S01E01-S02E48 Nonhuman batch, and the Gecko 3rd Season (Part 2) rows: those are 2025-26 Bilibili episodes, this entry is the 2021 ONA.'
  },
  {
    id: 19513,
    category: 'OVA pack',
    label: 'Toki-iro Kaima',
    expect: 'Takes OVA 01-04 END. Before the accept-filter fix this was refused for carrying an OVA marker.'
  },
  {
    id: 12769,
    category: 'OVA pack',
    label: 'Yumemakura Baku Twilight Gekijou',
    expect: 'Takes the ARR OVA 01-04 rip. Four episodes, exactly-sized pack.'
  },
  {
    id: 126890,
    category: 'OVA pack',
    label: 'Private Eye Dol',
    expect: 'SPECIAL-format entry taking an OVA 01-03 line — the marker is its identity, not a lie.'
  },
  {
    id: 159807,
    category: 'OVA pack',
    label: 'Inu ni Nattara… OVA',
    expect: 'Takes a row that names the OVA explicitly, not the parent TV series.'
  },
  {
    id: 8663,
    category: 'Entity-encoded row',
    label: 'KISS KISS KISS',
    expect: "Takes [Anonymoose] Yokoo's 3 Animation Films — matched through an apostrophe Nyaa entity-encodes."
  },
  {
    id: 143391,
    category: 'Entity-encoded row',
    label: 'Chiyuki no Fashion Check',
    expect: 'Takes the Runway de Waratte Mini Anime SP1-42 & Chiyuki no Fashion Check SP1-9 pack — two works, one file, split on an encoded &.'
  },
  {
    id: 137698,
    category: 'Season pack',
    label: 'Kaiju Yi Zuo Shan',
    expect: 'Takes the "season 1 & 2" pack; it holds episode 1.'
  },
  {
    id: 168999,
    category: 'Extras vs parent',
    label: 'WataOshi Mini Anime',
    expect: 'Must NOT take the I\'m in Love With the Villainess season 1 BD. Empty is correct — the parent pack does not contain the mini anime.'
  },
  {
    id: 127465,
    category: 'Extras vs parent',
    label: 'Adachi to Shimamura Mini Anime',
    expect: 'Same shape: the index only has the parent TV BD. Empty is correct.'
  },
  {
    id: 1412,
    category: 'Shared match key',
    label: 'Lupin III',
    expect: 'Must not accept Lupin the 3rd Part IV. The franchise head is shared by every part.'
  },
  {
    id: 162800,
    category: 'Shared match key',
    label: 'Kanojo, Okarishimasu: Date Movie',
    expect: 'Must not accept Kanojo Okarishimasu 5th Season - 01. The overlap is the parent title.'
  },
  {
    id: 177098,
    category: 'Collab short',
    label: 'Street Fighter 6 × SPY×FAMILY CODE: White',
    expect: 'Must not accept BD remuxes of the SPY×FAMILY CODE: White feature film. This is a promo short.'
  },
  {
    id: 131732,
    category: 'Shared row',
    label: 'Xi Yangyang: Kuang Chu Shengli',
    expect: 'Must not accept the Pleasant Goat 001-530 complete pack — one pack cannot be six named seasons.'
  },
  {
    id: 1034,
    category: 'Alt-spelling tail',
    label: 'Ouritsu Uchuugun: Honneamise no Tsubasa',
    expect: 'Takes the BDRip whose bracket says [Royal Space Force Wings of the Honneamise] — its own English title, reworded.'
  },
  {
    id: 126835,
    category: 'Index gap',
    label: 'Zorori 2nd Season',
    expect: 'Empty is correct and is not a matcher bug — no season 2 episode 1 exists on any index. Rejects should be Parasyte and S1/S3 files.'
  }
]

/** @type {import('simple-store-svelte').Writable<{ open: boolean, index: number, loading: boolean, media: Record<number, any>, error: string }>} */
export const bench = writable({ open: false, index: 0, loading: false, media: {}, error: '' })

/** Every distinct category, in list order — used for the filter chips. */
export function benchCategories () {
  return [...new Set(BENCH_CASES.map((c) => c.category))]
}

/**
 * AniList in one batch, kept for the session. Twenty ids is a single request, so there is no
 * reason to fetch them one modal at a time and make every switch wait on the network.
 */
async function ensureMedia () {
  const state = bench.value
  if (Object.keys(state.media).length >= BENCH_CASES.length || state.loading) return state.media
  bench.value = { ...state, loading: true, error: '' }
  try {
    const res = await anilistClient.searchIDS({ id: BENCH_CASES.map((c) => c.id), perPage: 50, sort: 'OMIT' })
    const list = res?.data?.Page?.media || []
    /** @type {Record<number, any>} */
    const media = {}
    for (const m of list) media[Number(m.id)] = m
    const missing = BENCH_CASES.filter((c) => !media[c.id]).map((c) => c.id)
    if (missing.length) debug(`bench ids missing from AniList response: ${missing.join(', ')}`)
    bench.value = { ...bench.value, loading: false, media, error: missing.length ? `${missing.length} id(s) unavailable` : '' }
    return media
  } catch (e) {
    debug('bench media fetch failed', e)
    bench.value = { ...bench.value, loading: false, error: String(e?.message || e) }
    return bench.value.media
  }
}

/**
 * Open the picker for one bench case. `force` is always on: the point is to see the search
 * modal, never to be redirected into the player because the file happens to be downloaded.
 * @param {number} index position in {@link BENCH_CASES}
 */
export async function showCase (index) {
  const cases = BENCH_CASES
  const i = ((index % cases.length) + cases.length) % cases.length
  bench.value = { ...bench.value, index: i }
  const media = await ensureMedia()
  const entry = cases[i]
  const m = media[entry.id]
  if (!m) {
    bench.value = { ...bench.value, error: `AniList ${entry.id} (${entry.label}) did not resolve` }
    return
  }
  const { playAnime } = await import('@/modals/torrent/TorrentModal.svelte')
  playAnime(m, entry.episode ?? 1, true)
}

/** @param {number} step */
export function stepCase (step) {
  return showCase(bench.value.index + step)
}

export function openBench () {
  bench.value = { ...bench.value, open: true }
  return showCase(bench.value.index)
}

export async function closeBench () {
  const { modal } = await import('@/modules/navigation.js')
  modal.close(modal.TORRENT_MENU)
  bench.value = { ...bench.value, open: false }
}
