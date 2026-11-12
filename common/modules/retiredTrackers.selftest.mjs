import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isRetiredTracker, withoutRetiredTrackers, RETIRED_STANDS_MS } from './retiredTrackers.js'

// The checks were made on 2026-11-09; the cases below are read on a day inside the time they stand.
const CHECKED = Date.UTC(2026, 10, 9)
const TODAY = CHECKED + 3 * 24 * 60 * 60 * 1000

for (const url of [
  'http://open.acgnxtracker.com:80/announce', 'http://open.acgnxtracker.com/announce', 'http://tracker.acgnx.se/announce', 'http://anidex.moe:6969/announce',
  'wss://tracker.files.fm:7073/announce', 'wss://tracker.btorrent.xyz/', 'wss://TRACKER.BTORRENT.XYZ/'
]) assert.equal(isRetiredTracker(url, TODAY), true, url)
for (const url of ['http://nyaa.tracker.wf:7777/announce', 'udp://tracker.opentrackr.org:1337/announce', 'wss://tracker.webtorrent.dev', 'not a url', '', null]) {
  assert.equal(isRetiredTracker(url, TODAY), false, String(url))
}
assert.deepEqual(withoutRetiredTrackers(['http://anidex.moe:6969/announce', 'http://nyaa.tracker.wf:7777/announce', 'my-own-entry'], TODAY), ['http://nyaa.tracker.wf:7777/announce', 'my-own-entry'])
assert.deepEqual(withoutRetiredTrackers(undefined), [])

// A "gone" check is one look from one PC on one day: it stands for 180 days, then the tracker is announced to again (owner
// 2026-11-11: "doing anything as final is scary"). It stood until a new build.
assert.equal(RETIRED_STANDS_MS, 180 * 24 * 60 * 60 * 1000)
assert.equal(isRetiredTracker('http://anidex.moe:6969/announce', CHECKED + RETIRED_STANDS_MS - 1), true, 'the last moment the check stands')
assert.equal(isRetiredTracker('http://anidex.moe:6969/announce', CHECKED + RETIRED_STANDS_MS), false, 'after 180 days it is tried again')
assert.deepEqual(withoutRetiredTrackers(['http://anidex.moe:6969/announce', 'wss://tracker.files.fm:7073/announce'], CHECKED + RETIRED_STANDS_MS), ['http://anidex.moe:6969/announce', 'wss://tracker.files.fm:7073/announce'])

// The default list names none of them (its entries are written base64).
const util = readFileSync(new URL('./util.js', import.meta.url), 'utf8')
const defaults = [...util.slice(util.indexOf('trackers: [')).split(']')[0].matchAll(/atob\('([^']+)'\)/g)].map((m) => Buffer.from(m[1], 'base64').toString())
assert.equal(defaults.length, 11)
assert.deepEqual(defaults.filter((url) => isRetiredTracker(url, TODAY)), [])

console.log('retiredTrackers selftest passed')
