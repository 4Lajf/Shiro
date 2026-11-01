// One pool, two rankers (owner, 2026-10-31): the search modal and AutoGrab gather the same candidates, every discovery method of
// both. With every host stubbed to the same answers, the modal's cascade and AutoGrab's return the same releases: the per-group
// fansub follow-up, Newznab whenever Usenet is enabled (AutoGrab's picker still passes over an NZB no client can take), the dead-hash
// rematch (asked of an indexer that states hashes), and the release index's answers. Only the ranking differs (modalJudge.js / pick.js).
import assert from 'node:assert/strict'
import { cascadeSearch, resetHostBreakers } from '../common/modules/seasonal/grab/cascadeSearch.js'
import { setReleaseIndexCandidateSource } from '../common/modules/seasonal/grab/releaseIndexSearch.js'
import { SEASONAL } from '../common/modules/bridge.js'
import { settings } from '@/modules/settings.js'

const hex = (c) => c.repeat(40)
const SHOW = 'Example Saga'
const target = {
  anilistId: 9876701, titles: [SHOW], displayTitle: SHOW, nextEpisode: 1, episodes: 12, latestAired: 12, format: 'TV', airing: false
}
const original = { searchNyaa: SEASONAL.searchNyaa, searchNewznab: SEASONAL.searchNewznab, searchAnimetosho: SEASONAL.searchAnimetosho }
const originalSettings = settings.value
/** @type {string[]} */
const newznabAsked = []
try {
  settings.value = { ...originalSettings, adult: 'none' }
  SEASONAL.searchNyaa = async () => ({ ok: true, items: [{ title: `[SubsPlease] ${SHOW} - 01 (1080p)`, infoHash: hex('a'), seeders: 40 }] })
  SEASONAL.searchAnimetosho = async () => ({ ok: true, items: [{ title: `[Erai-raws] ${SHOW} - 01 [1080p]`, infoHash: hex('b'), seeders: 0 }] })
  SEASONAL.searchNewznab = async (payload) => {
    newznabAsked.push(payload.infoHash ? 'rematch' : 'search')
    return { ok: true, items: [{ title: `[ASW] ${SHOW} - 01 [1080p HEVC]`, infoHash: hex('c'), kind: 'nzb', link: 'https://nzb.example/c.nzb' }] }
  }
  setReleaseIndexCandidateSource((t) => t.anilistId === target.anilistId ? [{ btih: hex('d'), name: `[Judas] ${SHOW} - 01`, nyaa: 42 }] : [])
  // Usenet enabled with no download client: the modal lists NZBs, AutoGrab cannot take them, and both ask.
  const seasonal = { groups: [], usenet: { enabled: true, amenzbApiKey: 'test', aninzb: false } }
  const pools = {}
  for (const [name, opts] of [['modal', { modal: true }], ['autograb', {}]]) {
    resetHostBreakers()
    newznabAsked.length = 0
    const res = await cascadeSearch({ ...target, groupScope: name }, seasonal, opts)
    pools[name] = { hashes: res.items.map((row) => String(row.infoHash).toLowerCase()).sort(), newznab: newznabAsked.slice().sort(), waves: res.debug.waves.map((w) => w.wave) }
  }
  assert.deepEqual(pools.modal.hashes, pools.autograb.hashes, 'the modal and AutoGrab gather the same releases')
  assert.ok(pools.modal.hashes.includes(hex('c')), 'Newznab answers whenever Usenet is enabled')
  assert.ok(pools.modal.hashes.includes(hex('d')), 'the release index answers the modal too')
  assert.ok(pools.modal.waves.includes('I') && pools.autograb.waves.includes('I'))
  assert.deepEqual(pools.modal.newznab, pools.autograb.newznab, 'the same Newznab questions, the dead-hash rematch included')
  // A dead torrent is asked by its hash only of an indexer that states torrent hashes (usenetIndexers.js `statesInfoHash`). ameNZB
  // does not (2026-10-31: `info_hash=` answers nothing and its rows carry no hash), so neither path spends its daily budget asking.
  assert.ok(pools.modal.newznab.includes('search') && !pools.modal.newznab.includes('rematch'), 'no hash question to an indexer that ignores hashes')
} finally {
  Object.assign(SEASONAL, original)
  settings.value = originalSettings
  setReleaseIndexCandidateSource(null)
}
console.log('modal-autograb one-pool selftest: ok')
