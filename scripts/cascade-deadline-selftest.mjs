import assert from 'node:assert/strict'
import { cascadeSearch, fetchFansubFollowUp, resetHostBreakers } from '../common/modules/seasonal/grab/cascadeSearch.js'
import { SEASONAL } from '../common/modules/bridge.js'
import { settings } from '@/modules/settings.js'

const originalNow = Date.now
const originalSettings = settings.value
const originalHosts = {
  searchNyaa: SEASONAL.searchNyaa,
  searchNewznab: SEASONAL.searchNewznab,
  searchAnimetosho: SEASONAL.searchAnimetosho
}
const target = {
  titles: ['Deadline Show', 'Alternate Show'], displayTitle: 'Deadline Show',
  nextEpisode: 1, episodes: 12, latestAired: 12, format: 'TV'
}
try {
  settings.value = { ...originalSettings, adult: 'hentai' }
  SEASONAL.searchNyaa = async () => ({ ok: true, items: [] })
  let clock = originalNow()
  Date.now = () => clock
  let newznabCalls = 0
  SEASONAL.searchNewznab = async () => {
    newznabCalls++
    clock += 30_000
    return { ok: true, items: [] }
  }
  await cascadeSearch({ ...target, mediaIsAdult: true, mediaGenres: ['Hentai'] }, {
    groups: [], usenet: { enabled: true, amenzbApiKey: 'test', aninzb: false }
  }, { modal: true })
  assert.equal(newznabCalls, 1, 'Newznab must not start a second title after its deadline')

  clock = originalNow()
  let titleCalls = 0
  SEASONAL.searchAnimetosho = async (payload) => {
    if (payload.title) titleCalls++
    clock += 30_000
    return { ok: true, items: [] }
  }
  await cascadeSearch({ ...target, anidbAid: 2 }, {
    groups: [], usenet: { enabled: false }
  }, { modal: true })
  assert.equal(titleCalls, 0, 'AnimeTosho must not start its title fallback after its deadline')

  Date.now = originalNow
  const originalTimeout = globalThis.setTimeout
  let completeSlowAnimeTosho
  // The series (aid) route answers at once while the episode (eid) route hangs.
  const archiveItem = { title: '[Group] Deadline Show - 01 [1080p]', infoHash: 'c'.repeat(40) }
  SEASONAL.searchAnimetosho = async payload => payload.aid
    ? { items: [archiveItem] }
    : new Promise(resolve => { completeSlowAnimeTosho = resolve })
  const partialKeepAlive = originalTimeout(() => {}, 1000)
  // Exercise the actual host timeout and partial-result path without a 15s test.
  globalThis.setTimeout = (callback, ms, ...args) => originalTimeout(callback, ms === 15000 ? 20 : ms, ...args)
  try {
    const partial = await cascadeSearch({ ...target, anidbAid: 2, anidbEid: 3 }, {
      groups: [], usenet: { enabled: false }
    }, { modal: true })
    assert.equal(partial.debug.timings.find(row => row.host === 'animetosho').timedOut, true)
    assert.ok(partial.items.some(row => row.infoHash === archiveItem.infoHash), 'Completed series rows survive a hung episode route')
    const count = partial.items.length
    completeSlowAnimeTosho({ items: [{ title: 'Late primary row', infoHash: 'd'.repeat(40) }] })
    await new Promise(resolve => originalTimeout(resolve, 0))
    assert.equal(partial.items.length, count, 'Late primary rows cannot rewrite the timed-out candidate pool')
  } finally {
    globalThis.setTimeout = originalTimeout
    clearTimeout(partialKeepAlive)
  }
  let finishSlowQuery
  let fansubCalls = 0
  // CPU contention must not spend the deadline before the immediate first reply.
  // Keep the real timeout active; advance the logical clock before the late reply.
  let fansubClock = originalNow()
  Date.now = () => fansubClock
  SEASONAL.searchNyaa = async () => {
    if (++fansubCalls === 1) return { items: [{ title: 'First result', infoHash: 'a'.repeat(40) }] }
    return new Promise(resolve => { finishSlowQuery = resolve })
  }
  const keepAlive = setTimeout(() => {}, 1000)
  try {
    const result = await fetchFansubFollowUp([], {
      ...target, titles: ['Steins;Gate'], displayTitle: 'Steins;Gate'
    }, { deadlineAt: Date.now() + 40 })
    assert.equal(result.timedOut, true, 'fansub follow-up must be bounded even when transport hangs')
    assert.equal(result.items.length, 1, 'finished fansub results survive a subsequent timeout')
    fansubClock += 40
    finishSlowQuery({ items: [{ title: 'Late result', infoHash: 'b'.repeat(40) }] })
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.equal(result.items.length, 1, 'late transport completion cannot mutate returned partial results')
  } finally {
    clearTimeout(keepAlive)
    Date.now = originalNow
  }
} finally {
  Date.now = originalNow
  settings.value = originalSettings
  Object.assign(SEASONAL, originalHosts)
  resetHostBreakers()
}
console.log('Cascade deadline tests passed')
