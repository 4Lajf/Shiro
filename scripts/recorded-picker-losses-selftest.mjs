// Two live losses of the 360-show A/B arm (abtest-2026-10-10/seeders-2d5aa3a6), replayed from
// the rows the probes recorded (scripts/recorded-picker-losses.fixture.json: the targets cut to
// the fields the matcher reads, the rows as the candidate pool stored them, the tracker receipt
// as taken). No network: fetch is refused, so the relations rules are absent and the matcher
// runs on the target alone.
//
//  D1  Kuroko no Basket: Oshaberi Demo Shimasen ka (101816, SPECIAL, 1 ep): a season pack the
//      matcher accepts for the special ended the nyaa ladder before the all-categories query
//      that finds `[Saizen] … Would You Like To Chat OVA` (master-9997d9ea's pool).
//  D2  Meine Liebe Wieder (771): a Japanese title (kana beside the Han) was labelled Chinese.
//  D3  Meine Liebe Wieder (771): the only English row was measured dead by its tracker, and
//      the picker returned no_seeders over a seeded fallback-language row.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { hasAcceptableRelease, pickAcceptableRelease, unprovenPackForSingleTarget } from '../common/modules/seasonal/grab/pick.js'
import { tagForeignReleases } from '../common/modules/seasonal/grab/candidatePool.js'
import { fetchSeederScrape } from '../common/modules/seasonal/grab/seederScrape.js'
import { detectReleaseLanguage, releaseLanguageLabel, statedReleaseLanguage } from '../common/modules/anime/releaseLanguage.js'
import { DEFAULT_SEASONAL } from '../common/modules/seasonal/defaults.js'

globalThis.fetch = async () => { throw new Error('recorded_picker_losses_offline') }

const FIX = JSON.parse(readFileSync(new URL('./recorded-picker-losses.fixture.json', import.meta.url), 'utf8'))
const clone = value => JSON.parse(JSON.stringify(value))
// The strict profile's settings (`canonicalStrictAutograbPolicy`), and the ladder's probe settings over them.
const settings = { ...DEFAULT_SEASONAL, enabled: true, autoGrab: true, allowUntrustedDownloads: false, allowRemake: true,
  autoGrabSize: 'standard', groupPriority: 'equivalent', usenet: { ...DEFAULT_SEASONAL.usenet, enabled: false, preferDelivery: 'auto' } }
const ladderProbe = { ...settings, allowUntrustedDownloads: true }
// The v13 profile's picker ledger, with the recorded receipt answering the confirmation scrape.
const v13 = (scrapeSeeders) => ({ isSeenHash: () => false, isClaimed: () => false, oversizeFallback: true, confirmListingZeros: true,
  sizeBandUnits: 'binary', packSizeBySelectedFiles: true, ...(scrapeSeeders ? { scrapeSeeders } : {}) })

// ---------------------------------------------------------------------------------------------
// D1: a pack that only might hold a one-episode target does not end discovery.
{
  const { target, erai, saizen } = FIX.kuroko
  assert.equal(target.format, 'SPECIAL')
  assert.equal(target.latestAired, 1)

  // The matcher accepts the season pack for the special, and the picker keeps it: the walk still
  // gets to open it (it did, and found no file of the special in it).
  const picked = await pickAcceptableRelease([clone(erai)], clone(target), settings, v13())
  assert.equal(picked.ok, true, 'the season pack is still a candidate for the walk')
  assert.equal(picked.item.infoHash, erai.infoHash)

  // But it no longer stops the ladder: this is the row that ended discovery on the live run.
  assert.equal(await hasAcceptableRelease([clone(erai)], clone(target), ladderProbe, {}), false,
    'a pack that only might hold the special must not end discovery')
  // The single the later queries find does stop it.
  assert.equal(await hasAcceptableRelease([clone(erai), clone(saizen)], clone(target), ladderProbe, {}), true,
    'the OVA itself ends discovery')

  // File proof turns the pack back into a find: a provider hint naming a video file, or a walk
  // that already verified its manifest.
  assert.equal(await hasAcceptableRelease([{ ...clone(erai), fileIdx: 3, fileIdxPath: 'Kuroko/Kuroko no Basket - OVA 02.mkv' }],
    clone(target), ladderProbe, {}), true, 'a file hint is proof')
  assert.equal(await hasAcceptableRelease([clone(erai)], clone(target), ladderProbe, { selectedFilesVerified: [erai.infoHash] }),
    true, 'a verified manifest is proof')
  assert.equal(await hasAcceptableRelease([{ ...clone(erai), fileIdxPath: 'Kuroko/readme.txt' }], clone(target), ladderProbe, {}),
    false, 'a hint naming no video file proves nothing')

  // The rule itself, on ranked candidates.
  const row = (title, extra = {}) => ({ item: { title, infoHash: 'ab'.repeat(20) }, title, kind: 'torrent', episodesCovered: 1,
    releaseEpisode: null, releaseEpisodeLabel: '', ...extra })
  const special = { ...target }
  assert.equal(unprovenPackForSingleTarget(row(erai.title), special), true)
  assert.equal(unprovenPackForSingleTarget(row('[a-S] Eureka Seven COMPLETE (01-50 + Movie) (1080p)'), special), true)
  assert.equal(unprovenPackForSingleTarget(row('[Grp] Show S01-S03 [BD 1080p]'), special), true, 'a season range is a pack')
  assert.equal(unprovenPackForSingleTarget(row('[Grp] Show [BD 1080p] + OVAs'), special), true)
  // Most OVA and film releases carry no episode number at all; with no pack statement they are
  // the release, and must still end discovery (both were the live run's delivered picks).
  assert.equal(unprovenPackForSingleTarget(row('[WOWmd] Soukihei M.D. Geist (LD)'), special), false)
  assert.equal(unprovenPackForSingleTarget(row('[ToonsHub] Cocoon: Aru Natsu no Shoujo-tachi Yori (2025) 1080p AMZN WEB-DL AAC2.0 H.264 (English-Sub) [Fansub]'), special), false)
  // Anime Tosho's batch flag marks a multi-file torrent, not several episodes.
  assert.equal(unprovenPackForSingleTarget(row('Gyo.Tokyo.Fish.Attack.2012.1080p.BD.x264-PFa', { item: { title: 'Gyo.Tokyo.Fish.Attack.2012.1080p.BD.x264-PFa', isBatch: true } }), special), false)
  // A release named as a video file is a single-file torrent.
  assert.equal(unprovenPackForSingleTarget(row('[Grp] Show - 01 ~ 02 [720p].mkv'), special), false)
  // Multi-episode targets keep their own rule (`requireSingle`); this one does not apply.
  assert.equal(unprovenPackForSingleTarget(row(erai.title), { ...special, episodes: 25, latestAired: 25 }), false)
  // A row the picker does not read as a pack is never one here.
  assert.equal(unprovenPackForSingleTarget(row(erai.title, { sizeIsPerFile: true }), special), false)
}

// ---------------------------------------------------------------------------------------------
// D2: kana beside the Han is Japanese; Han alone, or a Chinese subtitle claim, is Chinese.
{
  const izu = FIX.meine.pool[0].title
  assert.equal(detectReleaseLanguage(izu), 'ja', 'the recorded izu title is Japanese, not Chinese')
  assert.equal(releaseLanguageLabel(izu), 'Japanese')
  const [tagged] = tagForeignReleases([{ title: izu }])
  assert.equal(tagged.fallbackLanguage, true, 'a Japanese-titled row still waits for the fallback pass')
  assert.equal(tagged.languageLabel, 'Japanese')

  // Han alone is still Chinese.
  assert.equal(detectReleaseLanguage('[LoliHouse] 葬送的芙莉莲 / Sousou no Frieren - 01 [WebRip 1080p]'), 'zh')
  assert.equal(detectReleaseLanguage('Fullmetal Alchemist (鋼の錬金術師) (2003)'), 'ja')
  // Simplified and traditional Chinese releases that carry the show's Japanese title keep their
  // label on the subtitle claim, which is read before the script.
  assert.equal(detectReleaseLanguage('【MMSUB】★7月新番★[妖怪人间贝姆 / 妖怪人間ベム / BEM][12][WebRip 1080p HEVC-10bit AAC][简繁外挂字幕]'), 'zh')
  assert.equal(detectReleaseLanguage('[LoliHouse] 你的名字。/ Kimi no Na wa./君の名は。/Your Name. [BDRip 1920x1080 HEVC-10bit FLAC][中日英字幕内挂]'), 'zh')
  assert.equal(detectReleaseLanguage('【喵萌奶茶屋】★10月新番★[葬送的芙莉莲 / Sousou no Frieren][01][1080p][简日双语]'), 'zh')
  assert.equal(detectReleaseLanguage('[桜都字幕组] 魔法少女まどか☆マギカ [1080p]'), 'zh', 'a 字幕组 is a Chinese group')
  assert.equal(detectReleaseLanguage('[ANi] 葬送的芙莉蓮 - 01 [1080P][Baha][WEB-DL][AAC AVC][CHT]'), 'zh')
  // A Chinese group with a Japanese name does not make its Chinese title Japanese: the leading
  // bracket names the group, and the katakana middle dot is shared by both scripts.
  assert.equal(detectReleaseLanguage('[神楽坂 まひろ] 真・進化果實～不知不覺踏上勝利的人生～ / Shin Shinka no Mi - 12 (CR 1920x1080 AVC AAC MKV)'), 'zh')
  // Unchanged: kana with no Han, an English marker, and tags ahead of the script.
  assert.equal(detectReleaseLanguage('[Grp] ぼっち・ざ・ろっく! - 01'), null)
  assert.equal(detectReleaseLanguage('[Suki Desu] Kanojo to Kanojo no Neko 彼女と彼女の猫 Their standing points [Eng Sub]'), null)
  // JPN names the audio track, not the subtitles (owner C4): the CHS subtitle tag decides.
  assert.equal(detectReleaseLanguage('[Grp] Show - 01 [CHS/JPN]'), 'zh')
  assert.equal(detectReleaseLanguage('Show - 01 [Raw] / 催眠☆学園'), 'raw')
  assert.equal(detectReleaseLanguage('[Grp] Show 01 Россия'), 'ru')
  // The `1_2` reading ignores bare script either way.
  assert.equal(statedReleaseLanguage(izu, { category: '1_2' }), null)
}

// ---------------------------------------------------------------------------------------------
// D3: an English pass whose every row a tracker measured dead falls through to the fallback pass.
{
  const { target, pool, receipt } = FIX.meine
  const tagged = () => tagForeignReleases(clone(pool))
  const english = pool.find(row => !/izu/.test(row.title))
  assert.equal(english.seeders, 0, 'the recorded English row is a listing zero')

  // The recorded receipt: the tracker counted 0 complete for it.
  const scrapes = []
  const recorded = async (hashes, opts) => { scrapes.push({ hashes, source: opts?.source }); return clone(receipt) }
  const result = await pickAcceptableRelease(tagged(), clone(target), settings, v13(recorded))
  assert.equal(result.ok, true, 'a seeded fallback-language row beats a tracker-dead English one')
  assert.equal(result.item.infoHash, pool[0].infoHash)
  assert.equal(result.item.host, 'nyaa')
  assert.equal(result.item.fallbackLanguage, true)
  assert.equal(result.item.languageLabel, 'Japanese')
  assert.deepEqual(scrapes, [{ hashes: [english.infoHash], source: 'nyaa' }], 'one confirmation scrape, for the English row only')
  assert.equal(result.pick.seederScrapes.length, 1, 'the receipt that proved it dead travels with the pick')
  const dead = result.skips.filter(skip => skip.reason === 'no_seeders')
  assert.deepEqual(dead.map(skip => skip.hash), [english.infoHash], 'the dead English row is reported')

  // A tracker that does not answer leaves the listing zero standing, which proves nothing: the
  // pick ends as it did before.
  const silent = async (hashes, opts) => fetchSeederScrape(hashes, { fetchImpl: async () => { throw new Error('offline') }, source: opts?.source })
  const unconfirmed = await pickAcceptableRelease(tagged(), clone(target), settings, v13(silent))
  assert.equal(unconfirmed.ok, false)
  assert.equal(unconfirmed.reason, 'no_seeders')
  assert.equal(unconfirmed.pick.deadOnly, 1)

  // Without the confirmation scrape (the Wave E preflight, older profiles) nothing is measured.
  const unmeasured = await pickAcceptableRelease(tagged(), clone(target), settings, { ...v13(recorded), confirmListingZeros: false })
  assert.equal(unmeasured.ok, false)
  assert.equal(unmeasured.reason, 'no_seeders')

  // A live English row still wins outright: the fallback pass never runs.
  const liveEnglish = tagged().map(row => row.infoHash === english.infoHash ? { ...row, seeders: 4 } : row)
  const englishWins = await pickAcceptableRelease(liveEnglish, clone(target), settings, v13(recorded))
  assert.equal(englishWins.ok, true)
  assert.equal(englishWins.item.infoHash, english.infoHash)
  assert.equal(!!englishWins.item.fallbackLanguage, false)

  // A dead English row and fallback rows that are dead too: still no_seeders, both counted.
  const allDead = tagged().map(row => row.kind === 'torrent' ? { ...row, seeders: 0 } : row).filter(row => row.kind === 'torrent')
  const deadReceipts = [clone(receipt)]
  const bothDead = await pickAcceptableRelease(allDead, clone(target), settings, v13(async (hashes, opts) => {
    const next = deadReceipts.shift()
    return next || fetchSeederScrape(hashes, { fetchImpl: async () => { throw new Error('offline') }, source: opts?.source })
  }))
  assert.equal(bothDead.ok, false)
  assert.equal(bothDead.reason, 'no_seeders')
  assert.equal(bothDead.pick.deadOnly, 2)
}

console.log('recorded picker losses selftest: ok')
