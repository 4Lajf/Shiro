import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isRetiredTracker, withoutRetiredTrackers, RETIRED_STANDS_MS, settingsTrackersAtStart, RETIRED_STRIPPED_KEY, RETIRED_CHECK } from './retiredTrackers.js'

// The checks were made on 2026-11-09; the cases below are read on a day inside the time they stand.
const CHECKED = Date.UTC(2026, 10, 9)
const TODAY = CHECKED + 3 * 24 * 60 * 60 * 1000

for (const url of [
  'http://open.acgnxtracker.com:80/announce', 'http://open.acgnxtracker.com/announce', 'http://tracker.acgnx.se/announce', 'http://anidex.moe:6969/announce',
  'wss://tracker.files.fm:7073/announce', 'wss://tracker.btorrent.xyz/', 'wss://TRACKER.BTORRENT.XYZ/'
]) assert.equal(isRetiredTracker(url, TODAY), true, url)
assert.equal(isRetiredTracker('http://tracker.beeimg.com:6969/announce', Date.UTC(2026, 10, 26)), true, 'tracker.beeimg.com checked 2026-11-25')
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

// A host the viewer typed is never taken out (owner-rules audit 2026-11-12: a viewer adds tracker.files.fm back and loses it at
// the next start). The Settings list is cleaned once per check; after that it is the viewer's own.
{
  const old = { trackers: ['wss://tracker.files.fm:7073/announce', 'http://nyaa.tracker.wf:7777/announce'] }
  assert.deepEqual(settingsTrackersAtStart(old, TODAY), ['http://nyaa.tracker.wf:7777/announce'], 'an older install: the gone host is taken out, once')
  assert.equal(old[RETIRED_STRIPPED_KEY], RETIRED_CHECK, 'and the settings remember it')
  // The viewer adds the host back in Settings; the app starts again.
  const again = { ...old, trackers: ['http://nyaa.tracker.wf:7777/announce', 'wss://tracker.files.fm:7073/announce'] }
  assert.deepEqual(settingsTrackersAtStart(again, TODAY), again.trackers, 'a host the viewer added back stays')
  assert.deepEqual(settingsTrackersAtStart(again, TODAY), again.trackers, 'at every later start too')
  // A release's own list: the gone hosts are left out, except one the viewer keeps in Settings.
  const own = ['http://anidex.moe:6969/announce', 'wss://tracker.files.fm:7073/announce', 'udp://tracker.opentrackr.org:1337/announce']
  assert.deepEqual(withoutRetiredTrackers(own, TODAY, { keep: again.trackers }), ['wss://tracker.files.fm:7073/announce', 'udp://tracker.opentrackr.org:1337/announce'])
  assert.deepEqual(withoutRetiredTrackers(own, TODAY, { keep: ['WSS://TRACKER.FILES.FM/other'] }), ['wss://tracker.files.fm:7073/announce', 'udp://tracker.opentrackr.org:1337/announce'], 'by host, whatever the rest of the address')
  assert.deepEqual(withoutRetiredTrackers(own, TODAY), ['udp://tracker.opentrackr.org:1337/announce'])
  // Odd input breaks nothing.
  assert.deepEqual(settingsTrackersAtStart({ trackers: 'nope' }, TODAY), [])
  assert.deepEqual(settingsTrackersAtStart(null, TODAY), [])
}

// The default list: neutral public trackers and Nyaa's own (the owner's decision of 23 December 2026), none retired.
const util = readFileSync(new URL('./util.js', import.meta.url), 'utf8')
const defaults = [...util.slice(util.indexOf('trackers: [')).split(']')[0].matchAll(/'((?:udp|https?|wss?):\/\/[^']+)'/g)].map((m) => m[1])
assert.equal(defaults.length, 7)
assert.ok(defaults.includes('http://nyaa.tracker.wf:7777/announce'))
assert.deepEqual(defaults.filter((url) => isRetiredTracker(url, TODAY)), [])
assert.deepEqual(defaults.filter((url) => /rarbg|nekobt|anirena/i.test(url)), [])

console.log('retiredTrackers selftest passed')
