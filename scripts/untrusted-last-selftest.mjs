// Untrusted uploads are taken last, not refused (refusal audit 2026-10-29, defect N3; owner: "rank untrusted releases after every
// trusted one, like oversized copies"). With `allowUntrustedDownloads` off, automatic AutoGrab of an airing show takes an untrusted
// torrent only once nothing trusted is left alive (`untrustedPolicy`: 'last', the default); `untrustedDownloads: 'never'` (or a
// show's own `allowUntrusted: false`) keeps the old refusal. Every identity, safety, existence and private-tracker check applies as
// to any row: untrusted changes the order only.
//
// Pools and targets are real, from the full-9a17c728 live run (scripts/untrusted-last.fixture.json): R359 Pocket Monsters (2023),
// R361 Clevatess II, R360 Sekai Saikyou no Kouei, R089 Eroriman, R093 Nintama Rantarou (refused not_trusted live).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pickAcceptableRelease, hasAcceptableRelease } from '../common/modules/seasonal/grab/pick.js'
import { selectVerifiedRelease } from '../common/modules/seasonal/grab/verifiedSelection.js'
import { untrustedPolicy, allowsUntrustedDownloads } from '../common/modules/seasonal/grab/filters.js'
import { DEFAULT_SEASONAL } from '../common/modules/seasonal/defaults.js'

const fixture = JSON.parse(readFileSync(new URL('./untrusted-last.fixture.json', import.meta.url), 'utf8'))
const show = id => fixture.shows.find(entry => entry.audit === id)
// The benchmark's unattended AutoGrab settings (library-search-audit STRICT_AUTOGRAB_SETTINGS).
const settings = (patch = {}) => ({ ...DEFAULT_SEASONAL, enabled: true, autoGrab: true, allowUntrustedDownloads: false, allowRemake: true,
  autoGrabSize: 'standard', groupPriority: 'equivalent', adult: 'hentai', usenet: { ...DEFAULT_SEASONAL.usenet, enabled: false }, ...patch })
const LEDGER = { packSizeBySelectedFiles: true }
const pick = (pool, target, patch) => pickAcceptableRelease(structuredClone(pool), target, settings(patch), { ...LEDGER })

// --- The policy.
{
  const airing = { anilistId: 1, airing: true }
  assert.equal(untrustedPolicy(airing, settings()), 'last', 'the default for an airing show')
  assert.equal(untrustedPolicy(airing, settings({ untrustedDownloads: 'never' })), 'never', 'the opt-out')
  assert.equal(untrustedPolicy(airing, settings({ allowUntrustedDownloads: true })), 'allow')
  assert.equal(untrustedPolicy(airing, settings({ untrustedDownloads: 'allow' })), 'allow')
  assert.equal(untrustedPolicy({ ...airing, airing: false }, settings({ untrustedDownloads: 'never' })), 'allow', 'a finished show, as before')
  assert.equal(untrustedPolicy({ ...airing, userInitiated: true }, settings({ untrustedDownloads: 'never' })), 'allow', 'by hand, as before')
  assert.equal(untrustedPolicy(airing, settings({ perShow: { 1: { allowUntrusted: false } } })), 'never', 'a show\'s own opt-out')
  assert.equal(untrustedPolicy(airing, settings({ untrustedDownloads: 'never', perShow: { 1: { allowUntrusted: true } } })), 'allow')
  assert.equal(allowsUntrustedDownloads(airing, settings()), false, 'last is not allowed-as-equal')
}

// --- Real pools: an untrusted release is taken only where no trusted one is; otherwise the pick is the trusted one it always was.
for (const entry of fixture.shows) {
  const { audit, target, pool } = entry
  assert.equal(target.airing, true, audit)
  assert.ok(pool.some(row => !row.trusted), `${audit} holds untrusted rows`)
  const never = await pick(pool, target, { untrustedDownloads: 'never' })
  const last = await pick(pool, target)
  if (never.ok) {
    assert.equal(last.ok, true, audit)
    assert.equal(last.item.infoHash, never.item.infoHash, `${audit}: a trusted pick stands`)
    assert.ok(!last.pick.untrustedLast, audit)
  } else {
    assert.equal(last.ok, true, `${audit}: nothing trusted, so the untrusted tier is taken`)
    assert.ok(!last.item.trusted && last.pick.untrustedLast, audit)
    // A row taken last never ends the search ladder: a later query may still find a trusted copy.
    assert.equal(await hasAcceptableRelease(structuredClone(pool), target, settings(), { ...LEDGER }), false, audit)
  }
  entry.last = last
}
assert.equal(show('R093').recorded.reason, 'not_trusted', 'Nintama Rantarou: every candidate refused untrusted live')
assert.ok(show('R093').last.ok && show('R093').last.pick.untrustedLast)
assert.equal((await pick(show('R093').pool, show('R093').target, { untrustedDownloads: 'never' })).reason, 'not_trusted', 'never: as before')

// --- The walk: the untrusted tier comes after every trusted attempt, and the walk still proves it like any row.
{
  const target = { anilistId: 900001, titles: ['Lantern Gate'], rawSearchTitles: ['Lantern Gate'], format: 'TV', episodes: 12, nextEpisode: 1,
    latestAired: 1, seasonHint: 1, airing: true }
  const row = (title, hash, extra) => ({ title, infoHash: hash.repeat(40), seeders: 50, size: '1.2 GiB', host: 'nyaa', link: `https://nyaa.si/download/${hash}.torrent`, ...extra })
  const trusted = row('[Trusted] Lantern Gate - 01 [1080p].mkv', 'a', { trusted: true, seeders: 20 })
  const untrusted = row('[Other] Lantern Gate - 01 [1080p].mkv', 'b', { trusted: false, seeders: 400 })
  const walk = async (verdicts, patch) => {
    const order = []
    const result = await selectVerifiedRelease({ items: [structuredClone(untrusted), structuredClone(trusted)], target, settings: settings(patch), ledger: { ...LEDGER },
      inspectCandidate: async item => {
        order.push(item.trusted ? 'trusted' : 'untrusted')
        return { manifest: { infoHash: item.infoHash, files: [{ path: item.title, length: 1_200_000_000 }] }, deliverySelectedFileIndexes: [0],
          deliveryWholePackFallback: false, verification: { verdict: verdicts[item.trusted ? 'trusted' : 'untrusted'] } }
      } })
    return { result, order }
  }
  // A healthier untrusted swarm does not outrank a trusted release.
  const first = await walk({ trusted: 'verified', untrusted: 'verified' })
  assert.equal(first.result.ok, true)
  assert.equal(first.result.result.item.infoHash, trusted.infoHash)
  assert.deepEqual(first.order, ['trusted'])
  // The trusted release is refused by its files: the untrusted one is next, and is delivered only once its files prove it.
  const second = await walk({ trusted: 'contradicted', untrusted: 'verified' })
  assert.equal(second.result.ok, true)
  assert.equal(second.result.result.item.infoHash, untrusted.infoHash)
  assert.deepEqual(second.order, ['trusted', 'untrusted'])
  const unproven = await walk({ trusted: 'contradicted', untrusted: 'ambiguous' })
  assert.equal(unproven.result.ok, false, 'an untrusted release is proven like any other')
  // 'never': the untrusted release is never inspected.
  const never = await walk({ trusted: 'contradicted', untrusted: 'verified' }, { untrustedDownloads: 'never' })
  assert.equal(never.result.ok, false)
  assert.deepEqual(never.order, ['trusted'])
}

console.log('untrusted-last selftest: all checks passed')
