// The user's own RSS feeds are the home feed again (owner 2026-11-05: "Yes, bring RSS back"): a settings load keeps the saved
// feeds, their notification statuses and the saved Home layout, and the server's extra row ("New on Shiro", releaseFeed.js)
// shows only while the Shiro source is on and its feed holds an episode.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/rss-feeds-selftest.mjs
import assert from 'node:assert/strict'
import { loadSettings } from './settings-load.testkit.mjs'

let passed = 0
async function ok (name, fn) {
  await fn()
  passed++
  console.log(`  ok ${name}`)
}

try {
  await ok('a settings load keeps the saved RSS feeds, their notification statuses and the saved Home layout', async () => {
    const saved = {
      rssFeedsNew: [['Mine', 'https://feeds.example.test/rss?q=show'], ['New Releases', 'https://feeds.example.test/all']],
      rssNotify: ['CURRENT'],
      homeSections: [['Mine', ['N/A'], ['N/A']], ['Trending Now', 'N/A', ['TV', 'MOVIE']], ['New Releases', ['N/A'], ['N/A']]],
      customSections: []
    }
    const { value, stored } = await loadSettings(saved)
    assert.deepEqual(value.rssFeedsNew, saved.rssFeedsNew, 'the feeds survive the load')
    assert.deepEqual(value.rssNotify, saved.rssNotify, 'the notification statuses survive the load')
    assert.deepEqual(value.homeSections, saved.homeSections, 'the saved Home layout is not rewritten')
    assert.deepEqual(stored.rssFeedsNew, saved.rssFeedsNew, 'and they are written back as saved')
  })

  await ok('a fresh install: no feeds, upstream\'s notification statuses, and the server\'s row in the default layout', async () => {
    const { value } = await loadSettings(undefined)
    assert.deepEqual(value.rssFeedsNew, [])
    assert.deepEqual(value.rssNotify, ['CURRENT', 'PLANNING'])
    assert.ok(value.homeSections.some(([t]) => t === 'New on Shiro'), '"New on Shiro" is in the default Home layout')
  })

  await ok('the server\'s row shows only while the Shiro source is on and its feed has an episode; otherwise no row, no header', async () => {
    const { releaseFeedShown, releaseFeedVisible, refreshReleaseFeedShown } = await import('../common/modules/releaseFeedShown.js')
    const { createLeadStore, eventLead } = await import('../common/modules/seasonal/grab/releaseIndexEvents.js')
    const { settings } = await import('@/modules/settings.js')
    const store = createLeadStore({ now: () => 1000 })
    store.add(eventLead({ anilistId: 1, episode: 3, release: { btih: 'a'.repeat(40), name: '[G] Show - 03', nyaa: 5, uploaded: '2026-11-05T10:00:00Z' } }))
    const leads = store.recent()
    const on = { releaseIndexUrl: 'http://127.0.0.1:8787', extensionsNew: {} }
    const off = { releaseIndexUrl: 'http://127.0.0.1:8787', extensionsNew: { shiru: { enabled: false } } }
    assert.equal(releaseFeedShown(on, leads), true, 'source on, an episode in the feed: shown')
    assert.equal(releaseFeedShown(off, leads), false, 'Shiro source off: hidden, whatever the feed holds')
    assert.equal(releaseFeedShown(on, []), false, 'an empty feed: hidden (no empty header)')
    settings.value = { ...settings.value, ...on }
    refreshReleaseFeedShown(leads)
    assert.equal(releaseFeedVisible.value, true, 'the row store: shown with the source on and an episode')
    settings.value = { ...settings.value, ...off }
    assert.equal(releaseFeedVisible.value, false, 'turning the switch off hides it at once')
    refreshReleaseFeedShown(leads)
    assert.equal(releaseFeedVisible.value, false, 'and the feed refresh keeps it hidden while the switch is off')
    settings.value = { ...settings.value, ...on }
    refreshReleaseFeedShown(leads)
    assert.equal(releaseFeedVisible.value, true, 'back on: shown again')
  })

  console.log(`rss-feeds-selftest: ${passed} passed`)
} catch (error) {
  console.error(error)
  process.exit(1)
}
