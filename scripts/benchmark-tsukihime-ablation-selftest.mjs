import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { diagnosticSource, replayCapturedWaves } from './benchmark-tsukihime-ablation.mjs'

const sourcePath = path.resolve('common/modules/seasonal/grab/cascadeSearch.js')
const copied = diagnosticSource(fs.readFileSync(sourcePath, 'utf8'), sourcePath)
assert.match(copied, /__tsukihimeAbCapture/)
assert.match(copied, /type: "fansubF"/)
assert.equal(fs.readFileSync(sourcePath, 'utf8').includes('__tsukihimeAbCapture'), false)

const helpers = {
  mergeByHash: (a, b) => [...new Map([...a, ...b].map(row => [row.infoHash, row])).values()],
  tagForeignReleases: items => items,
  isFansubGroup: group => group === 'Fansub',
  releaseGroupOf: item => item.group
}
const events = [
  { type: 'preE', items: [{ infoHash: 'primary', host: 'nyaa' }] },
  { type: 'wave', wave: 'E', host: 'torrentio', items: [{ infoHash: 'shared', host: 'torrentio' }] },
  { type: 'wave', wave: 'E', host: 'tsukihime', items: [{ infoHash: 'shared', host: 'tsukihime' }, { infoHash: 'tsuki-only', host: 'tsukihime' }] },
  { type: 'postF', items: [{ infoHash: 'primary', host: 'nyaa' }, { infoHash: 'shared', host: 'tsukihime' }, { infoHash: 'tsuki-only', host: 'tsukihime' }], waves: [{ wave: 'F', skipped: 'no_known_groups' }] },
  { type: 'final', items: [{ infoHash: 'primary', host: 'nyaa' }, { infoHash: 'shared', host: 'tsukihime' }, { infoHash: 'tsuki-only', host: 'tsukihime' }] }
]
const replay = replayCapturedWaves(events, helpers)
assert.equal(replay.offInconclusive, null)
assert.deepEqual(replay.offFinal.map(row => row.infoHash), ['primary', 'shared'])
assert.equal(replay.offFinal.find(row => row.infoHash === 'shared').host, 'torrentio')
// A capture recorded while Tokyo Toshokan was still a source replays too: its wave merges
// like any other extended host's, and a capture without TsukiHime is still refused.
const legacy = structuredClone(events)
legacy[1] = { type: 'wave', wave: 'E', host: 'tokyotosho', items: [{ infoHash: 'shared', host: 'tokyotosho' }] }
assert.equal(replayCapturedWaves(legacy, helpers).offFinal.find(row => row.infoHash === 'shared').host, 'tokyotosho')
assert.throws(() => replayCapturedWaves(events.filter(event => event.host !== 'tsukihime'), helpers), /capture_missing_extended_host/)
const dependent = structuredClone(events)
dependent[2].items = [{ infoHash: 'tsuki-only', host: 'tsukihime', group: 'Fansub' }]
dependent[3].items = [{ infoHash: 'primary', host: 'nyaa' }, { infoHash: 'shared', host: 'torrentio' }, { infoHash: 'tsuki-only', host: 'tsukihime', group: 'Fansub' }]
dependent[3].waves = [{ wave: 'F', skipped: 'tier_filled' }]
dependent[4].items = structuredClone(dependent[3].items)
assert.equal(replayCapturedWaves(dependent, helpers).offInconclusive, 'off_arm_requires_uncaptured_fansub_followup')
console.log('benchmark-tsukihime-ablation-selftest ok')
