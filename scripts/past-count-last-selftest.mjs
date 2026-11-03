// Benchmark profile v81 (`walkPastCountLast` / pick.js `pastCountLast`): the verified walk's re-picks take last the rows whose listing
// states an episode a movie, OVA or special cannot have (`statedNumberPastCount`). The final live run's 140 walks that ended at
// delivery_attempt_limit include 25 extras (One Piece films and specials, Detective Conan OVAs) that spent most of their 15
// inspections on TV episodes: 462 One Piece Movie 4 tried `[ToonsHub] One Piece EP1156`-`EP1180` twelve times. Nothing is refused:
// those rows are picked from alone once every other row was attempted or refused, and the cascade's first pick is unchanged.
//   node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/past-count-last-selftest.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { pickAcceptableRelease, statedNumberPastCount } from '../common/modules/seasonal/grab/pick.js'
import { selectVerifiedRelease } from '../common/modules/seasonal/grab/verifiedSelection.js'

globalThis.fetch = async () => { throw new Error('Offline fixture') }

// --- The reader, on the final run's own rows.
const film = { format: 'MOVIE', episodes: 1, nextEpisode: 1, titles: ['ONE PIECE THE MOVIE: Dead End no Bouken', 'One Piece The Movie: The Dead End Adventure'] }
const ova = { format: 'OVA', episodes: 1, nextEpisode: 1, titles: ['Meitantei Conan: 10 Nengo no Stranger'] }
const ova2 = { format: 'OVA', episodes: 2, nextEpisode: 1, titles: ['High School DxD OVA'] }
const ona = { format: 'ONA', episodes: 1, nextEpisode: 1, titles: ['Toubousha Mouri Kogorou'] }
const past = [
  [film, '[ToonsHub] One Piece EP1179 1080p BILI WEB-DL AAC2.0 H.265 (Multi-Subs)', 1179],
  [film, 'One Piece S01E1157 Nami in a Fix An Adventure in Block Kingdom 1080p CR WEB-DL DUAL AAC2.0 H.264-VARYG (Dual-Audio, Multi-Subs)', 1157],
  [film, '[Erai-raws] One Piece: Gyojin Tou-hen - 08 [1080p CR WEBRip HEVC EAC3][MultiSub][C1E4B6B8]', 8],
  [film, '[ToonsHub] One Piece EP1144-EP1155 1080p CR WEB-DL DUAL AAC2.0 H.264 (Dual-Audio, Multi-Subs) [BATCH]', 1144],
  [ova, '[ToonsHub] Detective Conan EP1218 1080p NF WEB-DL AAC2.0 H.264 (Meitantei Conan, Multi-Subs)', 1218],
  [ova, 'Detective Conan S01E1171 1080p AMZN WEB-DL DDP2.0 H 264-VARYG (Meitantei Conan)', 1171],
  [ona, 'Detective Conan S01E1217 The Hands Pushing Their Back 1080p CR WEB-DL AAC2.0 H.264-VARYG (Meitantei Conan, Multi-Subs)', 1217]
]
for (const [target, title, n] of past) assert.equal(statedNumberPastCount(title, target), n, title)
const kept = [
  // Numbered in another order: the franchise's films, OVAs or specials, a season, a part.
  [film, '[Judas] One Piece - Movies 01-06 [BD 1080p][HEVC][x265][10bit][Eng-Subs]'],
  [film, '[Kaitou]_One_Piece_Movie_04_-_Dead_End_Adventure_[BD_1080p][AAC_5.1][8bit][3B4BDE38].mp4'],
  [film, '[Anime Time] One Piece (0001-1071+Movies+Specials) [BD+CR] [Dual Audio] [1080p][HEVC 10bit x265][AAC][Multi Sub]'],
  [ova2, '[DeadFish] High School DxD New - 13v2 - OVA [BD][1080p][AAC].mp4'],
  [ova, 'Detective Conan 1-846 + Movies 1-19 + OVAs 1-11 + Aoyama Short Stories 1-7'],
  [ova, '[Fabre-RAW] Detective Conan Remastered - Conan vs. The Black Organization [Part 01] [NetflixUS] [1080p]'],
  // A run that holds a number within the count, TVDB's season 0, the entry's own name, no number at all.
  [ova, '[Erai-raws] Detective Conan - 0001 ~ 0123 [1080p][Multiple Subtitle]'],
  [film, 'One Piece S00E01 One Piece Heroines 1080p CR WEB-DL DUAL AAC2.0 H.264-VARYG (Dual-Audio, Multi-Subs)'],
  [ona, 'Detective Conan: The Fugitive Mouri Kogoro (Detective Conan: Toubousha Mouri Kogorou) [576p]'],
  [film, 'One Piece: Heroines  S01E01 HEROINES 1080p CR WEB-DL AAC2.0 H 264-VARYG'],
  [ova, '[PsyPlex] Detective Conan 1-1006 + Movies 1-23 Batch']
]
for (const [target, title] of kept) assert.equal(statedNumberPastCount(title, target), null, title)
// Only an entry with its own known count: a series, a longer ONA, an unknown count are never read.
const row = '[ToonsHub] One Piece EP1179 1080p BILI WEB-DL AAC2.0 H.265 (Multi-Subs)'
assert.equal(statedNumberPastCount(row, { ...film, format: 'TV', episodes: 12 }), null)
assert.equal(statedNumberPastCount(row, { ...film, format: 'ONA', episodes: 12 }), null)
assert.equal(statedNumberPastCount(row, { ...film, episodes: null }), null)
// A number the target's mapping offers (a special's TV slot) is its own.
assert.equal(statedNumberPastCount('[Grp] Example Saga - 26 [1080p]', { format: 'SPECIAL', episodes: 1, nextEpisode: 1, latestAired: 1, tvSlotEpisode: 26, titles: ['Example Saga'] }), null)
assert.equal(statedNumberPastCount('[Grp] Example Saga - 27 [1080p]', { format: 'SPECIAL', episodes: 1, nextEpisode: 1, latestAired: 1, tvSlotEpisode: 26, titles: ['Example Saga'] }), 27)

// --- The picker: a 1080p TV episode the matcher admits outranks the extra's own 480p release, unless the flag splits them.
const target = { anilistId: 1, nextEpisode: 1, enabled: true, titles: ['Example Saga'], rawSearchTitles: ['Example Saga'], searchQueries: [], progress: 0,
  latestAired: 1, episodes: 1, behind: 0, format: 'OVA', duration: 50 }
const settings = { enabled: true, groups: [], trustedFirst: true, allowRemake: false, resolution: '1080', autoGrab: true, perShow: {}, autoGrabSize: 'standard' }
const tv = { title: '[Big] Example Saga EP1179 (1080p)', seeders: 90, trusted: true, size: 900e6, infoHash: 'a1'.repeat(20) }
const tv2 = { title: '[Big] Example Saga EP1180 (1080p)', seeders: 80, trusted: true, size: 900e6, infoHash: 'a2'.repeat(20) }
const own = { title: '[Own] Example Saga (480p)', seeders: 7, trusted: false, size: 1500e6, infoHash: 'b1'.repeat(20) }
const pick = (/** @type {any[]} */ rows, ledger = {}) => pickAcceptableRelease(rows.map(r => ({ ...r })), target, settings, { sizeOrdersOnly: true, ...ledger })
assert.equal((await pick([tv, own])).item.infoHash, tv.infoHash, 'without the flag the resolution ladder takes the TV episode (v77)')
const split = await pick([tv, own], { pastCountLast: true })
assert.equal(split.item.infoHash, own.infoHash, 'with it the extra\'s own release is picked first')
// Nothing is refused: with every other row gone, the past-count rows are picked from alone, and both passes' skips are kept.
const wrong = { title: '[Own] Other Saga (480p)', seeders: 7, trusted: false, size: 1500e6, infoHash: 'c1'.repeat(20) }
const back = await pick([tv, wrong], { pastCountLast: true })
assert.equal(back.item.infoHash, tv.infoHash)
assert.ok(back.skips.some(skip => skip.title === wrong.title), 'the first pass\'s refusal is reported')
assert.equal((await pick([tv, tv2], { pastCountLast: true })).item.infoHash, tv.infoHash, 'a pool of past-count rows only: the comparator\'s order')

// --- The walk: the cascade's pick is attempted first as before; every re-pick takes the extra's own release before the next TV episode.
{
  const order = []
  const run = async (ledger) => {
    order.length = 0
    const items = [tv, tv2, own].map(r => ({ ...r }))
    const initialResult = await pickAcceptableRelease(items.map(r => ({ ...r })), target, settings, { sizeOrdersOnly: true })
    return selectVerifiedRelease({ items, target, settings, initialResult, ledger: { sizeOrdersOnly: true, ...ledger },
      inspectCandidate: async (/** @type {any} */ item) => { order.push(item.title); return { fetchReason: 'no_seeders', verification: { verdict: 'unavailable' } } } })
  }
  await run({})
  assert.deepEqual(order.slice(0, 2), [tv.title, tv2.title], 'v77: the TV episodes first')
  await run({ walkPastCountLast: true })
  assert.deepEqual(order.slice(0, 2), [tv.title, own.title], 'v81: the first pick, then the extra\'s own release')
}

// --- Wiring: the app's walk and the benchmark's carry the flag once; the report replays it under v81 only, on re-picks only.
{
  const read = (/** @type {string} */ file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
  assert.equal(read('common/modules/seasonal/grab/client.js').match(/walkPastCountLast: true/g)?.length, 1)
  const audit = read('.local/scripts/library-search-audit.mjs')
  assert.equal(audit.match(/walkPastCountLast: true/g)?.length, 1)
  assert.ok(audit.includes("const STRICT_AUTOGRAB_PROFILE_VERSION = 'all_content_verified_selection_v98'"))
  const report = read('scripts/seasonal-benchmark-report.mjs')
  const profiles = [...report.matchAll(/^ {2}(all_content_verified_selection_v\d+): \{([^}]*)\}/gms)]
  assert.deepEqual(profiles.filter(([, , body]) => body.includes('pastCountLast: true')).map(([, name]) => name), ['all_content_verified_selection_v81', 'all_content_verified_selection_v85', 'all_content_verified_selection_v86', 'all_content_verified_selection_v87', 'all_content_verified_selection_v89', 'all_content_verified_selection_v90', 'all_content_verified_selection_v91', 'all_content_verified_selection_v93', 'all_content_verified_selection_v94', 'all_content_verified_selection_v95', 'all_content_verified_selection_v96', 'all_content_verified_selection_v97', 'all_content_verified_selection_v98', 'all_content_verified_selection_v92'])
  assert.ok(report.includes('const pastCount = narrowed && profile?.pastCountLast === true ? { pastCountLast: true } : {}'))
}
console.log('past-count-last selftest: ok')
