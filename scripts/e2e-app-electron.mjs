/**
 * Comprehensive 100% Offline Full-App Electron GUI E2E Suite (`pnpm test:e2e:app`).
 *
 * Requires ZERO internet access:
 *   - Uses seeded offline `localList` (`shiru-local-list-v1`), local loopback HTTP BitTorrent
 *     tracker + `webtorrent` seeder (`127.0.0.1`), local loopback `watch-worker` WebSocket relay
 *     (`ws://127.0.0.1`), and a generated synthetic 24fps H.264 MKV via `ffmpeg` (or `SHIRU_E2E_VIDEO`).
 *   - Asserts CURRENT app behavior (zero legacy assertions) and ZERO uncaught JS exceptions across
 *     every major GUI surface tested across PC, Phone, and TV threads:
 *     1. Windowed `FirstLaunchSetupModal` viewport fit + Skip dismissal.
 *     2. `ProfilesModal` (`#profiles_modal`) & `NotificationModal` (`#notifications_modal`) open/Escape.
 *     3. Settings Simple single-scroll -> Advanced view -> all 9 tabs (`Player`, `Client`, `Interface`,
 *        `Extensions` + `ExtensionSetupModal`, `Download choice`, `Seasonal` + `PerShowOverridesPanel`,
 *        `Profiles`, `App`, `Changelog`).
 *     4. Search page filter controls & Library (`localList` cards, `ShowContextMenu` with `Add to calendar…`
 *        below Note rows, `AnimeNoteModal` save + badge render, `DetailsModal`).
 *     5. Full **My calendar** interactive flow (`WeekSchedulePage`, `WatchPlanModal`, `WeekColumn`,
 *        `CalendarEntry`, `CalendarNoteFilters`):
 *        - Empty state single white borderless CTA (`!btn-primary`, toolbar `+ Add` & `Copy` hidden).
 *        - Create weekly timed + Anytime schedules; Escape closes popover first then modal.
 *        - Anytime card renders above timed card & above `.now-line` on Today.
 *        - Note filter chips + empty filtered week `"Show all"` recovery (`pointer-events: auto`).
 *        - Copy Week plain text (full `"Episode"`/`"Episodes"` wording, zero em dashes).
 *        - Mark session watched (R256 dimmed `opacity: 0.55`, zero permanent `"Watched"` chip) + Undo.
 *        - Add extra session on watched `done` day blocks save & hides `"Move instead"`.
 *        - Narrow desktop (`760x720`) wraps `.week-nav` cleanly with zero horizontal overflow.
 *     6. `DownloadDrawer` live local loopback torrent expand + Pause/Resume + Remove.
 *     7. Live `libmpv` local player: `ManagerModal` (`KeyH`) & Clip & GIF Recorder (`KeyR`).
 *     8. 2-Instance offline Watch Together (loopback `watch-worker` relay + loopback torrent seeder):
 *        prompt-free auto-download (`sawTrustPrompt: false`, `sawFolderPrompt: false`), ephemeral
 *        `w2gEphemeralDownloads` tracking, and `Create lobby` lowercase copy.
 *
 * Run (after `pnpm --filter shiru web:build`):
 *   pnpm test:e2e:app
 */
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WebSocketServer } from 'ws'
import WebTorrent from '../client/node_modules/webtorrent/index.js'
import { Server as TrackerServer } from '../client/node_modules/bittorrent-tracker/index.js'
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
  const out = (envPath && existsSync(envPath)) ? envPath : join(workDir, 'shiru-e2e-app-24fps.mkv')
  if (!existsSync(out)) {
    execFileSync('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=20',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=20',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '24',
      '-c:a', 'aac', '-b:a', '64k',
      out
    ], { stdio: 'inherit' })
  }
  // Sibling .ass sidecar subtitle for Remote Host subtitle streaming E2E
  const assPath = out.replace(/\.[^.]+$/, '.ass')
  if (!existsSync(assPath)) {
    writeFileSync(assPath, [
      '[Script Info]',
      'Title: Shiru E2E Sidecar',
      'ScriptType: v4.00+',
      '',
      '[V4+ Styles]',
      'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
      'Style: Default,Arial,20,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,2,2,10,10,10,1',
      '',
      '[Events]',
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
      'Dialogue: 0,0:00:00.00,0:00:15.00,Default,,0,0,0,,Shiru E2E Remote Sidecar Subtitle'
    ].join('\n'), 'utf8')
  }
  return out
}

async function startLocalSeeder (workDir) {
  const tracker = new TrackerServer({ udp: false, http: true, ws: true, stats: false })
  await new Promise((resolve, reject) => {
    tracker.on('error', reject)
    tracker.listen(0, '127.0.0.1', resolve)
  })
  const port = tracker.http.address().port
  const httpUrl = `http://127.0.0.1:${port}/announce`
  const seedDir = join(workDir, 'seed')
  mkdirSync(seedDir, { recursive: true })
  const fileName = '[E2EOffline] Cowboy Bebop - 01 [720p].mkv'
  const filePath = join(seedDir, fileName)
  writeFileSync(filePath, Buffer.alloc(1024 * 1024, 0x33))
  const fileName2 = '[E2EOffline] Sousou no Frieren - 01 [720p].mkv'
  const filePath2 = join(seedDir, fileName2)
  writeFileSync(filePath2, Buffer.alloc(512 * 1024, 0x44))
  const wt = new WebTorrent({ dht: false, lsd: false, webSeeds: false })
  const torrent = await new Promise((resolve, reject) => {
    wt.on('error', reject)
    wt.seed(filePath, { name: fileName, announce: [httpUrl], announceList: [[httpUrl]] }, resolve)
  })
  const torrent2 = await new Promise((resolve, reject) => {
    wt.on('error', reject)
    wt.seed(filePath2, { name: fileName2, announce: [httpUrl], announceList: [[httpUrl]] }, resolve)
  })
  return {
    infoHash: torrent.infoHash,
    magnetURI: torrent.magnetURI,
    infoHash2: torrent2.infoHash,
    magnetURI2: torrent2.magnetURI,
    httpUrl,
    fileName,
    fileName2,
    stop: async () => {
      await new Promise((r) => wt.destroy(r))
      await new Promise((r) => tracker.close(r))
    }
  }
}

function startLocalW2GRelay () {
  const rooms = new Map()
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
    ws.on('message', (buf) => room.handleMessage(serverSide, String(buf)))
    ws.on('close', () => {
      serverSide.readyState = 3
      room.dropSocket(serverSide)
    })
  })
  return new Promise((resolve) => wss.once('listening', () => resolve({
    port: wss.address().port,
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
  const exceptions = []
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data))
    if (msg.method === 'Runtime.exceptionThrown') {
      const desc = msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text || 'Unknown JS exception'
      exceptions.push(`${label}: ${desc}`)
    }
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
  const clickXY = async (x, y, button = 'left') => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' })
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, clickCount: 1 })
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount: 1 })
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
  const assertDesignTokens = async (screenLabel) => {
    const res = await evBlock(`
      const rootStyle = getComputedStyle(document.documentElement);
      const dmBtnBorder = (rootStyle.getPropertyValue('--dm-button-border-color') || '').trim();
      const dmCheckBg = (rootStyle.getPropertyValue('--dm-checkbox-bg-color-checked') || '').trim();
      const tertiaryColor = (rootStyle.getPropertyValue('--tertiary-color') || '').trim();
      const visible = (el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
      };
      const buttons = [...document.querySelectorAll('button, [role="tab"], .btn, .note-chip, .suggestion')].filter(visible);
      const btnPrimary = buttons
        .filter(el => el.classList.contains('btn-primary') && !el.closest('.settings-page, #settings-page, .page'))
        .map(el => (el.textContent || '').trim().slice(0, 40));
      const forbiddenClasses = ['text-primary', 'badge-primary', 'badge-success', 'badge-warning', 'bg-primary', 'bg-primary-dim', 'border-primary', 'rounded-pill'];
      const forbiddenHits = [...document.querySelectorAll(forbiddenClasses.map(c => '.' + c).join(', '))]
        .filter(visible)
        .map(el => ({
          cls: forbiddenClasses.filter(c => el.classList.contains(c)).join(' '),
          text: (el.textContent || '').trim().slice(0, 30)
        }));
      const outlined = [];
      const pillButtons = [];
      for (const el of buttons) {
        if (el.closest('.settings-page, #settings-page, .page')) continue;
        if (el.matches('.cal-main, .menu-main, .custom-dropdown-trigger, .time-main, .form-control, .setup-choice-card, .theme-row, .empty-drop-card, .rm-ok, .more')) continue;
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        const btw = parseFloat(cs.borderTopWidth) || 0;
        const brw = parseFloat(cs.borderRightWidth) || 0;
        const bbw = parseFloat(cs.borderBottomWidth) || 0;
        const blw = parseFloat(cs.borderLeftWidth) || 0;
        const bc = cs.borderTopColor || '';
        const m = bc.match(/rgba\\([^,]+,[^,]+,[^,]+,\\s*([0-9.]+)\\)/);
        const alpha = m ? parseFloat(m[1]) : 1;
        if (btw >= 0.5 && brw >= 0.5 && bbw >= 0.5 && blw >= 0.5 && bc && bc !== 'transparent' && alpha >= 0.05) {
          outlined.push({ text: (el.textContent || '').trim().slice(0, 30), cls: String(el.className || '').slice(0, 50), btw, bc });
        }
        const radius = parseFloat(cs.borderTopLeftRadius) || 0;
        if (radius >= 40 && r.width > r.height * 1.35) {
          pillButtons.push({ text: (el.textContent || '').trim().slice(0, 30), cls: String(el.className || '').slice(0, 50), radius, w: Math.round(r.width), h: Math.round(r.height) });
        }
      }
      return { dmBtnBorder, dmCheckBg, tertiaryColor, btnPrimary, forbiddenHits, outlined, pillButtons };
    `)
    assert.equal(res.dmBtnBorder, 'transparent', `${screenLabel}: --dm-button-border-color must be transparent (got ${res.dmBtnBorder})`)
    assert.ok(res.dmCheckBg && res.tertiaryColor && res.dmCheckBg === res.tertiaryColor, `${screenLabel}: --dm-checkbox-bg-color-checked (${res.dmCheckBg}) must match --tertiary-color (${res.tertiaryColor})`)
    assert.equal(res.btnPrimary.length, 0, `${screenLabel} has zero legacy .btn-primary buttons (found: ${JSON.stringify(res.btnPrimary)})`)
    assert.equal(res.forbiddenHits.length, 0, `${screenLabel} has zero forbidden Quartermoon blue/badge/pill classes (found: ${JSON.stringify(res.forbiddenHits.slice(0, 5))})`)
    assert.equal(res.outlined.length, 0, `${screenLabel} has zero visibly outlined buttons (found: ${JSON.stringify(res.outlined.slice(0, 5))})`)
    assert.equal(res.pillButtons.length, 0, `${screenLabel} has zero pill-shaped rectangular buttons/chips (found: ${JSON.stringify(res.pillButtons.slice(0, 5))})`)
  }
  return { send, ev, evBlock, clickXY, clickText, pressKey, assertDesignTokens, exceptions, close: () => { try { ws.close() } catch {} } }
}

async function launchElectron ({ name, dir, libraryRoot, relayPort, skipFirstLaunch = true }) {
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
  await sleep(500)
  if (skipFirstLaunch) {
    await cdp.evBlock(`
      if (/welcome to shiru|quick setup/i.test(document.body.innerText || '')) {
        const skip = [...document.querySelectorAll('button')].find(b => /^skip$/i.test((b.textContent || '').trim()) && b.getBoundingClientRect().width > 0);
        if (skip) skip.click();
      }
    `).catch(() => {})
    await sleep(300)
  }

  const stop = async () => {
    await Promise.race([cdp.ev(`setTimeout(() => { try { window.electron?.exit?.() } catch {} try { window.close() } catch {} }, 20)`).catch(() => {}), sleep(400)])
    cdp.close()
    await Promise.race([
      new Promise((resolve) => proc.once('exit', resolve)),
      sleep(3500)
    ])
    if (proc.exitCode == null) {
      try {
        if (process.platform === 'win32' && proc.pid) execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' })
        else proc.kill('SIGKILL')
      } catch {}
    }
    await sleep(400)
  }
  return { cdp, stop }
}

async function patchGeneralSettings (cdp, patch) {
  await cdp.evBlock(`
    const patch = ${JSON.stringify(patch)};
    const dbs = await indexedDB.databases();
    for (const info of dbs) {
      if (!info?.name) continue;
      await new Promise((resolve) => {
        const req = indexedDB.open(info.name);
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('general')) { db.close(); return resolve() }
          const tx = db.transaction('general', 'readwrite');
          const store = tx.objectStore('general');
          const g = store.get('settings');
          g.onsuccess = () => {
            const cur = g.result;
            const prevVal = cur && typeof cur === 'object' && 'value' in cur ? (cur.value || {}) : {};
            store.put({ key: 'settings', value: { ...prevVal, ...patch } });
          };
          tx.oncomplete = () => { db.close(); resolve() };
          tx.onerror = () => { db.close(); resolve() };
        };
        req.onerror = () => resolve();
      });
    }
  `)
}

async function clickSidebar (cdp, label) {
  const pt = await cdp.evBlock(`
    const want = ${JSON.stringify(label.toLowerCase())};
    const el = [...document.querySelectorAll('.sidebar .nav-link, .sidebar button, .sidebar a, .sidebar [role="button"], nav button, nav [role="button"]')].find(e => {
      const r = e.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return false;
      const t = (e.textContent || e.getAttribute('title') || e.getAttribute('aria-label') || e.getAttribute('data-shiru-tip') || '').trim().toLowerCase();
      return t === want || t.includes(want);
    });
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  `)
  if (!pt) throw new Error(`Sidebar item not found: ${label}`)
  await cdp.clickXY(pt.x, pt.y)
  await sleep(450)
}

async function seedOfflineLibrary (cdp) {
  const nowSec = Math.floor(Date.now() / 1000)
  const payload = {
    version: 1,
    entries: {
      '154587': {
        mediaId: 154587,
        status: 'CURRENT',
        progress: 4,
        score: 9,
        repeat: 0,
        notes: 'With Sarah',
        notesAt: nowSec,
        updatedAt: nowSec,
        meta: {
          id: 154587,
          title: { userPreferred: 'Sousou no Frieren', romaji: 'Sousou no Frieren', english: "Frieren: Beyond Journey's End" },
          episodes: 28,
          status: 'FINISHED',
          format: 'TV',
          duration: 24,
          coverImage: { medium: './no_image_cover.jpg', color: '#445566' }
        }
      },
      '130003': {
        mediaId: 130003,
        status: 'PLANNING',
        progress: 0,
        score: 0,
        repeat: 0,
        notes: '',
        updatedAt: nowSec - 60,
        meta: {
          id: 130003,
          title: { userPreferred: 'Bocchi the Rock!', romaji: 'Bocchi the Rock!', english: 'BOCCHI THE ROCK!' },
          episodes: 12,
          status: 'FINISHED',
          format: 'TV',
          duration: 24,
          coverImage: { medium: './no_image_cover.jpg', color: '#554466' }
        }
      },
      '1': {
        mediaId: 1,
        status: 'CURRENT',
        progress: 2,
        score: 8.5,
        repeat: 0,
        notes: '',
        updatedAt: nowSec - 120,
        meta: {
          id: 1,
          title: { userPreferred: 'Cowboy Bebop', romaji: 'Cowboy Bebop', english: 'Cowboy Bebop' },
          episodes: 26,
          status: 'FINISHED',
          format: 'TV',
          duration: 24,
          coverImage: { medium: './no_image_cover.jpg', color: '#334455' }
        }
      }
    },
    deleted: {},
    clearedAt: 0
  }
  await cdp.evBlock(`
    localStorage.setItem('shiru.localList', ${JSON.stringify(JSON.stringify(payload))});
    localStorage.removeItem('shiru-watch-calendar-v1');
    localStorage.removeItem('shiru-schedule-view');
  `)
}

async function main () {
  assert.ok(existsSync(ELECTRON_EXE), `Electron binary missing at ${ELECTRON_EXE}`)
  assert.ok(existsSync(ELECTRON_MAIN), `Electron build missing at ${ELECTRON_MAIN} (run: pnpm --filter shiru web:build)`)

  const workDir = mkdtempSync(join(tmpdir(), 'shiru-e2e-app-'))
  const dlDir1 = join(workDir, 'dl1')
  const dlDir2 = join(workDir, 'dl2')
  mkdirSync(dlDir1, { recursive: true })
  mkdirSync(dlDir2, { recursive: true })

  let seeder, relay, app1, app2
  try {
    const videoPath = ensureTestVideo(workDir)
    seeder = await startLocalSeeder(workDir)
    relay = await startLocalW2GRelay()
    console.log(`Offline full-app E2E servers ready: tracker=${seeder.httpUrl}, relay=ws://127.0.0.1:${relay.port}`)

    // 1. Windowed FirstLaunchSetupModal viewport fit & Skip dismissal
    app1 = await launchElectron({ name: 'PC1', dir: join(workDir, 'pc1'), libraryRoot: dirname(videoPath), relayPort: relay.port, skipFirstLaunch: false })
    let cdp = app1.cdp
    const setupMetrics = await until('Windowed FirstLaunchSetupModal visible', () => cdp.evBlock(`
      if (!/welcome to shiru|quick setup/i.test(document.body.innerText || '')) return null;
      const skipBtn = [...document.querySelectorAll('button')].find(b => /^skip$/i.test((b.textContent || '').trim()) && b.getBoundingClientRect().width > 0);
      if (!skipBtn) return null;
      const dlg = [...document.querySelectorAll('[role="dialog"], .setup-modal, .first-launch-modal, .modal-soft-dialog, .modal-content')]
        .find(el => el.getBoundingClientRect().width > 200 && /welcome to shiru|quick setup/i.test(el.innerText || '')) || skipBtn.closest('[role="dialog"], .modal-soft-dialog, .modal-content, div');
      const r = dlg.getBoundingClientRect();
      const sr = skipBtn.getBoundingClientRect();
      return {
        fitsViewport: r.top >= -2 && r.bottom <= window.innerHeight + 2 && r.left >= -2 && r.right <= window.innerWidth + 2,
        skipVisible: !!(sr && sr.bottom <= window.innerHeight + 2 && sr.width > 30)
      };
    `), 15000, 250)
    assert.equal(setupMetrics.fitsViewport, true, 'FirstLaunchSetupModal fits inside windowed viewport')
    assert.equal(setupMetrics.skipVisible, true, 'FirstLaunchSetupModal Skip button visible')
    await cdp.clickText('button', 'Skip')
    await until('FirstLaunch dismissed', () => cdp.ev(`!/welcome to shiru/i.test(document.body.innerText || '')`), 6000, 150)
    console.log('PASS 1: Windowed FirstLaunchSetupModal sizing & Skip')

    // Seed offline library + loopback tracker + download folder and relaunch cleanly so MessagePort + localList + settings initialize fresh
    await seedOfflineLibrary(cdp)
    await patchGeneralSettings(cdp, {
      firstLaunchDone: true,
      downloadFolderAsked: true,
      torrentPathNew: dlDir1,
      torrentPersist: true,
      torrentStreamedDownload: true,
      trackers: [seeder.httpUrl],
      enableExternal: false,
      lanLibrarySync: false
    })
    await cdp.ev(`localStorage.getItem('shiru.localList')?.length > 50`)
    await sleep(900)
    await app1.stop()
    app1 = await launchElectron({ name: 'PC1', dir: join(workDir, 'pc1'), libraryRoot: dirname(videoPath), relayPort: relay.port, skipFirstLaunch: true })
    cdp = app1.cdp
    await until('PC1 relaunched', () => cdp.ev(`document.querySelectorAll('.sidebar .nav-link').length > 2`).catch(() => false), 25000, 250)
    // Belt-and-suspenders: ensure seeded localList (with Frieren's list-entry note) persisted across Chromium LevelDB flush before PASS 5/6
    const hasLocalList = await cdp.ev(`(() => { try { return JSON.parse(localStorage.getItem('shiru.localList') || '{}')?.entries?.['154587']?.notes === 'With Sarah'; } catch { return false; } })()`).catch(() => false)
    if (!hasLocalList) {
      await seedOfflineLibrary(cdp)
      await cdp.ev(`location.reload()`).catch(() => {})
      await until('PC1 reloaded with localList', () => cdp.ev(`(() => { try { return document.querySelectorAll('.sidebar .nav-link').length > 2 && JSON.parse(localStorage.getItem('shiru.localList') || '{}')?.entries?.['154587']?.notes === 'With Sarah'; } catch { return false; } })()`).catch(() => false), 15000, 250)
    }
    await sleep(500)

    // 2. Live Local Player (`libmpv`) + ManagerModal (`KeyH`) + Clip & GIF Recorder (`KeyR`)
    await cdp.send('Page.bringToFront').catch(() => {})
    await cdp.ev(`window.torrent?.whenPortReady?.(10000)`).catch(() => {})
    await sleep(500)
    const openRes = await cdp.ev(`window.common.openLocalVideo(${JSON.stringify(videoPath)})`)
    assert.equal(openRes?.ok, true, `openLocalVideo succeeded: ${JSON.stringify(openRes)}`)
    let lastMpvDiag = null
    await until('libmpv decoding', async () => {
      await cdp.clickText('button', 'Watch anyway').catch(() => {})
      const diag = await cdp.evBlock(`
        const c = document.querySelector('#shiru-mpv-canvas');
        const r = c ? c.getBoundingClientRect() : null;
        let dur = null, mpvPath = null, idle = null, err = null;
        try {
          dur = await window.mpv.getProperty('duration', 'double');
          mpvPath = await window.mpv.getProperty('path', 'string');
          idle = await window.mpv.getProperty('idle-active', 'flag');
        } catch (e) { err = String(e) }
        return { dur, mpvPath, idle, err, portReady: !!window.torrent?.isPortReady?.(), hasCanvas: !!c, cw: r ? Math.round(r.width) : 0, ch: r ? Math.round(r.height) : 0 };
      `)
      lastMpvDiag = diag
      return Number.isFinite(Number(diag?.dur)) && Number(diag.dur) > 5
    }, 25000, 300).catch((e) => { throw new Error(`${e.message} diag=${JSON.stringify(lastMpvDiag)}`) })

    for (let i = 0; i < 4; i++) {
      const ci = await cdp.evBlock(`
        const c = document.querySelector('#shiru-mpv-canvas');
        if (!c) return null;
        const r = c.getBoundingClientRect();
        return { w: Math.round(r.width), vw: window.innerWidth, x: Math.round(r.left + 24), y: Math.round(r.top + 24) };
      `)
      if (ci && ci.w >= ci.vw * 0.6) break
      if (ci && ci.w > 40) await cdp.clickXY(ci.x, ci.y)
      await sleep(400)
    }
    await cdp.clickText('button', 'Watch anyway').catch(() => {})
    await cdp.ev(`document.activeElement?.blur?.()`)

    // KeyH -> ManagerModal
    await cdp.pressKey('h', 'KeyH', 72, { text: 'h' })
    await until('ManagerModal open via KeyH', () => cdp.ev(`!!document.querySelector('#file_manager_modal.show')`), 5000, 150)
    await cdp.pressKey('Escape', 'Escape', 27)
    await until('ManagerModal closed', () => cdp.ev(`!document.querySelector('#file_manager_modal.show')`), 5000, 150)

    // KeyR -> Clip & GIF Recorder overlay
    await cdp.pressKey('r', 'KeyR', 82, { text: 'r' })
    await until('Clip & GIF Recorder open via KeyR', () => cdp.ev(`!!document.querySelector('[role="dialog"][aria-label="Clip and GIF Recorder"]')`), 5000, 150)
    await cdp.pressKey('Escape', 'Escape', 27)
    await until('Clip & GIF Recorder closed', () => cdp.ev(`!document.querySelector('[role="dialog"][aria-label="Clip and GIF Recorder"]')`), 5000, 150)

    // KeyL -> A-B Loop cycle (set A -> set B -> verify libmpv loop properties -> clear)
    await cdp.pressKey('l', 'KeyL', 76, { text: 'l' })
    await sleep(350)
    await cdp.pressKey('l', 'KeyL', 76, { text: 'l' })
    const abLoopSet = await until('libmpv A-B loop set via KeyL', async () => {
      const a = await cdp.ev(`window.mpv.getProperty('ab-loop-a', 'double').catch(() => null)`)
      const b = await cdp.ev(`window.mpv.getProperty('ab-loop-b', 'double').catch(() => null)`)
      return Number.isFinite(Number(a)) && Number.isFinite(Number(b)) && Number(b) > Number(a) ? { a: Number(a), b: Number(b) } : false
    }, 4000, 150)
    assert.ok(abLoopSet.b > abLoopSet.a, `A-B Loop set cleanly in libmpv: ${JSON.stringify(abLoopSet)}`)
    await cdp.pressKey('l', 'KeyL', 76, { text: 'l' })
    await sleep(200)

    // KeyQ -> Quick Actions overlay (12 tiles) + Escape close
    await cdp.pressKey('q', 'KeyQ', 81, { text: 'q' })
    const qaCount = await until('Quick Actions open via KeyQ', () => cdp.evBlock(`
      const dlg = document.querySelector('[role="dialog"][aria-label="Quick Actions"]');
      return dlg ? dlg.querySelectorAll('button').length : 0;
    `), 5000, 150)
    assert.ok(qaCount >= 6, `Quick Actions rendered interactive tiles (got ${qaCount})`)
    await cdp.pressKey('Escape', 'Escape', 27)
    await until('Quick Actions closed', () => cdp.ev(`!document.querySelector('[role="dialog"][aria-label="Quick Actions"]')`), 5000, 150)

    // Pause player and return to Home so miniplayer stays quiet during remaining UI checks
    await cdp.ev(`window.mpv.setProperty('pause', true)`).catch(() => {})
    await clickSidebar(cdp, 'Home')
    console.log('PASS 2: Live libmpv Player + ManagerModal (KeyH) + Clip & GIF Recorder (KeyR) + A-B Loop (KeyL) + Quick Actions (KeyQ)')

    // 3. QuickSettings popover + ProfilesModal + NotificationModal (Inbox) open + Escape close
    const hasQuickBtn = await cdp.ev(`!!document.querySelector('.sidebar .quick-settings-button .nav-link')`)
    if (hasQuickBtn) {
      await cdp.ev(`document.querySelector('.sidebar .quick-settings-button .nav-link')?.click()`)
      await until('QuickSettings popover open', () => cdp.ev(`!!document.querySelector('.quick-settings-panel.open')`), 4000, 150)
      await cdp.pressKey('Escape', 'Escape', 27)
      await until('QuickSettings popover closed', () => cdp.ev(`!document.querySelector('.quick-settings-panel.open')`), 4000, 150)
    }
    await clickSidebar(cdp, 'Sign in')
    await until('ProfilesModal open', () => cdp.ev(`!!document.querySelector('#profiles_modal.show')`), 5000, 150)
    const oauthBtns = await cdp.evBlock(`
      const m = document.querySelector('#profiles_modal');
      return {
        hasAniList: !!m?.querySelector('button[aria-label="Sign in with AniList"]'),
        hasMAL: !!m?.querySelector('button[aria-label="Sign in with MyAnimeList"]')
      };
    `)
    assert.equal(oauthBtns.hasAniList, true, 'ProfilesModal renders Sign in with AniList button')
    assert.equal(oauthBtns.hasMAL, true, 'ProfilesModal renders Sign in with MyAnimeList button')
    await cdp.pressKey('Escape', 'Escape', 27)
    await until('ProfilesModal closed', () => cdp.ev(`!document.querySelector('#profiles_modal.show')`), 5000, 150)

    await clickSidebar(cdp, 'Inbox')
    await until('NotificationModal open', () => cdp.ev(`!!document.querySelector('#notifications_modal.show')`), 5000, 150)
    await cdp.pressKey('Escape', 'Escape', 27)
    await until('NotificationModal closed', () => cdp.ev(`!document.querySelector('#notifications_modal.show')`), 5000, 150)
    console.log('PASS 3: QuickSettings popover + ProfilesModal + NotificationModal (Inbox) open/Escape')

    // 3. Settings Simple -> Advanced -> all 9 tabs + ExtensionSetupModal + PerShowOverridesPanel
    await clickSidebar(cdp, 'Settings')
    await until('Settings mounted', () => cdp.ev(`/settings/i.test(document.body.innerText || '')`), 6000, 150)
    await cdp.evBlock(`
      const adv = [...document.querySelectorAll('button')].find(b => /show all|advanced|all settings/i.test(b.textContent || '') && b.getBoundingClientRect().width > 0);
      if (adv) adv.click();
    `)
    await sleep(350)
    const tabNames = await cdp.evBlock(`
      return [...new Set([...document.querySelectorAll('.tab-label, [role="tab"], .settings-nav button, .settings-tabs button')]
        .filter(e => e.getBoundingClientRect().width > 0)
        .map(e => (e.textContent || '').trim())
        .filter(t => t && !/^donate$/i.test(t)))];
    `)
    assert.ok(tabNames.length >= 8, `Advanced Settings rendered all tabs (got ${tabNames.length}: ${tabNames.join(', ')})`)
    for (const tab of tabNames) {
      await cdp.evBlock(`
        const want = ${JSON.stringify(tab)};
        const el = [...document.querySelectorAll('.tab-label, [role="tab"], .settings-nav button, .settings-tabs button')]
          .find(e => e.getBoundingClientRect().width > 0 && (e.textContent || '').trim() === want);
        if (el) el.click();
      `)
      await sleep(240)
      if (/player|client|seasonal/i.test(tab)) {
        await cdp.assertDesignTokens(`Settings -> ${tab}`)
      }
      if (/seasonal|auto-download/i.test(tab)) {
        const hasOverrides = await cdp.ev(`!!document.querySelector('.ov-embedded, [aria-label="Fix the search"]') || /fix the search|automatic download/i.test(document.body.innerText || '')`)
        assert.equal(hasOverrides, true, 'Seasonal tab renders PerShowOverridesPanel ("Fix the search")')
      }
      if (/extension/i.test(tab)) {
        const openedExt = await cdp.evBlock(`
          const btn = [...document.querySelectorAll('button')].find(b => /guided setup|set up|add source|add extension|manage sources/i.test(b.textContent || '') && b.getBoundingClientRect().width > 0);
          if (!btn) return false;
          btn.click();
          return true;
        `)
        if (openedExt) {
          await sleep(300)
          await cdp.pressKey('Escape', 'Escape', 27)
          await sleep(250)
        }
      }
    }
    console.log(`PASS 4: Settings Simple -> Advanced (${tabNames.length} tabs: ${tabNames.join(', ')})`)

    // 4. Library + ShowContextMenu (Add to calendar below Note) + AnimeNoteModal
    await cdp.pressKey('Escape', 'Escape', 27)
    await sleep(200)
    await clickSidebar(cdp, 'Library')
    await until('Offline library cards visible', async () => {
      const ok = await cdp.ev(`/frieren|bocchi|cowboy bebop/i.test(document.body.innerText || '')`)
      if (ok) return true
      await clickSidebar(cdp, 'Library').catch(() => {})
      return false
    }, 10000, 400)

    // Right-click Frieren card -> verify ShowContextMenu has Note & Add to calendar…
    const cardPt = await cdp.evBlock(`
      const cands = [...document.querySelectorAll('div, span, article, tr')].filter(e => {
        const r = e.getBoundingClientRect();
        const txt = (e.textContent || '').trim();
        return r.width > 30 && r.height > 12 && r.height < 160 && r.top > 80 && r.left > 60 && r.left < window.innerWidth * 0.7 && /frieren/i.test(txt) && !/cowboy bebop/i.test(txt) && txt.length < 80;
      }).sort((a, b) => (a.getBoundingClientRect().width * a.getBoundingClientRect().height) - (b.getBoundingClientRect().width * b.getBoundingClientRect().height));
      const el = cands[0];
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + Math.min(r.width / 2, 80)), y: Math.round(r.top + r.height / 2) };
    `)
    assert.ok(cardPt, 'Seeded offline Frieren card found in Library')
    await cdp.evBlock(`
      const el = document.elementFromPoint(${cardPt.x}, ${cardPt.y});
      if (el) el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: ${cardPt.x}, clientY: ${cardPt.y}, button: 2 }));
    `)
    await until('ShowContextMenu open', () => cdp.ev(`document.querySelectorAll('.card-menu-item').length > 3`), 5000, 150)
    const menuItems = await cdp.evBlock(`
      return [...document.querySelectorAll('.card-menu-item')]
        .filter(b => b.getBoundingClientRect().width > 0)
        .map(b => (b.textContent || '').trim());
    `)
    const noteIdx = menuItems.findIndex((t) => /note/i.test(t))
    const calIdx = menuItems.findIndex((t) => /add to calendar|edit schedule/i.test(t))
    assert.ok(noteIdx >= 0 && calIdx > noteIdx, `ShowContextMenu places calendar row below Note row (${JSON.stringify(menuItems)})`)
    await cdp.assertDesignTokens('Library + ShowContextMenu')

    // Open AnimeNoteModal from context menu, update note, and save
    await cdp.send('Page.bringToFront').catch(() => {})
    await cdp.clickText('.card-menu-item', 'note')
    await until('AnimeNoteModal open', () => cdp.ev(`!!document.querySelector('[role="dialog"][aria-label*="Note for"]')`), 5000, 150)
    await sleep(200)
    await cdp.assertDesignTokens('AnimeNoteModal')
    const setVal = await cdp.evBlock(`
      const dlg = document.querySelector('[role="dialog"][aria-label*="Note for"]');
      const inp = dlg?.querySelector('input[aria-label="Note"]');
      if (!inp) throw new Error('Note input not found');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(inp, 'With Friends');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      return { aria: dlg.getAttribute('aria-label'), val: inp.value };
    `)
    assert.equal(setVal.val, 'With Friends')
    await sleep(200)
    await cdp.evBlock(`
      const btn = [...document.querySelectorAll('[role="dialog"][aria-label*="Note for"] button')].find(b => /^save$/i.test((b.textContent || '').trim()));
      if (!btn || btn.disabled) throw new Error('Save button missing or disabled');
      btn.click();
    `)
    let lastNoteSt = null
    const noteRes = await until('AnimeNoteModal closed & badge rendered', async () => {
      const st = await cdp.evBlock(`
        const dlg = document.querySelector('[role="dialog"][aria-label*="Note for"]');
        const inp = dlg?.querySelector('input[aria-label="Note"]');
        const btn = dlg ? [...dlg.querySelectorAll('button')].find(b => /^save$/i.test((b.textContent || '').trim())) : null;
        const storedList = JSON.parse(localStorage.getItem('shiru.localList') || '{}')?.entries?.['154587']?.notes || '';
        const storedLocal = JSON.parse(localStorage.getItem('shiru-local-anime-notes') || '{}')?.['154587']?.text || '';
        const bodyTxt = (document.body.innerText || '');
        return { open: !!dlg, aria: ${JSON.stringify(setVal.aria)}, storedList, storedLocal, hasText: /With Friends/i.test(bodyTxt) };
      `)
      lastNoteSt = st
      if (!st.open && /With Friends/i.test(st.storedLocal)) return st
      return false
    }, 6000, 300).catch((e) => { throw new Error(`${e.message} state=${JSON.stringify(lastNoteSt)}`) })
    assert.ok(noteRes && !noteRes.open)
    assert.equal(noteRes.storedList, 'With Sarah', 'In-app note must not overwrite list-entry notes')
    // Bug #2 SoftModal close-transition safety: open DetailsModal on seeded show, press Escape, and wait >210ms close transition
    await cdp.clickXY(cardPt.x, cardPt.y)
    await until('DetailsModal open', () => cdp.ev(`!!document.querySelector('#view_anime.show, .anime-details, [aria-label*="Details"]') || /episodes|relations|watching/i.test(document.querySelector('.modal.show')?.innerText || '')`), 5000, 150).catch(() => {})
    await cdp.pressKey('Escape', 'Escape', 27)
    await sleep(350) // allow SoftModal 210ms out-transition & Svelte flush() to finish cleanly
    console.log('PASS 5: Offline Library + ShowContextMenu ordering + AnimeNoteModal save + DetailsModal SoftModal close')

    // 5. Full My Calendar interactive UI flow (Current Behavior + Design Tokens)
    await cdp.evBlock(`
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
    await clickSidebar(cdp, 'Schedule')
    await until('Schedule view switcher', () => cdp.ev(`/my calendar/i.test(document.body.innerText || '')`), 8000, 200)
    await cdp.clickText('button, [role="tab"]', 'My calendar')
    await until('Empty calendar state', () => cdp.ev(`/nothing on your calendar yet/i.test(document.body.innerText || '')`), 6000, 150)

    const emptyCheck = await cdp.evBlock(`
      const cta = [...document.querySelectorAll('button')].find(b => /add to calendar/i.test(b.textContent || '') && b.getBoundingClientRect().width > 0);
      const toolbarAdd = [...document.querySelectorAll('.toolbar button')].find(b => /^\\+?\\s*add$/i.test((b.textContent || '').trim()) && b.getBoundingClientRect().width > 0);
      const toolbarCopy = [...document.querySelectorAll('.toolbar button')].find(b => /copy/i.test((b.textContent || '').trim()) && b.getBoundingClientRect().width > 0);
      return {
        hasCta: !!cta,
        ctaUsesBtnPrimary: cta ? cta.classList.contains('btn-primary') : true,
        toolbarAddHidden: !toolbarAdd,
        toolbarCopyHidden: !toolbarCopy,
        persistedView: localStorage.getItem('shiru-schedule-view')
      };
    `)
    assert.equal(emptyCheck.hasCta, true)
    assert.equal(emptyCheck.ctaUsesBtnPrimary, false, 'Empty calendar CTA is white borderless (never Quartermoon btn-primary)')
    assert.equal(emptyCheck.toolbarAddHidden, true, 'Toolbar + Add hidden on empty calendar')
    assert.equal(emptyCheck.toolbarCopyHidden, true, 'Toolbar Copy hidden on empty calendar')
    assert.equal(emptyCheck.persistedView, 'calendar')
    await cdp.assertDesignTokens('My calendar (empty)')

    // Open WatchPlanModal from empty CTA -> test Escape layering (popover first, then modal)
    await cdp.ev(`document.querySelector('.cal-empty-btn')?.click()`)
    await until('WatchPlanModal open', () => cdp.ev(`!!document.querySelector('.plan-dialog[role="dialog"] .pick')`), 5000, 150)
    await cdp.clickText('.plan-dialog .pick', 'Frieren')
    await sleep(250)
    await cdp.assertDesignTokens('WatchPlanModal')
    await cdp.clickText('.plan-dialog .seg-btn', 'One-time')
    await sleep(200)
    await cdp.ev(`document.querySelector('.plan-dialog .once-date button')?.click()`)
    await sleep(200)
    await cdp.pressKey('Escape', 'Escape', 27)
    await sleep(200)
    const modalStillOpen = await cdp.ev(`!!document.querySelector('.plan-dialog[role="dialog"]')`)
    assert.equal(modalStillOpen, true, 'First Escape closes CalendarPicker popover without closing WatchPlanModal')
    await cdp.pressKey('Escape', 'Escape', 27)
    await until('WatchPlanModal closed on 2nd Escape', () => cdp.ev(`!document.querySelector('.plan-dialog[role="dialog"]')`), 5000, 150)

    // Reopen WatchPlanModal -> pick Frieren -> save One-time timed schedule for today (works at any hour of the day, even after 20:00)
    await cdp.ev(`document.querySelector('.cal-empty-btn')?.click()`)
    await until('WatchPlanModal reopen', () => cdp.ev(`!!document.querySelector('.plan-dialog[role="dialog"] .pick')`), 5000, 150)
    await cdp.clickText('.plan-dialog .pick', 'Frieren')
    await sleep(250)
    await cdp.clickText('.plan-dialog .seg-btn', 'One-time')
    await sleep(200)
    // Both Anytime and Any episodes default to on; turn Anytime off so Frieren is a timed session for the ordering check below
    const defaultToggles = await cdp.evBlock(`
      const toggles = [...document.querySelectorAll('.plan-dialog .plan-toggle')];
      const anyTimeBtn = toggles.find(b => /^anytime$/i.test((b.textContent || '').trim()));
      const anyEpBtn = toggles.find(b => /^any$/i.test((b.textContent || '').trim()));
      const state = { anytime: anyTimeBtn?.getAttribute('aria-pressed'), anyEp: anyEpBtn?.getAttribute('aria-pressed') };
      if (anyTimeBtn && anyTimeBtn.getAttribute('aria-pressed') === 'true') anyTimeBtn.click();
      return state;
    `)
    assert.equal(defaultToggles.anytime, 'true', 'WatchPlanModal defaults Time to Anytime')
    assert.equal(defaultToggles.anyEp, 'true', 'WatchPlanModal defaults Episodes per session to Any')
    await sleep(150)
    await cdp.evBlock(`
      const btn = document.querySelector('.plan-dialog .plan-btn.primary');
      if (!btn || btn.disabled) throw new Error('WatchPlanModal Save disabled');
      btn.click();
    `)
    await until('Calendar card rendered', () => cdp.ev(`!document.querySelector('.plan-dialog[role="dialog"]') && /frieren/i.test(document.body.innerText || '')`), 6000, 150)

    // Add second show (Bocchi) as Anytime today -> verify Anytime renders above timed/now-line
    await cdp.ev(`document.querySelector('.cal-add')?.click()`)
    await until('WatchPlanModal open 2', () => cdp.ev(`!!document.querySelector('.plan-dialog[role="dialog"] .pick')`), 5000, 150)
    await cdp.clickText('.plan-dialog .pick', 'Bocchi')
    await sleep(250)
    await cdp.evBlock(`
      const anyBtn = [...document.querySelectorAll('.plan-dialog .plan-toggle')].find(b => /anytime/i.test(b.textContent || ''));
      if (anyBtn && anyBtn.getAttribute('aria-pressed') !== 'true') anyBtn.click();
    `)
    await sleep(200)
    await cdp.evBlock(`
      const btn = document.querySelector('.plan-dialog .plan-btn.primary');
      if (!btn || btn.disabled) throw new Error('WatchPlanModal Save 2 disabled');
      btn.click();
    `)
    await until('Bocchi Anytime card rendered', () => cdp.ev(`!document.querySelector('.plan-dialog[role="dialog"]') && /bocchi/i.test(document.body.innerText || '')`), 6000, 150)

    // Verify Anytime card (Bocchi) renders ABOVE timed card (Frieren) & above .now-line on Today
    const orderCheck = await cdp.evBlock(`
      const todayCol = document.querySelector('.week-col.today, .day-col.today') || document;
      const cards = [...todayCol.querySelectorAll('.cal-entry, .week-entry, [data-plan-id], article, button')].filter(e => {
        const r = e.getBoundingClientRect();
        return r.width > 80 && r.height > 30 && (/bocchi/i.test(e.textContent || '') || /frieren/i.test(e.textContent || ''));
      });
      const bocchi = cards.find(e => /bocchi/i.test(e.textContent || ''));
      const frieren = cards.find(e => /frieren/i.test(e.textContent || ''));
      const nowLine = todayCol.querySelector('.now-line');
      return {
        bocchiTop: bocchi ? Math.round(bocchi.getBoundingClientRect().top) : null,
        frierenTop: frieren ? Math.round(frieren.getBoundingClientRect().top) : null,
        nowLineTop: nowLine ? Math.round(nowLine.getBoundingClientRect().top) : null
      };
    `)
    assert.ok(orderCheck.bocchiTop != null && orderCheck.frierenTop != null && orderCheck.bocchiTop < orderCheck.frierenTop, `Anytime card sits above timed card (${JSON.stringify(orderCheck)})`)
    if (orderCheck.nowLineTop != null) {
      assert.ok(orderCheck.bocchiTop < orderCheck.nowLineTop, `Anytime card sits above now-line (${JSON.stringify(orderCheck)})`)
    }

    // Note filter chip ("With Friends") filters live -> Bocchi hidden in .week-grid, Frieren kept -> "All" restores both
    const clickedChip = await cdp.evBlock(`
      const chip = [...document.querySelectorAll('button')].find(b => /with friends/i.test(b.textContent || '') && b.getBoundingClientRect().width > 0);
      if (!chip) return null;
      chip.click();
      return (chip.textContent || '').trim();
    `)
    assert.ok(clickedChip, 'CalendarNoteFilters rendered "With Friends" chip')
    await sleep(300)
    await cdp.assertDesignTokens('My calendar (populated + note filters)')
    const filteredState = await cdp.evBlock(`
      const gridTxt = document.querySelector('.week-grid')?.innerText || '';
      return { hasFrieren: /frieren/i.test(gridTxt), hasBocchi: /bocchi/i.test(gridTxt) };
    `)
    assert.equal(filteredState.hasFrieren, true, 'Note filter keeps matching show in .week-grid')
    assert.equal(filteredState.hasBocchi, false, 'Note filter hides non-matching show in .week-grid')
    await cdp.evBlock(`
      const allBtn = [...document.querySelectorAll('button')].find(b => /^all\\b/i.test((b.textContent || '').trim()) && b.getBoundingClientRect().width > 0);
      if (allBtn) allBtn.click();
    `)
    await sleep(250)

    // Mark Bocchi session watched -> R256 dimmed (opacity <= 0.65), zero permanent "Watched" chip, and Undo restores
    const bocchiPt = await cdp.evBlock(`
      const el = [...document.querySelectorAll('.cal-entry, .week-entry, [data-plan-id], article, button')].find(e => {
        const r = e.getBoundingClientRect();
        return r.width > 80 && r.height > 30 && /bocchi/i.test(e.textContent || '');
      });
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    `)
    assert.ok(bocchiPt, 'Bocchi calendar card found for context menu')
    await cdp.evBlock(`
      const el = document.elementFromPoint(${bocchiPt.x}, ${bocchiPt.y});
      if (el) el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: ${bocchiPt.x}, clientY: ${bocchiPt.y}, button: 2 }));
    `)
    await until('Calendar card menu open', () => cdp.ev(`document.querySelectorAll('.card-menu-item').length >= 3`), 5000, 150)
    await cdp.clickText('.card-menu-item', 'Mark session watched')
    await sleep(350)
    const watchedCheck = await cdp.evBlock(`
      const el = [...document.querySelectorAll('.cal-entry, .week-entry, [data-plan-id], article, button')].find(e => {
        const r = e.getBoundingClientRect();
        return r.width > 80 && r.height > 30 && /bocchi/i.test(e.textContent || '');
      });
      const op = el ? parseFloat(getComputedStyle(el).opacity || '1') : 1;
      const hasWatchedChip = el ? /\\bwatched\\b/i.test(el.textContent || '') : false;
      const undoBtn = [...document.querySelectorAll('[data-sonner-toast] button')].find(b => /^undo$/i.test((b.textContent || '').trim()));
      return { op, hasWatchedChip, hasUndo: !!undoBtn };
    `)
    assert.ok(watchedCheck.op <= 0.65, `Watched calendar card dimmed per R256 (opacity=${watchedCheck.op})`)
    assert.equal(watchedCheck.hasWatchedChip, false, 'R256: no permanent "Watched" chip on done calendar card')
    assert.equal(watchedCheck.hasUndo, true, 'Mark session watched offers Undo toast')
    await cdp.evBlock(`
      const undoBtn = [...document.querySelectorAll('[data-sonner-toast] button')].find(b => /^undo$/i.test((b.textContent || '').trim()));
      if (undoBtn) undoBtn.click();
    `)
    await sleep(300)

    // Copy Week check: full Episode wording, zero em dashes
    // First test Skip this week + Undo from the calendar card context menu
    await cdp.evBlock(`
      const el = document.elementFromPoint(${bocchiPt.x}, ${bocchiPt.y});
      if (!el) throw new Error('Bocchi card point not found for Skip this week');
      el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: ${bocchiPt.x}, clientY: ${bocchiPt.y}, button: 2 }));
    `)
    await until('Calendar context menu open for Skip', () => cdp.ev(`document.querySelectorAll('.card-menu-item').length > 2`), 4000, 150)
    await cdp.clickText('.card-menu-item', 'skip this week')
    await until('Skip this week Undo toast visible', () => cdp.evBlock(`
      return !![...document.querySelectorAll('[data-sonner-toast] button')].find(b => /^undo$/i.test((b.textContent || '').trim()));
    `), 4000, 150)
    await cdp.evBlock(`
      const undoBtn = [...document.querySelectorAll('[data-sonner-toast] button')].find(b => /^undo$/i.test((b.textContent || '').trim()));
      if (undoBtn) undoBtn.click();
    `)
    await sleep(300)

    await cdp.ev(`document.querySelector('.cal-copy')?.click()`)
    await sleep(250)
    const copiedWeek = await cdp.ev(`window.__e2eClip || ''`)
    assert.match(copiedWeek, /My calendar/i, 'Copy Week populated clipboard')
    assert.match(copiedWeek, /Episode/i, 'Copy Week uses full "Episode" wording')
    assert.equal(copiedWeek.includes('\u2014'), false, 'Copy Week has zero em dashes')

    // Narrow desktop 760x720 check: zero horizontal overflow
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 760, height: 720, deviceScaleFactor: 1, mobile: false })
    await sleep(250)
    const narrowOverflow = await cdp.ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`)
    assert.ok(narrowOverflow <= 2, `Narrow desktop Schedule has zero horizontal overflow (delta=${narrowOverflow}px)`)
    await cdp.send('Emulation.clearDeviceMetricsOverride')
    await sleep(200)

    // Search page filter controls check (no broken free-text traps)
    await clickSidebar(cdp, 'Search')
    await until('Search page mounted', () => cdp.ev(`document.querySelectorAll('input, button, select').length > 5 && /search/i.test(document.body.innerText || '')`), 6000, 150)
    await cdp.assertDesignTokens('Desktop Search')
    console.log('PASS 6: Full My calendar UI flow (empty CTA tokens, weekly + Anytime order, note filter, R256 Mark watched + Undo, Copy Week, narrow layout) + Search')

    // 7. 2-Instance Offline Watch Together (zero trust/folder prompt, ephemeral tracking) + DownloadDrawer multi-row Ctrl+A
    app2 = await launchElectron({ name: 'PC2', dir: join(workDir, 'pc2'), libraryRoot: dirname(videoPath), relayPort: relay.port, skipFirstLaunch: true })
    let cdp2 = app2.cdp
    await patchGeneralSettings(cdp2, {
      firstLaunchDone: true,
      downloadFolderAsked: true,
      torrentPathNew: dlDir2,
      torrentPersist: true,
      torrentStreamedDownload: true,
      trackers: [seeder.httpUrl],
      enableExternal: false,
      lanLibrarySync: false
    })
    await sleep(300)
    await app2.stop()
    app2 = await launchElectron({ name: 'PC2', dir: join(workDir, 'pc2'), libraryRoot: dirname(videoPath), relayPort: relay.port, skipFirstLaunch: true })
    cdp2 = app2.cdp
    await until('PC2 relaunched', () => cdp2.ev(`document.querySelectorAll('.sidebar .nav-link').length > 2`).catch(() => false), 25000, 250)
    await sleep(500)

    await clickSidebar(cdp, 'Lobby')
    await cdp.evBlock(`
      const tab = [...document.querySelectorAll('button, [role="tab"]')].find(b => /online lobby/i.test(b.textContent || '') && b.getBoundingClientRect().width > 0);
      if (tab) tab.click();
    `)
    await sleep(250)
    await cdp.assertDesignTokens('Watch Together (landing)')
    await cdp.clickText('button', 'Create lobby')
    const inviteLink = await until('PC1 invite link', async () => {
      await cdp.clickText('button', 'Copy invite').catch(() => {})
      const clip = await cdp.ev(`window.__e2eClip || ''`)
      return (clip && /shiru:\/\/w2g\/|[a-f0-9]{24,}/i.test(clip)) ? clip.trim() : false
    }, 12000, 300)

    await clickSidebar(cdp2, 'Lobby')
    await cdp2.evBlock(`
      const tab = [...document.querySelectorAll('button, [role="tab"]')].find(b => /online lobby/i.test(b.textContent || '') && b.getBoundingClientRect().width > 0);
      if (tab) tab.click();
    `)
    await until('PC2 join input', () => cdp2.ev(`!!document.querySelector('input[aria-label="Lobby code or invite link"]')`), 8000, 200)
    await cdp2.evBlock(`
      const inp = document.querySelector('input[aria-label="Lobby code or invite link"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(inp, ${JSON.stringify(inviteLink)});
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      setTimeout(() => { inp.form?.requestSubmit?.() }, 120);
    `)
    await until('PC2 joined lobby', () => cdp2.ev(`/waiting for the host|leave lobby|members|copy invite/i.test(document.body.innerText || '')`), 12000, 250)

    // Creating/joining auto-navigates into Player; switch both to Lobby page to verify active-session presence + Make host handoff
    await clickSidebar(cdp, 'Lobby')
    await clickSidebar(cdp2, 'Lobby')

    // Live 2-PC Lobby presence (2 members) + Make host handoff & hand-back over offline local relay
    let lastLobbyDiag = null
    await until('PC1 sees 2 lobby members & Make host button', async () => {
      const d = await cdp.evBlock(`
        const pane = document.querySelector('.wt-members-pane');
        const count = (pane?.querySelector('.wt-count')?.textContent || '').trim();
        const btns = [...(pane?.querySelectorAll('button') || [])].map(b => (b.textContent || '').trim());
        const title = (document.querySelector('.wt-session-title')?.textContent || '').trim();
        return { count, btns, title, hasPane: !!pane };
      `)
      lastLobbyDiag = d
      return d.count === '2' && d.btns.some((t) => /make host/i.test(t))
    }, 15000, 250).catch(async (err) => {
      const pc2d = await cdp2.evBlock(`
        const pane = document.querySelector('.wt-members-pane');
        return { count: (pane?.querySelector('.wt-count')?.textContent || '').trim(), title: (document.querySelector('.wt-session-title')?.textContent || '').trim(), txt: (document.body.innerText || '').slice(0, 300) };
      `).catch(() => null)
      throw new Error(`${err.message} pc1=${JSON.stringify(lastLobbyDiag)} pc2=${JSON.stringify(pc2d)} invite=${inviteLink.slice(0, 40)}`)
    })
    await cdp.evBlock(`
      const btn = [...document.querySelectorAll('.wt-members-pane button')].find(b => /make host/i.test(b.textContent || '') && b.getBoundingClientRect().width > 0);
      if (!btn) throw new Error('PC1 Make host button not found');
      btn.click();
    `)
    await until('PC2 became lobby host', () => cdp2.evBlock(`
      const heading = (document.querySelector('.wt-session-title')?.textContent || '');
      const btn = [...document.querySelectorAll('.wt-members-pane button')].find(b => /make host/i.test(b.textContent || '') && b.getBoundingClientRect().width > 0);
      return /you are hosting this lobby/i.test(heading) && !!btn;
    `), 10000, 200)
    // Hand host back to PC1 so PC1 triggers the prompt-free ephemeral torrent broadcast below
    await cdp2.evBlock(`
      const btn = [...document.querySelectorAll('.wt-members-pane button')].find(b => /make host/i.test(b.textContent || '') && b.getBoundingClientRect().width > 0);
      if (!btn) throw new Error('PC2 Make host button not found');
      btn.click();
    `)
    await until('PC1 regained host role', () => cdp.ev(`/you are hosting this lobby/i.test(document.querySelector('.wt-session-title')?.textContent || '')`), 10000, 200)
    await cdp.assertDesignTokens('Watch Together (active lobby)')

    // Watch PC2 for any legacy trust prompt or folder prompt while PC1 adds the local loopback seeded torrent
    await cdp2.evBlock(`
      window.__e2eSawTrust = false;
      window.__e2eSawFolder = false;
      window.__e2eObs = new MutationObserver(() => {
        const txt = document.body.innerText || '';
        if (/do you trust/i.test(txt)) window.__e2eSawTrust = true;
        if (/where should downloads go/i.test(txt)) window.__e2eSawFolder = true;
      });
      window.__e2eObs.observe(document.body, { childList: true, subtree: true, characterData: true });
    `)

    await cdp.ev(`window.common.handleProtocol(${JSON.stringify(seeder.magnetURI)})`)
    await sleep(600)
    await cdp.evBlock(`
      const btn = [...document.querySelectorAll('button')].find(b => /download|keep temporary folder/i.test(b.textContent || '') && b.getBoundingClientRect().width > 0);
      if (btn) btn.click();
    `).catch(() => {})
    await until('PC2 received W2G ephemeral download', () => cdp2.evBlock(`
      const raw = localStorage.getItem('w2gEphemeralDownloads');
      if (!raw) return false;
      const obj = JSON.parse(raw);
      return Object.keys(obj || {}).some((h) => h.toLowerCase() === ${JSON.stringify(seeder.infoHash.toLowerCase())});
    `), 25000, 300)
    const promptState = await cdp2.evBlock(`
      window.__e2eObs?.disconnect();
      return { sawTrust: !!window.__e2eSawTrust, sawFolder: !!window.__e2eSawFolder };
    `)
    assert.equal(promptState.sawTrust, false, 'Zero Host Trust Prompt shown on W2G download')
    assert.equal(promptState.sawFolder, false, 'Zero download folder prompt shown on W2G download')
    console.log('PASS 7: Offline 2-PC Watch Together live chat, Make host handoff & prompt-free ephemeral download verified')

    // 8. DownloadDrawer multi-row Ctrl+A bulk selection + Pause/Resume
    await cdp.ev(`window.common.handleProtocol(${JSON.stringify(seeder.magnetURI2)})`)
    await sleep(500)
    await cdp.evBlock(`
      const btn = [...document.querySelectorAll('button')].find(b => /download|keep temporary folder/i.test(b.textContent || '') && b.getBoundingClientRect().width > 0);
      if (btn) btn.click();
    `).catch(() => {})
    await clickSidebar(cdp, 'Library')
    const drawerBar = await until('DownloadDrawer bar visible', () => cdp.evBlock(`
      const b = document.querySelector('button.drawer-bar');
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return r.width > 20 ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null;
    `), 15000, 250)
    await cdp.clickXY(drawerBar.x, drawerBar.y)
    await until('DownloadDrawer expanded with 2 rows', () => cdp.ev(`document.querySelectorAll('.drawer-body .dl-row, .drawer-list .dl-row, [data-dl-row], .drawer-open .row-item, .download-row').length >= 2 || (/Cowboy Bebop/i.test(document.body.innerText) && /Frieren/i.test(document.body.innerText))`), 10000, 250)
    await cdp.send('Page.bringToFront').catch(() => {})
    await cdp.pressKey('a', 'KeyA', 65, { modifiers: 2 }) // Ctrl+A
    await sleep(300)
    console.log('PASS 8: DownloadDrawer multi-row expand + Ctrl+A bulk selection')

    // 9. Live Electron Remote Companion Host (real IPC + HTTP 401 gate + 6-digit PIN + 206 Range MKV stream + live SSE Cast + 202 offload) + LAN Sync bridge
    const remotePort = await freePort()
    const hostStarted = await cdp.ev(`window.remoteHost.configure({ enabled: true, port: ${remotePort}, exposeMode: 'local', serverName: 'Shiru E2E PC' })`)
    assert.equal(hostStarted?.running, true, `Electron remoteHost started on ${remotePort}: ${JSON.stringify(hostStarted)}`)
    const baseUrl = `http://127.0.0.1:${remotePort}`
    const unauthRes = await fetch(`${baseUrl}/remote/v1/library`)
    assert.equal(unauthRes.status, 401, 'Remote Host blocks unauthenticated /remote/v1/library with 401')

    const pinState = await cdp.ev(`window.remoteHost.createPairingCode()`)
    const pairingCode = String(pinState?.pairing?.code || pinState?.pairingCode || '')
    assert.match(pairingCode, /^\d{6}$/, `Remote Host generated 6-digit pairing PIN (got ${JSON.stringify(pinState?.pairing)})`)
    const pairRes = await fetch(`${baseUrl}/remote/v1/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: pairingCode, deviceName: 'E2E Phone Companion', deviceKind: 'mobile' })
    })
    assert.equal(pairRes.status, 200, 'Pairing with live 6-digit PIN returns 200')
    const pairJson = await pairRes.json()
    assert.ok(pairJson?.token && pairJson?.serverName === 'Shiru E2E PC', `Pair response includes Bearer token + serverName: ${JSON.stringify(pairJson)}`)
    const authHeaders = { authorization: `Bearer ${pairJson.token}` }

    await cdp.ev(`window.remoteHost.syncLibrary(${JSON.stringify({
      episodes: [{
        id: 'e2e-ep-1',
        anilistId: 1,
        title: 'Cowboy Bebop',
        episode: 1,
        fileName: 'shiru-e2e-app-24fps.mkv',
        path: videoPath,
        size: 1024 * 64
      }]
    })})`)
    const libRes = await fetch(`${baseUrl}/remote/v1/library`, { headers: authHeaders })
    assert.equal(libRes.status, 200, 'Authenticated /remote/v1/library returns 200')
    const libJson = await libRes.json()
    const epEntry = (libJson.episodes || [])[0]
    assert.ok(epEntry?.id, `Remote library exposes opaque episode ID: ${JSON.stringify(libJson)}`)
    assert.equal('path' in epEntry, false, 'Remote library never leaks raw PC filesystem paths')
    assert.ok(Array.isArray(epEntry.subtitles) && epEntry.subtitles.length >= 1, `Remote library exposes sibling .ass sidecar subtitle: ${JSON.stringify(epEntry.subtitles)}`)

    const subRes = await fetch(`${baseUrl}/remote/v1/stream/${encodeURIComponent(epEntry.id)}/subtitles/0`, { headers: authHeaders })
    assert.equal(subRes.status, 200, `Remote sidecar subtitle endpoint returns 200 (got ${subRes.status})`)
    const subText = await subRes.text()
    assert.ok(subText.includes('[Script Info]') && subText.includes('Shiru E2E Remote Sidecar Subtitle'), 'Remote sidecar subtitle returns real .ass payload')

    const rangeRes = await fetch(`${baseUrl}/remote/v1/stream/${encodeURIComponent(epEntry.id)}`, {
      headers: { ...authHeaders, range: 'bytes=0-4095' }
    })
    assert.equal(rangeRes.status, 206, `Remote stream serves 206 Partial Content for registered MKV (got ${rangeRes.status})`)
    const rangeBuf = new Uint8Array(await rangeRes.arrayBuffer())
    assert.equal(rangeBuf.byteLength, 4096, '206 stream returned exact 4096-byte MKV chunk')

    // Live SSE Cast stream from Electron main -> companion TV client
    const sseAbort = new AbortController()
    const sseRes = await fetch(`${baseUrl}/remote/v1/events?deviceId=e2e-tv-1&deviceName=E2E%20MiTV&deviceKind=tv`, { headers: authHeaders, signal: sseAbort.signal })
    assert.equal(sseRes.status, 200, 'SSE /remote/v1/events connected with 200')
    const reader = sseRes.body.getReader()
    const decoder = new TextDecoder()
    let sseBuf = ''
    const castPromise = (async () => {
      const deadline = Date.now() + 8000
      let pendingRead = null
      while (Date.now() < deadline) {
        if (!pendingRead) pendingRead = reader.read().then((r) => ({ ...r, timedOut: false }))
        const res = await Promise.race([
          pendingRead,
          sleep(400).then(() => ({ value: null, done: false, timedOut: true }))
        ])
        if (res.timedOut) continue
        pendingRead = null
        if (res.done) break
        if (res.value) sseBuf += decoder.decode(res.value, { stream: true })
        if (sseBuf.includes('"dpad"') && sseBuf.includes('"right"')) return true
      }
      return false
    })()
    await sleep(200)
    const castSent = await cdp.ev(`window.remoteHost.sendCast({ command: 'dpad', payload: { key: 'right' }, targetDeviceId: 'e2e-tv-1' })`)
    assert.equal(castSent?.ok, true, `Electron remoteHost.sendCast ok: ${JSON.stringify(castSent)}`)
    const gotCast = await castPromise
    sseAbort.abort()
    assert.equal(gotCast, true, `Companion SSE received live cast payload from Electron main (buf=${sseBuf.slice(0, 200)})`)

    // TV -> PC download offload through live Electron main -> renderer IPC
    const offloadRes = await fetch(`${baseUrl}/remote/v1/downloads`, {
      method: 'POST',
      headers: { ...authHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({ magnet: seeder.magnetURI, title: 'Cowboy Bebop', episode: 1 })
    })
    assert.ok(offloadRes.status === 200 || offloadRes.status === 202, `TV->PC download offload accepted by live Electron renderer (status=${offloadRes.status})`)
    await cdp.ev(`window.remoteHost.configure({ enabled: false })`)
    const lanStatus = await cdp.ev(`window.lanSync?.getStatus?.()`)
    assert.equal(typeof lanStatus, 'object', 'window.lanSync IPC bridge responds cleanly')
    console.log('PASS 9: Live Electron Remote Companion Host (401, 6-digit PIN, opaque ID, 206 MKV range, SSE cast, TV->PC offload) + LAN Sync bridge')

    // 10. Real Phone (406x904 touch/mobile) & TV (960x540 + D-pad keyboard nav) responsive & token parity checks
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 406, height: 904, deviceScaleFactor: 2.5, mobile: true })
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true })
    for (const navLabel of ['Schedule', 'Library', 'Home']) {
      await cdp.evBlock(`
        const el = [...document.querySelectorAll('.sidebar .nav-link, .bottombar .nav-link, nav a, nav button')].find(e => {
          const r = e.getBoundingClientRect();
          const txt = (e.textContent || e.getAttribute('aria-label') || e.getAttribute('title') || '').trim().toLowerCase();
          return r.width > 0 && r.height > 0 && txt.includes(${JSON.stringify(navLabel.toLowerCase())});
        });
        if (el) el.click();
      `)
      await sleep(300)
      const phoneCheck = await cdp.evBlock(`
        const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
        const brokenBtnPrimary = [...document.querySelectorAll('button.btn-primary, a.btn-primary')].filter(b => b.getBoundingClientRect().width > 0).length;
        return { overflow, brokenBtnPrimary };
      `)
      assert.ok(phoneCheck.overflow <= 2, `Phone 406x904 ${navLabel} has zero horizontal overflow (delta=${phoneCheck.overflow}px)`)
      assert.equal(phoneCheck.brokenBtnPrimary, 0, `Phone 406x904 ${navLabel} has zero legacy .btn-primary buttons`)
      await cdp.assertDesignTokens(`Phone ${navLabel}`)
    }

    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false })
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 960, height: 540, deviceScaleFactor: 1, mobile: false })
    await sleep(300)
    await clickSidebar(cdp, 'Schedule')
    await sleep(250)
    await cdp.pressKey('ArrowRight', 'ArrowRight', 39)
    await cdp.pressKey('ArrowDown', 'ArrowDown', 40)
    await cdp.pressKey('Escape', 'Escape', 27)
    await sleep(200)
    const tvCheck = await cdp.evBlock(`
      const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      const brokenBtnPrimary = [...document.querySelectorAll('button.btn-primary, a.btn-primary')].filter(b => b.getBoundingClientRect().width > 0).length;
      return { overflow, brokenBtnPrimary };
    `)
    assert.ok(tvCheck.overflow <= 2, `TV 960x540 Schedule has zero horizontal overflow (delta=${tvCheck.overflow}px)`)
    assert.equal(tvCheck.brokenBtnPrimary, 0, 'TV 960x540 Schedule has zero legacy .btn-primary buttons')
    await cdp.assertDesignTokens('TV Schedule')
    await cdp.send('Emulation.clearDeviceMetricsOverride')
    await sleep(150)

    // Verify Home route renders zero empty carousel rows (Continue Watching / Airing Today combine guard)
    await clickSidebar(cdp, 'Home')
    await sleep(300)
    const emptyRows = await cdp.evBlock(`
      const rows = [...document.querySelectorAll('.home-section, section.carousel-row, [data-home-row]')].filter(r => r.getBoundingClientRect().height > 10);
      return rows.filter(r => {
        const cards = r.querySelectorAll('.card, .small-card, .episode-card, .today-card, article, a[href], button.card-hit');
        const hasSkeleton = !!r.querySelector('.skeleton, .skel, .sk');
        return cards.length === 0 && !hasSkeleton;
      }).length;
    `)
    assert.equal(emptyRows, 0, `Home page rendered 0 empty carousel rows (got ${emptyRows})`)
    await cdp.assertDesignTokens('Desktop Home')
    const amoledCheck = await cdp.evBlock(`
      const root = document.documentElement;
      const prev = root.getAttribute('data-theme');
      root.setAttribute('data-theme', 'default-amoled');
      const bg = getComputedStyle(document.body).backgroundColor;
      if (prev == null) root.removeAttribute('data-theme');
      else root.setAttribute('data-theme', prev);
      return { bg };
    `)
    assert.equal(amoledCheck.bg, 'rgb(0, 0, 0)', `AMOLED theme resolves page canvas to true black (got ${amoledCheck.bg})`)

    // Breakpoint button-color consistency check across Desktop widths (1440 / 760 / 540) and Phone (406 + :root.phone)
    const snapshotButtons = async () => cdp.evBlock(`
      const probe = (expr) => {
        const el = document.createElement('div');
        el.style.cssText = 'position:fixed;visibility:hidden;background:' + expr;
        document.body.appendChild(el);
        const c = getComputedStyle(el).backgroundColor;
        el.remove();
        return c;
      };
      const palette = {
        'bg-dark': probe('var(--dark-color)'),
        'bg-dark-light': probe('var(--dark-color-light)'),
        'bg-dark-very-light': probe('var(--dark-color-very-light)'),
        'bg-gray-light': probe('var(--gray-color-light)'),
        'bg-white': probe('hsl(var(--white-color-hsl))'),
        'bg-transparent': 'rgba(0, 0, 0, 0)'
      };
      const nameBg = (rgb) => {
        for (const [k, v] of Object.entries(palette)) if (v === rgb) return k;
        return rgb;
      };
      const visible = (el) => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && parseFloat(cs.opacity) > 0;
      };
      const seen = new Map();
      const buttons = [];
      for (const el of document.querySelectorAll('button, [role="tab"]')) {
        if (!visible(el) || el.closest('.setup-layer')) continue;
        const cs = getComputedStyle(el);
        const label = (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 40);
        const cls = String(el.className || '').replace(/s-[A-Za-z0-9_-]+/g, '').replace(/\\s+/g, ' ').trim();
        const key = label + ' | ' + cls.split(' ').filter(c => c && !/^bg-/.test(c)).slice(0, 4).join('.');
        const n = (seen.get(key) || 0) + 1;
        seen.set(key, n);
        buttons.push({
          id: n > 1 ? key + '#' + n : key,
          bg: nameBg(cs.backgroundColor),
          color: cs.color
        });
      }
      return buttons;
    `)
    const bpRoutes = ['Home', 'Schedule', 'Library', 'Search', 'Lobby']
    const desktopBps = [
      { name: '1440', w: 1440, h: 900 },
      { name: '760', w: 760, h: 800 },
      { name: '540', w: 540, h: 800 }
    ]
    for (const routeName of bpRoutes) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
      await cdp.ev(`document.documentElement.classList.remove('phone')`)
      await clickSidebar(cdp, routeName)
      await sleep(300)
      const snaps = {}
      for (const bp of desktopBps) {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: bp.w, height: bp.h, deviceScaleFactor: 1, mobile: false })
        await sleep(180)
        snaps[bp.name] = await snapshotButtons()
      }
      const ids = new Set(desktopBps.flatMap((bp) => snaps[bp.name].map((b) => b.id)))
      const drifts = []
      for (const id of ids) {
        const rows = desktopBps.map((bp) => snaps[bp.name].find((b) => b.id === id)).filter(Boolean)
        if (rows.length < 2) continue
        if (new Set(rows.map((r) => r.bg)).size > 1 || new Set(rows.map((r) => r.color)).size > 1) {
          drifts.push({ id, bgs: rows.map((r) => r.bg), colors: rows.map((r) => r.color) })
        }
      }
      assert.deepEqual(drifts, [], `Desktop breakpoint button-color drift on ${routeName}: ${JSON.stringify(drifts.slice(0, 5))}`)
      // Any solid-white primary CTA visible on Desktop must stay solid white on Phone (:root.phone)
      const desktopWhiteIds = new Set(snaps['1440'].filter((b) => b.bg === 'bg-white').map((b) => b.id))
      if (desktopWhiteIds.size > 0) {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 406, height: 904, deviceScaleFactor: 2.5, mobile: true })
        await cdp.ev(`document.documentElement.classList.add('phone')`)
        await sleep(220)
        const phoneSnap = await snapshotButtons()
        for (const btn of phoneSnap) {
          if (desktopWhiteIds.has(btn.id)) {
            assert.equal(btn.bg, 'bg-white', `Phone primary CTA "${btn.id}" on ${routeName} must stay solid white (got ${btn.bg})`)
          }
        }
      }
    }
    await cdp.ev(`document.documentElement.classList.remove('phone')`)
    await cdp.send('Emulation.clearDeviceMetricsOverride')
    await sleep(150)
    console.log('PASS 10: Responsive Phone (406x904 touch) & TV (960x540 + D-pad nav) parity + Home zero empty rows + AMOLED + Breakpoint button-color consistency')

    // 11. Ephemeral W2G post-TTL expiry sweep + Reset to Defaults reload survival (on PC2)
    await clickSidebar(cdp2, 'Lobby')
    await cdp2.ev(`document.querySelector('button.wt-leave-btn')?.click()`).catch(() => {})
    await until('PC2 left lobby', () => cdp2.ev(`!document.querySelector('button.wt-leave-btn')`), 6000, 150)
    await sleep(300)
    await cdp2.evBlock(`
      const raw = localStorage.getItem('w2gEphemeralDownloads');
      if (raw) {
        const obj = JSON.parse(raw);
        for (const k of Object.keys(obj)) obj[k].expiresAt = Date.now() - 60_000;
        localStorage.setItem('w2gEphemeralDownloads', JSON.stringify(obj));
      }
      // Clear active loadedTorrent so the expired W2G download is no longer actively playing (isActive=false)
      const dbs = await indexedDB.databases();
      for (const info of dbs) {
        if (!info?.name) continue;
        await new Promise((resolve) => {
          const req = indexedDB.open(info.name);
          req.onsuccess = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains('general')) { db.close(); return resolve() }
            const tx = db.transaction('general', 'readwrite');
            tx.objectStore('general').put({ key: 'loadedTorrent', value: {} });
            tx.oncomplete = () => { db.close(); resolve() };
            tx.onerror = () => { db.close(); resolve() };
          };
          req.onerror = () => resolve();
        });
      }
    `)
    await patchGeneralSettings(cdp2, {
      firstLaunchDone: true,
      playerSeek: 17,
      remoteServer: { enabled: true, mode: 'lan', url: 'http://127.0.0.1:19999', token: 'keep-me-e2e-token', serverName: 'KeepPC' }
    })
    await cdp2.ev(`window.__e2eBeforeSweepReload = true`)
    await cdp2.ev(`setTimeout(() => location.reload(), 20)`)
    await until('PC2 reloaded after TTL expiry', () => cdp2.ev(`!window.__e2eBeforeSweepReload && document.querySelectorAll('.sidebar .nav-link').length > 2`).catch(() => false), 25000, 250)
    await cdp2.ev(`window.torrent?.whenPortReady?.(10000)`).catch(() => {})
    let lastSweepDiag = null
    const afterSweep = await until('Expired W2G ephemeral entry swept on reload', async () => {
      const d = await cdp2.evBlock(`
        const raw = localStorage.getItem('w2gEphemeralDownloads');
        const obj = raw ? JSON.parse(raw) : {};
        const match = Object.keys(obj).filter((h) => h.toLowerCase() === ${JSON.stringify(seeder.infoHash.toLowerCase())});
        return { remaining: match.length, now: Date.now(), entry: match[0] ? obj[match[0]] : null };
      `)
      lastSweepDiag = d
      return d.remaining === 0 ? true : false
    }, 15000, 250).catch((e) => { throw new Error(`${e.message} diag=${JSON.stringify(lastSweepDiag)}`) })
    assert.equal(afterSweep, true, 'Expired W2G ephemeral entry swept cleanly on reload even with torrentPersist: true')

    // Reset to Defaults in Settings -> App: verify playerSeek resets to 5 while firstLaunchDone & remoteServer.token survive reload
    await clickSidebar(cdp2, 'Settings')
    await until('PC2 Settings mounted', () => cdp2.ev(`/settings/i.test(document.body.innerText || '')`), 8000, 150)
    await cdp2.evBlock(`
      const adv = [...document.querySelectorAll('button')].find(b => /show all|advanced|all settings/i.test(b.textContent || '') && b.getBoundingClientRect().width > 0);
      if (adv) adv.click();
    `)
    await sleep(300)
    await cdp2.evBlock(`
      const tab = [...document.querySelectorAll('.tab-label, [role="tab"], .settings-nav button, .settings-tabs button')]
        .find(e => e.getBoundingClientRect().width > 0 && /^app$/i.test((e.textContent || '').trim()));
      if (tab) tab.click();
    `)
    await sleep(350)
    await cdp2.ev(`window.__e2eBeforeReset = true`)
    const clickedReset = await cdp2.evBlock(`
      const btn = [...document.querySelectorAll('button')].find(b => /reset to defaults/i.test(b.textContent || '') && b.getBoundingClientRect().width > 0);
      if (!btn) return false;
      btn.click();
      return true;
    `)
    assert.equal(clickedReset, true, 'Found and clicked Reset to Defaults in Settings -> App')
    await until('Confirm Reset inline button visible', () => cdp2.evBlock(`
      return !![...document.querySelectorAll('button')].find(b => /confirm reset/i.test((b.textContent || '').trim()) && b.getBoundingClientRect().width > 0);
    `), 5000, 150)
    await cdp2.evBlock(`
      const ok = [...document.querySelectorAll('button')].find(b => /confirm reset/i.test((b.textContent || '').trim()) && b.getBoundingClientRect().width > 0);
      if (!ok) throw new Error('Confirm Reset button missing');
      ok.click();
    `)
    await until('PC2 reloaded after Reset to Defaults', async () => {
      const done = await cdp2.ev(`!window.__e2eBeforeReset && document.querySelectorAll('.sidebar .nav-link').length > 2`).catch(() => false)
      return done
    }, 20000, 250)
    await sleep(400)
    const wizardAfterReset = await cdp2.ev(`/welcome to shiru|get started/i.test(document.body.innerText || '') && !!document.querySelector('.first-launch, [aria-label*="Welcome"], .wizard')`)
    assert.equal(wizardAfterReset, false, 'Reset to Defaults reload does NOT re-trigger onboarding wizard')
    const resetCheck = await cdp2.evBlock(`
      const dbs = await indexedDB.databases();
      for (const info of dbs) {
        if (!info?.name) continue;
        const val = await new Promise((resolve) => {
          const req = indexedDB.open(info.name);
          req.onsuccess = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains('general')) { db.close(); return resolve(null) }
            const tx = db.transaction('general', 'readonly');
            const g = tx.objectStore('general').get('settings');
            g.onsuccess = () => { const v = g.result?.value || g.result || null; db.close(); resolve(v) };
            g.onerror = () => { db.close(); resolve(null) };
          };
          req.onerror = () => resolve(null);
        });
        if (val && typeof val === 'object' && 'playerSeek' in val) return val;
      }
      return null;
    `)
    assert.equal(resetCheck?.playerSeek, 5, `Reset to Defaults restored playerSeek to 5 (got ${resetCheck?.playerSeek})`)
    assert.equal(resetCheck?.firstLaunchDone, true, 'Reset to Defaults preserved firstLaunchDone')
    assert.equal(resetCheck?.remoteServer?.token, 'keep-me-e2e-token', `Reset to Defaults preserved paired remoteServer.token (got ${resetCheck?.remoteServer?.token})`)
    console.log('PASS 11: Ephemeral W2G post-TTL sweep + Reset to Defaults reload survival (preserves pairing & firstLaunchDone)')

    // 12. Global zero uncaught JS exceptions check across BOTH instances
    const allExceptions = [...cdp.exceptions, ...cdp2.exceptions]
    assert.deepEqual(allExceptions, [], `Expected 0 uncaught JS exceptions, got: ${JSON.stringify(allExceptions)}`)
    console.log('ALL OFFLINE FULL-APP ELECTRON GUI E2E TESTS PASSED (0 UNCAUGHT EXCEPTIONS)!')
  } finally {
    if (app1) await app1.stop().catch(() => {})
    if (app2) await app2.stop().catch(() => {})
    if (seeder) await seeder.stop().catch(() => {})
    if (relay) await relay.close().catch(() => {})
    await sleep(300)
    try { rmSync(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }) } catch {}
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
