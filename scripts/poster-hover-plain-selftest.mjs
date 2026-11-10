// The poster hover shows plain words only: a download error's stored technical message (a raw exception) never reaches the
// viewer, and every cause enqueue.js writes has its own plain label (no "torrent metadata identity failed" made from the code).
// Owner rule: no technical terms on the poster (design audit 2026-11-09, item R71).
// Run: node --experimental-default-type=module scripts/poster-hover-plain-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { eventReasonInfo, enqueueCauseInfo } from '../common/modules/seasonal/grab/reasons.js'

const enqueueSrc = readFileSync(fileURLToPath(new URL('../common/modules/seasonal/grab/enqueue.js', import.meta.url)), 'utf8')
const causes = [...enqueueSrc.matchAll(/cause: '([a-z_]+)'/g)].map((m) => m[1]).filter((c) => c !== 'nzb_queued')
assert.ok(causes.length >= 9, `enqueue.js causes found: ${causes.join(', ')}`)
// Starting a download also runs in unattended checks: it raises no toast (the poster's mark says what happened).
assert.doesNotMatch(enqueueSrc, /svelte-sonner/, 'enqueue.js raises no toast')
for (const cause of causes) {
  const info = enqueueCauseInfo(cause)
  assert.notEqual(info.label, cause.replace(/_/g, ' '), `${cause} has its own plain label`)
}

const failed = (cause, message, extra = {}) => ({ status: 'failed', reason: 'enqueue_failed', detail: { cause, message, ...extra } })
// Everything of a reason the viewer can be shown.
const shown = (info) => JSON.stringify(info)

const tech = eventReasonInfo(failed('webtorrent_unavailable', 'WebTorrent background window is not connected.'))
assert.equal(tech.label, 'Downloader not ready')
assert.doesNotMatch(shown(tech), /WebTorrent|background window/, 'a technical message is shown nowhere')

const raw = eventReasonInfo(failed('stage_exception', 'TypeError: Cannot read properties of undefined'))
assert.doesNotMatch(shown(raw), /TypeError|undefined/, 'a raw exception is shown nowhere')

const key = eventReasonInfo(failed('usenet_key_missing', 'This release is on ameNZB; add your key for that site in Seasonal settings to download it.'))
assert.match(key.detailMessage, /ameNZB/, 'the plain key message stays on the hover')

const served = eventReasonInfo({ status: 'failed', reason: 'wrong_group', detail: { cause: 'wrong_group', message: 'Waiting for SubsPlease.', served: true } })
assert.equal(served.detailMessage, 'Waiting for SubsPlease.', 'the server\'s own message stays')

const priv = eventReasonInfo({ status: 'failed', reason: 'private_tracker_only', privatelyAvailable: [{ host: 'bakabt.me' }], detail: { cause: 'ranked_pick_private' } })
assert.equal(typeof priv.detailMessage, 'string')

console.log(`poster-hover-plain selftest: ${causes.length} causes have plain labels; no technical message reaches the viewer`)
