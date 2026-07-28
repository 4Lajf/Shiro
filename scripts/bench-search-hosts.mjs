/**
 * Benchmark Shiru cascade search host response times (cold requests, no cache).
 * Usage: node scripts/bench-search-hosts.mjs
 */
const ROUNDS = 3
const TIMEOUT_MS = 20000
const UA = 'Shiru-Search-Benchmark/1.0'

// Realistic IDs from recent logs (Tower of God S2)
const AL_ID = 153406
const ANIDB_EID = 284016
const ANIDB_AID = 17559
const EP = 2
const QUERY = 'tower of god S2'

/** @type {Array<{ id: string, wave: string, note: string, run: () => Promise<{ hits: number, bytes: number }> }>} */
const HOSTS = [
  {
    id: 'seadex',
    wave: 'A / modal',
    note: `releases.moe entries?alID=${AL_ID}`,
    run: async () => {
      const url = `https://releases.moe/api/collections/entries/records?expand=trs&filter=alID=${AL_ID}&perPage=50`
      const { text, status } = await get(url)
      const data = JSON.parse(text)
      const hits = Array.isArray(data?.items) ? data.items.length : (Array.isArray(data) ? data.length : 0)
      return { hits, bytes: text.length, status }
    }
  },
  {
    id: 'animetosho',
    wave: 'A / modal',
    note: `feed.animetosho.xyz eid=${ANIDB_EID}`,
    run: async () => {
      const url = `https://feed.animetosho.xyz/json/v1/episodes/${ANIDB_EID}`
      const { text, status } = await get(url)
      const data = JSON.parse(text)
      const rows = Array.isArray(data) ? data : (data?.torrents || data?.results || data?.data || [])
      return { hits: rows.length, bytes: text.length, status }
    }
  },
  {
    id: 'animetosho-title',
    wave: 'A fallback',
    note: `feed.animetosho.xyz title="${QUERY}"`,
    run: async () => {
      const params = new URLSearchParams({ title: QUERY, episode: String(EP) })
      const url = `https://feed.animetosho.xyz/json/v1/shiru?${params}`
      const { text, status } = await get(url)
      const data = JSON.parse(text)
      const rows = Array.isArray(data) ? data : (data?.torrents || data?.results || [])
      return { hits: rows.length, bytes: text.length, status }
    }
  },
  {
    id: 'nyaa',
    wave: 'C / modal',
    note: `nyaa.si RSS q="${QUERY}"`,
    run: async () => {
      const url = `https://nyaa.si/?page=rss&c=1_2&f=0&q=${encodeURIComponent(QUERY)}`
      const { text, status } = await get(url)
      const hits = (text.match(/<item>/gi) || []).length
      return { hits, bytes: text.length, status }
    }
  },
  {
    id: 'sukebei',
    wave: 'C (NSFW)',
    note: 'sukebei.nyaa.si RSS q=test (connectivity)',
    run: async () => {
      const url = `https://sukebei.nyaa.si/?page=rss&c=1_1&f=0&q=${encodeURIComponent('test')}`
      const { text, status } = await get(url)
      const hits = (text.match(/<item>/gi) || []).length
      return { hits, bytes: text.length, status }
    }
  },
  {
    id: 'tsukihime',
    wave: 'E (extended)',
    note: `api.tsukihime.org anilist ${AL_ID} → ep ${EP} (2 requests)`,
    run: async () => {
      const animeUrl = `https://api.tsukihime.org/v1/animes/anilist/${AL_ID}`
      const { text: animeText, status: st1 } = await get(animeUrl)
      const anime = JSON.parse(animeText)
      const internalId = anime?.id || anime?.data?.id
      if (!internalId) return { hits: 0, bytes: animeText.length, status: st1 }
      const epUrl = `https://api.tsukihime.org/v1/animes/${internalId}/episodes/${EP}`
      const { text: epText, status: st2 } = await get(epUrl)
      const data = JSON.parse(epText)
      const torrents = data?.torrents || data?.data?.torrents || (Array.isArray(data) ? data : [])
      return { hits: Array.isArray(torrents) ? torrents.length : 0, bytes: animeText.length + epText.length, status: st2 }
    }
  },
  {
    id: 'amenzb',
    wave: 'A (usenet)',
    note: 'amenzb.moe Newznab search (no API key — latency only)',
    run: async () => {
      const url = `https://amenzb.moe/api?t=search&o=xml&q=${encodeURIComponent(QUERY)}`
      const { text, status } = await get(url)
      const hits = (text.match(/<item>/gi) || []).length
      return { hits, bytes: text.length, status }
    }
  },
  {
    id: 'aninzb',
    wave: 'A (usenet)',
    note: 'aninzb.moe Newznab search (no API key — latency only)',
    run: async () => {
      const url = `https://aninzb.moe/api?t=search&o=xml&q=${encodeURIComponent(QUERY)}`
      const { text, status } = await get(url)
      const hits = (text.match(/<item>/gi) || []).length
      return { hits, bytes: text.length, status }
    }
  }
]

/**
 * @param {string} url
 * @returns {Promise<{ text: string, status: number }>}
 */
async function get (url) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { 'User-Agent': UA, Accept: '*/*' },
      signal: ctrl.signal
    })
    const text = await res.text()
    return { text, status: res.status }
  } finally {
    clearTimeout(timer)
  }
}

function stats (samples) {
  const ok = samples.filter((s) => s.ok)
  const ms = ok.map((s) => s.ms).sort((a, b) => a - b)
  if (!ms.length) {
    return { okCount: 0, failCount: samples.length, min: null, max: null, avg: null, p50: null }
  }
  const sum = ms.reduce((a, b) => a + b, 0)
  const mid = Math.floor(ms.length / 2)
  const p50 = ms.length % 2 ? ms[mid] : Math.round((ms[mid - 1] + ms[mid]) / 2)
  return {
    okCount: ok.length,
    failCount: samples.length - ok.length,
    min: ms[0],
    max: ms[ms.length - 1],
    avg: Math.round(sum / ms.length),
    p50,
    lastHits: ok[ok.length - 1]?.hits ?? 0,
    lastStatus: ok[ok.length - 1]?.status ?? null,
    errors: samples.filter((s) => !s.ok).map((s) => s.error).slice(0, 2)
  }
}

async function main () {
  console.log(JSON.stringify({ startedAt: new Date().toISOString(), rounds: ROUNDS, query: QUERY, alId: AL_ID, anidbEid: ANIDB_EID }, null, 2))
  /** @type {any[]} */
  const results = []

  for (const host of HOSTS) {
    /** @type {any[]} */
    const samples = []
    process.stderr.write(`\n→ ${host.id} (${host.wave})\n`)
    for (let i = 0; i < ROUNDS; i++) {
      const t0 = performance.now()
      try {
        const out = await host.run()
        const ms = Math.round(performance.now() - t0)
        samples.push({ ok: true, ms, hits: out.hits, status: out.status, bytes: out.bytes })
        process.stderr.write(`  round ${i + 1}: ${ms}ms  hits=${out.hits}  http=${out.status}\n`)
      } catch (e) {
        const ms = Math.round(performance.now() - t0)
        const error = e?.name === 'AbortError' ? `timeout ${TIMEOUT_MS}ms` : (e?.message || String(e))
        samples.push({ ok: false, ms, error })
        process.stderr.write(`  round ${i + 1}: FAIL ${ms}ms  ${error}\n`)
      }
      // brief gap to avoid hammering
      await new Promise((r) => setTimeout(r, 250))
    }
    const s = stats(samples)
    results.push({
      id: host.id,
      wave: host.wave,
      note: host.note,
      ...s,
      samples
    })
  }

  results.sort((a, b) => (a.avg ?? 1e9) - (b.avg ?? 1e9))
  console.log('\n=== SUMMARY JSON ===')
  console.log(JSON.stringify({ finishedAt: new Date().toISOString(), results }, null, 2))
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
