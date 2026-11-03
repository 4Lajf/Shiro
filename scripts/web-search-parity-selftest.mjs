/**
 * The web search lists an episode exactly as the app's release modal does (owner 2026-11-02: "a web version of the same search
 * engine shiru uses - no drift").
 *
 * For each recorded show (scripts/web-search-parity.fixture.json.gz: the release index's answer for one episode, AniList's media,
 * ani.zip's mappings, the anime-relations file), two lists are built from the same recorded answers:
 *   app  in Node, through the app's own entry points: `buildModalTarget` (torrentSearch.js, with the app's ani.zip client, its
 *        list ledger and display title), the index client and `releaseIndexSearchRows`, `judgeModalResults` with the options
 *        `searchNyaaTorrentResults` passes, the extension handler's `parseSourceResults`, and TorrentResults.svelte's sort
 *        (`sortModalResults` with the app's `settings.seasonal`). Fresh install, signed out, default settings.
 *   web  the built page (web/dist) in headless Chrome, every outside request answered from the recording, read from its DOM.
 * Every section (Recommended, Seeders not confirmed, Usenet, Other language, Possibly inaccurate, Unseeded) is compared row by
 * row: the release (hash), Best or not, and the ladder section. Any difference fails.
 *
 * Fault checks (they must fail, or this test cannot fail): the comparator on a reordered list, and one show served to the page
 * with one release removed from the index answer.
 *
 *   node --import ./scripts/shiru-node-hooks.mjs scripts/web-search-parity-selftest.mjs            (needs web/dist: pnpm build:web)
 *   node --import ./scripts/shiru-node-hooks.mjs scripts/web-search-parity-selftest.mjs --record   (re-records from the live APIs)
 * Exit 0 = parity, 1 = a difference or a broken run.
 */
import 'fake-indexeddb/auto'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import { join, dirname, extname, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const FIXTURE = join(here, 'web-search-parity.fixture.json.gz')
const DIST = join(root, 'web', 'dist')
const RECORD = process.argv.includes('--record')
const INDEX = 'https://anime-release-index.szymonkoziarz12.workers.dev'
const CHROME = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium']
  .find((p) => p && existsSync(p))

/** The sample: shows and episodes picked from the live index on 2026-11-03 (files under ~420 KB, the episode not in latest.json). */
const SAMPLE = [
  [1, 10], [5, 1], [30, 16], [199, 1], [6547, 9], [127230, 9], [166531, 4], [20958, 10], [108632, 7], [116589, 8],
  [131681, 8], [142838, 7], [151807, 8], [153518, 16], [171018, 4], [176496, 4], [178788, 1], [182255, 3], [21459, 3], [140960, 4]
]
const GROUPS = ['results', 'unmeasuredResults', 'usenetResults', 'foreignResults', 'possibleResults', 'deadResults']

// ---------------------------------------------------------------- recorded answers
/** @type {Record<string, { status: number, type: string, body: string }>} */
const recorded = RECORD ? {} : JSON.parse(gunzipSync(readFileSync(FIXTURE)).toString('utf8'))
const misses = new Set()
const realFetch = globalThis.fetch

/** The recording's key for a request: method and URL; AniList's media query by its id. */
function keyOf (url, method = 'GET', body = null) {
  const u = String(url)
  if (/^https:\/\/graphql\.anilist\.co/.test(u)) {
    let v = null
    try { v = JSON.parse(String(body || '{}')) } catch {}
    const id = v?.variables?.id
    return /Media\s*\(\s*id/.test(String(v?.query || '')) && id ? `POST anilist media ${id}` : `POST anilist ${String(v?.query || '').slice(0, 40)}`
  }
  return `${String(method).toUpperCase()} ${u.replace(/[?&]cacheBust=\d+/, '')}`
}

/** The index's file cut to the one episode under test (the rest of the file is never read for it). */
function trimIndexAnswer (url, text) {
  const m = /\/anime\/anilist\/(\d+)\.json$/.exec(url)
  const pick = m && SAMPLE.find(([id]) => id === Number(m[1]))
  if (!pick) return text
  const body = JSON.parse(text)
  body.episodes = Object.fromEntries(Object.entries(body.episodes || {}).filter(([n]) => Number(n) === pick[1]))
  return JSON.stringify(body)
}

/**
 * What the list depends on, and so what is recorded: AniList's media by id, ani.zip's mappings, the release index, the
 * anime-relations file. Everything else (the app renderer's own background polling under Node, the dub list behind one chip) is
 * answered 404 on both sides alike.
 */
const RECORDED = /^POST anilist media |api\.ani\.zip\/mappings|anime-release-index|anime-relations/

/** Answer a request from the recording (or, recording, from the network). */
async function answer (url, method = 'GET', body = null) {
  const key = keyOf(url, method, body)
  if (/cp\.cloudflare\.com\/generate_204/.test(url)) return { status: 204, type: 'text/plain', body: '' }
  if (!RECORDED.test(key)) { misses.add(key.replace(/([?&]timestamp=)\d+/, '$1…')); return { status: 404, type: 'application/json', body: '{"error":"not recorded"}' } }
  if (!recorded[key] && RECORD && method !== 'OPTIONS') {
    const res = await realFetch(url, { method, body: body ?? undefined, headers: body ? { 'content-type': 'application/json', accept: 'application/json' } : {} })
    const text = await res.text()
    recorded[key] = { status: res.status, type: res.headers.get('content-type') || 'application/json', body: res.ok ? trimIndexAnswer(String(url), text) : text }
  }
  const hit = recorded[key]
  if (!hit) { misses.add(key); return { status: 404, type: 'application/json', body: '{"error":"not recorded"}' } }
  return hit
}

globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input?.url
  const got = await answer(url, init.method || 'GET', init.body ?? null)
  return new Response(got.status === 204 ? null : got.body, { status: got.status, headers: { 'content-type': got.type } })
}

// ---------------------------------------------------------------- the app's list (Node)
// The renderer's background pollers, loaded with torrentSearch.js, reject on their 404 answers. In the app (a browser) that is a
// console line; under Node it would end the process. Counted and printed, never read by the list.
const backgroundRejections = new Map()
const countRejection = (e) => {
  const k = String(/** @type {any} */ (e)?.message || e).slice(0, 80)
  backgroundRejections.set(k, (backgroundRejections.get(k) || 0) + 1)
}
process.on('unhandledRejection', countRejection)
// Anitomy's Emscripten glue adds an `unhandledRejection` listener that rethrows; this run keeps only its own.
const processOn = process.on.bind(process)
process.on = /** @type {any} */ ((event, fn) => event === 'unhandledRejection' && fn !== countRejection ? process : processOn(event, fn))

const noop = () => {}
const deep = () => new Proxy(function () {}, { get: (t, k) => k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : deep(), apply: () => deep(), construct: () => deep() })
globalThis.location ??= /** @type {any} */ ({ hostname: 'localhost', href: 'http://localhost/', protocol: 'http:', hash: '', search: '', pathname: '/' })
window.addEventListener ??= noop
window.removeEventListener ??= noop
globalThis.document ??= deep()
globalThis.matchMedia ??= () => ({ matches: false, addEventListener: noop, removeEventListener: noop })
globalThis.history ??= /** @type {any} */ ({ pushState: noop, replaceState: noop, state: null, back: noop })

// The app's settings on a fresh install: its defaults (util.js), seasonal settings merged at start (`ensureSeasonalSettings`).
const { defaults } = await import('../common/modules/util.js')
const { settings } = await import('@/modules/settings.js')
settings.value = { ...defaults, homeSections: [] }
const { cacheReady } = await import('../common/modules/cache.js')
await cacheReady()
const { ensureSeasonalSettings } = await import('../common/modules/seasonal/settings.js')
ensureSeasonalSettings()
const { buildModalTarget } = await import('../common/modules/seasonal/grab/torrentSearch.js')
const { connectReleaseIndex, RELEASE_INDEX_DEFAULT_URL } = await import('../common/modules/seasonal/grab/releaseIndexClient.js')
const { releaseIndexSearchRows } = await import('../common/modules/seasonal/grab/releaseIndexSearch.js')
const { addCatalogAliases } = await import('../common/modules/seasonal/grab/catalogAliases.js')
const { judgeModalResults } = await import('../common/modules/seasonal/grab/modalJudge.js')
const { parseSourceResults, sortModalResults } = await import('../common/modules/seasonal/grab/modalList.js')
const { modalResolution, displayCardType } = await import('../common/modules/seasonal/grab/modalView.js')
const { queryObjects } = await import('../common/modules/providers/anilist/mediaQuery.js')
const { setTrustLevel } = await import('../common/modules/seasonal/grab/listedTrust.js')

const client = connectReleaseIndex({ url: RELEASE_INDEX_DEFAULT_URL })

/** The media as the web page asks AniList for it (web/src/pipeline.js `fetchMedia`): the app's own field list. */
async function mediaOf (id) {
  const query = `query ($id: Int) { Media(id: $id, type: ANIME) { ${queryObjects} } }`
  const res = await fetch('https://graphql.anilist.co', { method: 'POST', body: JSON.stringify({ query, variables: { id } }) })
  return (await res.json())?.data?.Media || null
}

/** The modal's list for one episode, through the app's own entry points. */
async function appList (media, episode) {
  setTrustLevel(settings.value.seasonal?.trustLevel)
  // torrentSearch.js searchNyaaTorrentResults: the target, then (the cascade's index rows) and `buildResults`.
  const { target, settings: seasonal, perShow } = await buildModalTarget(media, episode, { resolution: '' })
  await client.prefetch(target)
  const items = releaseIndexSearchRows(target)
  addCatalogAliases(target)
  const judged = await judgeModalResults(items, target, seasonal, {
    usenetOn: !!seasonal.usenet?.enabled,
    lastPlayedGroup: '',
    lastPlayedLine: null,
    preferredGroup: perShow.preferredGroup || '',
    logContext: { mediaId: media.id, episode },
    unproven: []
  })
  // handler.js getTorrentResults' processResults, then TorrentResults.svelte's sortResults under the default sort.
  const rows = await parseSourceResults(judged)
  return sortModalResults(rows, settings.value.torrentSort || 'best', settings.value.seasonal?.trustedFirst !== false, modalResolution(settings.value), media, null, settings.value.seasonal)
}

/** The comparable view of a list: per section, each row as `hash|card type|ladder section`. */
function rowsOf (list) {
  return Object.fromEntries(GROUPS.map((g) => [g, (list?.[g] || []).map((r) => `${r.hash || ''}|${g === 'results' ? displayCardType(r) : 'default'}|${r.ladderSection || ''}`)]))
}

/** Rows that differ, position by position, over every section. */
function diffCount (a, b) {
  let n = 0
  for (const g of GROUPS) {
    const x = a[g] || []
    const y = b[g] || []
    for (let i = 0; i < Math.max(x.length, y.length); i++) if (x[i] !== y[i]) n++
  }
  return n
}

// ---------------------------------------------------------------- the web page's list (headless Chrome)
/** A small CDP client over Node's WebSocket. */
async function cdp (wsUrl) {
  const ws = new WebSocket(wsUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
  let next = 0
  const waiting = new Map()
  const handlers = new Set()
  ws.onmessage = (e) => {
    const msg = JSON.parse(String(e.data))
    if (msg.id != null && waiting.has(msg.id)) {
      const { resolve, reject } = waiting.get(msg.id)
      waiting.delete(msg.id)
      if (msg.error) reject(new Error(`${msg.error.message} ${msg.error.data || ''}`))
      else resolve(msg.result)
    } else for (const h of handlers) h(msg)
  }
  return {
    send: (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const id = ++next
      waiting.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    }),
    on: (h) => handlers.add(h),
    close: () => ws.close()
  }
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.map': 'application/json' }

async function webLists (shows, { dropFirstReleaseOf = null } = {}) {
  if (!existsSync(join(DIST, 'index.html'))) throw new Error('web/dist is missing: run pnpm build:web first')
  if (!CHROME) throw new Error('no Chrome or Edge found (set CHROME_PATH)')
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    const file = join(DIST, path === '/' ? 'index.html' : path)
    if (!file.startsWith(DIST) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end(); return }
    res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' })
    res.end(readFileSync(file))
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const origin = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}`
  const profile = mkdtempSync(join(tmpdir(), 'shiru-web-parity-'))
  const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-web-security', '--disable-extensions',
    `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'], { stdio: 'ignore' })
  try {
    const portFile = join(profile, 'DevToolsActivePort')
    for (let i = 0; i < 100 && !existsSync(portFile); i++) await new Promise((r) => setTimeout(r, 100))
    const [port, path] = readFileSync(portFile, 'utf8').trim().split(/\r?\n/)
    const c = await cdp(`ws://127.0.0.1:${port}${path}`)
    const { targetId } = await c.send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await c.send('Target.attachToTarget', { targetId, flatten: true })
    c.on(async (msg) => {
      if (msg.method !== 'Fetch.requestPaused' || msg.sessionId !== sessionId) return
      const { requestId, request } = msg.params
      try {
        if (request.url.startsWith(origin) || request.url.startsWith('data:') || request.url.startsWith('blob:')) {
          await c.send('Fetch.continueRequest', { requestId }, sessionId)
          return
        }
        let got = await answer(request.url, request.method, request.postData ?? null)
        if (dropFirstReleaseOf && request.url.endsWith(`/anime/anilist/${dropFirstReleaseOf}.json`) && got.status === 200) {
          const body = JSON.parse(got.body)
          for (const e of Object.values(body.episodes || {})) e.releases = (e.releases || []).slice(1)
          got = { ...got, body: JSON.stringify(body) }
        }
        await c.send('Fetch.fulfillRequest', {
          requestId,
          responseCode: got.status,
          responseHeaders: [{ name: 'content-type', value: got.type }, { name: 'access-control-allow-origin', value: '*' }],
          body: Buffer.from(got.body || '').toString('base64')
        }, sessionId)
      } catch (e) {
        await c.send('Fetch.failRequest', { requestId, errorReason: 'Failed' }, sessionId).catch(() => {})
      }
    })
    await c.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] }, sessionId)
    await c.send('Runtime.enable', {}, sessionId)
    const evaluate = async (expression) => (await c.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId)).result?.value
    const out = []
    for (const [i, [id, episode]] of shows.entries()) {
      const started = Date.now()
      await c.send('Page.navigate', { url: `${origin}/?run=${i}#/${id}/${episode}` }, sessionId)
      let state = ''
      for (let t = 0; t < 600 && state !== 'done' && state !== 'error'; t++) {
        await new Promise((r) => setTimeout(r, 100))
        state = await evaluate(`(() => { const m = document.querySelector('main'); return m && location.hash === '#/${id}/${episode}' ? m.dataset.state : '' })()`).catch(() => '')
      }
      const lists = await evaluate(`(async () => {
        const read = () => Object.fromEntries([...document.querySelectorAll('[data-group]')].map((g) => [g.dataset.group,
          [...g.querySelectorAll('article')].map((a) => a.dataset.hash + '|' + a.dataset.type + '|' + a.dataset.section)]))
        const out = read()
        for (const b of document.querySelectorAll('button[data-tab]')) {
          if (b.dataset.tab === 'main') continue
          b.click()
          await new Promise((r) => setTimeout(r, 60))
          Object.assign(out, read())
        }
        return out
      })()`)
      out.push({ id, episode, state, ms: Date.now() - started, lists: Object.fromEntries(GROUPS.map((g) => [g, lists?.[g] || []])) })
    }
    c.close()
    return out
  } finally {
    chrome.kill()
    server.close()
    await new Promise((r) => setTimeout(r, 500))
    try { rmSync(profile, { recursive: true, force: true }) } catch {}
  }
}

// ---------------------------------------------------------------- run
let failed = false
const fail = (msg) => { failed = true; console.log(`FAIL ${msg}`) }

// Fault 1: the comparator sees a reordered list.
{
  const a = { results: ['a|best|', 'b|default|', 'c|default|'] }
  if (diffCount(a, { results: [...a.results].reverse() }) === 0) fail('fault check: the comparator missed a reordered list')
}

const app = []
for (const [id, episode] of SAMPLE) {
  const media = await mediaOf(id)
  if (!media) { fail(`${id}: no recorded media`); continue }
  const list = await appList(media, episode)
  app.push({ id, episode, title: media.title?.romaji || String(id), rows: rowsOf(list) })
}
const web = await webLists(SAMPLE)
if (RECORD) {
  writeFileSync(FIXTURE, gzipSync(JSON.stringify(recorded)))
  console.log(`recorded ${Object.keys(recorded).length} answers -> ${FIXTURE} (${(statSync(FIXTURE).size / 1024).toFixed(0)} KB)`)
}
let totalRows = 0
let totalDiffs = 0
console.log('id       ep  rows  diffs  page ms  title')
for (const a of app) {
  const w = web.find((x) => x.id === a.id && x.episode === a.episode)
  const rows = GROUPS.reduce((n, g) => n + a.rows[g].length, 0)
  const diffs = w?.state === 'done' ? diffCount(a.rows, w.lists) : rows || 1
  totalRows += rows
  totalDiffs += diffs
  console.log(`${String(a.id).padEnd(8)} ${String(a.episode).padStart(3)} ${String(rows).padStart(5)} ${String(diffs).padStart(6)}  ${String(w?.ms ?? '-').padStart(7)}  ${a.title}${w?.state === 'done' ? '' : ` (page state: ${w?.state || 'none'})`}`)
  if (diffs) {
    for (const g of GROUPS) {
      if (JSON.stringify(a.rows[g]) === JSON.stringify(w?.lists?.[g] || [])) continue
      console.log(`   ${g}\n     app ${JSON.stringify(a.rows[g])}\n     web ${JSON.stringify(w?.lists?.[g] || [])}`)
    }
  }
  if (!rows) fail(`${a.id}:${a.episode} lists nothing on the app side: the sample must exercise rows`)
}
console.log(`shows ${app.length}, rows ${totalRows}, rows that differ ${totalDiffs}`)
if (totalDiffs) fail(`${totalDiffs} row(s) differ between the app and the web page`)

// Fault 2: the page served one release fewer for one show must differ from the app.
{
  const [id, episode] = SAMPLE.find(([sid]) => app.find((a) => a.id === sid && a.rows.results.length + a.rows.unmeasuredResults.length > 1)) || SAMPLE[0]
  const [w] = await webLists([[id, episode]], { dropFirstReleaseOf: id })
  const a = app.find((x) => x.id === id)
  if (!w || w.state !== 'done' || diffCount(a.rows, w.lists) === 0) fail(`fault check: a release removed from ${id}'s answer went unnoticed`)
  else console.log(`fault check: one release removed from ${id}'s answer -> ${diffCount(a.rows, w.lists)} row(s) differ (expected)`)
}

const pipelineMisses = [...misses].filter((k) => RECORDED.test(k))
if (misses.size) console.log(`answered 404 on both sides (not read by the list): ${[...misses].join(', ')}`)
if (backgroundRejections.size) console.log(`app background rejections (not the list): ${[...backgroundRejections].map(([k, n]) => `${k} x${n}`).join('; ')}`)
if (pipelineMisses.length) fail(`requests the list depends on were not recorded: ${pipelineMisses.join(', ')}`)
console.log(failed ? 'web-search parity: FAIL' : 'web-search parity: ok')
process.exit(failed ? 1 : 0)
