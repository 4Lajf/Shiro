/**
 * The web search lists an episode exactly as the app's release modal does (owner 2026-11-02: "a web version of the same search
 * engine shiru uses - no drift"; 2026-11-03 "Finder only in the API": both list what the index server's POST /rank ranks).
 *
 * Both sides are served the same recorded /rank answers (scripts/rank-stub.fixture.json.gz: real answers of index master e2e96e4's
 * server for Sousou no Frieren, AniList 154587, episodes 1 and 4, and episode 4 ranked at 720p), and each case is listed twice:
 *   app  in Node, through the modal's own call (`loadRankedModal`, as ReleaseSearch.svelte `rankList` makes it: the app's /rank
 *        client, `rankPrefsFor` over the app's settings, the modal's resolution, no group last used, no release last selected, no
 *        hand checks). Fresh install, signed out, default settings, the case's resolution.
 *   web  the built page (web/dist) in headless Chrome with the same resolution saved in its own settings, every outside request
 *        answered from the recording, read from its DOM.
 * What it proves: the page sends the same POST /rank request as the modal (the body, preferences included, compared as JSON), and
 * renders the same answer into the same sections with the same rows in the same order (each row's release hash, Best or not, and
 * ladder section; Recommended, Seeders not confirmed, Usenet, Other language, Possibly inaccurate, Unseeded). Neither side ranks:
 * the order is the server's, so a difference is a mapping or a request that drifted.
 *
 * Fault checks (they must fail, or this test cannot fail): the comparator on a reordered list; the page served one recommended row
 * fewer; the page asked with another resolution than the modal.
 *
 *   node --import ./scripts/shiru-node-hooks.mjs scripts/web-search-parity-selftest.mjs   (needs web/dist: pnpm build:web)
 * Exit 0 = parity, 1 = a difference or a broken run.
 */
import 'fake-indexeddb/auto'
import { RELEASE_INDEX_DEFAULT_URL } from '../common/modules/seasonal/grab/releaseIndexClient.js'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { readFileSync, existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { join, dirname, extname, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const FIXTURE = join(here, 'rank-stub.fixture.json.gz')
const DIST = join(root, 'web', 'dist')
const CHROME = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium']
  .find((p) => p && existsSync(p))

const fixture = JSON.parse(gunzipSync(readFileSync(FIXTURE)).toString('utf8'))
const ID = fixture.anilistId
/** [episode, resolution]: the recorded answers. */
const CASES = [[1, '1080'], [4, '1080'], [4, '720']]
const GROUPS = ['results', 'unmeasuredResults', 'usenetResults', 'foreignResults', 'possibleResults', 'deadResults']

// ---------------------------------------------------------------- the recorded server
/** The recorded /rank answer for a request body (as scripts/rank-stub-server.mjs answers it), or null. @param {any} b */
function rankAnswer (b) {
  if (Number(b?.anilistId) !== ID) return null
  const ep = Number(b?.episode)
  const want = String(b?.prefs?.resolution ?? '1080')
  return (want === '720' && fixture.answers[`${ep}:720`]?.body) || fixture.answers[String(ep)]?.body || null
}

/** The show's media as AniList would answer the page's picker and title: only what the page reads (the list is /rank's). */
const MEDIA = { id: ID, idMal: 52991, title: { romaji: 'Sousou no Frieren', english: "Frieren: Beyond Journey's End", native: '葬送のフリーレン', userPreferred: 'Sousou no Frieren' },
  format: 'TV', episodes: 28, status: 'FINISHED', seasonYear: 2023, synonyms: [], coverImage: { medium: '', large: '', extraLarge: '', color: null },
  nextAiringEpisode: null, airingSchedule: { nodes: [] }, relations: { edges: [] }, genres: [], isAdult: false }

/** @type {Array<{ side: string, body: any }>} the /rank requests, by side */
const rankRequests = []
const misses = new Set()

/**
 * Answer one outside request: POST /rank from the recording, AniList's media, anything else 404 (the index's id files, latest.json,
 * the app's background pollers: not read by the list).
 * @param {string} url @param {string} method @param {string | null} body @param {{ side: string, dropFirstRecommended?: boolean }} o
 */
function answer (url, method, body, { side, dropFirstRecommended = false }) {
  const u = String(url)
  if (/cp\.cloudflare\.com\/generate_204/.test(u)) return { status: 204, type: 'text/plain', body: '' }
  if (method === 'OPTIONS') return { status: 204, type: 'text/plain', body: '' }
  if (u === `${RELEASE_INDEX_DEFAULT_URL}/rank` && method === 'POST') {
    let b = null
    try { b = JSON.parse(String(body || '')) } catch {}
    rankRequests.push({ side, body: b })
    let got = rankAnswer(b)
    if (!got) return { status: 404, type: 'application/json', body: '{"error":"no grab target"}' }
    if (dropFirstRecommended) got = { ...got, sections: { ...got.sections, recommended: got.sections.recommended.slice(1) } }
    return { status: 200, type: 'application/json', body: JSON.stringify(got) }
  }
  if (/^https:\/\/graphql\.anilist\.co/.test(u)) return { status: 200, type: 'application/json', body: JSON.stringify({ data: { Media: MEDIA } }) }
  misses.add(`${method} ${u.replace(/([?&]timestamp=)\d+/, '$1…')}`)
  return { status: 404, type: 'application/json', body: '{"error":"not recorded"}' }
}

globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input?.url
  const got = answer(url, init.method || 'GET', init.body ?? null, { side: 'app' })
  return new Response(got.status === 204 ? null : got.body, { status: got.status, headers: { 'content-type': got.type } })
}

// ---------------------------------------------------------------- the app's list (Node)
// The renderer's background pollers reject on their 404 answers. In the app (a browser) that is a console line; under Node it would
// end the process. Counted and printed, never read by the list.
const backgroundRejections = new Map()
const countRejection = (e) => {
  const k = String(/** @type {any} */ (e)?.message || e).slice(0, 80)
  backgroundRejections.set(k, (backgroundRejections.get(k) || 0) + 1)
}
process.on('unhandledRejection', countRejection)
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
const { ensureSeasonalSettings, updateSeasonalSettings } = await import('../common/modules/seasonal/settings.js')
ensureSeasonalSettings()
const { connectReleaseIndex, releaseIndexClient } = await import('../common/modules/seasonal/grab/releaseIndexClient.js')
const { loadRankedModal } = await import('../common/modules/seasonal/grab/rankedModal.js')
const { modalResolution, readSeederChecks } = await import('../common/modules/seasonal/grab/modalView.js')
const { lastGroupFor } = await import('../common/modules/seasonal/grab/groupAffinity.js')

// The app connects the index at start (client.js).
connectReleaseIndex({ url: RELEASE_INDEX_DEFAULT_URL })

/** The modal's list for one episode: ReleaseSearch.svelte `rankList`'s call, signed out. */
async function appList (episode, resolution) {
  updateSeasonalSettings({ resolution })
  const got = await loadRankedModal({
    client: releaseIndexClient(),
    anilistId: ID,
    episode,
    resolution: modalResolution(settings.value),
    seasonal: settings.value?.seasonal,
    app: settings.value,
    lastUsed: lastGroupFor(ID),
    lastSelected: '',
    checks: readSeederChecks()
  })
  if (got.status !== 'ok') throw new Error(`app: /rank ${got.status} for ${ID}:${episode} at ${resolution}`)
  return got.view
}

/** The comparable view of a list: per section, each row as `hash|card type|ladder section`. */
function rowsOf (list) {
  return Object.fromEntries(GROUPS.map((g) => [g, (list?.[g] || []).map((r) => `${r.hash || ''}|${g === 'results' && r.served?.cardType === 'best' ? 'best' : 'default'}|${r.ladderSection || ''}`)]))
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

/**
 * The page's lists for each case, its settings saved with the case's resolution (`webSettings.js`).
 * @param {Array<[number, string]>} cases @param {{ dropFirstRecommended?: boolean, pageResolution?: string }} [o]
 */
async function webLists (cases, { dropFirstRecommended = false, pageResolution = null } = {}) {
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
    // Chrome creates the file before it finishes writing it (EBUSY or one line on Windows): retry until both lines read
    let port, path
    for (let i = 0; i < 100 && !path; i++) {
      try { [port, path] = readFileSync(portFile, 'utf8').trim().split(/\r?\n/) } catch {}
      if (!path) await new Promise((r) => setTimeout(r, 100))
    }
    if (!path) throw new Error(`Chrome wrote no DevToolsActivePort in ${portFile}`)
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
        const got = answer(request.url, request.method, request.postData ?? null, { side: 'web', dropFirstRecommended })
        await c.send('Fetch.fulfillRequest', {
          requestId,
          responseCode: got.status,
          responseHeaders: [{ name: 'content-type', value: got.type }, { name: 'access-control-allow-origin', value: '*' }, { name: 'access-control-allow-headers', value: 'content-type' }],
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
    for (const [i, [episode, resolution]] of cases.entries()) {
      const started = Date.now()
      // The page's own saved choice (webSettings.js `shiru-web-search`), set before it loads.
      await c.send('Page.navigate', { url: `${origin}/?blank` }, sessionId)
      // The page's storage is this origin's once the blank page is the document (it was a fixed 300 ms).
      for (let t = 0; t < 6000 && await evaluate('location.search').catch(() => '') !== '?blank'; t++) await new Promise((r) => setTimeout(r, 100))
      await evaluate(`localStorage.setItem('shiru-web-search', ${JSON.stringify(JSON.stringify({ resolution: pageResolution ?? resolution, groups: settings.value.seasonal.groups, adult: settings.value.adult }))}); true`)
      await c.send('Page.navigate', { url: `${origin}/?run=${i}#/${ID}/${episode}` }, sessionId)
      let state = ''
      for (let t = 0; t < 6000 && state !== 'done' && state !== 'error'; t++) {
        await new Promise((r) => setTimeout(r, 100))
        state = await evaluate(`(() => { const m = document.querySelector('main'); return m && location.hash === '#/${ID}/${episode}' ? m.dataset.state : '' })()`).catch(() => '')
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
      out.push({ episode, resolution, state, ms: Date.now() - started, lists: Object.fromEntries(GROUPS.map((g) => [g, lists?.[g] || []])) })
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
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// Fault 1: the comparator sees a reordered list.
{
  const a = { results: ['a|best|', 'b|default|', 'c|default|'] }
  if (diffCount(a, { results: [...a.results].reverse() }) === 0) fail('fault check: the comparator missed a reordered list')
}

const app = []
for (const [episode, resolution] of CASES) {
  const before = rankRequests.length
  const list = await appList(episode, resolution)
  app.push({ episode, resolution, rows: rowsOf(list), request: rankRequests.slice(before).find((r) => r.side === 'app')?.body ?? null })
}
const beforeWeb = rankRequests.length
const web = await webLists(CASES)
const webRequests = rankRequests.slice(beforeWeb).filter((r) => r.side === 'web').map((r) => r.body)
let totalRows = 0
let totalDiffs = 0
console.log('case          rows  diffs  request  page ms')
for (const [i, a] of app.entries()) {
  const w = web[i]
  const rows = GROUPS.reduce((n, g) => n + a.rows[g].length, 0)
  const diffs = w?.state === 'done' ? diffCount(a.rows, w.lists) : rows || 1
  const wreq = webRequests.find((b) => Number(b?.episode) === a.episode && String(b?.prefs?.resolution ?? '') === a.resolution) ?? webRequests[i]
  const sameRequest = !!a.request && sameJson(a.request, wreq)
  totalRows += rows
  totalDiffs += diffs
  console.log(`${`${ID}:${a.episode}@${a.resolution}`.padEnd(13)} ${String(rows).padStart(5)} ${String(diffs).padStart(6)}  ${sameRequest ? 'same   ' : 'DIFFERS'}  ${String(w?.ms ?? '-').padStart(7)}${w?.state === 'done' ? '' : ` (page state: ${w?.state || 'none'})`}`)
  if (!sameRequest) fail(`${ID}:${a.episode}@${a.resolution}: the page's /rank request differs from the modal's\n     app ${JSON.stringify(a.request)}\n     web ${JSON.stringify(wreq)}`)
  if (diffs) {
    for (const g of GROUPS) {
      if (sameJson(a.rows[g], w?.lists?.[g] || [])) continue
      console.log(`   ${g}\n     app ${JSON.stringify(a.rows[g])}\n     web ${JSON.stringify(w?.lists?.[g] || [])}`)
    }
  }
  if (!rows) fail(`${ID}:${a.episode}@${a.resolution} lists nothing on the app side: the case must exercise rows`)
}
console.log(`cases ${app.length}, rows ${totalRows}, rows that differ ${totalDiffs}`)
if (totalDiffs) fail(`${totalDiffs} row(s) differ between the app and the web page`)

// Fault 2: the page served one recommended row fewer must differ from the app.
{
  const [w] = await webLists([CASES[0]], { dropFirstRecommended: true })
  if (!w || w.state !== 'done' || diffCount(app[0].rows, w.lists) === 0) fail('fault check: a row removed from the page\'s answer went unnoticed')
  else console.log(`fault check: one recommended row removed from the page's answer -> ${diffCount(app[0].rows, w.lists)} row(s) differ (expected)`)
}
// Fault 3: the page asking with another resolution sends another request than the modal.
{
  const before = rankRequests.length
  await webLists([CASES[1]], { pageResolution: '720' })
  const asked = rankRequests.slice(before).find((r) => r.side === 'web')?.body
  if (!asked || sameJson(asked, app[1].request)) fail('fault check: a page asking at 720p sent the modal\'s 1080p request')
  else console.log('fault check: the page asking at 720p sends another request than the modal at 1080p (expected)')
}

if (misses.size) console.log(`answered 404 (not read by the list): ${[...misses].slice(0, 12).join(', ')}${misses.size > 12 ? ` (+${misses.size - 12})` : ''}`)
if (backgroundRejections.size) console.log(`app background rejections (not the list): ${[...backgroundRejections].map(([k, n]) => `${k} x${n}`).join('; ')}`)
console.log(failed ? 'web-search parity: FAIL' : 'web-search parity: ok')
process.exit(failed ? 1 : 0)
