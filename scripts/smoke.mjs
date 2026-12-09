// `pnpm smoke`: build the desktop app, start it on a fresh throwaway profile, open the main screens and a release list, and fail on
// any error. The selftests never build or start the app (a Svelte parse error reached master on 2026-11-09); this does both.
//
//   node scripts/smoke.mjs [--skip-build] [--keep] [--out <dir>] [--fake-anilist-429 <step>]
//
// Steps: production webpack build into .local/smoke/build (scripts/smoke-webpack.cjs, cached under .local/smoke-cache); the release
// list stub (scripts/rank-stub-server.mjs) on a free port; Electron on a new temp profile with a debug port. Over that port it
// records every uncaught error, console.error and failed local file load in the window and in the torrent worker, then opens:
// what a new install opens on (the Seasonal home, asking to sign in), Home (Seasonal off), the Seasonal home (Seasonal on, AutoGrab off,
// autoplay off, the stub as the release list, downloads in a temp folder),
// Schedule, Library, Settings, Search, the release list of Sousou no Frieren episode 1 (AniList 154587, which the stub answers), and
// last the Seasonal home of a made-up signed-in account with a stored list (scripts/smoke-fixture.json; see "signed in" below).
// One screenshot each and smoke-report.json go to --out (default .local/smoke/<time>). Exit 0 (PASS) only when every screen showed its
// content in time and no error was recorded. Needs the internet for AniList (Home, Search). A step whose content did not show while
// AniList answered "too many requests" is tried once more after AniList's reset; refused again, it is NOT JUDGED: exit 3, never a PASS.
// --fake-anilist-429 <step> (a test of that path): the app's AniList requests are answered 429 during that step's first try.
import { spawn, execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, statSync, createReadStream } from 'node:fs'
import { emptyBuildDir } from './smoke-build-dir.mjs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve, dirname, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:net'
import http from 'node:http'
import { endLeftovers, processesMatching } from './smoke-leftovers.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const flag = (k) => argv.includes(k)
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d }
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
const outDir = resolve(arg('--out', join(root, '.local/smoke', stamp)))
const buildDir = join(root, '.local/smoke/build')
mkdirSync(outDir, { recursive: true })
const started = Date.now()
const HARD_LIMIT_MS = 10 * 60_000
const report = { commit: null, dirtyHash: 'clean', steps: [], errors: [], notJudged: [], ok: false }
try { report.commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root }).toString().trim() } catch {}
try {
  const dirtyDiff = execFileSync('git', ['diff', 'HEAD', '--', 'common', 'electron', 'client', 'capacitor', 'scripts'], { cwd: root, maxBuffer: 64 << 20 }).toString()
  const untracked = execFileSync('git', ['status', '--porcelain', '--untracked-files=normal', '--', 'common', 'electron', 'client', 'capacitor', 'scripts'], { cwd: root }).toString()
  const combined = dirtyDiff + '\n' + untracked
  report.dirtyHash = combined.trim() ? createHash('sha1').update(combined).digest('hex').slice(0, 12) : 'clean'
} catch {}
const log = (m) => console.log(`${((Date.now() - started) / 1000).toFixed(1).padStart(6)}s ${m}`)

// The main checkout holds node_modules when this runs from a git worktree that has none.
let mainCheckout = root
try { mainCheckout = resolve(execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root }).toString().trim(), '..') } catch {}
const pkgRoot = [root, mainCheckout].find((d) => existsSync(join(d, 'electron/node_modules'))) || root
const req = createRequire(join(pkgRoot, 'electron/package.json'))

const children = []
const cleanup = () => { for (const c of children) { try { c.kill() } catch {} } }
process.on('exit', cleanup)
// The limit is for the app's part: started after the build, which takes over 6 minutes in a new worktree with no build cache (a run
// on 2026-11-10 hit the limit while still building, next to the test suite).
let guard = null
const startGuard = () => { guard = setTimeout(() => { report.errors.push(`smoke took over ${HARD_LIMIT_MS / 60000} min after the build`); finish(1) }, HARD_LIMIT_MS) }

const freePort = () => new Promise((resolve) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)) }) })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function run (cmd, args, opts) {
  return new Promise((resolve) => {
    const c = spawn(cmd, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] })
    let tail = ''
    const keep = (d) => { tail = (tail + d.toString()).slice(-4000) }
    c.stdout.on('data', keep); c.stderr.on('data', keep)
    c.on('close', (code) => resolve({ code, tail }))
  })
}

let profileDir = null
let electron = null
let cdp = null
let mediaServer = null
const mainStderrLines = []
// How long a closed app gets to end by itself. On a PC with every processor busy a window took 16-63 s to go (measured
// 2026-11-10); the run used to kill the app's main process 4.5 s after closing it, and that left one of its windows running
// without a parent, for two hours at more than a full processor.
const EXIT_LIMIT_MS = 75_000
let finishing = false
async function finish (code) {
  if (finishing) return
  finishing = true
  clearTimeout(guard)
  try { mediaServer?.close() } catch {}
  const before = report.errors.length
  const gone = new Promise((resolve) => { if (!electron || electron.exitCode != null || electron.signalCode != null) resolve(true); else electron.once('exit', () => resolve(true)) })
  // A closing app may never answer the request itself: at most 3 s for that, then only its exit is waited for.
  try { await Promise.race([cdp?.send('Browser.close'), sleep(3000)]) } catch {}
  if (electron && !(await Promise.race([gone, sleep(EXIT_LIMIT_MS).then(() => false)]))) report.errors.push(`the app was still running ${EXIT_LIMIT_MS / 1000} s after it was closed, and was ended`)
  cleanup()
  // What this run started and is still alive, found by the run's own profile folder in its command line: ended, and named as a
  // failure of the run. Windows of an app that has just ended get 10 s to go by themselves first.
  if (profileDir) {
    const marker = basename(profileDir)
    try {
      await sleep(1500)
      if ((await processesMatching(marker)).length) {
        await sleep(10_000)
        const left = await endLeftovers(marker)
        if (left.length) report.errors.push(`${left.length} process(es) of this run were still running after the app ended, and were ended: ${left.map((x) => `${x.kind} ${x.pid}`).join(', ')}`)
      }
    } catch (e) { report.errors.push(`could not check for processes left by this run: ${e.message}`) }
  }
  if (report.errors.length > before && code !== 1) code = 1
  if (mainStderrLines.length) report.mainStderrTail = mainStderrLines.slice(-40)
  report.ok = code === 0
  report.verdict = code === 0 ? 'PASS' : code === 3 ? `NOT JUDGED (${[...new Set(report.steps.map((x) => x.notJudgedWhy).filter(Boolean))].join(', ') || 'AniList limited'})` : 'FAIL'
  report.seconds = Math.round((Date.now() - started) / 100) / 10
  writeFileSync(join(outDir, 'smoke-report.json'), JSON.stringify(report, null, 1))
  if (profileDir && !flag('--keep')) { await sleep(1000); try { rmSync(profileDir, { recursive: true, force: true }) } catch {} }
  for (const e of report.errors.slice(0, 20)) console.log(`  ERROR ${e}`)
  for (const n of report.notJudged) console.log(`  NOT JUDGED ${n}`)
  log(`${report.verdict} — ${report.steps.map((s) => `${s.name} ${s.ok ? s.ms + 'ms' : s.notJudged ? 'NOT JUDGED' : 'FAILED'}`).join(', ')}; report ${join(outDir, 'smoke-report.json')}`)
  process.exit(code)
}

// ---------- build ----------
// Which code a build is of: the commit plus the uncommitted changes. --skip-build reuses a build only of this same code (a build
// left by an earlier run of other code, such as a fault test, once passed for this one).
const codeState = () => {
  try {
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root }).toString().trim()
    const dirty = execFileSync('git', ['diff', 'HEAD', '--', 'common', 'electron', 'client', 'capacitor'], { cwd: root, maxBuffer: 64 << 20 }).toString()
    return `${head}:${createHash('sha1').update(dirty).digest('hex')}`
  } catch { return 'unknown' }
}
const stampFile = join(buildDir, 'smoke-build-of.txt')
if (!flag('--skip-build')) {
  log('building (production) into .local/smoke/build')
  const t0 = Date.now()
  const state = codeState()
  // Nothing of an earlier build stays beside this one (smoke-build-dir.mjs).
  emptyBuildDir(buildDir)
  const r = await run(process.execPath, [req.resolve('webpack-cli/bin/cli.js'), 'build', '--config', join(root, 'scripts/smoke-webpack.cjs')], {
    cwd: join(pkgRoot, 'electron'),
    env: { ...process.env, NODE_ENV: 'production', SMOKE_OUT: buildDir, SMOKE_MAIN_CHECKOUT: mainCheckout }
  })
  report.steps.push({ name: 'build', ok: r.code === 0, ms: Date.now() - t0 })
  if (r.code !== 0) { report.errors.push(`build failed:\n${r.tail}`); await finish(1) }
  writeFileSync(stampFile, state)
  log(`built in ${((Date.now() - t0) / 1000).toFixed(0)} s`)
} else {
  let built = null
  try { built = readFileSync(stampFile, 'utf8').trim() } catch {}
  if (built !== codeState()) { report.errors.push('--skip-build: the build in .local/smoke/build is of other code; run without --skip-build'); await finish(1) }
}
if (!existsSync(join(buildDir, 'main.js'))) { report.errors.push('no build: run without --skip-build'); await finish(1) }

startGuard()

// ---------- AniList's allowance ----------
// Home and Search read AniList, which allows a fixed number of requests a minute per address (30 on 2026-11-10), shared with any
// other app or run on this machine. A run started on a spent minute showed only placeholders for 30 s and failed for that reason
// alone (library-bar 5936bcc9). So the app starts once the minute is full again (or after 3 minutes, saying so in the report).
{
  const t0 = Date.now()
  let ready = false
  while (!ready && Date.now() - t0 < 180_000) {
    try {
      const res = await fetch('https://graphql.anilist.co', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ query: '{ Media(id: 1) { id } }' }) })
      const limit = Number(res.headers.get('x-ratelimit-limit'))
      const left = Number(res.headers.get('x-ratelimit-remaining'))
      ready = res.ok && (!limit || left >= limit - 3)
      if (!ready) log(`waiting for AniList's allowance (${left} of ${limit} left)`)
    } catch (e) { log(`AniList did not answer (${e.message}); asking again`) } // a network blip, not a full allowance: the app started on one failed Home
    if (!ready) await sleep(15_000)
  }
  if (!ready) report.anilistNote = 'started with AniList\'s allowance not full after 3 minutes'
}

// ---------- release list stub + app ----------
const stubPort = await freePort()
const stub = spawn(process.execPath, [join(root, 'scripts/rank-stub-server.mjs'), '--port', String(stubPort)], { stdio: 'ignore' })
children.push(stub)
const debugPort = await freePort()
profileDir = mkdtempSync(join(tmpdir(), 'shiru-smoke-'))
const downloads = join(profileDir, 'downloads')
mkdirSync(downloads)
const smokeEnv = { ...process.env, NODE_ENV: 'production', NODE_PATH: [join(pkgRoot, 'electron/node_modules'), join(pkgRoot, 'node_modules')].join(process.platform === 'win32' ? ';' : ':') }
const bundledLibmpv = join(pkgRoot, 'electron/resources/mpv', `${process.platform}-${process.arch}`, process.platform === 'win32' ? 'libmpv-2.dll' : process.platform === 'darwin' ? 'libmpv.2.dylib' : 'libmpv.so.2')
if (!smokeEnv.ELECTRON_LIBMPV_PATH && existsSync(bundledLibmpv)) smokeEnv.ELECTRON_LIBMPV_PATH = bundledLibmpv
delete smokeEnv.ELECTRON_RUN_AS_NODE
electron = spawn(req('electron'), [join(buildDir, 'main.js'), `--remote-debugging-port=${debugPort}`, `--user-data-dir=${join(profileDir, 'profile')}`], {
  env: smokeEnv,
  stdio: ['ignore', 'ignore', 'pipe']
})
const fatalMainRe = /\b(Uncaught Exception|UnhandledPromiseRejection|FATAL ERROR|A JavaScript error occurred in the main process)/
const noisyChromiumRe = /Passthrough is not supported|ERROR:gpu_|DevTools listening on|ERROR:.*sandbox|WARNING:.*angle/i
let stderrBuf = ''
electron.stderr?.on('data', (chunk) => {
  stderrBuf += chunk.toString('utf8')
  const parts = stderrBuf.split(/\r?\n/)
  stderrBuf = parts.pop() || ''
  for (const rawLine of parts) {
    const line = rawLine.trim()
    if (!line) continue
    mainStderrLines.push(line.slice(0, 400))
    if (mainStderrLines.length > 200) mainStderrLines.shift()
    if (fatalMainRe.test(line) && !noisyChromiumRe.test(line)) {
      report.errors.push(`main stderr: ${line.slice(0, 300)}`)
    }
  }
})
children.push(electron)
log(`app started (debug port ${debugPort}, stub ${stubPort}, profile ${profileDir})`)

// ---------- debug-port client ----------
async function targets () { try { return await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json() } catch { return [] } }
async function connect (url) {
  const ws = new WebSocket(url)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
  let id = 0
  const pending = new Map()
  const handlers = []
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data)
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) } else if (m.method) for (const h of handlers) h(m)
  }
  const send = (method, params = {}) => new Promise((resolve, reject) => { const n = ++id; pending.set(n, (m) => m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)); ws.send(JSON.stringify({ id: n, method, params })) })
  return { send, on: (h) => handlers.push(h), ws }
}
// Errors that say nothing about the app: Chromium's resize-loop notice, remote images and pages that failed to load.
const benign = (text) => /ResizeObserver loop/.test(text)
function watchErrors (client, where) {
  client.on((m) => {
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails
      const text = d.exception?.description || d.text
      // Where it was thrown (a rejection without a catch names no caller in its text): the top frames of the script's own stack.
      const at = (d.stackTrace?.callFrames || []).slice(0, 3).map((f) => `${f.functionName || '(anonymous)'} ${String(f.url).split('/').pop()}:${f.lineNumber + 1}:${f.columnNumber + 1}`).join(' < ')
      if (!benign(text)) report.errors.push(`${where} uncaught: ${String(text).split('\n').slice(0, 3).join(' | ')}${at ? ` [at ${at}]` : ''}`)
    } else if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'assert')) {
      const text = m.params.args.map((a) => a.value ?? a.description ?? '').join(' ')
      if (!benign(text)) report.errors.push(`${where} console.error: ${text.slice(0, 300)}`)
    } else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
      const e = m.params.entry
      // A file of the app that did not load is a broken build; a remote image or API that failed is the network's business.
      if (String(e.url || '').startsWith('file:') && !benign(e.text)) report.errors.push(`${where} failed load: ${e.url} ${e.text}`)
    }
  })
}

let page = null
for (let t0 = Date.now(); !page && Date.now() - t0 < 60_000; await sleep(200)) page = (await targets()).find((t) => t.type === 'page' && /\/app\.html/.test(t.url))
if (!page) { report.errors.push('the window never opened (60 s)'); await finish(1) }
cdp = await connect(page.webSocketDebuggerUrl)
watchErrors(cdp, 'window')
await cdp.send('Runtime.enable'); await cdp.send('Log.enable'); await cdp.send('Page.enable')
const worker = (await targets()).find((t) => t.type === 'page' && /\/background\.html/.test(t.url))
if (worker) { const w = await connect(worker.webSocketDebuggerUrl); watchErrors(w, 'torrent worker'); await w.send('Runtime.enable'); await w.send('Log.enable') }

// Every question to the window has its own limit: a window that stops answering must not stop a step's clock (11-11: a 45 s step
// waited 10 min). Each unanswered question is noted with its time, so the step can name it as its error.
const windowUnanswered = []
const withLimit = (promise, ms, what) => {
  let timer
  const limit = new Promise((resolve, reject) => { timer = setTimeout(() => { windowUnanswered.push({ at: Date.now(), ms, what }); reject(new Error(`the window did not answer within ${Math.round(ms / 1000)} s (${what})`)) }, ms) })
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer))
}
const evaluate = async (expr, ms = 15_000) => {
  const r = await withLimit(cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }), ms, 'a page question')
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
  return r.result.value
}
async function waitFor (expr, ms) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) { try { if (await evaluate(`!!(${expr})`, Math.max(1_000, Math.min(15_000, ms - (Date.now() - t0))))) return Date.now() - t0 } catch {} await sleep(100) }
  return null
}
const unansweredSince = (t0) => windowUnanswered.filter((u) => u.at >= t0)
async function clickAt (x, y) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
}
// The centre of the smallest visible element whose own text is exactly `text` (inside `scope` when given).
const centreOf = (text, scope = 'document') => evaluate(`(() => { const els = [...${scope}.querySelectorAll('*')].filter((e) => e.textContent.trim() === ${JSON.stringify(text)} && e.getBoundingClientRect().width > 0)
  .sort((a, b) => a.querySelectorAll('*').length - b.querySelectorAll('*').length); const e = els[0]; if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
async function shot (name) {
  const { data } = await withLimit(cdp.send('Page.captureScreenshot', { format: 'png' }), 15_000, 'a screenshot')
  writeFileSync(join(outDir, `${name}.png`), Buffer.from(data, 'base64'))
}
// AniList's "too many requests" (429) answers to the window, with when AniList says to ask again. A step whose content did not show
// while AniList refused is not a verdict on the app (coordinator 2026-11-10: other sessions' bursts land during runs): it is tried
// once more after AniList's reset time, and if AniList refuses again it is "not judged (AniList limited)": never a pass, never a FAIL.
const anilistRefusals = []
cdp.on((m) => {
  if (m.method !== 'Network.responseReceived' || m.params.response.status !== 429 || !/graphql\.anilist\.co/.test(m.params.response.url)) return
  const h = Object.fromEntries(Object.entries(m.params.response.headers || {}).map(([k, v]) => [k.toLowerCase(), v]))
  const resetAt = Number(h['x-ratelimit-reset']) * 1000 || (Number(h['retry-after']) ? Date.now() + Number(h['retry-after']) * 1000 : 0)
  anilistRefusals.push({ at: Date.now(), resetAt })
})
// The window's requests to the outside: AniList, pictures, everything else (coordinator 2026-11-10: two picture steps timed out on
// a busy PC with no refusal seen). A failed step lists what it was still waiting for, whether the app thought it was offline (its
// own status bar), and whether the app had stopped asking AniList: after a refusal (429) it holds every AniList request for the time
// AniList names (providers/anilist/retryWait.js), so a step that times out inside that hold says nothing about the page.
const requests = new Map()
const kindOf = (url, type) => /graphql\.anilist\.co/.test(url) ? 'anilist' : !/^https?:/.test(url) || /^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url) ? null : type === 'Image' ? 'image' : 'other'
cdp.on((m) => {
  const p = m.params
  if (m.method === 'Network.requestWillBeSent') {
    const kind = kindOf(p.request.url, p.type)
    if (kind) requests.set(p.requestId, { kind, host: new URL(p.request.url).host, at: Date.now() })
    return
  }
  const r = requests.get(p?.requestId)
  if (!r) return
  if (m.method === 'Network.responseReceived') r.status = p.response.status
  else if (m.method === 'Network.loadingFinished') r.doneAt = Date.now()
  else if (m.method === 'Network.loadingFailed') { r.doneAt = Date.now(); r.failed = p.errorText }
})
const SLEEP_MS = 61_000
/** What a step that did not show its content was waiting for, from `t0` to now. */
function waitingSummary (t0) {
  const now = Date.now()
  const asked = [...requests.values()].filter((r) => r.at >= t0)
  const open = asked.filter((r) => !r.doneAt)
  const sum = (kind) => {
    const of = asked.filter((r) => r.kind === kind)
    const pending = open.filter((r) => r.kind === kind)
    return {
      asked: of.length,
      answered: of.filter((r) => r.doneAt && !r.failed).length,
      failed: of.filter((r) => r.failed).length,
      pending: pending.length,
      oldestPendingS: pending.length ? Math.round((now - Math.min(...pending.map((r) => r.at))) / 1000) : 0,
      hosts: [...new Set(pending.map((r) => r.host))].slice(0, 4)
    }
  }
  // The app's own hold: AniList refused a request (429) within 61 s before now and none was asked after it.
  const anilist = [...requests.values()].filter((r) => r.kind === 'anilist')
  const bad = anilist.filter((r) => r.status === 429).map((r) => r.doneAt || r.at)
  const lastBad = bad.length ? Math.max(...bad) : 0
  const askedAfter = anilist.some((r) => r.at > lastBad)
  const appPacing = !!lastBad && now - lastBad < SLEEP_MS + 5_000 && !askedAfter
  return { anilist: sum('anilist'), images: sum('image'), other: sum('other'), appPacing, lastAnilistFailureS: lastBad ? Math.round((now - lastBad) / 1000) : null }
}
await cdp.send('Network.enable')
const refusedSince = (t) => anilistRefusals.filter((r) => r.at >= t)
// --fake-anilist-429 <step>: while on, every AniList request of the window is answered 429 with retry-after 5 (CDP Fetch), so the
// refusal path above runs against a real failure. The named step's first try; `<step>:both` its second try too.
// --fake-anilist-drop <step>: the step's first AniList request gets no answer (connection reset), every other one goes through: one
// failed request, to show what the app's own hold after it does to the page.
// --fake-offline <step>: for the step's first 12 s nothing outside answers AniList or the app's connection check, then all is
// normal again: the app goes offline and must come back and show the step's content by itself, with no reload.
const dropStep = arg('--fake-anilist-drop', null)
const fakeStep = arg('--fake-anilist-429', null) || dropStep
const offlineStep = arg('--fake-offline', null)
const OFFLINE_MS = 12_000
let offlineUntil = 0
let checksUnanswered = 0
let sawAppOffline = false
const appOffline = () => evaluate('!!document.querySelector(".status-bar.offline")').catch(() => false)
let faking = false
let dropped = false
if (fakeStep || offlineStep) {
  cdp.on((m) => {
    if (m.method !== 'Fetch.requestPaused') return
    const isAnilist = /graphql\.anilist\.co/.test(m.params.request.url)
    if (Date.now() < offlineUntil) {
      if (!isAnilist) checksUnanswered++
      return cdp.send('Fetch.failRequest', { requestId: m.params.requestId, errorReason: 'InternetDisconnected' }).catch(() => {})
    }
    if (!isAnilist || !fakeStep) return cdp.send('Fetch.continueRequest', { requestId: m.params.requestId }).catch(() => {})
    const drop = dropStep && faking && !dropped
    if (drop) { dropped = true; log(`${dropStep}: the step's first AniList request is left unanswered (connection reset)`) }
    const reply = drop
      ? cdp.send('Fetch.failRequest', { requestId: m.params.requestId, errorReason: 'ConnectionReset' })
      : faking && !dropStep
      ? cdp.send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: 429, responseHeaders: [{ name: 'retry-after', value: '5' }, { name: 'content-type', value: 'application/json' }, { name: 'access-control-allow-origin', value: '*' }], body: Buffer.from('{"errors":[{"message":"Too Many Requests.","status":429}]}').toString('base64') })
      : cdp.send('Fetch.continueRequest', { requestId: m.params.requestId })
    reply.catch(() => {})
  })
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*graphql.anilist.co*' }, ...(offlineStep ? [{ urlPattern: '*cp.cloudflare.com*' }] : [])] })
}

async function step (name, action, ready, ms = 20_000) {
  const t0 = Date.now()
  let ok = false
  let error = null
  faking = fakeStep === name || fakeStep === `${name}:both`
  if (offlineStep === name) {
    offlineUntil = Date.now() + OFFLINE_MS
    log(`${name}: nothing outside answers AniList or the connection check for ${OFFLINE_MS / 1000} s`)
    setTimeout(async () => { sawAppOffline = await appOffline() }, OFFLINE_MS - 1_500)
  }
  try { if (action) await action(); ok = (await waitFor(ready, ms)) != null } catch (e) { error = e.message }
  faking = false
  if (offlineStep === name) {
    log(`${name}: ${checksUnanswered} connection check(s) left unanswered; the app showed "offline" at ${(OFFLINE_MS - 1_500) / 1000} s: ${sawAppOffline}`)
    // A fake that did not take the app offline proves nothing about coming back.
    if (!sawAppOffline) report.errors.push(`${name}: --fake-offline did not take the app offline`)
  }
  let notJudged = false
  if (!ok && refusedSince(t0).length) {
    const resetAt = Math.max(...refusedSince(t0).map((r) => r.resetAt || 0))
    const waitMs = Math.min(90_000, Math.max(5_000, resetAt - Date.now() + 2_000))
    log(`${name}: AniList refused ${refusedSince(t0).length} request(s) during the step: not judged yet, trying once more in ${Math.round(waitMs / 1000)} s`)
    await sleep(waitMs)
    const t1 = Date.now()
    error = null
    // The app holds AniList requests after a refusal; a reload (or the step's own action) asks again.
    faking = fakeStep === `${name}:both`
    try { if (action) await action(); else await cdp.send('Page.reload'); ok = (await waitFor(ready, ms)) != null } catch (e) { error = e.message }
    faking = false
    if (!ok && refusedSince(t1).length) notJudged = 'AniList limited'
  }
  const waiting = ok ? null : { ...waitingSummary(t0), appOffline: await appOffline() }
  // Inside the app's own AniList hold the step's content could not come; that is not this page's verdict.
  if (!ok && !notJudged && waiting.appPacing) notJudged = 'app pacing'
  report.steps.push({ name, ok, notJudged: !!notJudged, ...(notJudged ? { notJudgedWhy: notJudged } : {}), ms: Date.now() - t0, anilistRefusals: refusedSince(t0).length, ...(waiting ? { waiting } : {}) })
  if (waiting) log(`${name}: waiting for AniList ${JSON.stringify(waiting.anilist)}, pictures ${JSON.stringify(waiting.images)}, other ${JSON.stringify(waiting.other)}, app's AniList hold ${waiting.appPacing ? `on (refused ${waiting.lastAnilistFailureS} s ago)` : 'off'}, the app thinks it is offline: ${waiting.appOffline}`)
  if (notJudged === 'app pacing') report.notJudged.push(`${name}: the app was holding AniList requests after a refusal (${waiting.lastAnilistFailureS} s ago)`)
  else if (notJudged) report.notJudged.push(`${name}: AniList refused requests on both tries`)
  else if (!ok) {
    if (error) report.errors.push(`${name}: ${error}`)
    // With the network answering, an app that says it is offline is the defect itself, named as such.
    const answered = waiting.anilist.answered + waiting.images.answered + waiting.other.answered
    report.errors.push(waiting.appOffline ? `${name}: the app thinks it is offline (${answered} outside request(s) were answered during the step) and its content did not show within ${ms / 1000} s` : `${name}: its content did not show within ${ms / 1000} s`)
    // A window that stopped answering the check's questions is the app hanging, named as such (not a slow page).
    if (unansweredSince(t0).length) report.errors.push(`${name}: the window stopped answering: ${unansweredSince(t0).length} question(s) unanswered within their limit during the step`)
  }
  await sleep(400)
  await shot(name).catch(() => {})
  log(`${name} ${ok ? `in ${Date.now() - t0} ms` : notJudged ? `NOT JUDGED (${notJudged})` : 'FAILED'}`)
  return ok
}
const nav = (label) => async () => {
  const p = await evaluate(`(() => { const e = [...document.querySelectorAll('body *')].find((x) => x.children.length === 0 && x.textContent.trim() === ${JSON.stringify(label)} && x.getBoundingClientRect().left < 80 && x.getBoundingClientRect().width > 0); if (!e) return null; const r = (e.closest('a,button,[role=button]') || e.parentElement).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
  if (!p) throw new Error(`no "${label}" in the sidebar`)
  await clickAt(p.x, p.y)
}
const visibleText = (min) => `document.querySelector('.content-wrapper, main, #app, body').innerText.length > ${min}`
const picturesOnScreen = (n) => `[...document.images].filter((i) => i.complete && i.naturalWidth > 40 && i.getBoundingClientRect().left > 70 && i.getBoundingClientRect().top < innerHeight && i.getBoundingClientRect().width > 60).length >= ${n}`

// ---------- screens ----------
// A new install opens on Home with real content and no account (owner 2026-11-10: "you should make this screen work even with no
// anilist account"): pictures on screen, the Seasonal sections with at least two shows under Airing, the original's rows below,
// and the sign-in prompt as one line, not the page.
const seasonalCards = (n) => `document.querySelectorAll('.seasonal-sections .seasonal-gallery .small-card').length >= ${n}`
await step('new-install', null, `${picturesOnScreen(6)} && ${seasonalCards(2)} && /Airing/.test(document.querySelector('.seasonal-sections')?.innerText || '') && /Sign in to see your own shows here/.test(document.body.innerText) && /Trending Now/.test(document.body.innerText) && !/to see your seasonal list/.test(document.body.innerText) && !/Migrating Your Data/.test(document.body.innerText)`, 45_000)

// Seed this profile's settings (the app's own store, read at start), then reload: autoplay off, the stub as the release list,
// downloads in the temp folder and AutoGrab off.
const seedWith = () => `(() => { const open = indexedDB.open('default'); open.onsuccess = () => { const db = open.result; if (!db.objectStoreNames.contains('general')) return db.close()
  const tx = db.transaction('general', 'readwrite'); const st = tx.objectStore('general'); const get = st.get('settings')
  get.onsuccess = () => { const v = get.result?.value || {}; st.put({ key: 'settings', value: { ...v, releaseIndexUrl: ${JSON.stringify(`http://127.0.0.1:${stubPort}`)}, rssAutoplay: false,
    torrentPathNew: ${JSON.stringify(downloads.replace(/\\/g, '/'))}, seasonal: { ...(v.seasonal || {}), autoGrab: false } } }) }
  tx.oncomplete = () => db.close() } })()`
await sleep(3000) // the app writes its first settings a moment after start
await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: seedWith() })
await cdp.send('Page.reload')
await step('home', null, picturesOnScreen(6), 45_000)
// The Seasonal sections of Home, signed out: the day's schedule or its "nothing airs" line, and shows under Airing.
await step('seasonal-home', null, `${seasonalCards(2)} && /Today/.test(document.querySelector('.seasonal-sections')?.innerText || '')`, 30_000)
await step('schedule', nav('Schedule'), `/Mon|Tue|Wed/.test(document.body.innerText) && ${visibleText(200)}`)
await step('library', nav('Library'), '!!document.querySelector(".library-page")')
await step('settings', nav('Settings'), 'document.body.innerText.includes("Settings") && document.body.innerText.includes("Player")')
await step('settings-tabs', async () => {
  const tabChecks = [
    ['Client', /Download|Client|Remote|Torrent/i],
    ['Interface', /Theme|Interface|Language|Sidebar/i],
    ['Extensions', /Extensions|Source|Repository/i],
    ['Download choice', /Resolution|Quality|Download|Release|Trusted/i],
    ['Seasonal', /Seasonal|Auto|Schedule|Episode/i],
    ['App', /App|Update|Backup|Export|Import/i],
    ['Changelog', /Changelog|Release|Version|Changes/i],
    ['Player', /Keybinds|Shortcuts|Playback|Subtitles/i]
  ]
  for (const [tab, rx] of tabChecks) {
    const p = await centreOf(tab)
    if (!p) throw new Error(`Settings tab "${tab}" not found`)
    await clickAt(p.x, p.y)
    const ok = await waitFor(`${rx}.test(document.querySelector('.settings')?.innerText || '')`, 5_000)
    if (ok == null) throw new Error(`Settings tab "${tab}" did not render expected content`)
  }
}, 'document.body.innerText.includes("Player") && /Keybinds|Shortcuts|Playback|Subtitles/i.test(document.body.innerText)', 30_000)

// Real native libmpv playback smoke step (H5): load a tiny local MKV with an embedded ASS subtitle and 2 chapters
// over loopback HTTP, verify real decoding/advancement (> 1.0s), tracks, chapters, and PNG screenshot capture.
const smokeFixtureMkv = join(root, 'scripts/fixtures/smoke-sample.mkv')
if (!existsSync(smokeFixtureMkv)) {
  report.errors.push(`mpv-playback: required fixture missing at ${smokeFixtureMkv}`)
} else {
  const mkvStat = statSync(smokeFixtureMkv)
  const mediaPort = await freePort()
  mediaServer = http.createServer((req, res) => {
    const range = req.headers.range
    if (range) {
      const m = /bytes=(\d+)-(\d*)/.exec(range)
      if (m) {
        const start = Number(m[1])
        const end = m[2] ? Math.min(Number(m[2]), mkvStat.size - 1) : mkvStat.size - 1
        res.writeHead(206, {
          'content-type': 'video/x-matroska',
          'accept-ranges': 'bytes',
          'content-range': `bytes ${start}-${end}/${mkvStat.size}`,
          'content-length': end - start + 1
        })
        createReadStream(smokeFixtureMkv, { start, end }).pipe(res)
        return
      }
    }
    res.writeHead(200, {
      'content-type': 'video/x-matroska',
      'accept-ranges': 'bytes',
      'content-length': mkvStat.size
    })
    createReadStream(smokeFixtureMkv).pipe(res)
  })
  await new Promise((resolve) => mediaServer.listen(mediaPort, '127.0.0.1', resolve))
  const mediaUrl = `http://127.0.0.1:${mediaPort}/smoke-sample.mkv`

  await step('mpv-playback', async () => {
    const mpvRes = await evaluate(`(async () => {
      if (!window.mpv || !window.mpv.supported) return { ok: false, error: 'window.mpv bridge missing' }
      const canvas = document.createElement('canvas')
      canvas.id = 'smoke-mpv-canvas'
      canvas.width = 160
      canvas.height = 90
      canvas.style.cssText = 'position:fixed;right:8px;bottom:8px;width:160px;height:90px;z-index:99999;pointer-events:none;'
      document.body.appendChild(canvas)
      try {
        window.mpv.attachCanvas('smoke-mpv-canvas')
        const initRes = await window.mpv.init({ width: 160, height: 90 })
        if (!initRes?.ok) return { ok: false, error: 'mpv.init failed: ' + (initRes?.error || initRes?.code || 'unknown') }
        await window.mpv.setProperty('mute', true)
        const loadRes = await window.mpv.load({ url: ${JSON.stringify(mediaUrl)} })
        if (!loadRes?.ok) return { ok: false, error: 'mpv.load failed: ' + (loadRes?.error || loadRes?.code || 'unknown') }
        await window.mpv.setProperty('pause', false)
        const deadline = Date.now() + 12000
        let duration = 0
        let timePos = 0
        let tracks = []
        let chapters = []
        while (Date.now() < deadline) {
          duration = Number(await window.mpv.getProperty('duration', 'double')) || 0
          timePos = Number(await window.mpv.getProperty('time-pos', 'double')) || 0
          tracks = (await window.mpv.getProperty('track-list', 'node')) || []
          chapters = (await window.mpv.getProperty('chapter-list', 'node')) || []
          if (duration > 1.5 && timePos > 1.0 && tracks.some((t) => t.type === 'video') && tracks.some((t) => t.type === 'sub')) break
          await new Promise((r) => setTimeout(r, 150))
        }
        const shotRes = await window.mpv.screenshot({ includeSubs: true })
        const bytes = shotRes?.bytes ? Array.from(shotRes.bytes) : []
        const isPng = bytes.length > 500 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47
        await window.mpv.stop()
        window.mpv.detachCanvas()
        return {
          ok: duration > 1.5 && timePos > 1.0 && tracks.some((t) => t.type === 'video') && tracks.some((t) => t.type === 'sub') && chapters.length >= 2 && isPng,
          duration,
          timePos,
          trackTypes: tracks.map((t) => t.type),
          chapterCount: chapters.length,
          pngBytes: bytes.length,
          isPng,
          pngHeadB64: isPng ? btoa(String.fromCharCode(...bytes.slice(0, 16))) : ''
        }
      } finally {
        try { await window.mpv.stop() } catch {}
        try { window.mpv.detachCanvas() } catch {}
        canvas.remove()
      }
    })()`, 25_000)
    report.mpvSmoke = mpvRes
    if (!mpvRes?.ok) {
      throw new Error(`libmpv playback check failed: ${JSON.stringify(mpvRes)}`)
    }
  }, 'true', 25_000)
}

await step('search', nav('Search'), picturesOnScreen(6), 30_000)

// The release list for Sousou no Frieren episode 1: Search for it, open the show, press Watch Now (autoplay is off, so the list stays).
const listReady = '[...document.querySelectorAll(".modal-soft .card.bg-dark.p-15")].filter((c) => c.getBoundingClientRect().width > 0 && c.innerText.trim().length > 20).length > 0'
await step('release-list', async () => {
  const input = await evaluate('(() => { const i = [...document.querySelectorAll("input")].find((x) => x.getBoundingClientRect().width > 0); if (!i) return null; const r = i.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()')
  if (!input) throw new Error('no search field')
  await clickAt(input.x, input.y)
  // A second try of this step (after an AniList refusal) finds the first try's text still in the box: select it, so typing
  // replaces it instead of adding to it ("Sousou No FriSousou No Frierenen", 2026-11-11 00:50).
  await evaluate('(() => { const i = document.activeElement; if (i && typeof i.select === "function") i.select() })()')
  await cdp.send('Input.insertText', { text: 'Sousou no Frieren' })
  if ((await waitFor('[...document.querySelectorAll("*")].some((e) => e.children.length === 0 && e.textContent.trim() === "Sousou no Frieren" && e.getBoundingClientRect().width > 0)', 20_000)) == null) throw new Error('Search found no "Sousou no Frieren"')
  await sleep(500)
  // The results re-render while AniList's answer loads and the grid moves into place (runs on 2026-11-10 measured null, or clicked
  // where the card had been): click the result once it stands still (same place twice, 300 ms apart), and again if no page opens.
  const showOpen = '[...document.querySelectorAll(".modal.show button")].some((b) => /Watch Now|Continue Now|Rewatch Now/.test(b.textContent))'
  let opened = false
  for (let attempt = 0; !opened && attempt < 3; attempt++) {
    let card = null
    for (let i = 0; i < 80; i++) {
      const now = await centreOf('Sousou no Frieren')
      if (now && card && Math.abs(now.x - card.x) < 1 && Math.abs(now.y - card.y) < 1) break
      card = now
      await sleep(300)
    }
    if (!card) throw new Error('the "Sousou no Frieren" result went away before it could be clicked')
    await clickAt(card.x, card.y)
    opened = (await waitFor(showOpen, 10_000)) != null
  }
  if (!opened) throw new Error('the show page did not open')
  // The show page slides in: click its play button only once it stands still (same place twice, 300 ms apart).
  const playAt = '(() => { const b = [...document.querySelectorAll(".modal.show button")].find((x) => /Watch Now|Continue Now|Rewatch Now/.test(x.textContent)); const r = b.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } })()'
  let play = await evaluate(playAt)
  for (let i = 0; i < 20; i++) { await sleep(300); const now = await evaluate(playAt); if (now.x === play.x && now.y === play.y) break; play = now }
  await clickAt(play.x, play.y)
}, listReady, 40_000)

// ---------- signed in, with a list ----------
// The Seasonal home of a signed-in viewer is built from their list; a profile with no list never builds it (a long runner on the
// owner's list blanked it on every launch from 945f0761 to 8111f2d5 and this run passed). So: a made-up signed-in state — a user id
// AniList does not have and an invalid token marked expired (the app then sends no token: nothing can be written to any account) —
// with a stored list of three shows from scripts/smoke-fixture.json: a long runner whose 50 listed air times are all past while its
// next episode is two days ahead, an airing show (episode 7 in two days), a finished one. Air times are set here, relative to now.
const FIXTURE_USER = 990001
const fixture = JSON.parse(readFileSync(join(root, 'scripts/smoke-fixture.json'), 'utf8'))
const nowS = Math.floor(Date.now() / 1000)
const DAY = 86_400
fixture.longRunner.airingSchedule = { nodes: Array.from({ length: 50 }, (_, i) => ({ episode: 1101 + i, airingAt: nowS - 7 * DAY * (50 - i) })) }
fixture.longRunner.nextAiringEpisode = { episode: 1151, timeUntilAiring: 2 * DAY, airingAt: nowS + 2 * DAY }
fixture.airing.airingSchedule = { nodes: Array.from({ length: 12 }, (_, i) => ({ episode: i + 1, airingAt: nowS + 2 * DAY + 7 * DAY * (i - 6) })) }
fixture.airing.nextAiringEpisode = { episode: 7, timeUntilAiring: 2 * DAY, airingAt: nowS + 2 * DAY }
const viewer = { token: 'smoke-fixture-invalid-token', expires_in: 1, reauth: true, viewer: { data: { Viewer: { id: FIXTURE_USER, name: 'Smoke', avatar: {}, mediaListOptions: { scoreFormat: 'POINT_10', animeList: { customLists: [] } } } } } }
let signedIn = false
try {
  await evaluate(`localStorage.setItem('ALviewer', ${JSON.stringify(JSON.stringify(viewer))})`)
  await cdp.send('Page.reload')
  // The app makes the account's own store on its first start signed in.
  let userDbName = null
  for (let t0 = Date.now(); !userDbName && Date.now() - t0 < 30_000; await sleep(250)) {
    userDbName = await evaluate(`indexedDB.databases().then((l) => (l.find((d) => d.name === 'anilist:${FIXTURE_USER}' || d.name === '${FIXTURE_USER}')?.name || null))`).catch(() => null)
  }
  if (!userDbName) throw new Error(`the app made no store for the signed-in account ${FIXTURE_USER} within 30 s`)
  signedIn = true
  await sleep(3000) // its first writes
  await evaluate(`(async () => {
    const req = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error) })
    const done = (tx) => new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error) })
    const now = Date.now()
    const shows = ${JSON.stringify(fixture)}
    const shared = await req(indexedDB.open('shiru-shared'))
    const stx = shared.transaction(['medias'], 'readwrite')
    for (const m of Object.values(shows)) stx.objectStore('medias').put({ key: String(m.id), value: { ...m, cachedAt: now, expiry: now + 365 * 864e5 } })
    await done(stx); shared.close()
    const entry = (id, progress, status, ago) => ({ mediaListEntry: { id, progress, repeat: 0, status, customLists: [], score: 0, updatedAt: Math.floor(now / 1000) - ago } })
    const entries = { [shows.longRunner.id]: entry(1, 1100, 'CURRENT', 0), [shows.airing.id]: entry(2, 5, 'CURRENT', 60), [shows.finished.id]: entry(3, 24, 'COMPLETED', 120) }
    const lists = [{ status: 'CURRENT', entries: [{ media: shows.longRunner.id }, { media: shows.airing.id }] }, { status: 'COMPLETED', entries: [{ media: shows.finished.id }] }]
    const user = await req(indexedDB.open(${JSON.stringify(userDbName)}))
    const fallback = await req(indexedDB.open('default'))
    const defaults = await req(fallback.transaction('general').objectStore('general').get('settings')); fallback.close()
    const tx = user.transaction(['user_lists', 'general'], 'readwrite')
    tx.objectStore('user_lists').put({ key: 'entries', value: entries })
    // the key the app reads the list under (anilist.js getUserLists: JSON of { sort, id })
    tx.objectStore('user_lists').put({ key: JSON.stringify({ sort: 'UPDATED_TIME_DESC', id: ${FIXTURE_USER} }), value: { data: { data: { MediaListCollection: { lists } } }, expiry: now + 365 * 864e5, cachedAt: now } })
    const v = defaults?.value || {}
    tx.objectStore('general').put({ key: 'settings', value: { ...v, seasonal: { ...(v.seasonal || {}), autoGrab: false } } })
    await done(tx); user.close()
  })()`)
  await cdp.send('Page.reload')
} catch (e) { report.errors.push(`signed-in setup: ${e.message}`) }
// The cards of both shows on the list that are airing, the one-time offer of automatic downloads (they are off), and not the page's
// "Couldn't load your anime list".
await step('seasonal-home-signed-in', null, `document.body.innerText.includes(${JSON.stringify(fixture.longRunner.title.userPreferred)}) && document.body.innerText.includes(${JSON.stringify(fixture.airing.title.userPreferred)}) && !/load your anime list/i.test(document.body.innerText) && (document.body.innerText.includes('Download new episodes of the shows you are watching') || document.body.innerText.includes('Auto-download off')) && ${picturesOnScreen(2)}`, 45_000)
// The account's sign-in has expired: no AniList error may follow (the notifications check sent its sign-in-only query without a
// sign-in, and "Search Failed ... 401 - Unauthorized" came up at every launch until 2026-11-10).
await sleep(5000)
if (await evaluate('/401 - Unauthorized/.test(document.body.innerText)').catch(() => false)) report.errors.push('seasonal-home-signed-in: "401 - Unauthorized" on screen: a query that needs a sign-in went out without one')

// 0 PASS; 1 FAIL (an error, or a step that failed with AniList answering); 3 NOT JUDGED: only steps AniList refused twice failed.
await finish(report.errors.length || report.steps.some((s) => !s.ok && !s.notJudged) ? 1 : report.notJudged.length ? 3 : 0)
