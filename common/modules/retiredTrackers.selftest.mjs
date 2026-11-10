import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isRetiredTracker, withoutRetiredTrackers } from './retiredTrackers.js'

for (const url of [
  'http://open.acgnxtracker.com:80/announce', 'http://open.acgnxtracker.com/announce', 'http://tracker.acgnx.se/announce', 'http://anidex.moe:6969/announce',
  'wss://tracker.files.fm:7073/announce', 'wss://tracker.btorrent.xyz/', 'wss://TRACKER.BTORRENT.XYZ/'
]) assert.equal(isRetiredTracker(url), true, url)
for (const url of ['http://nyaa.tracker.wf:7777/announce', 'udp://tracker.opentrackr.org:1337/announce', 'wss://tracker.webtorrent.dev', 'not a url', '', null]) {
  assert.equal(isRetiredTracker(url), false, String(url))
}
assert.deepEqual(withoutRetiredTrackers(['http://anidex.moe:6969/announce', 'http://nyaa.tracker.wf:7777/announce', 'my-own-entry']), ['http://nyaa.tracker.wf:7777/announce', 'my-own-entry'])
assert.deepEqual(withoutRetiredTrackers(undefined), [])

// The default list names none of them (its entries are written base64).
const util = readFileSync(new URL('./util.js', import.meta.url), 'utf8')
const defaults = [...util.slice(util.indexOf('trackers: [')).split(']')[0].matchAll(/atob\('([^']+)'\)/g)].map((m) => Buffer.from(m[1], 'base64').toString())
assert.equal(defaults.length, 11)
assert.deepEqual(defaults.filter(isRetiredTracker), [])

// A settings file and a torrent already on disk still name them: both ways in are cleaned.
const settings = readFileSync(new URL('./settings.js', import.meta.url), 'utf8')
assert.match(settings, /initialSettings\.trackers = withoutRetiredTrackers\(initialSettings\.trackers\)/)
const worker = readFileSync(new URL('../../client/core/webtorrent.js', import.meta.url), 'utf8')
// The worker makes a torrent's tracker list complete in one place, before anything announces; whatever list comes out of it
// (the release's own trackers, with or without the list from Settings) goes through the filter.
assert.match(worker, /once\('infoHash', \(\) => \{[^{}]*added\.announce = withoutRetiredTrackers\(added\.private\s/)
assert.equal(worker.split('added.announce = ').length - 1, 1, 'and nowhere else')

console.log('retiredTrackers selftest passed')
