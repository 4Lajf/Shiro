// The user's own RSS feeds are the home feed again (owner 2026-11-05: "Yes, bring RSS back"): rss.js is upstream's, a settings load
// keeps the saved feeds, their notification statuses and the saved Home layout, and the server's extra row ("New on Shiru",
// releaseFeed.js) never shares a title with an RSS feed's default name.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/rss-feeds-selftest.mjs
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { register } from 'node:module'

let passed = 0
async function ok (name, fn) {
  await fn()
  passed++
  console.log(`  ok ${name}`)
}
const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

// The real settings.js loads here (not scripts/settings-stub.mjs): its storage, cache.js, is an in-memory stand-in holding what a
// user saved earlier (cache.js itself needs IndexedDB).
const cacheStub = `
export const caches = Object.freeze({ GENERAL: { key: 'general' }, NOTIFICATIONS: { key: 'notifications' }, HISTORY: { key: 'history' }, EXTENSIONS: { key: 'extensions' } })
const box = () => globalThis.__rssSelftestCache
export const cache = {
  getEntry (c, k) { const v = box()[c.key]?.[k]; try { return structuredClone(v) } catch { return v } },
  setEntry (c, k, v) { const s = (box()[c.key] ??= {}); const n = typeof v === 'function' ? v(s[k]) : v; try { s[k] = structuredClone(n) } catch { s[k] = n } },
  abandon: async () => {}
}`
const cacheUrl = `data:text/javascript,${encodeURIComponent(cacheStub)}`
register(`data:text/javascript,${encodeURIComponent(`export async function resolve (specifier, context, next) {
  if (specifier === '@/modules/cache.js' && context.parentURL?.split('?')[0].endsWith('/common/modules/settings.js')) return { shortCircuit: true, url: ${JSON.stringify(cacheUrl)} }
  return next(specifier, context)
}`)}`)
globalThis.addEventListener ??= () => {}

/** settings.js loaded fresh over `saved` (the user's stored settings; a fresh install's cache holds util.js `defaults`, like cache.js). */
async function loadSettings (saved, tag) {
  const { defaults } = await import('../common/modules/util.js')
  globalThis.__rssSelftestCache = { general: { settings: saved === undefined ? defaults : structuredClone(saved) } }
  const mod = await import(`../common/modules/settings.js?${tag}`)
  return { value: mod.settings.value, stored: globalThis.__rssSelftestCache.general.settings }
}

try {
  await ok('rss.js is upstream\'s, byte for byte (RockinChaos/Shiru at the fork point e5c17df6, blob ae0e33df)', async () => {
    const text = source('common/modules/rss.js')
    const blob = createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest('hex')
    assert.equal(blob, 'ae0e33dfe2da9051ce0f86b93623c4b1fa9dd97e')
  })

  await ok('a settings load keeps the saved RSS feeds, their notification statuses and the saved Home layout', async () => {
    const saved = {
      rssFeedsNew: [['Mine', 'https://feeds.example.test/rss?q=show'], ['New Releases', 'https://feeds.example.test/all']],
      rssNotify: ['CURRENT'],
      homeSections: [['Mine', ['N/A'], ['N/A']], ['Trending Now', 'N/A', ['TV', 'MOVIE']], ['New Releases', ['N/A'], ['N/A']]],
      customSections: []
    }
    const { value, stored } = await loadSettings(saved, 'saved')
    assert.deepEqual(value.rssFeedsNew, saved.rssFeedsNew, 'the feeds survive the load')
    assert.deepEqual(value.rssNotify, saved.rssNotify, 'the notification statuses survive the load')
    assert.deepEqual(value.homeSections, saved.homeSections, 'the saved Home layout is not rewritten')
    assert.deepEqual(stored.rssFeedsNew, saved.rssFeedsNew, 'and they are written back as saved')
  })

  await ok('a fresh install: no feeds, upstream\'s notification statuses, and the server\'s row in the default layout', async () => {
    const { value } = await loadSettings(undefined, 'fresh')
    assert.deepEqual(value.rssFeedsNew, [])
    assert.deepEqual(value.rssNotify, ['CURRENT', 'PLANNING'])
    const title = /RELEASE_FEED_TITLE = '([^']+)'/.exec(source('common/modules/releaseFeed.js'))?.[1]
    assert.ok(value.homeSections.some(([t]) => t === title), `"${title}" is in the default Home layout`)
  })

  await ok('the server\'s row never shares a title with an RSS feed\'s default name', async () => {
    const title = /RELEASE_FEED_TITLE = '([^']+)'/.exec(source('common/modules/releaseFeed.js'))?.[1]
    const feedDefault = /settings\.rssFeedsNew\.length\] = \['([^']+)'/.exec(source('common/routes/settings/tabs/InterfaceTab.svelte'))?.[1]
    assert.equal(feedDefault, 'New Releases', 'Settings → RSS Feeds → Add Feed names a feed "New Releases" (upstream)')
    assert.equal(title, 'New on Shiru')
    assert.notEqual(title, feedDefault)
  })

  await ok('the Home rows read the user\'s feeds through upstream\'s RSSManager, and the settings cards are back', async () => {
    const sections = source('common/modules/sections.js')
    assert.match(sections, /import \{ RSSManager \} from '@\/modules\/rss\.js'/)
    assert.match(sections, /settings\.value\.rssFeedsNew\.filter\(\(\[title, url\]\) => url\)\.map/)
    assert.match(sections, /key: 'rssFeedsNew'/, 'a feed edited in settings rebuilds the rows')
    const tab = source('common/routes/settings/tabs/InterfaceTab.svelte')
    assert.match(tab, /<SettingCard title='RSS Feeds'/)
    assert.match(tab, /<SettingCard title='RSS Feed' description='Notify about new RSS entries/)
  })

  await ok('the server\'s row shows only while the Shiru source is on and its feed has an episode; otherwise no row, no header', async () => {
    const { releaseFeedShown, releaseFeedVisible, refreshReleaseFeedShown } = await import('../common/modules/releaseFeedShown.js')
    const { createLeadStore, eventLead } = await import('../common/modules/seasonal/grab/releaseIndexEvents.js')
    const { settings } = await import('@/modules/settings.js')
    const store = createLeadStore({ now: () => 1000 })
    store.add(eventLead({ anilistId: 1, episode: 3, release: { btih: 'a'.repeat(40), name: '[G] Show - 03', nyaa: 5, uploaded: '2026-11-05T10:00:00Z' } }))
    const leads = store.recent()
    const on = { extensionsNew: {} }
    const off = { extensionsNew: { shiru: { enabled: false } } }
    assert.equal(releaseFeedShown(on, leads), true, 'source on, an episode in the feed: shown')
    assert.equal(releaseFeedShown(off, leads), false, 'Shiru source off: hidden, whatever the feed holds')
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
    const feed = source('common/modules/releaseFeed.js')
    assert.match(feed, /component: ReleaseFeedSection/, 'the section is drawn through the gate')
    assert.match(source('common/routes/home/components/ReleaseFeedSection.svelte'), /\{#if \$releaseFeedVisible\}\s*<HomeSection /)
    assert.match(source('common/routes/home/HomePage.svelte'), /<svelte:component this=\{section\.component \|\| HomeSection\}/)
    const rss = source('common/modules/rss.js')
    assert.doesNotMatch(rss, /releaseIndex|shiruSource|releaseFeed/, 'the user\'s RSS rows never touch the index server or the switch')
  })

  await ok('a hidden "New on Shiru" row keeps the next row below the banner: its spacer takes the -15rem pull HomeSection gives it', async () => {
    const wrapper = source('common/routes/home/components/ReleaseFeedSection.svelte')
    const section = source('common/routes/home/components/HomeSection.svelte')
    const pull = /\.mv-10 \{[^}]*margin-top: -([\d.]+)rem/.exec(section)?.[1]
    const spacer = /\.release-feed-hidden \{[^}]*height: ([\d.]+)rem/.exec(wrapper)?.[1]
    assert.ok(pull, 'HomeSection still pulls the row after an episode row up')
    assert.equal(spacer, pull, 'the hidden row\'s spacer is exactly that pull')
    assert.match(wrapper, /\{:else\}\s*(<!--[\s\S]*?-->\s*)?<div class='release-feed-hidden' aria-hidden='true'><\/div>/)
  })

  console.log(`rss-feeds-selftest: ${passed} passed`)
} catch (error) {
  console.error(error)
  process.exit(1)
}
