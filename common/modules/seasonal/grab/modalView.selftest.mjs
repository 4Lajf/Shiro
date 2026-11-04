// The search modal's rules from the owner spec audit (fe110004, 2026-10-30): C1 ladder order,
// "modal no-name first", B4 / C7 resolution, B8 revisions, C3 hashless rows, C5 unconfirmed
// copies, C8 dual audio, C9 pack size, C10 section chips, C12 release page, B5 scrapeable rows.
// Each block names the audit row it holds.
import assert from 'node:assert/strict'
import { arrangeLadder, crownBestRelease } from './variety.js'
import { groupStandingRank, compareGroupStanding, isKnownGroup, isNoNameGroup, GUARANTEED_RIPPERS, RIPPER_ALTERNATES } from './knownGroup.js'
import { compareModalCandidates } from './modalCompare.js'
import { compareReleaseCandidates } from './rankCandidates.js'
import { enrichResultScores, sortEngineFromSettings, formatScoreBreakdown } from './sortEngine.js'
import { isDualAudioRelease, isSurroundAudioRelease, detectSourceClass } from './releaseQuality.js'
import {
  relaxResolution, modalResolution, hideSupersededRevisions, splitUnconfirmedCopies, releaseCopyKey,
  packEpisodeSize, releasePageUrl, ladderSectionLabel, sameRelease, displayCardType, isAutoplayRow, scrapeableHash, MIN_ROWS_AT_RESOLUTION,
  splitUsenetRows, modalDeliveryRoute, meritRankContext, leadRecommended, releaseHostLabel
} from './modalView.js'
import { detectReleaseLanguage } from '../../anime/releaseLanguage.js'

const MIB = 1024 * 1024
const GIB = 1024 * MIB
let passed = 0
const ok = (name, fn) => { fn(); passed++; console.log(`  ok  ${name}`) }

/** A modal row the way `judgeModalResults` hands it over, scored as `asCandidate` scores it. */
const row = (group, title, size, extra = {}) => {
  const r = {
    title: `[${group}] ${title}`,
    parseObject: { release_group: group, file_name: `[${group}] ${title}`, episode_number: '4', video_resolution: /1080p/.test(title) ? '1080' : /720p/.test(title) ? '720' : undefined, ...(extra.parseObject || {}) },
    size,
    seeders: 50,
    hash: (extra.hash ?? group.toLowerCase().replace(/[^a-z]/g, '').padEnd(40, '0')).slice(0, 40),
    kind: 'torrent',
    ...extra
  }
  if (extra.parseObject) r.parseObject = { ...r.parseObject, ...extra.parseObject }
  return r
}
const engine = sortEngineFromSettings({})
const rankOpts = { trustedFirst: true, sortEngine: engine, settings: { resolution: '1080' } }
const scored = (r) => enrichResultScores(r, { preferredResolution: '1080', preferredCodecs: engine.preferredCodecs, seadex: !!r.seadex })

console.log('modal no-name first (A4 / audit "modal no-name first")')
ok('a no-name 280 MiB release never outranks Erai-raws and SubsPlease', () => {
  const noName = scored(row('No Group', 'Show - 04 [1080p]', 280 * MIB))
  const erai = scored(row('Erai-raws', 'Show - 04 [1080p]', 1.4 * GIB))
  const sp = scored(row('SubsPlease', 'Show - 04 (1080p)', 1.4 * GIB))
  // Non-vacuous: on score alone the size points carry the no-name row to the top.
  const scoreOnly = [erai, sp, noName].sort((a, b) => compareReleaseCandidates(a, b, rankOpts))
  assert.equal(scoreOnly[0], noName, 'precondition: the score alone puts the small no-name row first')
  const modal = [noName, erai, sp].sort((a, b) => compareModalCandidates(a, b, rankOpts))
  assert.notEqual(modal[0], noName)
  assert.equal(modal[2], noName, modal.map((r) => r.parseObject.release_group).join(','))
})
ok('the standing: known > named > no name, and SeaDex / last played still lead it', () => {
  assert.equal(groupStandingRank(row('Erai-raws', 'x', 1)), 2)
  assert.equal(groupStandingRank(row('Commie', 'x', 1)), 2, 'a fansub keeps the known standing')
  assert.equal(isKnownGroup('Commie'), false, 'but is not a known group: fansubs are their own category (owner 2026-11-03)')
  assert.equal(groupStandingRank(row('VARYG', 'x', 1)), 2, 'owner list')
  assert.equal(groupStandingRank(row('Quillrip', 'x', 1)), 1, 'a named group on no list')
  for (const g of ['No Group', 'Anonymous', 'unknown', '']) assert.equal(groupStandingRank(row(g, 'x', 1)), 0, g)
  assert.ok(isNoNameGroup('Anonymous') && !isKnownGroup('Anonymous'), 'an anonymous upload is never known, list or not')
  assert.ok(compareGroupStanding(row('Quillrip', 'x', 1), row('No Group', 'x', 1)) < 0)
  // A curated no-name row keeps SeaDex's place: the standing sits *below* the prelude.
  const curated = scored(row('No Group', 'Show - 04 [1080p]', 280 * MIB, { seadex: true }))
  const erai = scored(row('Erai-raws', 'Show - 04 [1080p]', 1.4 * GIB))
  assert.ok(compareModalCandidates(curated, erai, rankOpts) < 0)
  // So does the group the user last played.
  const small = scored(row('VARYG', 'Show - 04 [1080p]', 300 * MIB))
  assert.ok(compareModalCandidates(small, erai, { ...rankOpts, lastPlayedGroup: 'VARYG' }) < 0)
  // Within one standing the score still decides, size included.
  const tiny = scored(row('SubsPlease', 'Show - 04 (1080p) [small]', 300 * MIB))
  const big = scored(row('Erai-raws', 'Show - 04 [1080p]', 1.4 * GIB))
  assert.equal(compareModalCandidates(tiny, big, rankOpts), compareReleaseCandidates(tiny, big, rankOpts))
})
ok('the ladder and the standing share one ripper list', () => {
  assert.deepEqual([...GUARANTEED_RIPPERS], ['erairaws'])
  assert.deepEqual(RIPPER_ALTERNATES.map((a) => [...a]), [['subsplease', 'horriblesubs'], ['asw', 'ember']])
  for (const g of ['SubsPlease', 'HorribleSubs', 'ASW', 'EMBER']) assert.ok(isKnownGroup(g), g)
})

console.log('ladder (C1)')
const lad = (group, title, size, extra = {}) => ({ title: `[${group}] ${title}`, parseObject: { release_group: group }, size, ...extra })
ok('section 1 is the release last selected, else the learned group; never a pin', () => {
  const pool = [lad('Alpha', 'Show - 04 [1080p]', GIB), lad('Erai-raws', 'Show - 04 [1080p]', GIB), lad('Beta', 'Show - 04 [1080p]', GIB, { hash: 'b'.repeat(40) })]
  const last = { hash: 'b'.repeat(40) }
  const out = arrangeLadder(pool, { topN: 3, recent: (r) => sameRelease(r, last), lastGroup: 'Erai-raws' })
  assert.equal(out[0].parseObject.release_group, 'Beta')
  assert.equal(out[0].ladderSection, 'recent')
  // No exact release: the learned group fills it.
  const byGroup = arrangeLadder(pool, { topN: 3, lastGroup: 'Erai-raws' })
  assert.equal(byGroup[0].parseObject.release_group, 'Erai-raws')
  assert.equal(byGroup[0].ladderSection, 'recent')
  // The modal passes the learned group only, so a pinned group with nothing learned leaves
  // section 1 empty: nothing is badged "recent".
  const pinnedOnly = arrangeLadder(pool, { topN: 3, lastGroup: '' })
  assert.ok(!pinnedOnly.some((r) => r.ladderSection === 'recent'))
})
ok('section 4 pins two disc rows of different category even with no remux', () => {
  const pool = [
    lad('WebA', 'Show - 04 [WEB 1080p]', 1.4 * GIB),
    lad('Enc1', 'Show - 04 [BD 1080p x264]', 3 * GIB),
    lad('Enc2', 'Show - 04 [BD 1080p x264]', 3.2 * GIB),
    lad('Enc3', 'Show - 04 [BD 1080p HEVC]', 400 * MIB),
    lad('WebB', 'Show - 04 [WEB 720p]', 700 * MIB)
  ]
  const disc = arrangeLadder(pool, { topN: 10 }).filter((r) => r.ladderSection === 'disc').map((r) => r.parseObject.release_group)
  assert.deepEqual(disc, ['Enc1', 'Enc3'], 'best encode, then the best of another category (codec / size)')
  // With a remux, the pair is remux + encode.
  const withRemux = arrangeLadder([...pool, lad('DiscCrewX', 'Show - 04 [BD Remux 1080p AVC]', 20 * GIB)], { topN: 10 })
    .filter((r) => r.ladderSection === 'disc').map((r) => detectSourceClass(r.title))
  assert.deepEqual(withRemux, ['remux', 'bd'])
})
ok('section 6 is plain comparator order', () => {
  // A ranked tail of unnamed web rows of mixed size bands: the old profile fill would pull
  // the 280 MiB row forward as "a new kind". Plain order leaves every row where it ranked.
  const pool = [
    lad('G1', 'Show - 04 [WEB 1080p]', 1.4 * GIB),
    lad('G2', 'Show - 04 [WEB 1080p]', 1.3 * GIB),
    lad('G3', 'Show - 04 [WEB 1080p]', 1.2 * GIB),
    lad('No Group', 'Show - 04 [WEB 1080p]', 280 * MIB),
    lad('G4', 'Show - 04 [WEBRip 1080p AV1]', 600 * MIB)
  ]
  const out = arrangeLadder(pool, { topN: 20 })
  assert.deepEqual(out.map((r) => r.parseObject.release_group), pool.map((r) => r.parseObject.release_group))
  assert.ok(out.every((r) => r.ladderSection === null))
})
ok('the Best Release badge sits on the crowned row in its ladder place (C1, C3)', () => {
  const curated = { title: 'S', hash: 's'.repeat(40), link: 'magnet:s', seadex: true, type: 'best' }
  const a = { title: 'A', hash: '', link: 'magnet:a', type: 'alt' }
  const b = { title: 'B', hash: '', link: 'magnet:b', type: 'alt' }
  const rows = [curated, a, b]
  crownBestRelease(rows)
  // The crowned row wears it in place; a curated row never does (its own Curated badge).
  assert.deepEqual(rows.map((r) => displayCardType(r)), ['default', 'best', 'default'])
  // The autoplay countdown follows the autoplay pick, which may be the curated row.
  assert.deepEqual(rows.map((r) => isAutoplayRow(r, curated)), [true, false, false])
  assert.deepEqual(rows.map((r) => isAutoplayRow(r, null)), [false, false, false])
  // Two hashless rows are not the same release: the old `best.hash !== result.hash` test hid
  // every hashless row behind a hashless best.
  assert.equal(sameRelease(a, b), false)
  assert.equal(sameRelease(a, { ...a }), true)
})

console.log('resolution (B4, C7)')
ok('the modal applies AutoGrab\'s resolution unless overridden in the modal', () => {
  assert.equal(modalResolution({ seasonal: { resolution: '1080' }, rssQuality: '720' }), '1080', 'never rssQuality')
  assert.equal(modalResolution({ seasonal: { resolution: '1080' } }, '720'), '720')
  assert.equal(modalResolution({ seasonal: { resolution: '1080' } }, ''), '', 'Any')
})
ok('too few at the chosen resolution shows every resolution', () => {
  const r = (res, i) => ({ title: `[G${i}] Show - 04 [${res}p]`, parseObject: { video_resolution: res } })
  const thin = [r('720', 1), r('720', 2), r('1080', 3), r('480', 4)]
  const relaxed = relaxResolution(thin, '1080')
  assert.equal(relaxed.relaxed, true)
  assert.equal(relaxed.rows.length, 4)
  assert.equal(relaxed.matched, 1)
  const full = [r('1080', 1), r('1080', 2), r('1080', 3), r('720', 4)]
  const kept = relaxResolution(full, '1080')
  assert.equal(kept.relaxed, false)
  assert.equal(kept.rows.length, MIN_ROWS_AT_RESOLUTION)
  // The count the caller decides on (alive torrents only) holds it shut or open.
  assert.equal(relaxResolution(full, '1080', { count: () => 0 }).relaxed, true)
  assert.equal(relaxResolution(thin, '').relaxed, false, 'Any never relaxes')
  // A blank list is the failure this closes: nothing at 1080, everything shown.
  assert.equal(relaxResolution([r('720', 1)], '1080').rows.length, 1)
})

console.log('revisions (B8)')
ok('a v1 is hidden when its own v2 is alive, kept when the v2 is dead', () => {
  const r = (title, seeders, extra = {}) => ({ title, seeders, parseObject: { release_group: 'Grp', episode_number: '4', video_resolution: '1080' }, ...extra })
  const v1 = r('[Grp] Show - 04 [1080p]', 30)
  const v2 = r('[Grp] Show - 04v2 [1080p]', 10)
  const alive = (x) => x.seeders > 0
  assert.deepEqual(hideSupersededRevisions([v1, v2], alive).hidden, [v1])
  const deadV2 = { ...v2, seeders: 0 }
  assert.deepEqual(hideSupersededRevisions([v1, deadV2], alive).hidden, [], 'the only live copy stays')
  // Not a revision of it: another resolution, another group, a pack.
  const v1at720 = r('[Grp] Show - 04 [720p]', 30, { parseObject: { release_group: 'Grp', episode_number: '4', video_resolution: '720' } })
  const pack = r('[Grp] Show - 01-12 [1080p]', 30, { parseObject: { release_group: 'Grp', episode_number: ['1', '12'], video_resolution: '1080' } })
  const other = r('[Other] Show - 04 [1080p]', 30, { parseObject: { release_group: 'Other', episode_number: '4', video_resolution: '1080' } })
  assert.deepEqual(hideSupersededRevisions([v1at720, pack, other, v2], alive).hidden, [])
})

console.log('unconfirmed seeders (C5)')
ok('copies with no seeder count fold; a lone unmeasured release stays', () => {
  const measured = { title: '[SubsPlease] Show - 04 (1080p) [ABCD1234].mkv', hash: 'a'.repeat(40), seeders: 40 }
  const copy = { title: '[SubsPlease] Show - 04 (1080p)', hash: 'b'.repeat(40), seeders: null }
  const lone = { title: '[MTBB] Show - 04 (BD 1080p)', hash: 'c'.repeat(40), seeders: null }
  const loneCopy = { title: '[MTBB] Show - 04 (BD 1080p).mkv', hash: 'd'.repeat(40), seeders: null }
  assert.equal(releaseCopyKey(measured), releaseCopyKey(copy))
  const out = splitUnconfirmedCopies([measured, copy, lone, loneCopy])
  assert.deepEqual(out.rows, [measured, lone])
  assert.deepEqual(out.unconfirmed, [copy, loneCopy])
  // A measured count is never folded, and an NZB has no seeders to confirm.
  const nzb = { title: copy.title, kind: 'nzb', seeders: null }
  assert.deepEqual(splitUnconfirmedCopies([measured, nzb]).unconfirmed, [])
})

console.log('foreign fold (C4)')
ok('JP / JPN / JAP name the audio, not the subtitles', () => {
  for (const t of ['[Grp] Show - 04 [1080p][JPN]', '[Grp] Show - 04 (JAP) [720p]', '[Grp] Show - 04 [JP BD]']) {
    assert.equal(detectReleaseLanguage(t), null, t)
  }
  assert.equal(detectReleaseLanguage('[Grp] Show - 04 [NoSub]'), 'ja', 'no subtitles is evidence')
  assert.equal(detectReleaseLanguage('[Grp] Show - 04 [RAW]'), 'raw')
  assert.equal(detectReleaseLanguage('[Diogo4D-PT-Fansub] Show - 04'), 'pt', 'group language codes still fold')
  assert.equal(detectReleaseLanguage('[Grp] Show - 04 [ITA/JAP]'), 'it', 'the subtitle tag beside it still folds')
  // From the affected-ids replay of bacc5a12 (Nama LO Re, AniList 21758): a lower-case track list
  // names Russian beside the Japanese audio, and must still fold.
  assert.equal(detectReleaseLanguage('なま LO Re: なまけもの THE ANIMATION / Nama Lo Re: Nama Kemono The Animation (1of1) [cen] [2016, DVDRip] [jap rus]'), 'ru')
  assert.equal(detectReleaseLanguage('[Grp] Show - 04 [JPN+GER]'), 'de')
  // …while JPN beside a multi-language or English list does not (the same replay's gains).
  assert.equal(detectReleaseLanguage('Oni Chichi(complete) [cen][2009-2017,DVDRip][jap/multi]'), null)
  assert.equal(detectReleaseLanguage('[df68] One Piece Movie 5 - The Cursed Holy Sword [BD][1080p][x264][JPN][SUB]'), null)
})

console.log('dual audio (C8)')
ok('dual audio is a small score bonus', () => {
  assert.ok(isDualAudioRelease('[Grp] Show - 04 (Dual Audio) [1080p]'))
  assert.ok(isDualAudioRelease('[Grp] Show S01 [BD 1080p][Multi-Audio]'))
  assert.ok(isDualAudioRelease('[Grp] Show - 04 [Dual]'))
  assert.ok(!isDualAudioRelease('[Grp] Synduality Noir - 04 [1080p]'))
  assert.ok(!isDualAudioRelease('[Grp] Dual Masters - 04 [1080p]'))
  const dual = scored(row('Grp', 'Show - 04 (Dual Audio) [1080p]', GIB))
  const plain = scored(row('Grp', 'Show - 04 [1080p]', GIB))
  const pts = (r, modal = true) => formatScoreBreakdown(r, { sortEngine: engine, settings: { resolution: '1080', ...(modal ? { dualAudioBonus: true } : {}) } })
  const bonus = pts(dual).total - pts(plain).total
  assert.ok(bonus >= 5 && bonus <= 10, `bonus ${bonus}`)
  assert.ok(pts(dual).rows.some((x) => x.label === 'Dual audio'))
  // Modal only: AutoGrab's settings never carry the flag, so its score and replays are unchanged.
  assert.equal(pts(dual, false).total, pts(plain, false).total)
  assert.ok(!pts(dual, false).rows.some((x) => x.label === 'Dual audio'))
})

console.log('pack size (C9)')
ok('a batch shows ~size per episode and the one episode it downloads', () => {
  const pack = { batch: true, size: 12 * GIB, episodesCovered: 12, title: '[G] Show S01 (BD 1080p)' }
  assert.deepEqual(packEpisodeSize(pack, { episode: 4 }), { perEpisode: GIB, estimate: true, onlyEpisode: 4 })
  // Torrentio measures the one file: exact, no ~.
  assert.deepEqual(packEpisodeSize({ ...pack, size: 1.1 * GIB, host: 'torrentio' }, { episode: 4 }), { perEpisode: 1.1 * GIB, estimate: false, onlyEpisode: 4 })
  // No stated range ("Season 1 + OVAs"): divided by the show's episode count, still ~.
  assert.deepEqual(packEpisodeSize({ ...pack, episodesCovered: 1, size: 28 * GIB }, { episode: 1, mediaEpisodes: 28 }), { perEpisode: GIB, estimate: true, onlyEpisode: 1 })
  // Nothing to divide by at all: it says only which episode it downloads.
  assert.equal(packEpisodeSize({ ...pack, episodesCovered: 1 }, { episode: 4 }).perEpisode, 0)
  assert.equal(packEpisodeSize({ ...pack, batch: false }, { episode: 4 }), null, 'a single episode needs no line')
  assert.equal(packEpisodeSize(pack, { episode: 1, format: 'MOVIE' }), null)
  // Episode 0 is an episode.
  assert.equal(packEpisodeSize(pack, { episode: 0 }).onlyEpisode, 0)
})

console.log('cards (C10, C12, B5)')
ok('section chips, release page, scrapeable rows', () => {
  assert.equal(ladderSectionLabel('recent'), 'Recent')
  assert.equal(ladderSectionLabel('ripper'), '', 'the simulcast section carries no chip')
  assert.equal(ladderSectionLabel('fansub'), 'Fansub')
  assert.equal(ladderSectionLabel(null), '')
  assert.equal(releasePageUrl({ toshoUrl: 'https://animetosho.org/view/x', guid: 'https://nyaa.si/view/1' }), 'https://animetosho.org/view/x')
  assert.equal(releasePageUrl({ guid: 'https://nyaa.si/view/1' }), 'https://nyaa.si/view/1')
  assert.equal(releasePageUrl({ guid: 'abc123', link: 'magnet:?xt=1' }), '', 'a magnet is not a page')
  assert.equal(scrapeableHash({ hash: 'A'.repeat(40) }), 'a'.repeat(40))
  assert.equal(scrapeableHash({ hash: 'A'.repeat(40), kind: 'nzb' }), '')
  assert.equal(scrapeableHash({ hash: 'MFRGGZDFMZTWQ2LKNNWG23TPOBYXE43UOV3HO6DZ' }), '', 'base32 is not scrapeable')
})

console.log('private-tracker copies (F5)')
{
  const { privatelyAvailableNote, privatelyAvailableFor, PRIVATELY_AVAILABLE_VERSION } = await import('./privateAvailability.js')
  const rec = (hash, episodes, host = 'bakabt.me') => ({ version: PRIVATELY_AVAILABLE_VERSION, name: `[Grp] Show - ${episodes.join(',')}`, infoHash: hash.repeat(40).slice(0, 40), totalBytes: 1, episodes, episodeEvidence: 'listing', selectedFiles: [], trackerHosts: [host], source: 'animetosho', listing: null, seenAt: '2026-10-30T00:00:00.000Z' })
  assert.equal(privatelyAvailableNote([]), '')
  assert.equal(privatelyAvailableNote(undefined), '')
  assert.equal(privatelyAvailableNote([rec('a', [4])]), 'Also on bakabt.me (private)')
  const events = [
    { anilistId: 7, episode: 4, status: 'ready', privatelyAvailable: [rec('a', [4]), rec('b', [5])] },
    { anilistId: 7, episode: 5, status: 'failed', privatelyAvailable: [rec('c', [5])] },
    { anilistId: 8, episode: 4, status: 'ready', privatelyAvailable: [rec('d', [4])] }
  ]
  // Shown for a grab that delivered too, not only for `private_tracker_only`.
  assert.deepEqual(privatelyAvailableFor(events, 7, 4).map((r) => r.infoHash[0]), ['a'])
  assert.deepEqual(privatelyAvailableFor(events, 7, 5).map((r) => r.infoHash[0]).sort(), ['c'])
  assert.deepEqual(privatelyAvailableFor(events, 9, 4), [])
  // A record never carries an announce URL: only the host survives sanitizing.
  const leaky = { ...rec('e', [4]), trackerHosts: ['https://tracker.bakabt.me/announce?passkey=x'] }
  assert.ok(!JSON.stringify(privatelyAvailableFor([{ anilistId: 7, episode: 4, privatelyAvailable: [leaky] }], 7, 4)).includes('passkey'))
  passed++
  console.log('  ok  private copies per episode, note text, nothing leaks')
}

console.log('re-audit follow-ups 2026-10-31 (A2, A4, B5, C4)')
{
  const { compareModalCandidates: cmp, weakSwarmRank } = await import('./modalCompare.js')
  const { modalPackSpan } = await import('./modalView.js')
  const { sizePointsBelowHealth, DEFAULT_ADVANCED_WEIGHTS } = await import('./sortEngine.js')
  const { subtitleLanguageClaim, statedReleaseLanguage } = await import('../../anime/releaseLanguage.js')
  const modalOpts = { ...rankOpts, settings: { resolution: '1080', dualAudioBonus: true, healthOverSize: true } }
  const named = (group, size, seeders, extra = {}) => scored(row(group, 'Show - 04 [1080p]', size, { seeders, ...extra }))

  // A2: a pack stating no range is sized per episode from the show's episode count.
  const pack = { ...named('GrpPack', 17.5 * GIB, 50, { batch: true, episodesCovered: 1, title: '[GrpPack] Show (Season 1+OVAs) [1080p]' }) }
  const single = named('GrpSingle', 1.4 * GIB, 50)
  assert.equal(modalPackSpan(pack, { episodes: 28 }), 28)
  assert.equal(modalPackSpan(pack, { episodes: 28, format: 'MOVIE' }), 1)
  assert.equal(modalPackSpan({ ...pack, episodesCovered: 12 }, { episodes: 28 }), 12, 'a stated span wins')
  assert.equal(modalPackSpan(single, { episodes: 28 }), 1, 'a single episode is one')
  assert.ok(cmp(pack, single, modalOpts) > 0, 'precondition: at one episode the 17.5 GiB pack sinks on size')
  assert.ok(cmp({ ...pack, episodesCovered: modalPackSpan(pack, { episodes: 28 }) }, single, modalOpts) < 0,
    'sized at ~0.63 GiB/ep it ranks as the efficient release it is')

  // A4: health beats size inside one standing.
  const smallWeak = named('GrpA', 300 * MIB, 25)
  const bigHealthy = named('GrpB', 1.4 * GIB, 150)
  assert.ok(compareReleaseCandidates(smallWeak, bigHealthy, rankOpts) < 0, 'precondition: AutoGrab\'s score puts the smaller first')
  assert.ok(cmp(smallWeak, bigHealthy, modalOpts) > 0, 'the modal puts the healthier first')
  assert.ok(sizePointsBelowHealth(named('GrpC', 300 * MIB, 50), DEFAULT_ADVANCED_WEIGHTS) <= 3, 'size points stay below one 4-point health step')
  assert.equal(sizePointsBelowHealth(named('GrpC', 300 * MIB, 50), { ...DEFAULT_ADVANCED_WEIGHTS, sizeEfficiency: 0 }), 0, 'size off stays off')
  // Size still orders otherwise-equal releases, smaller first.
  assert.ok(cmp(named('GrpD', 400 * MIB, 50), named('GrpE', 2.5 * GIB, 50), modalOpts) < 0)

  // B5: 1-3 seeders are deprioritised when a stronger option exists.
  const three = named('GrpF', 300 * MIB, 3)
  const ten = named('GrpG', 1.4 * GIB, 10)
  assert.ok(compareReleaseCandidates(three, ten, rankOpts) < 0, 'precondition: on score the 3-seeder small row led')
  assert.ok(cmp(three, ten, modalOpts) > 0)
  assert.equal(weakSwarmRank({ seeders: 3 }), 1)
  assert.equal(weakSwarmRank({ seeders: 4 }), 0)
  assert.equal(weakSwarmRank({ seeders: null }), 0, 'unknown seeders count normally')
  assert.equal(weakSwarmRank({ seeders: 1, kind: 'nzb' }), 0)
  // All weak: the score decides as before.
  const two = named('GrpH', 300 * MIB, 2)
  assert.equal(Math.sign(cmp(two, three, modalOpts)), Math.sign(compareReleaseCandidates(two, three, modalOpts)))
  // A known group keeps its standing over a stronger no-name swarm (standing first).
  assert.ok(cmp(named('Erai-raws', 1.4 * GIB, 2), named('No Group', 300 * MIB, 200), modalOpts) < 0)

  // C4: a language code alone in a bracket is evidence (owner: "PT Is lang code for Portugeese").
  assert.equal(detectReleaseLanguage('[Grp] Show - 01 [1080p][PT]'), 'pt')
  assert.equal(detectReleaseLanguage('[Grp] Show - 01 (ES) [720p]'), 'es')
  assert.equal(detectReleaseLanguage('[Grp] Show - 01 [FR]'), 'fr')
  assert.equal(detectReleaseLanguage('[Diogo4D-PT-Fansub] Steins;Gate - 01 [1080p]'), 'pt', 'the group code still folds')
  // Not a word of a name, not English, not the audio track.
  assert.equal(detectReleaseLanguage('[Grp] Show Pt 2 - 01 [1080p]'), null)
  assert.equal(detectReleaseLanguage('[Grp] Show - 01 [EN]'), null)
  assert.equal(detectReleaseLanguage('[Grp] Show - 01 [JP]'), null)
  assert.equal(subtitleLanguageClaim('[Grp] Show - 01 [PT]'), 'pt')
  assert.equal(statedReleaseLanguage('[Grp] Show - 01 [PT]', { category: '1_2' }), 'pt', 'in 1_2 a bare code with nothing English folds')
  assert.equal(statedReleaseLanguage('[Grp] Show - 01 [EN, PT]', { category: '1_2' }), null, 'beside English it does not')
  // Track lists that name English as a code are English, whatever else they list (real titles from the
  // 91afc4db replay's pools; before, `[RU]` / `[PL]` / `PT-BR` folded them).
  for (const t of [
    '[Erai-raws] Kanojo Okarishimasu 2nd Season - 05 [1080p][Multiple Subtitle] [US][BR][MX][ES][SA][FR][DE][IT][RU]',
    '[Erai-raws] Boku no Hero Academia (ONA) - 01 [1080p][Multiple Subtitle] [US][BR][MX][ES][IT]',
    '[Erai-raws] Detective Conan - Zero no Tea Time - 01 ~ 06 [720p][Multiple Subtitle] [US][BR][MX][ES][SA][FR][DE][IT][RU][JP][PT][PL]',
    '[Crocante] Girls und Panzer Saishuushou - 03 (1080p) [x264][EN-US][ES-LA][PT-BR][FR].mkv',
    // EN inside a list of codes (the 418f4216 replay: this 18-seeder episode read French, so a 1-seeder dub led).
    '[geckyzz] Unexpectedly Naughty Fukami S01E01 | Yatara Yarashii Fukami-kun (2025) [UNCENSORED, OVEIL.WEB-DL 1280x720 AVC 8bit, AAC 2.0 DUAL-AUD (JA EN), DUAL (EN FR/VOSTFR)][EC7FD23D]',
    '[geckyzz] Show - S01E01 [OVEIL.WEB-DL 1080P AVC, AAC 2.0, DUAL (EN FR)]'
  ]) {
    assert.equal(detectReleaseLanguage(t), null, t)
    assert.equal(statedReleaseLanguage(t), null, t)
  }
  // …while a list without English still folds.
  assert.equal(detectReleaseLanguage('[GendaI] Ikkitousen Xtreme Xecutor [ES] - 01'), 'es')
  assert.equal(detectReleaseLanguage('[Pokémon Fansub] Pocket Monsters Advanced Generation 057 VOSTFR (FR)'), 'fr')
  assert.equal(detectReleaseLanguage('[Nisemono-Subs] Hiiro no Kakera - 01 [720p][PL]'), 'pl')
  assert.equal(detectReleaseLanguage('[geckyzz] Show - S01E01 [MDON.WEB-DL 720p, HARD SUB (FR (VOSTFR))]'), 'fr')
  assert.equal(detectReleaseLanguage('[Grp] Show - 01 [EN ROUTE] VOSTFR'), 'fr', 'a word after EN is no code list')
  passed++
  console.log('  ok  A2 pack span, A4 health over size, B5 weak swarms, C4 bracket codes')
}

ok('a torrent sharing its info hash with its own NZB stays a torrent (Tsuihou Sareta ep 3)', () => {
  // Anime Tosho lists the NZB under the torrent's hash; splitting by that key emptied the list to the one row with no NZB.
  const hash = '3930d47cb0'.padEnd(40, '0')
  const torrent = row('SubsPlease', 'Show - 03 (1080p)', 1.4 * GIB, { hash, seeders: 293, nzbUrl: 'https://feed.animetosho.net/nzb/1' })
  const nzb = row('SubsPlease', 'Show - 03 (1080p)', 1.4 * GIB, { hash, kind: 'nzb', seeders: null, nzbUrl: 'https://feed.animetosho.net/nzb/1' })
  const unconfigured = row('Erai-raws', 'Show - 03 [1080p]', 1.4 * GIB, { usenetUnconfigured: true, kind: 'nzb' })
  const lone = row('Doomdos', 'Show - 3 [1080p IQ WEB-DL]', 0.4 * GIB, { seeders: null })
  const split = splitUsenetRows([torrent, nzb, unconfigured, lone])
  assert.deepEqual(split.torrents, [torrent, lone])
  assert.deepEqual(split.usenet, [nzb, unconfigured])
})

ok('a click downloads by the delivery setting; right-click overrides it (owner 2026-11-01)', () => {
  const both = { kind: 'torrent', nzbUrl: 'https://feed.animetosho.net/nzb/1', seeders: 90 }
  const torrentOnly = { kind: 'torrent', seeders: 90 }
  const nzb = { kind: 'nzb', nzbUrl: 'https://x/1' }
  assert.equal(modalDeliveryRoute(nzb), 'nzb')
  assert.equal(modalDeliveryRoute(torrentOnly, { usenetReady: true, prefer: 'usenet' }), 'torrent', 'no Usenet copy')
  assert.equal(modalDeliveryRoute(both, { usenetReady: false, prefer: 'usenet' }), 'torrent', 'Usenet cannot download')
  assert.equal(modalDeliveryRoute(both, { usenetReady: true, prefer: 'usenet' }), 'nzb')
  assert.equal(modalDeliveryRoute(both, { usenetReady: true, prefer: 'torrent', alive: false }), 'torrent')
  assert.equal(modalDeliveryRoute(both, { usenetReady: true, prefer: 'auto', alive: true }), 'torrent', 'auto: a live swarm')
  assert.equal(modalDeliveryRoute(both, { usenetReady: true, prefer: 'auto', alive: false }), 'nzb', 'auto: a dead swarm')
})

ok('Fansub and Surround score rows (owner 2026-11-02), off at weight 0', () => {
  for (const t of ['Show S01 1080p BluRay DDP5.1 x264-VARYG', '[Doki] Show - 01 (BD 1080p FLAC 7.1)', 'Show [BD 1080p 6ch]', 'Show (EAC3 5.1)']) assert.ok(isSurroundAudioRelease(t), t)
  for (const t of ['Show Season 5.1 [1080p]', 'Show 1080p AAC2.0', '[SubsPlease] Show - 05 (1080p)']) assert.ok(!isSurroundAudioRelease(t), t)
  const labels = (r, weights) => formatScoreBreakdown(r, weights ? { sortEngine: { mode: 'advanced', weights } } : {}).rows.map((x) => x.label)
  const commie = { title: '[Commie] Show - 01 [1080p]', parseObject: { release_group: 'Commie' }, seeders: 20 }
  assert.ok(labels(commie).includes('Fansub'))
  assert.ok(!labels({ ...commie, title: '[Erai-raws] Show - 01 [1080p]', parseObject: { release_group: 'Erai-raws' } }).includes('Fansub'), 'a simulcast ripper is not a fansub')
  const surround = { title: 'Show - 01 1080p WEB-DL DDP5.1 H.264-VARYG', parseObject: { release_group: 'VARYG' }, seeders: 20 }
  assert.ok(labels(surround).includes('Surround'))
  assert.ok(!labels(commie, { fansub: 0 }).includes('Fansub') && !labels(surround, { surround: 0 }).includes('Surround'), 'weight 0 turns the row off')
})

console.log('Last used, then Best (owner 2026-11-03: "best sshould still bve displayed below last played")')
ok('Recommended opens Last used, Curated Best, Best, then the ladder (owner 2026-11-03: "Last used > Curated Best > Best")', () => {
  const curated = { title: 'curated', seadex: true, seadexBest: true, ladderSection: 'seadex' }
  const recent = { title: 'last used', ladderSection: 'recent' }
  const best = { title: 'best', type: 'best' }
  const fansub = { title: 'fansub', ladderSection: 'fansub' }
  const rest = { title: 'rest' }
  const titles = (rows) => rows.map((r) => r.title)
  assert.deepEqual(titles(leadRecommended([curated, fansub, rest, best, recent])), ['last used', 'curated', 'best', 'fansub', 'rest'])
  assert.deepEqual(titles(leadRecommended([fansub, best, recent])), ['last used', 'best', 'fansub'], 'no curated row')
  // The last-used release that is also Best is one row, first.
  const both = { title: 'both', ladderSection: 'recent', type: 'best' }
  assert.deepEqual(titles(leadRecommended([fansub, both, rest])), ['both', 'fansub', 'rest'])
  // A list the ladder did not arrange keeps stale sections: only Curated Best and Best lead (73fb88a3).
  assert.deepEqual(titles(leadRecommended([recent, fansub, best], { recent: false })), ['best', 'last used', 'fansub'])
})
ok('Best is crowned on merit, so a better release stands below the last-used one', () => {
  // The group last used, down to a weak swarm this episode (B5): on merit both others beat it.
  const asw = scored(row('ASW', 'Show - 04 [1080p HEVC]', 400 * MIB, { seeders: 2 }))
  const erai = scored(row('Erai-raws', 'Show - 04 [1080p]', 1.4 * GIB, { seeders: 300 }))
  const sp = scored(row('SubsPlease', 'Show - 04 (1080p)', 1.4 * GIB, { seeders: 250 }))
  const rank = { ...rankOpts, lastPlayedGroup: 'ASW' }
  const sorted = [erai, sp, asw].sort((a, b) => compareModalCandidates(a, b, rank))
  assert.equal(sorted[0], asw, 'precondition: the group last used leads the comparator order')
  for (const r of sorted) delete r.type
  const merit = meritRankContext(rank)
  assert.equal(merit.lastPlayedGroup, '')
  assert.equal(rank.lastPlayedGroup, 'ASW', 'the modal context is left as it was')
  crownBestRelease([...sorted].sort((a, b) => compareModalCandidates(a, b, merit)))
  assert.equal(asw.type, undefined, 'the last-used release is not crowned for being last used')
  assert.equal(sorted.filter((r) => r.type === 'best').length, 1)
  const view = leadRecommended(arrangeLadder(sorted, { lastGroup: 'ASW' }))
  assert.equal(view[0], asw)
  assert.equal(view[0].ladderSection, 'recent')
  assert.equal(view[1].type, 'best', view.map((r) => r.parseObject.release_group).join(','))
})

console.log('One order, always crowned (owner 2026-11-03: "maybe the sort menu is useless entirely"; review of 6acc1528)')
const { sortModalResults } = await import('./modalList.js')
ok('the list and its Best crown are the same whatever sort a caller passes; Batch used to crown nothing', () => {
  const make = () => [
    row('ASW', 'Show - 04 [1080p HEVC]', 400 * MIB, { seeders: 20 }),
    row('Erai-raws', 'Show - 04 [1080p]', 1.4 * GIB, { seeders: 300 }),
    row('SubsPlease', 'Show - 04 (1080p)', 1.4 * GIB, { seeders: 250 }),
    row('Judas', 'Show (Season 1) [BD 1080p][HEVC x265 10bit] (Batch)', 8 * GIB, { seeders: 40, batch: true })
  ]
  const view = (sort) => {
    const list = sortModalResults(make(), sort, true, '1080', { id: 1, episodes: 12 }, null, {}).results
    return { order: list.map((r) => r.parseObject.release_group), crowned: list.filter((r) => r.type === 'best').map((r) => r.parseObject.release_group) }
  }
  const best = view('best')
  assert.equal(best.crowned.length, 1, JSON.stringify(best))
  for (const sort of ['batch', 'seeders', 'smallest', 'new', 'old', undefined]) assert.deepEqual(view(sort), best, String(sort))
})

console.log('Raw list Source names the site (owner 2026-11-03: "Shouldnt this like say nyaa or animetosho")')
ok('the listing site, never the built-in source name', () => {
  const shiru = { name: 'Shiru' }
  assert.equal(releaseHostLabel({ source: shiru, nyaaUrl: 'https://nyaa.si/view/1' }), 'Nyaa')
  assert.equal(releaseHostLabel({ source: shiru, nyaaUrl: 'https://sukebei.nyaa.si/view/2' }), 'Sukebei')
  assert.equal(releaseHostLabel({ source: shiru, toshoUrl: 'https://animetosho.org/view/x.n3' }), 'Anime Tosho')
  assert.equal(releaseHostLabel({ source: shiru, toshoUrl: 'https://animetosho.org/view/x', nyaaUrl: 'https://nyaa.si/view/3' }), 'Nyaa', 'Nyaa first')
  assert.equal(releaseHostLabel({ source: shiru, kind: 'nzb', toshoUrl: 'https://animetosho.org/view/x' }), 'Usenet')
  assert.equal(releaseHostLabel({ source: shiru }), 'Shiru', 'no listing link: the source name is the last fallback')
  assert.equal(releaseHostLabel({}), '')
})

console.log(`modal view selftest: ${passed} passed`)
