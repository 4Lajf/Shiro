import assert from 'node:assert/strict'
import { acceptCandidate } from '../common/modules/seasonal/grab/filters.js'
import { pickAcceptableRelease } from '../common/modules/seasonal/grab/pick.js'
import { maskLiteralTargetTitles } from '../common/modules/anime/titleOwnedTokens.js'

globalThis.fetch = async () => { throw new Error('Offline fixture') }
const settings = { enabled: true, resolution: '1080', autoGrabSize: 'standard',
  allowUntrustedDownloads: false, allowRemake: false, trustedFirst: true, groups: [], perShow: {} }
const title = 'Unit Special 12: Control Bureau'
const target = { anilistId: 210001, titles: [title], rawSearchTitles: [title],
  displayTitle: title, format: 'TV', nextEpisode: 1, episodes: 12, latestAired: 12,
  seasonHint: 1, duration: 24, enabled: true, airing: true }
let number = 1
const candidate = (name, extra = {}) => ({ title: name, infoHash: (number++).toString(16).padStart(40, '0'),
  host: 'nyaa', kind: 'torrent', seeders: 10, trusted: true, size: 700e6, ...extra })
const parsed = { episodeNumber: 1, releaseGroup: 'Group', videoResolution: '1080p' }
const release = candidate('[Group] Unit Special 12 - Control Bureau - 01 [1080p]')
assert.equal(acceptCandidate(release, parsed, target, settings, { episodeResolved: true }).ok, true)
assert.equal((await pickAcceptableRelease([release], target, settings)).ok, true)
for (const suffix of ['Special 01', 'Specials - 01', 'OVA 01', 'OAD1', 'ONA 01', 'Bonus Stage']) {
  const item = candidate(`[Group] Unit Special 12 - Control Bureau - ${suffix} [1080p]`)
  assert.equal(acceptCandidate(item, parsed, target, settings, { episodeResolved: true }).ok, false, suffix)
}
for (const name of ['[Group] Unit Special 12 - Other Bureau - 01 [1080p]',
  '[Group] Other Work Special 12 - 01 [1080p]']) {
  assert.equal(acceptCandidate(candidate(name), parsed, target, settings, { episodeResolved: true }).ok, false, name)
}
assert.equal((await pickAcceptableRelease([candidate('[Group] Unit Special 12 - Control Bureau - 02 [1080p]')], target, settings)).ok, false)
assert.equal((await pickAcceptableRelease([candidate(release.title, { seeders: 0 })], target, settings)).reason, 'no_seeders')
// An untrusted copy is taken last (refusal audit N3), or refused under untrustedDownloads 'never'.
assert.equal((await pickAcceptableRelease([candidate(release.title, { trusted: false })], target, settings)).pick?.untrustedLast, true)
assert.equal((await pickAcceptableRelease([candidate(release.title, { trusted: false })], target, { ...settings, untrustedDownloads: 'never' })).reason, 'not_trusted')
const oversizedRelease = candidate(release.title, { size: 2e9 })
assert.equal((await pickAcceptableRelease([oversizedRelease], target, settings, { oversizeFallback: false })).reason, 'over_size_band')
const oversizedPick = await pickAcceptableRelease([oversizedRelease], target, settings)
assert.equal(oversizedPick.item?.infoHash, oversizedRelease.infoHash, 'With nothing in band the owned release is the size fallback')
assert.equal(oversizedPick.pick.sizeFallback.bytesPerEpisode, 2e9)
for (const suffix of ['Special 01', 'OVA 01', 'Bonus Stage']) {
  const marker = candidate(`[Group] Unit Special 12 - Control Bureau - ${suffix} [1080p]`, { size: 2e9 })
  assert.equal((await pickAcceptableRelease([marker], target, settings)).ok, false, `${suffix} stays refused above the ceiling`)
}
for (const format of ['TV_SHORT', 'MOVIE', undefined]) {
  assert.equal(acceptCandidate(release, parsed, { ...target, format }, settings, { episodeResolved: true }).ok, false)
}
const realTitle = 'Special 7: Special Crime Investigation Unit'
const realTarget = { ...target, titles: [realTitle], rawSearchTitles: [realTitle], displayTitle: realTitle }
const realRelease = candidate('[HorribleSubs] Special 7 - Special Crime Investigation Unit - 01 [1080p].mkv')
assert.equal(acceptCandidate(realRelease, parsed, realTarget, settings, { episodeResolved: true }).ok, true)
const bonusTitle = 'Bonus Stage'
assert.equal(acceptCandidate(candidate('[Group] Bonus Stage - 01 [1080p]'), parsed,
  { ...target, rawSearchTitles: [bonusTitle], titles: [bonusTitle], displayTitle: bonusTitle }, settings, { episodeResolved: true }).ok, true)
assert.equal(acceptCandidate(candidate('[Group] Bonus Stage - OVA 01 [1080p]'), parsed,
  { ...target, rawSearchTitles: [bonusTitle], titles: [bonusTitle], displayTitle: bonusTitle }, settings, { episodeResolved: true }).ok, false)
assert.match(maskLiteralTargetTitles('Unit Special 12 Control Bureau - Special 01', target), /Special 01/)
assert.match(maskLiteralTargetTitles('Unit Special 12 Agency - 01', target), /Special 12/)
assert.match(maskLiteralTargetTitles('Special 12 - 01', { titles: ['Special 12'] }), /Special 12/,
  'Generated search forms alone cannot claim ownership of a marker')
assert.match(maskLiteralTargetTitles('OtherUnit Special 12 Control Bureau - 01', target), /Special 12/,
  'A literal title must have a complete token boundary')
console.log('TV title-owned marker fixtures passed')
