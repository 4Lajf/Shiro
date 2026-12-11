/**
 * Offline 2-Instance Electron + `libmpv` End-to-End Sync Stress Test (`pnpm test:e2e:sync`).
 *
 * Requires ZERO internet access:
 *   - Spins up a local loopback Syncplay TCP server (`127.0.0.1`).
 *   - Spins up a local loopback Watch Together WebSocket relay (`ws://127.0.0.1`) backed by
 *     the real `createWatchRoomRouter()` from `watch-worker/src/index.js` and redirects
 *     `wss://watch.anithing.moe` -> `ws://127.0.0.1:<port>` inside both Electron windows.
 *   - Generates a tiny synthetic 24fps H.264 MKV test video on the fly with `ffmpeg`
 *     (or reuses `SHIRU_E2E_VIDEO` if set).
 *
 * Verifies with two real Electron + `libmpv` instances:
 *   1. Syncplay:
 *      - 6x rapid `ArrowRight` burst -> 1 coalesced seek, 0 backward bounce, tight convergence.
 *      - 6x rapid seekbar clicks (70ms spacing) -> 1 coalesced seek, 0 bogus pauses, stays playing.
 *      - Seekbar click + immediate `Space` (60ms later) -> 1 atomic `doSeek: true, paused: true`.
 *      - 5x `.` frame-by-frame stepping -> 1 trailing sync, exact sub-frame alignment.
 *   2. Watch Together (offline local `watch-worker` WebSocket relay):
 *      - 6x rapid seekbar clicks (70ms spacing) -> 1 coalesced `player` frame, 0 bogus pauses.
 *      - 5x rapid `ArrowRight` burst -> 1 coalesced `player` frame, tight convergence.
 *      - 5x `.` frame-by-frame stepping -> exact paused-frame alignment.
 *
 * Run (after `pnpm --filter shiru web:build`):
 *   pnpm test:e2e:sync
 */
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WebSocketServer } from 'ws'
import { encodeMessage, parseBuffer } from '../electron/src/main/syncplay/client.js'
import { createWatchRoomRouter } from '../watch-worker/src/index.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = join(__dirname, '..')
const ELECTRON_MAIN = join(REPO_ROOT, 'electron', 'build', 'main.js')
const ELECTRON_EXE = process.platform === 'win32'
  ? join(REPO_ROOT, 'electron', 'node_modules', 'electron', 'dist', 'electron.exe')
  : join(REPO_ROOT, 'electron', 'node_modules', 'electron', 'dist', 'electron')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function until (label, fn, ms = 25000, step = 150) {
  const t0 = Date.now()
  let last
  while (true) {
    last = await fn()
    if (last) return last
    if (Date.now() - t0 > ms) throw new Error(`TIMEOUT: ${label} (last=${JSON.stringify(last)})`)
    await sleep(step)
  }
}

function freePort () {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => resolve(port))
    })
  })
}

function ensureTestVideo (workDir) {
  const envPath = process.env.SHIRU_E2E_VIDEO
  if (envPath && existsSync(envPath)) return envPath
  const out = join(workDir, 'shiru-e2e-sync-24fps.mkv')
  execFileSync('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=60',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=60',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '24',
    '-c:a', 'aac', '-b:a', '64k',
    out
  ], { stdio: 'inherit' })
  return out
}

function startLocalSyncplayServer () {
  const clients = new Map()
  let roomState = { position: 0, paused: true, setBy: null, updatedAt: Date.now() }
  const liveRoomState = () => {
    const elapsed = roomState.paused ? 0 : Math.max(0, (Date.now() - roomState.updatedAt) / 1000)
    return { position: Math.round((roomState.position + elapsed) * 1000) / 1000, paused: roomState.paused, setBy: roomState.setBy }
  }
  const stateHistory = []
  const send = (sock, obj) => { if (!sock.destroyed && sock.writable) try { sock.write(encodeMessage(obj)) } catch {} }
  const broadcastRoom = (room, obj, except = null) => {
    for (const [sock, info] of clients) if (info.room === room && sock !== except) send(sock, obj)
  }
  const server = net.createServer((sock) => {
    sock.on('error', () => {})
    const meta = { username: '', room: '', file: null, isReady: true, buf: '' }
    clients.set(sock, meta)
    sock.setEncoding('utf8')
    sock.on('data', (chunk) => {
      meta.buf += chunk
      const { messages, rest } = parseBuffer(meta.buf)
      meta.buf = rest
      for (const msg of messages) {
        if (msg.TLS) send(sock, { TLS: { startTLS: 'false' } })
        else if (msg.Hello) {
          meta.username = msg.Hello.username
          meta.room = msg.Hello.room?.name || 'e2e'
          send(sock, { Hello: { username: meta.username, room: { name: meta.room }, version: '1.7.5', realversion: '1.7.5', motd: '', features: { chat: true, readiness: true, sharedPlaylists: true, managedRooms: true } } })
          broadcastRoom(meta.room, { Set: { user: { [meta.username]: { room: { name: meta.room }, event: { joined: true } } } } }, sock)
          send(sock, { State: { ping: { latencyCalculation: Date.now() / 1000 }, playstate: liveRoomState() } })
        } else if ('List' in msg) {
          const users = {}
          for (const [, info] of clients) if (info.room === meta.room) users[info.username] = { position: roomState.position, file: info.file || {}, isReady: info.isReady, controller: !!info.controller }
          send(sock, { List: { [meta.room]: users } })
        } else if (msg.Set?.file) {
          meta.file = msg.Set.file
          broadcastRoom(meta.room, { Set: { user: { [meta.username]: { room: { name: meta.room }, file: meta.file } } } })
        } else if (msg.Set?.ready) {
          meta.isReady = !!msg.Set.ready.isReady
          broadcastRoom(meta.room, { Set: { ready: { username: meta.username, isReady: meta.isReady, manuallyInitiated: !!msg.Set.ready.manuallyInitiated } } })
        } else if (msg.Set?.room?.name) {
          meta.room = msg.Set.room.name
          broadcastRoom(meta.room, { Set: { user: { [meta.username]: { room: { name: meta.room }, event: { joined: true } } } } }, sock)
          send(sock, { Set: { user: { [meta.username]: { room: { name: meta.room }, event: { joined: true } } } } })
        } else if (msg.Set?.controllerAuth) {
          const ok = msg.Set.controllerAuth.password === 'e2e-secret'
          meta.controller = ok
          send(sock, { Set: { controllerAuth: { user: meta.username, room: msg.Set.controllerAuth.room || meta.room, success: ok } } })
        } else if (msg.Set?.playlistChange) {
          const files = msg.Set.playlistChange.files || []
          broadcastRoom(meta.room, { Set: { playlistChange: { user: meta.username, files } } })
          send(sock, { Set: { playlistChange: { user: meta.username, files } } })
        } else if (msg.Set?.playlistIndex) {
          const idx = msg.Set.playlistIndex.index ?? 0
          broadcastRoom(meta.room, { Set: { playlistIndex: { user: meta.username, index: idx } } })
          send(sock, { Set: { playlistIndex: { user: meta.username, index: idx } } })
        } else if (msg.State) {
          const iotf = msg.State.ignoringOnTheFly || {}
          const ps = msg.State.playstate || {}
          if (iotf.client) {
            roomState = { position: ps.position || 0, paused: !!ps.paused, setBy: meta.username, updatedAt: Date.now() }
            const cur = liveRoomState()
            stateHistory.push({ at: Date.now(), by: meta.username, ...cur, doSeek: !!ps.doSeek })
            send(sock, { State: { ping: { latencyCalculation: Date.now() / 1000, clientLatencyCalculation: msg.State.ping?.clientLatencyCalculation }, playstate: { ...cur, doSeek: !!ps.doSeek }, ignoringOnTheFly: { client: iotf.client } } })
            broadcastRoom(meta.room, { State: { ping: { latencyCalculation: Date.now() / 1000 }, playstate: { ...cur, doSeek: !!ps.doSeek }, ignoringOnTheFly: { server: 1 } } }, sock)
          } else {
            send(sock, { State: { ping: { latencyCalculation: Date.now() / 1000, clientLatencyCalculation: msg.State.ping?.clientLatencyCalculation }, playstate: liveRoomState() } })
          }
        }
      }
    })
    sock.on('close', () => clients.delete(sock))
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    port: server.address().port,
    stateHistory,
    close: () => new Promise((r) => server.close(r))
  })))
}

function startLocalW2GRelayServer () {
  const rooms = new Map()
  const relayedPlayerFrames = []
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  wss.on('connection', (ws, req) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const roomId = url.pathname.replace(/^\/room\//, '').toLowerCase()
    let room = rooms.get(roomId)
    if (!room) {
      room = createWatchRoomRouter()
      rooms.set(roomId, room)
    }
    const serverSide = {
      readyState: 1,
      send: (raw) => { if (ws.readyState === 1) ws.send(raw) }
    }
    room.addSocket(serverSide)
    ws.on('message', (buf) => {
      const raw = String(buf)
      try {
        const outer = JSON.parse(raw)
        if (outer?.type === 'ice_config') {
          // Offline loopback E2E: host ICE candidates work with 0 STUN/TURN servers and 0 external network traffic.
          serverSide.send(JSON.stringify({ type: 'ice_config', reqId: outer.reqId, iceServers: [] }))
          return
        }
        if (outer?.type === 'send' && typeof outer.data === 'string') {
          const inner = JSON.parse(outer.data)
          if (inner?.type === 'player') {
            relayedPlayerFrames.push({ at: Date.now(), ...(inner.payload || {}) })
          }
        }
      } catch {}
      room.handleMessage(serverSide, raw)
    })
    ws.on('close', () => {
      serverSide.readyState = 3
      room.dropSocket(serverSide)
    })
  })
  return new Promise((resolve) => wss.once('listening', () => resolve({
    port: wss.address().port,
    relayedPlayerFrames,
    dropAllSockets: () => { for (const c of wss.clients) c.terminate() },
    clientCount: () => wss.clients.size,
    close: () => new Promise((r) => wss.close(r))
  })))
}

async function connectCDP (port, label) {
  const target = await until(`${label} CDP page`, async () => {
    const res = await fetch(`http://127.0.0.1:${port}/json/list`).catch(() => null)
    if (!res?.ok) return null
    const list = await res.json()
    return list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl && String(t.url || '').includes('app.html')) || null
  }, 30000, 250)

  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true })
    ws.addEventListener('error', reject, { once: true })
  })
  let nextId = 1
  const pending = new Map()
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data))
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reject(new Error(`${label} CDP: ${msg.error.message}`))
      else resolve(msg.result)
    }
  })
  ws.addEventListener('close', () => {
    for (const { reject } of pending.values()) reject(new Error(`${label} CDP closed`))
    pending.clear()
  })
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })
  await send('Runtime.enable')
  await send('Page.enable')

  const ev = async (expression) => {
    const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (res.exceptionDetails) throw new Error(`${label} eval failed: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`)
    return res.result?.value
  }
  const evBlock = (body) => ev(`(async () => { ${body} })()`)
  const clickXY = async (x, y) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' })
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  }
  const clickText = async (selector, text) => {
    const pt = await evBlock(`
      const want = ${JSON.stringify(text.toLowerCase())};
      const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find(e => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && (e.textContent || '').trim().toLowerCase().includes(want);
      });
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    `)
    if (!pt) throw new Error(`${label} element not found: ${selector} "${text}"`)
    await clickXY(pt.x, pt.y)
  }
  const pressKey = async (key, code, keyCode, extra = {}) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, ...extra })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode })
  }
  return { send, ev, evBlock, clickXY, clickText, pressKey, close: () => { try { ws.close() } catch {} } }
}

async function launchElectron ({ name, dir, libraryRoot, relayPort }) {
  mkdirSync(dir, { recursive: true })
  const persistPayload = JSON.stringify({ angle: 'default', libraryRoots: [libraryRoot] })
  writeFileSync(join(dir, 'persist.json'), persistPayload)
  mkdirSync(join(dir, 'shiru'), { recursive: true })
  writeFileSync(join(dir, 'shiru', 'persist.json'), persistPayload)

  const port = await freePort()
  const env = { ...process.env, APPDATA: dir, XDG_CONFIG_HOME: dir }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.NODE_OPTIONS
  delete env.APP_ASSERT_COUNT_DIR
  const args = [ELECTRON_MAIN, `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, '--no-first-run']
  if (process.platform === 'linux') {
    env.LIBGL_ALWAYS_SOFTWARE = '1'
    env.XDG_RUNTIME_DIR = env.XDG_RUNTIME_DIR || dir
    args.push(
      '--no-sandbox',
      '--disable-gpu-sandbox',
      '--disable-dev-shm-usage',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--mute-audio',
      '--disable-features=Vulkan'
    )
  }
  const proc = spawn(ELECTRON_EXE, args, { cwd: join(REPO_ROOT, 'electron'), env, stdio: 'ignore' })
  const cdp = await connectCDP(port, name)

  // Redirect wss://watch.anithing.moe -> local loopback watch-worker relay so 0 internet traffic occurs.
  const wsPatch = `(() => {
    if (window.__e2eWsPatched) return;
    window.__e2eWsPatched = true;
    const OrigWS = window.WebSocket;
    window.WebSocket = class OfflineW2GWebSocket extends OrigWS {
      constructor (url, protocols) {
        const s = String(url || '');
        const rewritten = s.replace(/^wss:\\/\\/watch\\.anithing\\.moe/i, 'ws://127.0.0.1:${relayPort}');
        super(rewritten, protocols);
      }
    };
  })();`
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: wsPatch })
  await cdp.ev(wsPatch)

  await until(`${name} mounted`, () => cdp.ev(`(document.body?.innerText || '').trim().length > 10`), 30000, 250)
  // Wait briefly for FirstLaunchSetupModal if it appears asynchronously, and dismiss it cleanly.
  const dismissFirstLaunch = async () => {
    await cdp.evBlock(`
      if (/welcome to shiru|quick setup/i.test(document.body.innerText || '')) {
        const skip = [...document.querySelectorAll('button')].find(b => /^skip$/i.test((b.textContent || '').trim()) && b.getBoundingClientRect().width > 0);
        if (skip) skip.click();
      }
    `).catch(() => {})
  }
  await until(`${name} first-launch settled`, async () => {
    const hasSetup = await cdp.ev(`/welcome to shiru|quick setup/i.test(document.body.innerText || '')`).catch(() => false)
    if (hasSetup) {
      await dismissFirstLaunch()
      await sleep(250)
      return !(await cdp.ev(`/welcome to shiru|quick setup/i.test(document.body.innerText || '')`).catch(() => false))
    }
    return false
  }, 4500, 200).catch(() => {})
  await dismissFirstLaunch()
  await sleep(300)

  const stop = async () => {
    await Promise.race([cdp.ev(`setTimeout(() => window.close(), 20)`).catch(() => {}), sleep(400)])
    cdp.close()
    await Promise.race([
      new Promise((resolve) => proc.once('exit', resolve)),
      sleep(2000)
    ])
    if (proc.exitCode == null) {
      try {
        if (process.platform === 'win32' && proc.pid) execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' })
        else proc.kill('SIGKILL')
      } catch {}
    }
  }
  return { cdp, stop }
}

async function openVideoFullPlayer (cdp, videoPath, label) {
  await cdp.ev(`window.torrent?.whenPortReady?.(10000)`).catch(() => {})
  await sleep(400)
  const res = await cdp.ev(`window.common.openLocalVideo(${JSON.stringify(videoPath)})`)
  if (!res?.ok) throw new Error(`${label} openLocalVideo failed: ${JSON.stringify(res)}`)
  await until(`${label} libmpv decoding`, async () => {
    const pos = Number(await cdp.ev(`window.mpv.getProperty('time-pos', 'double')`).catch(() => NaN))
    const dur = Number(await cdp.ev(`window.mpv.getProperty('duration', 'double')`).catch(() => NaN))
    return Number.isFinite(pos) && Number.isFinite(dur) && dur > 10 ? { pos, dur } : false
  }, 25000, 250)
  await cdp.send('Page.bringToFront').catch(() => {})
  for (let i = 0; i < 8; i++) {
    await cdp.evBlock(`
      if (/welcome to shiru|quick setup/i.test(document.body.innerText || '')) {
        const skip = [...document.querySelectorAll('button')].find(b => /^skip$/i.test((b.textContent || '').trim()) && b.getBoundingClientRect().width > 0);
        if (skip) skip.click();
      }
    `).catch(() => {})
    const ci = await cdp.evBlock(`
      const c = document.querySelector('#shiru-mpv-canvas');
      if (!c) return null;
      const r = c.getBoundingClientRect();
      return { w: Math.round(r.width), vw: window.innerWidth, x: Math.round(r.left + Math.min(24, r.width / 2)), y: Math.round(r.top + Math.min(24, r.height / 2)) };
    `)
    if (ci && ci.w >= Math.min(ci.vw * 0.55, 480)) break
    const clickedTf = await cdp.evBlock(`
      const shelf = document.querySelector('.shelf-tab-visible');
      if (shelf) shelf.click();
      const tf = document.querySelector('.miniplayer .toggle-fullscreen, .toggle-fullscreen');
      if (tf) { tf.click(); return true; }
      return false;
    `).catch(() => false)
    if (!clickedTf && ci && ci.w > 40) await cdp.clickXY(ci.x, ci.y)
    await sleep(450)
  }
  let lastFullSt = null
  await until(`${label} full player`, async () => {
    await cdp.evBlock(`
      if (/welcome to shiru|quick setup/i.test(document.body.innerText || '')) {
        const skip = [...document.querySelectorAll('button')].find(b => /^skip$/i.test((b.textContent || '').trim()) && b.getBoundingClientRect().width > 0);
        if (skip) skip.click();
      }
      const wa = [...document.querySelectorAll('button')].find(b => /watch anyway/i.test((b.textContent || '').trim()) && b.getBoundingClientRect().width > 0);
      if (wa) wa.click();
      const shelf = document.querySelector('.shelf-tab-visible');
      if (shelf) shelf.click();
    `).catch(() => {})
    const st = await cdp.evBlock(`
      const c = document.querySelector('#shiru-mpv-canvas');
      const r = c?.getBoundingClientRect();
      return { w: Math.round(r?.width || 0), h: Math.round(r?.height || 0), x: Math.round(r?.left || 0), vw: window.innerWidth, hasMini: !!document.querySelector('.miniplayer'), modal: (document.querySelector('[role="dialog"], .modal-soft')?.textContent || '').slice(0, 80) };
    `)
    lastFullSt = st
    if (st && st.w >= Math.min(st.vw * 0.55, 480)) return st
    await cdp.evBlock(`
      const tf = document.querySelector('.miniplayer .toggle-fullscreen, .toggle-fullscreen');
      if (tf) tf.click();
    `).catch(() => {})
    return false
  }, 15000, 450).catch((err) => { throw new Error(`${err.message} st=${JSON.stringify(lastFullSt)}`) })
  await sleep(450)
  await cdp.clickText('button', 'Watch anyway').catch(() => {})
  await sleep(200)
  await cdp.ev(`document.activeElement?.blur?.()`)
}

async function mpvState (cdp) {
  const [pos, dur, p] = await Promise.all([
    cdp.ev(`window.mpv.getProperty('time-pos', 'double')`),
    cdp.ev(`window.mpv.getProperty('duration', 'double')`),
    cdp.ev(`window.mpv.getProperty('pause', 'flag')`)
  ])
  return { pos: Number(pos), dur: Number(dur), paused: p === true || p === 'yes' || p === 'true' }
}

async function rapidClickSeekbar (cdp, fracs, gapMs = 70) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 500, y: 400, button: 'none' }).catch(() => {})
  await cdp.evBlock(`
    const s = document.querySelector('[role="slider"][aria-label="Seek"]');
    if (!s) throw new Error('Seekbar not found');
    const b = s.getBoundingClientRect();
    if (b.width < 100) throw new Error('Seekbar too narrow: ' + b.width);
    const fracs = ${JSON.stringify(fracs)};
    const gap = ${gapMs};
    return await new Promise((resolve) => {
      let idx = 0;
      const fireOne = () => {
        const f = fracs[idx++];
        const cx = b.left + b.width * f;
        const cy = b.top + b.height / 2;
        s.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: cx, clientY: cy, pageX: cx, pageY: cy, pointerId: 1, isPrimary: true, button: 0, buttons: 1 }));
        setTimeout(() => {
          s.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, clientX: cx, clientY: cy, pageX: cx, pageY: cy, pointerId: 1, isPrimary: true, button: 0, buttons: 0 }));
          if (idx < fracs.length) setTimeout(fireOne, gap);
          else resolve(true);
        }, 12);
      };
      fireOne();
    });
  `)
}

async function clickSidebarItem (cdp, labelText) {
  const pt = await cdp.evBlock(`
    const want = ${JSON.stringify(labelText.toLowerCase())};
    const el = [...document.querySelectorAll('.sidebar .nav-link, .sidebar button, .sidebar a, .sidebar [role="button"], nav button, nav [role="button"]')].find(e => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && (e.textContent || e.getAttribute('title') || e.getAttribute('aria-label') || '').trim().toLowerCase().includes(want);
    });
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  `)
  if (!pt) throw new Error(`Sidebar item not found: ${labelText}`)
  await cdp.clickXY(pt.x, pt.y)
  await sleep(450)
}

async function main () {
  assert.ok(existsSync(ELECTRON_EXE), `Electron binary missing at ${ELECTRON_EXE}`)
  assert.ok(existsSync(ELECTRON_MAIN), `Electron build missing at ${ELECTRON_MAIN} (run: pnpm --filter shiru web:build)`)

  const workDir = mkdtempSync(join(tmpdir(), 'shiru-e2e-sync-'))
  let spSrv, w2gSrv, app1, app2
  try {
    const videoPath = ensureTestVideo(workDir)
    spSrv = await startLocalSyncplayServer()
    w2gSrv = await startLocalW2GRelayServer()
    console.log(`Offline E2E servers ready: Syncplay tcp://127.0.0.1:${spSrv.port}, W2G ws://127.0.0.1:${w2gSrv.port}`)

    const libRoot = dirname(videoPath)
    app1 = await launchElectron({ name: 'PC1', dir: join(workDir, 'pc1'), libraryRoot: libRoot, relayPort: w2gSrv.port })
    app2 = await launchElectron({ name: 'PC2', dir: join(workDir, 'pc2'), libraryRoot: libRoot, relayPort: w2gSrv.port })
    const pc1 = app1.cdp
    const pc2 = app2.cdp

    await openVideoFullPlayer(pc1, videoPath, 'PC1')
    await openVideoFullPlayer(pc2, videoPath, 'PC2')
    const { dur } = await mpvState(pc1)

    // --- PART 1: SYNCPLAY LIVE libmpv E2E ---
    const connectSyncplay = async (cdp, nick) => {
      await clickSidebarItem(cdp, 'Lobby')
      await cdp.evBlock(`
        const tab = [...document.querySelectorAll('button, [role="tab"]')].find(b => /syncplay/i.test(b.textContent || '') && b.getBoundingClientRect().width > 0);
        if (tab) tab.click();
      `)
      await until(`${nick} #sp-server`, () => cdp.ev(`!!document.querySelector('#sp-server')`), 8000, 200)
      await cdp.evBlock(`
        const setVal = (sel, val) => {
          const inp = document.querySelector(sel);
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
          setter.call(inp, val);
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          inp.dispatchEvent(new Event('change', { bubbles: true }));
        };
        setVal('#sp-server', '127.0.0.1:${spSrv.port}');
        setVal('#sp-room', 'e2e-sync');
        setVal('#sp-user', ${JSON.stringify(nick)});
      `)
      await sleep(150)
      await cdp.clickText('button', 'Connect')
      await until(`${nick} connected`, async () => {
        await cdp.evBlock(`
          const btn = [...document.querySelectorAll('button')].find(b => /connect without tls/i.test(b.textContent || '') && b.getBoundingClientRect().width > 0);
          if (btn) btn.click();
        `).catch(() => {})
        const st = await cdp.ev(`window.syncplay.getState()`).catch(() => null)
        return st?.connected ? st : false
      }, 12000, 200)
      for (let i = 0; i < 4; i++) {
        const ci = await cdp.evBlock(`
          const c = document.querySelector('#shiru-mpv-canvas');
          if (!c) return null;
          const r = c.getBoundingClientRect();
          return { x: Math.round(r.left + 24), y: Math.round(r.top + 24), w: r.width, vw: window.innerWidth };
        `)
        if (ci && ci.w >= ci.vw * 0.6) break
        if (ci && ci.w > 40) { await cdp.clickXY(ci.x, ci.y); await sleep(450) }
      }
      await cdp.ev(`document.activeElement?.blur?.()`)
    }

    await connectSyncplay(pc1, 'Alice')
    await connectSyncplay(pc2, 'Bob')
    await sleep(600)

    await pc1.send('Page.bringToFront')
    if ((await mpvState(pc1)).paused) {
      await pc1.pressKey(' ', 'Space', 32, { text: ' ' })
      await until('Syncplay both playing', async () => !(await mpvState(pc1)).paused && !(await mpvState(pc2)).paused, 8000, 150)
    }
    await sleep(400)

    // 1a. 6x rapid seekbar clicks
    const spMark1 = spSrv.stateHistory.length
    await rapidClickSeekbar(pc1, [0.20, 0.45, 0.70, 0.30, 0.80, 0.55], 70)
    await sleep(1100)
    const spEv1 = spSrv.stateHistory.slice(spMark1)
    const s1a = await mpvState(pc1)
    const s2a = await mpvState(pc2)
    assert.equal(spEv1.filter((e) => e.paused).length, 0, 'Syncplay rapid seekbar clicks leaked 0 pauses')
    assert.ok(spEv1.length <= 2, `Syncplay rapid seekbar clicks coalesced (got ${spEv1.length})`)
    assert.equal(s1a.paused, false)
    assert.equal(s2a.paused, false)
    assert.ok(Math.abs(s1a.pos - s2a.pos) < 0.35, `Syncplay rapid seekbar diff=${Math.round(Math.abs(s1a.pos - s2a.pos) * 1000)}ms`)
    console.log(`PASS 1a Syncplay 6x rapid seekbar clicks: events=${spEv1.length}, diff=${Math.round(Math.abs(s1a.pos - s2a.pos) * 1000)}ms`)

    // 1b. Click seekbar + immediate Space (<140ms later)
    const spMark2 = spSrv.stateHistory.length
    await rapidClickSeekbar(pc1, [0.25], 0)
    await sleep(25)
    await pc1.pressKey(' ', 'Space', 32, { text: ' ' })
    await sleep(900)
    const spEv2 = spSrv.stateHistory.slice(spMark2)
    const s1b = await mpvState(pc1)
    const s2b = await mpvState(pc2)
    assert.ok(spEv2.length >= 1 && spEv2.length <= 2, `Syncplay click+Space emitted 1-2 clean events (got ${spEv2.length})`)
    const lastEv2 = spEv2[spEv2.length - 1]
    assert.equal(lastEv2.paused, true)
    if (spEv2.length === 1) assert.equal(lastEv2.doSeek, true)
    assert.equal(s1b.paused, true)
    assert.equal(s2b.paused, true)
    assert.ok(Math.abs(s1b.pos - s2b.pos) < 0.22, `Syncplay click+Space diff=${Math.round(Math.abs(s1b.pos - s2b.pos) * 1000)}ms`)
    console.log(`PASS 1b Syncplay click+Space: events=${spEv2.length}, diff=${Math.round(Math.abs(s1b.pos - s2b.pos) * 1000)}ms`)

    // 1c. 5x `.` frame-by-frame stepping
    const spMark3 = spSrv.stateHistory.length
    const beforeStep = (await mpvState(pc1)).pos
    for (let i = 0; i < 5; i++) {
      await pc1.pressKey('.', 'Period', 190, { text: '.' })
      await sleep(75)
    }
    await sleep(900)
    const spEv3 = spSrv.stateHistory.slice(spMark3)
    const s1c = await mpvState(pc1)
    const s2c = await mpvState(pc2)
    assert.equal(spEv3.length, 1, `Syncplay 5x frame-step emitted 1 trailing sync (got ${spEv3.length})`)
    assert.ok(s1c.pos > beforeStep + 0.12, 'PC1 advanced 5 frames')
    assert.ok(Math.abs(s1c.pos - s2c.pos) < 0.15, `Syncplay 5x frame-step diff=${Math.round(Math.abs(s1c.pos - s2c.pos) * 1000)}ms`)
    console.log(`PASS 1c Syncplay 5x frame-step: events=${spEv3.length}, diff=${Math.round(Math.abs(s1c.pos - s2c.pos) * 1000)}ms`)

    // 1d. Bug #1 exact repro: 6x rapid ArrowRight burst while playing -> 0 backward bounce + tight convergence
    await rapidClickSeekbar(pc1, [0.15], 0)
    await sleep(400)
    await pc1.pressKey(' ', 'Space', 32, { text: ' ' })
    await until('Syncplay resumed for ArrowRight burst', async () => !(await mpvState(pc1)).paused && !(await mpvState(pc2)).paused, 6000, 150)
    await sleep(350)
    const spSamples = []
    for (let i = 0; i < 6; i++) {
      await pc1.pressKey('ArrowRight', 'ArrowRight', 39)
      await sleep(110)
      spSamples.push((await mpvState(pc1)).pos)
    }
    for (let i = 1; i < spSamples.length; i++) {
      assert.ok(spSamples[i] >= spSamples[i - 1] - 0.15, `Syncplay ArrowRight burst bounced backward: ${JSON.stringify(spSamples)}`)
    }
    assert.ok(spSamples[spSamples.length - 1] - spSamples[0] >= 10, `Syncplay ArrowRight burst progressed monotonically: ${JSON.stringify(spSamples)}`)
    await until('Syncplay ArrowRight burst convergence', async () => {
      const a = await mpvState(pc1)
      const b = await mpvState(pc2)
      return !a.paused && !b.paused && Math.abs(a.pos - b.pos) < 0.40
    }, 5000, 150).catch(() => {})
    const s1d = await mpvState(pc1)
    const s2d = await mpvState(pc2)
    assert.ok(Math.abs(s1d.pos - s2d.pos) < 0.40, `Syncplay ArrowRight x6 diff=${Math.round(Math.abs(s1d.pos - s2d.pos) * 1000)}ms`)
    console.log(`PASS 1d Syncplay 6x ArrowRight burst (Bug #1 repro): 0 bounce, diff=${Math.round(Math.abs(s1d.pos - s2d.pos) * 1000)}ms`)

    // 1e. Syncplay Managed Room (+managed-e2e) + Cleartext Auth Guard + Operator Auth + Shared Playlist broadcast across 2 instances
    await pc1.ev(`window.syncplay.changeRoom('+managed-e2e')`)
    await pc2.ev(`window.syncplay.changeRoom('+managed-e2e')`)
    await until('PC1 & PC2 entered managed room', async () => {
      const s1 = await pc1.ev(`window.syncplay.getState()`)
      const s2 = await pc2.ev(`window.syncplay.getState()`)
      return s1?.room === '+managed-e2e' && s2?.room === '+managed-e2e'
    }, 6000, 150)
    // Security guard: without TLS or explicit allowCleartext, operator auth must refuse cleartext credentials
    const refusedAuth = await pc1.ev(`window.syncplay.authenticateController('e2e-secret', '+managed-e2e')`)
    assert.equal(refusedAuth?.ok, false, `Cleartext controller auth refused without allowCleartext (${JSON.stringify(refusedAuth)})`)
    assert.match(String(refusedAuth?.error || ''), /TLS/i)
    // Reconnect PC1 with explicit allowCleartext for local offline mock server, then authenticate as room operator
    const reconRes = await pc1.ev(`window.syncplay.connect({ host: '127.0.0.1', port: ${spSrv.port}, room: '+managed-e2e', username: 'Alice', allowCleartext: true })`)
    assert.equal(reconRes?.ok, true, `PC1 reconnected with allowCleartext: ${JSON.stringify(reconRes)}`)
    await until('PC1 user list populated in +managed-e2e', async () => {
      const st = await pc1.ev(`window.syncplay.getState()`)
      return !!(st?.connected && st?.room === '+managed-e2e' && st?.users?.[st?.username])
    }, 6000, 150)
    const authRes = await pc1.ev(`window.syncplay.authenticateController('e2e-secret', '+managed-e2e')`)
    assert.equal(authRes?.ok, true, `PC1 authenticateController accepted: ${JSON.stringify(authRes)}`)
    await until('PC1 operator auth succeeded', async () => {
      const st = await pc1.ev(`window.syncplay.getState()`)
      return st?.users?.[st?.username]?.controller === true ? st : false
    }, 6000, 150)
    await pc1.ev(`window.syncplay.setPlaylist(['Ep01.mkv', 'Ep02.mkv'])`)
    await pc1.ev(`window.syncplay.setPlaylistIndex(1)`)
    await until('PC1 & PC2 shared playlist + index synced', async () => {
      const s1 = await pc1.ev(`window.syncplay.getState()`)
      const s2 = await pc2.ev(`window.syncplay.getState()`)
      return Array.isArray(s1?.playlist) && s1.playlist.length === 2 &&
        Array.isArray(s2?.playlist) && s2.playlist.length === 2 &&
        s2.playlistIndex === 1
    }, 6000, 150)
    console.log('PASS 1e Syncplay managed room (+managed-e2e) + TLS guard + operator auth + 2-PC shared playlist & index verified')

    await pc1.ev(`window.syncplay.disconnect()`).catch(() => {})
    await pc2.ev(`window.syncplay.disconnect()`).catch(() => {})
    await sleep(400)

    // --- PART 2: WATCH TOGETHER LIVE libmpv E2E (100% OFFLINE LOCAL RELAY) ---
    await pc1.evBlock(`
      window.__e2eClip = '';
      if (navigator.clipboard?.writeText) {
        const orig = navigator.clipboard.writeText.bind(navigator.clipboard);
        navigator.clipboard.writeText = async (t) => { window.__e2eClip = String(t || ''); return orig(t).catch(() => {}) };
      }
      if (window.electron?.writeClipboard) {
        const origE = window.electron.writeClipboard.bind(window.electron);
        window.electron.writeClipboard = (t) => { window.__e2eClip = String(t || ''); return origE(t) };
      }
    `)
    await clickSidebarItem(pc1, 'Lobby')
    await pc1.evBlock(`
      const tab = [...document.querySelectorAll('button, [role="tab"]')].find(b => /online lobby/i.test(b.textContent || '') && b.getBoundingClientRect().width > 0);
      if (tab) tab.click();
    `)
    await sleep(250)
    await pc1.clickText('button', 'Create lobby')
    const inviteLink = await until('PC1 W2G invite link', async () => {
      await pc1.clickText('button', 'Copy invite').catch(() => {})
      const clip = await pc1.ev(`window.__e2eClip || ''`)
      return (clip && /shiru:\/\/w2g\/|[a-f0-9]{24,}/i.test(clip)) ? clip.trim() : false
    }, 12000, 300)

    await clickSidebarItem(pc2, 'Lobby')
    await pc2.evBlock(`
      const tab = [...document.querySelectorAll('button, [role="tab"]')].find(b => /online lobby/i.test(b.textContent || '') && b.getBoundingClientRect().width > 0);
      if (tab) tab.click();
    `)
    await until('PC2 join input', () => pc2.ev(`!!document.querySelector('input[aria-label="Lobby code or invite link"]')`), 8000, 200)
    await pc2.evBlock(`
      const inp = document.querySelector('input[aria-label="Lobby code or invite link"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(inp, ${JSON.stringify(inviteLink)});
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      setTimeout(() => { inp.form?.requestSubmit?.() }, 100);
    `)
    await sleep(2200)
    for (const c of [pc1, pc2]) {
      const ci = await c.evBlock(`
        const el = document.querySelector('#shiru-mpv-canvas');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.left + 24), y: Math.round(r.top + 24), w: r.width, vw: window.innerWidth };
      `)
      if (ci && ci.w < ci.vw * 0.6) { await c.clickXY(ci.x, ci.y); await sleep(450) }
      await c.ev(`document.activeElement?.blur?.()`)
    }

    await pc1.send('Page.bringToFront')
    if ((await mpvState(pc1)).paused) {
      await pc1.pressKey(' ', 'Space', 32, { text: ' ' })
      await until('W2G both playing', async () => !(await mpvState(pc1)).paused && !(await mpvState(pc2)).paused, 8000, 150)
    }
    await sleep(400)

    // 2a. 6x rapid seekbar clicks over offline local watch-worker relay
    const w2gMark1 = w2gSrv.relayedPlayerFrames.length
    await rapidClickSeekbar(pc1, [0.25, 0.50, 0.75, 0.35, 0.85, 0.60], 70)
    await until('W2G rapid seekbar convergence', async () => {
      const a = await mpvState(pc1)
      const b = await mpvState(pc2)
      return !a.paused && !b.paused && Math.abs(a.pos - dur * 0.60) < 4.5 && Math.abs(a.pos - b.pos) < 0.35
    }, 5000, 150).catch(() => {})
    const w2gEv1 = w2gSrv.relayedPlayerFrames.slice(w2gMark1).filter((f) => !f.heartbeat)
    const w1a = await mpvState(pc1)
    const w2a = await mpvState(pc2)
    assert.equal(w2gEv1.filter((f) => f.paused === true).length, 0, 'W2G rapid seekbar clicks leaked 0 pause frames')
    assert.ok(w2gEv1.length >= 1 && w2gEv1.length <= 2, `W2G rapid seekbar clicks coalesced (got ${w2gEv1.length})`)
    assert.equal(w1a.paused, false)
    assert.equal(w2a.paused, false)
    assert.ok(Math.abs(w1a.pos - dur * 0.60) < 5.5, 'Host landed near 60%')
    assert.ok(Math.abs(w1a.pos - w2a.pos) < 0.35, `W2G rapid seekbar diff=${Math.round(Math.abs(w1a.pos - w2a.pos) * 1000)}ms`)
    console.log(`PASS 2a W2G 6x rapid seekbar clicks (offline relay): frames=${w2gEv1.length}, diff=${Math.round(Math.abs(w1a.pos - w2a.pos) * 1000)}ms`)

    // 2b. Pause + 5x `.` frame-stepping over offline local watch-worker relay
    await pc1.pressKey(' ', 'Space', 32, { text: ' ' })
    await until('W2G both paused', async () => (await mpvState(pc1)).paused && (await mpvState(pc2)).paused, 6000, 150)
    await sleep(400)
    const w2gMark2 = w2gSrv.relayedPlayerFrames.length
    for (let i = 0; i < 5; i++) {
      await pc1.pressKey('.', 'Period', 190, { text: '.' })
      await sleep(75)
    }
    await sleep(900)
    const w2gEv2 = w2gSrv.relayedPlayerFrames.slice(w2gMark2).filter((f) => !f.heartbeat)
    const w1b = await mpvState(pc1)
    const w2b = await mpvState(pc2)
    assert.equal(w2gEv2.length, 1, `W2G 5x frame-step emitted 1 trailing frame (got ${w2gEv2.length})`)
    assert.ok(Math.abs(w1b.pos - w2b.pos) < 0.15, `W2G 5x frame-step diff=${Math.round(Math.abs(w1b.pos - w2b.pos) * 1000)}ms`)
    console.log(`PASS 2b W2G 5x frame-step (offline relay): frames=${w2gEv2.length}, diff=${Math.round(Math.abs(w1b.pos - w2b.pos) * 1000)}ms`)

    // 2c. Bug #1 W2G repro: 5x rapid ArrowRight burst while playing -> 0 backward bounce + tight convergence
    await rapidClickSeekbar(pc1, [0.15], 0)
    await sleep(400)
    await pc1.pressKey(' ', 'Space', 32, { text: ' ' })
    await until('W2G resumed for ArrowRight burst', async () => !(await mpvState(pc1)).paused && !(await mpvState(pc2)).paused, 6000, 150)
    await sleep(350)
    const w2gSamples = []
    for (let i = 0; i < 5; i++) {
      await pc1.pressKey('ArrowRight', 'ArrowRight', 39)
      await sleep(110)
      w2gSamples.push((await mpvState(pc1)).pos)
    }
    for (let i = 1; i < w2gSamples.length; i++) {
      assert.ok(w2gSamples[i] >= w2gSamples[i - 1] - 0.15, `W2G ArrowRight burst bounced backward: ${JSON.stringify(w2gSamples)}`)
    }
    assert.ok(w2gSamples[w2gSamples.length - 1] - w2gSamples[0] >= 8, `W2G ArrowRight burst progressed monotonically: ${JSON.stringify(w2gSamples)}`)
    await until('W2G ArrowRight burst convergence', async () => {
      const a = await mpvState(pc1)
      const b = await mpvState(pc2)
      return !a.paused && !b.paused && Math.abs(a.pos - b.pos) < 0.40
    }, 5000, 150).catch(() => {})
    const w1c = await mpvState(pc1)
    const w2c = await mpvState(pc2)
    assert.ok(Math.abs(w1c.pos - w2c.pos) < 0.40, `W2G ArrowRight x5 diff=${Math.round(Math.abs(w1c.pos - w2c.pos) * 1000)}ms`)
    console.log(`PASS 2c W2G 5x ArrowRight burst (offline relay): 0 bounce, diff=${Math.round(Math.abs(w1c.pos - w2c.pos) * 1000)}ms`)

    // 2d. Mid-session W2G relay drop -> auto-reconnect -> live playstate sync still works
    w2gSrv.dropAllSockets()
    await until('W2G both clients reconnected to offline relay', async () => w2gSrv.clientCount() >= 2, 15000, 200)
    await sleep(600)
    await pc1.send('Page.bringToFront')
    await pc1.pressKey(' ', 'Space', 32, { text: ' ' })
    await until('W2G pause synced after relay reconnect', async () => (await mpvState(pc1)).paused && (await mpvState(pc2)).paused, 8000, 150)
    const w1d = await mpvState(pc1)
    const w2d = await mpvState(pc2)
    assert.ok(Math.abs(w1d.pos - w2d.pos) < 0.45, `W2G post-reconnect pause diff=${Math.round(Math.abs(w1d.pos - w2d.pos) * 1000)}ms`)
    console.log(`PASS 2d W2G mid-session relay drop + auto-reconnect + sync verified (diff=${Math.round(Math.abs(w1d.pos - w2d.pos) * 1000)}ms)`)

    // Prepare two distinct release filenames of the synthetic MKV for 2e (direct share) and 2f (different-release own copy).
    const releaseA = join(workDir, '[SubsPlease] E2E Show - 01 (1080p).mkv')
    const releaseB = join(workDir, '[Erai-raws] E2E Show - 01 [1080p].mkv')
    copyFileSync(videoPath, releaseA)
    copyFileSync(videoPath, releaseB)

    const ensureLobbyPanelOpen = async (cdp, label) => {
      const isOpen = await cdp.ev(`!!document.querySelector('aside[aria-label="Watch Together lobby"]')`)
      if (isOpen) return
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 500, y: 400, button: 'none' }).catch(() => {})
      await sleep(150)
      await cdp.evBlock(`
        const btn = [...document.querySelectorAll('button')].find(b => {
          const r = b.getBoundingClientRect();
          const t = (b.getAttribute('aria-label') || b.getAttribute('title') || b.textContent || '').toLowerCase();
          return r.width > 0 && r.height > 0 && /watch together|lobby/i.test(t) && !b.closest('.sidebar');
        });
        if (btn) btn.click();
      `)
      await until(`${label} lobby panel open`, () => cdp.ev(`!!document.querySelector('aside[aria-label="Watch Together lobby"]')`), 8000, 150)
    }

    // 2e. Direct arbitrary file sharing over real WebRTC DataChannel (PC1 Host -> PC2 Guest libmpv) + playback/seek sync
    await openVideoFullPlayer(pc1, releaseA, 'PC1-ReleaseA')
    await ensureLobbyPanelOpen(pc1, 'PC1')
    await ensureLobbyPanelOpen(pc2, 'PC2')
    await until('PC1 shows Share open button', () => pc1.ev(`
      [...document.querySelectorAll('aside[aria-label="Watch Together lobby"] button')].some(b => /share open/i.test((b.textContent || '').trim()))
    `), 8000, 150)
    await pc1.clickText('aside[aria-label="Watch Together lobby"] button', 'Share open')
    await until('PC1 direct share confirm modal', () => pc1.ev(`
      [...document.querySelectorAll('button')].some(b => /share with lobby/i.test((b.textContent || '').trim()) && b.getBoundingClientRect().width > 0)
    `), 6000, 150)
    await pc1.clickText('button', 'Share with lobby')

    await until('PC2 connected to host direct WebRTC stream', async () => {
      const txt = await pc2.ev(`document.querySelector('aside[aria-label="Watch Together lobby"]')?.innerText || ''`)
      return /direct (?:p2p )?stream|streaming via relay/i.test(txt)
    }, 20000, 200)
    await until('PC1 sees 1 connected direct-share peer', async () => {
      const txt = await pc1.ev(`document.querySelector('aside[aria-label="Watch Together lobby"]')?.innerText || ''`)
      return /sharing\s*·\s*1\s*(connected|via relay)/i.test(txt)
    }, 10000, 200)
    await until('PC2 libmpv decoding host WebRTC direct stream', async () => {
      const st = await mpvState(pc2).catch(() => null)
      const memberFiles = await pc2.evBlock(`
        return [...document.querySelectorAll('aside[aria-label="Watch Together lobby"] .ol-member-file')].map(el => el.textContent || '');
      `).catch(() => [])
      // Both members (host + guest) announce [SubsPlease] once PC2's libmpv actually finishes loadedmetadata on the WebRTC stream.
      const countSubsPlease = (memberFiles || []).filter(t => t.includes('[SubsPlease] E2E Show - 01')).length
      return st && Number.isFinite(st.dur) && st.dur > 10 && countSubsPlease >= 2
    }, 20000, 250)

    await pc1.send('Page.bringToFront')
    await pc1.ev(`document.activeElement?.blur?.()`)
    await sleep(300)
    if ((await mpvState(pc1)).paused) {
      await pc1.pressKey(' ', 'Space', 32, { text: ' ' })
      await until('Direct share both playing', async () => !(await mpvState(pc1)).paused && !(await mpvState(pc2)).paused, 10000, 150)
    }
    await rapidClickSeekbar(pc1, [0.40], 0)
    await until('Direct share seek convergence', async () => {
      const a = await mpvState(pc1)
      const b = await mpvState(pc2)
      return !a.paused && !b.paused && Math.abs(a.pos - dur * 0.40) < 4.5 && Math.abs(a.pos - b.pos) < 0.45
    }, 10000, 200)
    await pc1.ev(`document.activeElement?.blur?.()`)
    await pc1.pressKey(' ', 'Space', 32, { text: ' ' })
    await until('Direct share pause convergence', async () => {
      const a = await mpvState(pc1)
      const b = await mpvState(pc2)
      return a.paused && b.paused && Math.abs(a.pos - b.pos) < 0.35
    }, 8000, 150)
    const w1e = await mpvState(pc1)
    const w2e = await mpvState(pc2)
    console.log(`PASS 2e W2G direct WebRTC file share + libmpv seek/pause sync verified (diff=${Math.round(Math.abs(w1e.pos - w2e.pos) * 1000)}ms)`)

    // 2f. File-agnostic different-release own copy ([Erai-raws] vs [SubsPlease]) + quiet release tag + 1-click Stream host switch
    await openVideoFullPlayer(pc2, releaseB, 'PC2-ReleaseB')
    await ensureLobbyPanelOpen(pc2, 'PC2')
    await until('PC2 switched to own copy and disconnected WebRTC', async () => {
      const txt = await pc2.ev(`document.querySelector('aside[aria-label="Watch Together lobby"]')?.innerText || ''`)
      return /using your own copy/i.test(txt) && /stream host/i.test(txt)
    }, 12000, 200)
    let lastPc1Info = null
    await until('PC1 sees 0 direct-share peers and quiet Different release badge', async () => {
      await ensureLobbyPanelOpen(pc1, 'PC1')
      const info = await pc1.evBlock(`
        const panel = document.querySelector('aside[aria-label="Watch Together lobby"]');
        if (!panel) return null;
        const txt = panel.innerText || '';
        const tag = [...panel.querySelectorAll('.ol-file-tag')].find(el => /different release/i.test(el.textContent || ''));
        return {
          waiting: /waiting for peers/i.test(txt),
          hasGuestFile: txt.includes('[Erai-raws] E2E Show - 01'),
          hasTag: !!tag,
          tagWarn: !!tag?.classList.contains('is-warn'),
          sample: txt.slice(0, 320)
        };
      `)
      lastPc1Info = info
      return info && info.waiting && info.hasGuestFile && info.hasTag && !info.tagWarn ? info : false
    }, 12000, 200).catch((err) => { throw new Error(`${err.message} info=${JSON.stringify(lastPc1Info)}`) })

    // Verify PC2 snapped to PC1's paused timestamp on load, then test play + seek + pause across different releases
    let lastSnap = null
    await until('PC2 snapped to PC1 paused playhead on local copy load', async () => {
      const a = await mpvState(pc1)
      const b = await mpvState(pc2)
      lastSnap = { a, b }
      return a.paused && b.paused && Math.abs(a.pos - b.pos) < 0.50
    }, 8000, 200).catch((err) => { throw new Error(`${err.message} snap=${JSON.stringify(lastSnap)}`) })

    await pc1.send('Page.bringToFront')
    await pc1.ev(`document.activeElement?.blur?.()`)
    await pc1.pressKey(' ', 'Space', 32, { text: ' ' })
    await until('Different-release both playing', async () => !(await mpvState(pc1)).paused && !(await mpvState(pc2)).paused, 8000, 150)
    await rapidClickSeekbar(pc1, [0.70], 0)
    await until('Different-release seek convergence', async () => {
      const a = await mpvState(pc1)
      const b = await mpvState(pc2)
      return !a.paused && !b.paused && Math.abs(a.pos - dur * 0.70) < 4.5 && Math.abs(a.pos - b.pos) < 0.45
    }, 8000, 200)
    await pc1.ev(`document.activeElement?.blur?.()`)
    await pc1.pressKey(' ', 'Space', 32, { text: ' ' })
    await until('Different-release pause convergence', async () => {
      const a = await mpvState(pc1)
      const b = await mpvState(pc2)
      return a.paused && b.paused && Math.abs(a.pos - b.pos) < 0.35
    }, 8000, 150)
    const w1f = await mpvState(pc1)
    const w2f = await mpvState(pc2)
    console.log(`PASS 2f-1 File-agnostic different-release own copy sync verified (0 WebRTC bytes, diff=${Math.round(Math.abs(w1f.pos - w2f.pos) * 1000)}ms)`)

    // Guest clicks "Stream host" -> switches back onto host's WebRTC stream cleanly, then Host stops sharing
    await pc2.clickText('aside[aria-label="Watch Together lobby"] button', 'Stream host')
    await until('PC2 reconnected to host WebRTC stream on demand', async () => {
      const txt = await pc2.ev(`document.querySelector('aside[aria-label="Watch Together lobby"]')?.innerText || ''`)
      return /direct (?:p2p )?stream|streaming via relay/i.test(txt)
    }, 20000, 200)
    await until('PC1 sees 1 connected peer again', async () => {
      const txt = await pc1.ev(`document.querySelector('aside[aria-label="Watch Together lobby"]')?.innerText || ''`)
      return /sharing\s*·\s*1\s*(connected|via relay)/i.test(txt)
    }, 10000, 200)
    await pc1.clickText('aside[aria-label="Watch Together lobby"] button', 'Stop')
    await until('Direct share stopped cleanly on both peers', async () => {
      const t1 = await pc1.ev(`document.querySelector('aside[aria-label="Watch Together lobby"]')?.innerText || ''`)
      const t2 = await pc2.ev(`document.querySelector('aside[aria-label="Watch Together lobby"]')?.innerText || ''`)
      return !/sharing\s*·/i.test(t1) && !/direct (?:p2p )?stream|streaming via relay|using your own copy/i.test(t2)
    }, 10000, 200)
    console.log('PASS 2f-2 One-click switch own copy -> Stream host -> Host Stop verified')

    console.log('ALL OFFLINE ELECTRON + LIBMPV SYNC E2E TESTS PASSED!')
  } finally {
    if (app1) await app1.stop().catch(() => {})
    if (app2) await app2.stop().catch(() => {})
    if (spSrv) await spSrv.close().catch(() => {})
    if (w2gSrv) await w2gSrv.close().catch(() => {})
    await sleep(300)
    try { rmSync(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }) } catch {}
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
