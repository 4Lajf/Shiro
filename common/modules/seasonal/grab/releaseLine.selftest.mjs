// AutoGrab continuity (owner, 2026-11-01): "the autograb should pick the release that will be best overall and also the most
// seemless and consistent (the same sub group size preferences etc) while we are maintaining high variety of releases".
// The group a show was taken in leads already; inside it the encode it was taken in (resolution, size band per episode) now leads
// too, for AutoGrab and for the modal alike, so the modal's "Recently selected" row is the release AutoGrab takes next. Continuity
// only orders: a row out of the line, or of another group, is never refused.
import assert from 'node:assert/strict'
import { releaseLineOf, lineContinuityRank } from './releaseLine.js'
import { rememberGroup, lastGroupFor, lastLineFor, clearGroup } from './groupAffinity.js'
import { groupPreferencesFor } from './filters.js'
import { compareReleaseCandidates } from './rankCandidates.js'
import { compareModalCandidates } from './modalCompare.js'
import { arrangeLadder } from './variety.js'

const MB = 1024 * 1024
const ID = 9876801
const target = { anilistId: ID, nextEpisode: 4, episodes: 12, latestAired: 12, format: 'TV', duration: 24, groupScope: 'autograb', titles: ['Example Saga'] }
const settings = { resolution: '', groups: [], perShow: {}, autoGrabSize: 'standard' }
const row = (title, group, resolution, sizeMb, extra = {}) => ({
  title, size: sizeMb * MB, seeders: 40, trusted: true, kind: 'torrent', infoHash: title,
  parseObject: { release_group: group, video_resolution: resolution, episode_number: '04' }, ...extra
})
const sp1080 = row('[SubsPlease] Example Saga - 04 (1080p) [AAAA1111].mkv', 'SubsPlease', '1080p', 1400)
const sp720 = row('[SubsPlease] Example Saga - 04 (720p) [BBBB2222].mkv', 'SubsPlease', '720p', 700)
const erai1080 = row('[Erai-raws] Example Saga - 04 [1080p][Multiple Subtitle].mkv', 'Erai-raws', '1080p', 1350, { seeders: 90 })
const pool = [erai1080, sp1080, sp720]

// 1. The line of a taken row: its resolution and size per episode; a pack's size is divided by its span.
assert.deepEqual(releaseLineOf(sp720), { resolution: '720', bytesPerEpisode: 700 * MB })
assert.deepEqual(releaseLineOf({ ...row('[SubsPlease] Example Saga (01-12) (1080p) [Batch]', 'SubsPlease', '1080p', 12 * 1400), episodesCovered: 12 }),
  { resolution: '1080', bytesPerEpisode: 1400 * MB })
assert.deepEqual(releaseLineOf({ title: 'Example Saga' }), {}, 'nothing measured, nothing stored')
assert.equal(lineContinuityRank(sp720, { resolution: '720', bytesPerEpisode: 700 * MB }, 24), 0)
assert.equal(lineContinuityRank(sp1080, { resolution: '720', bytesPerEpisode: 700 * MB }, 24), 2, 'another resolution')
assert.equal(lineContinuityRank(sp1080, { resolution: '1080', bytesPerEpisode: 300 * MB }, 24), 1, 'same resolution, another size band')
assert.equal(lineContinuityRank(sp1080, null, 24), 0, 'no line: no difference')

// 2. Remembered where a release is taken, beside the group.
clearGroup(ID)
rememberGroup(ID, 'SubsPlease', 3, releaseLineOf(sp720))
assert.deepEqual(lastGroupFor(ID) && { group: lastGroupFor(ID).group, resolution: lastGroupFor(ID).resolution }, { group: 'SubsPlease', resolution: '720' })
assert.deepEqual(lastLineFor(ID), { resolution: '720', bytesPerEpisode: 700 * MB })
const prefs = groupPreferencesFor(target, settings)
assert.equal(prefs.lastPlayedGroup, 'SubsPlease')
assert.deepEqual(prefs.lastPlayedLine, { resolution: '720', bytesPerEpisode: 700 * MB })
// A run lock naming another group carries no line of this record's.
assert.equal(groupPreferencesFor({ ...target, preferredGroup: 'Erai-raws' }, settings).lastPlayedLine, undefined)

// 3. AutoGrab's order: the group first, then its 720p encode the show was taken in, then the rest. Without the line the group's
// 1080p leads (score); with it, the 720p. The other group's row stays in the list.
const autograbOpts = (p) => ({ settings, target, lastPlayedGroup: p.lastPlayedGroup, lastPlayedLine: p.lastPlayedLine, preferredGroup: p.preferredGroup,
  preferredSizeBand: 'standard', standingOrder: true })
const autograbOrder = (p) => [...pool].sort((a, b) => compareReleaseCandidates(a, b, autograbOpts(p))).map((r) => r.title)
const withLine = autograbOrder(prefs)
assert.equal(withLine[0], sp720.title, 'continuity: the encode the show was taken in')
assert.equal(withLine[1], sp1080.title, 'then the group\'s other encode')
assert.equal(withLine.length, 3, 'continuity orders, never refuses')
const groupOnly = autograbOrder({ ...prefs, lastPlayedLine: undefined })
assert.equal(groupOnly[0], sp1080.title, 'without the line the group\'s 1080p led: the switch this closes')

// 4. The modal's order inside the group is the same, so its "Recently selected" row is AutoGrab's pick.
const modalOpts = { trustedFirst: true, settings: { ...settings, healthOverSize: true }, target, lastPlayedGroup: prefs.lastPlayedGroup,
  lastPlayedLine: prefs.lastPlayedLine, preferredGroup: '' }
const modalSorted = [...pool].sort((a, b) => compareModalCandidates(a, b, modalOpts))
const ladder = arrangeLadder(modalSorted, { lastGroup: prefs.lastPlayedGroup, episodeMinutes: 24 })
const recent = ladder.find((r) => r.ladderSection === 'recent')
assert.equal(recent?.title, withLine[0], 'the modal\'s Recently selected row is the release AutoGrab takes')
assert.equal(ladder.length, pool.length, 'the modal keeps every row')

// 5. A remembered resolution the episode does not come in: the group's other encode is still taken (never a refusal).
clearGroup(ID)
rememberGroup(ID, 'SubsPlease', 3, { resolution: '480', bytesPerEpisode: 300 * MB })
const fallback = [...pool].sort((a, b) => compareReleaseCandidates(a, b, autograbOpts(groupPreferencesFor(target, settings)))).map((r) => r.title)
assert.ok(fallback[0].startsWith('[SubsPlease]'), 'the group still leads when its line is absent')
clearGroup(ID)

console.log('releaseLine selftest: ok')
