// How long the app's process lives after it is told to exit, with nothing attached to it: no debug port, no inspector, no
// crash reporter. It is told the way app.js takes from a parent ('graceful-exit', the same code as "Exit" in the window).
//   node scripts/engine-walk-plain-exit.mjs <buildDir> <profileDir> [--n 10] [--idle 20] [--watch scripts/engine-walk-process-watch.py]
//   node scripts/engine-walk-plain-exit.mjs --bare [--n 8] [--idle 8] [--boost]
// `<buildDir>` holds a build of the app (main.js), `<profileDir>` a profile folder as engine-walk.mjs keeps them (its `profile`
// folder is the app's). `--bare` starts one window of bare Electron instead (nothing of the app; a throwaway profile): what
// this PC does to any Electron program right now. `--boost` (bare only) puts every process in Windows' "high" class just
// before quitting. One line per exit with the machine's processor load during it; `--watch` adds when each process lost its
// threads and what its last threads waited for.
import { spawn, execFile } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import os from 'node:os'

const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const flag = (f) => process.argv.includes(f)
const arg = (f, d) => { const i = process.argv.indexOf(f); return i > 0 ? process.argv[i + 1] : d }
const bare = flag('--bare')
const n = Number(arg('--n', bare ? 8 : 10))
const idle = Number(arg('--idle', bare ? 8 : 20)) * 1000
const req = createRequire(join(pkgRoot, 'electron', 'package.json'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const cpuNow = () => os.cpus().reduce((a, c) => { a.idle += c.times.idle; a.all += c.times.idle + c.times.user + c.times.sys + c.times.irq + c.times.nice; return a }, { idle: 0, all: 0 })
const loadSince = (a) => { const b = cpuNow(); return Math.round(100 * (1 - (b.idle - a.idle) / Math.max(1, b.all - a.all))) }
const childrenOf = (pid) => new Promise((done) => execFile('wmic', ['process', 'where', `ParentProcessId=${pid}`, 'get', 'ProcessId'], (e, out) => done(e ? [] : String(out).split(/\s+/).filter((x) => /^\d+$/.test(x)).map(Number))))
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }

let buildDir, profileDir
if (bare) {
  const dir = mkdtempSync(join(os.tmpdir(), 'bare-electron-'))
  buildDir = join(dir, 'app')
  profileDir = dir
  mkdirSync(buildDir)
  writeFileSync(join(buildDir, 'main.js'), [
    "const { app, BrowserWindow } = require('electron')",
    'let win',
    "app.whenReady().then(() => { win = new BrowserWindow({ width: 900, height: 600 }); win.loadURL('data:text/html,<body style=\"background:%23223\"><canvas id=c width=600 height=300></canvas><script>const x=c.getContext(\"2d\");let i=0;setInterval(()=>{x.fillStyle=\"hsl(\"+(i++%360)+\",70%,50%)\";x.fillRect(i%600,0,20,300)},50)</script>') })",
    "process.on('message', (m) => {",
    "  if (m !== 'graceful-exit') return",
    "  if (process.env.BARE_BOOST) { const os = require('os'); for (const pid of [process.pid, ...app.getAppMetrics().map((p) => p.pid)]) { try { os.setPriority(pid, os.constants.priority.PRIORITY_HIGH) } catch (e) {} } }",
    '  app.quit()',
    '})',
    ''
  ].join('\n'))
} else {
  buildDir = resolve(process.argv[2])
  profileDir = resolve(process.argv[3])
}

const all = []
for (let i = 1; i <= n; i++) {
  const child = spawn(req('electron'), [join(buildDir, 'main.js'), `--user-data-dir=${join(profileDir, 'profile')}`], {
    env: { ...process.env, NODE_ENV: 'production', ...(flag('--boost') ? { BARE_BOOST: '1' } : {}), NODE_PATH: [join(pkgRoot, 'electron/node_modules'), join(pkgRoot, 'node_modules')].join(process.platform === 'win32' ? ';' : ':') },
    stdio: ['ignore', 'ignore', 'ignore', 'ipc']
  })
  let exitedAt = null
  child.once('exit', () => { exitedAt = Date.now() })
  await sleep(idle)
  if (exitedAt) { console.log(`PLAIN n=${i} the app was gone before it was told to exit`); continue }
  const under = await childrenOf(child.pid)
  let watchOut = ''
  let watchDone = Promise.resolve()
  if (arg('--watch')) {
    const w = spawn(arg('--python', 'python'), [resolve(arg('--watch')), String(child.pid), '150'], { stdio: ['ignore', 'pipe', 'ignore'] })
    w.stdout.on('data', (d) => { watchOut += d })
    watchDone = new Promise((r) => w.on('close', r))
    await sleep(1500)
  }
  const load = cpuNow()
  const told = Date.now()
  child.send('graceful-exit')
  for (const t0 = Date.now(); !exitedAt && Date.now() - t0 < 120_000;) await sleep(50)
  const mainSeconds = exitedAt ? (exitedAt - told) / 1000 : null
  // The processes that were under it: when the last of them is gone too.
  let lastChild = exitedAt
  for (const t0 = Date.now(); Date.now() - t0 < 60_000 && under.some(alive);) { await sleep(100); lastChild = Date.now() }
  const row = { mainSeconds, allSeconds: lastChild ? Math.round((lastChild - told) / 100) / 10 : null, load: loadSince(load) }
  all.push(row)
  console.log(`PLAIN n=${i} main gone after ${mainSeconds ?? 'more than 120'} s; every process under it gone after ${row.allSeconds} s; ${under.length} processes under it; machine load during the exit ${row.load}%`)
  if (arg('--watch')) {
    await Promise.race([watchDone, sleep(5000)])
    for (const l of watchOut.split('\n').filter(Boolean)) { const at = l.indexOf(' '); console.log(`    ${((Number(l.slice(0, at)) - told) / 1000).toFixed(1)}s ${l.slice(at + 1).trim()}`) }
  }
  if (!exitedAt) { child.kill(); await sleep(3000) }
  await sleep(2000)
}
const s = all.map((r) => r.mainSeconds ?? 120)
console.log(`PLAIN summary ${bare ? 'bare Electron' : buildDir} exits=${s.length} over5=${s.filter((x) => x > 5).length} over12=${s.filter((x) => x > 12).length} longest=${Math.max(...s)} all=${JSON.stringify(s)} machineLoad=${JSON.stringify(all.map((r) => r.load))}`)
// The bare window's throwaway folder (made above) goes again.
if (bare) { try { rmSync(profileDir, { recursive: true, force: true }) } catch {} }
process.exit(0)
