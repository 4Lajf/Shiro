// A killed app must leave nothing running. Starts a build of the app on a fresh temp profile, waits for its windows (the main one
// and the hidden download engine), kills the MAIN process outright (as a crash or the task manager would), and watches the app's
// other processes (listed once by the profile folder in their command lines, then each asked every 100 ms whether it still
// exists): the windows must be gone within WINDOWS seconds and everything within LIMIT seconds. Anything still alive after that
// is ended and the test fails naming it. Chromium's own helpers (gpu, network) end by themselves and are slow on a busy PC.
// --fetch: before the kill, the main window's outside requests are intercepted over its debug port and left waiting (as an app
// check that fakes answers has them at the moment it ends the app). Both of tonight's two-hour leftover windows (2026-11-10) came
// from such app checks.
// usage: node scripts/engine-orphan-test.mjs [--build .local/smoke/build] [--windows 6] [--limit 60] [--fetch]
// exit 0: nothing left; 1: something was left (and ended); 2: the app did not start
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { processesMatching, endLeftovers } from './smoke-leftovers.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d }
const build = resolve(arg('--build', join(root, '.local/smoke/build')))
const LIMIT_S = Number(arg('--limit', 60))
const WINDOWS_S = Number(arg('--windows', 6))
const FETCH = argv.includes('--fetch') || argv.includes('--close-then-kill')
// --close-then-kill: the ending the app check used until 2026-11-10: close the app over its debug port, wait 1.5 s, kill the main process
const CLOSE_THEN_KILL = argv.includes('--close-then-kill')
let closeApp = null
const alive = (pid) => { try { process.kill(pid, 0); return true } catch (e) { return e?.code === 'EPERM' } }
const mainCheckout = (() => { try { return resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..') } catch { return root } })()
const pkgRoot = [root, mainCheckout].find((d) => existsSync(join(d, 'electron/node_modules'))) || root
const req = createRequire(join(pkgRoot, 'electron/package.json'))
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const t0 = Date.now()
const log = (m) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s ${m}`)

if (!existsSync(join(build, 'main.js'))) { console.log(`no build at ${build} (run pnpm smoke once, or pass --build)`); process.exit(2) }
const profile = mkdtempSync(join(tmpdir(), 'shiru-orphan-'))
const marker = basename(profile)
const debugPort = FETCH ? 20000 + Math.floor(Math.random() * 20000) : null
const app = spawn(req('electron'), [join(build, 'main.js'), `--user-data-dir=${join(profile, 'profile')}`, ...(debugPort ? [`--remote-debugging-port=${debugPort}`] : [])], {
  env: { ...process.env, NODE_ENV: 'production', NODE_PATH: [join(pkgRoot, 'electron/node_modules'), join(pkgRoot, 'node_modules')].join(process.platform === 'win32' ? ';' : ':') },
  stdio: 'ignore'
})
process.on('exit', () => { try { app.kill() } catch {} })

// the app is up when it has at least two windows' processes (the main window and the engine's hidden one) and they have had time to load
let procs = []
for (let i = 0; i < 20; i++) {
  await sleep(3000)
  procs = await processesMatching(marker)
  if (procs.filter((p) => p.kind === 'renderer').length >= 2) break
}
const renderers = procs.filter((p) => p.kind === 'renderer')
if (renderers.length < 2) { log(`the app did not start its windows: ${JSON.stringify(procs)}`); await endLeftovers(marker); process.exit(2) }
await sleep(8000) // the engine connects and starts its client
let paused = 0
if (FETCH) {
  const page = (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find((t) => t.type === 'page' && /\/app\.html/.test(t.url))
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve) => { ws.onopen = resolve })
  let id = 0
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.method === 'Fetch.requestPaused') paused++ }
  closeApp = () => ws.send(JSON.stringify({ id: ++id, method: 'Browser.close' }))
  ws.send(JSON.stringify({ id: ++id, method: 'Fetch.enable', params: { patterns: [{ urlPattern: 'https://*' }] } }))
  await sleep(500)
  // outside requests of its own, so some are waiting when the main process goes
  ws.send(JSON.stringify({ id: ++id, method: 'Runtime.evaluate', params: { expression: "for (let i = 0; i < 3; i++) fetch('https://graphql.anilist.co', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{\"query\":\"{Viewer{id}}\"}' }).catch(() => {}); true" } }))
  await sleep(3000)
  log(`requests intercepted and left waiting: ${paused}`)
}
procs = await processesMatching(marker)
log(`running: ${procs.map((p) => `${p.kind} ${p.pid}`).join(', ')}`)

if (CLOSE_THEN_KILL) {
  closeApp?.()
  log('the app was asked to close')
  await sleep(1500)
}
const killedAt = Date.now()
try { process.kill(app.pid) } catch { log('the main process had already ended') }
log(`main process ${app.pid} killed`)
const goneAt = new Map()
let left = procs.filter((p) => p.pid !== app.pid)
while (left.length && Date.now() - killedAt < LIMIT_S * 1000) {
  await sleep(100)
  for (const p of left) if (!alive(p.pid)) goneAt.set(p.pid, Date.now() - killedAt)
  left = left.filter((p) => !goneAt.has(p.pid))
}
for (const p of procs) if (goneAt.has(p.pid)) log(`${p.kind} ${p.pid} gone ${(goneAt.get(p.pid) / 1000).toFixed(1)} s after the kill`)
const ended = left.length ? await endLeftovers(marker) : []
for (const p of ended) log(`${p.kind} ${p.pid} STILL RUNNING ${LIMIT_S} s after the main process was killed: ended`)
const slowWindows = procs.filter((p) => p.kind === 'renderer' && (goneAt.get(p.pid) ?? Infinity) > WINDOWS_S * 1000)
for (const p of slowWindows) if (goneAt.has(p.pid)) log(`window ${p.pid} took over ${WINDOWS_S} s to end`)
await sleep(1500)
try { rmSync(profile, { recursive: true, force: true }) } catch {}
const windowsS = Math.max(0, ...procs.filter((p) => p.kind === 'renderer' && goneAt.has(p.pid)).map((p) => goneAt.get(p.pid))) / 1000
log(ended.length || slowWindows.length ? `FAIL: ${ended.length} process(es) outlived the app, ${slowWindows.length} window(s) over ${WINDOWS_S} s` : `PASS: windows gone ${windowsS.toFixed(1)} s, everything ${((Math.max(0, ...goneAt.values())) / 1000).toFixed(1)} s after the main process was killed`)
process.exit(ended.length || slowWindows.length ? 1 : 0)
