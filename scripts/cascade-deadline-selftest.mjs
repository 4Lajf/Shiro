import assert from 'node:assert/strict'
import { cascadeSearch, resetHostBreakers } from '../common/modules/seasonal/grab/cascadeSearch.js'
import { SEASONAL } from '../common/modules/bridge.js'
import { settings } from '@/modules/settings.js'

const originalNow = Date.now
const originalSettings = settings.value
const originalHosts = {
  searchNyaa: SEASONAL.searchNyaa,
  searchTsukihime: SEASONAL.searchTsukihime,
  searchTokyoTosho: SEASONAL.searchTokyoTosho
}
const target = {
  titles: ['Deadline Show', 'Alternate Show'], displayTitle: 'Deadline Show',
  nextEpisode: 1, episodes: 12, latestAired: 12, format: 'TV'
}
try {
  settings.value = { ...originalSettings, adult: 'hentai' }
  SEASONAL.searchNyaa = async () => ({ ok: true, items: [] })
  for (const host of ['tsukihime', 'tokyotosho']) {
    let clock = originalNow()
    Date.now = () => clock
    let calls = 0
    const key = host === 'tsukihime' ? 'searchTsukihime' : 'searchTokyoTosho'
    SEASONAL[key] = async () => {
      calls++
      // A completed request consumes the entire host budget. The ladder must
      // not start another request, even before the timeout callback gets CPU.
      clock += 30_000
      return { ok: true, items: [] }
    }
    await cascadeSearch({
      ...target, anilistId: host === 'tsukihime' ? 1 : null,
      anidbAid: host === 'tsukihime' ? 2 : null,
      mediaIsAdult: host === 'tsukihime',
      mediaGenres: host === 'tsukihime' ? ['Hentai'] : []
    }, { groups: [], usenet: { enabled: false } }, { modal: true, extendedOnly: true })
    assert.equal(calls, 1, `${host} must not continue its query ladder after its deadline`)
    SEASONAL[key] = originalHosts[key]
    resetHostBreakers()
  }
} finally {
  Date.now = originalNow
  settings.value = originalSettings
  Object.assign(SEASONAL, originalHosts)
  resetHostBreakers()
}
console.log('Cascade deadline tests passed')
