// The poster hover shows plain words only: a download error's stored technical message ("WebTorrent background window…", a raw
// exception) goes to the debug panel, and every cause enqueue.js writes has its own plain label (no "torrent metadata identity
// failed" made from the code). Owner rule: no technical terms on the poster (design audit 2026-11-09, item R71).
// Run: node --experimental-default-type=module scripts/poster-hover-plain-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { eventReasonInfo, enqueueCauseInfo } from '../common/modules/seasonal/grab/reasons.js'

const enqueueSrc = readFileSync(fileURLToPath(new URL('../common/modules/seasonal/grab/enqueue.js', import.meta.url)), 'utf8')
const causes = [...enqueueSrc.matchAll(/cause: '([a-z_]+)'/g)].map((m) => m[1]).filter((c) => c !== 'nzb_queued')
assert.ok(causes.length >= 9, `enqueue.js causes found: ${causes.join(', ')}`)
for (const cause of causes) {
  const info = enqueueCauseInfo(cause)
  assert.notEqual(info.label, cause.replace(/_/g, ' '), `${cause} has its own plain label`)
}

const failed = (cause, message, extra = {}) => ({ status: 'failed', reason: 'enqueue_failed', detail: { cause, message, ...extra } })

const tech = eventReasonInfo(failed('webtorrent_unavailable', 'WebTorrent background window is not connected.'))
assert.equal(tech.label, 'Downloader not ready')
assert.equal(tech.detailMessage, '', 'technical message not on the hover')
assert.equal(tech.debugMessage, 'WebTorrent background window is not connected.', 'kept for the debug panel')

const raw = eventReasonInfo(failed('stage_exception', 'TypeError: Cannot read properties of undefined'))
assert.equal(raw.detailMessage, '')
assert.match(raw.debugMessage, /TypeError/)

const key = eventReasonInfo(failed('usenet_key_missing', 'This release is on ameNZB; add your key for that site in Seasonal settings to download it.'))
assert.match(key.detailMessage, /ameNZB/, 'the plain key message stays on the hover')
assert.equal(key.debugMessage, '')

const served = eventReasonInfo({ status: 'failed', reason: 'wrong_group', detail: { cause: 'wrong_group', message: 'Waiting for SubsPlease.', served: true } })
assert.equal(served.detailMessage, 'Waiting for SubsPlease.', 'the server\'s own message stays')

const priv = eventReasonInfo({ status: 'failed', reason: 'private_tracker_only', privatelyAvailable: [{ host: 'bakabt.me' }], detail: { cause: 'ranked_pick_private' } })
assert.equal(typeof priv.detailMessage, 'string')
assert.equal(priv.debugMessage, '')

console.log(`poster-hover-plain selftest: ${causes.length} causes have plain labels; technical messages only in debug`)
