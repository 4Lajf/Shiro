#!/usr/bin/env node
/**
 * Reusable Pre-Release Physical Hardware Smoke Suite (`pnpm test:hardware`).
 *
 * Designed for major-release verification on a developer PC with an Android Phone
 * and/or Android TV connected via USB or Wireless ADB (`adb devices`).
 *
 * Usage:
 *   pnpm test:hardware                        # Test all currently connected ADB devices (installed watch.shiro.dev)
 *   pnpm test:hardware --build --install      # Rebuild production-bundled APK, install to each device, then verify
 *   pnpm test:hardware --pkg watch.shiro      # Verify signed release package instead of debug watch.shiro.dev
 *   pnpm test:hardware --serial 192.168.1.17:5555
 *
 * Checks per physical device:
 *   1. Clean launch & WebView CDP attachment (`0` uncaught JS exceptions, `0` ANRs / FATAL EXCEPTION in logcat).
 *   2. Device class & viewport check (`isTv` / `isPhone`, zero horizontal overflow).
 *   3. Multi-route live Pass 2 design-token audit (`Home`, `Schedule -> My calendar`, `Lobby`, `Library`, `Search`):
 *      - `0` legacy `.btn-primary` buttons outside Settings.
 *      - `0` visibly outlined 4-side buttons outside Settings.
 *      - TV-only: `Copy` button hidden on My calendar, real ADB D-pad navigation with `0` unexpected IME popups.
 *   4. Saves live PNG screenshots per route into `.local/hardware-smoke/<serial>/` for visual review.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = join(__dirname, '..')
const argv = process.argv.slice(2)
const has = (flag) => argv.includes(flag)
const val = (flag, fallback = '') => {
  const i = argv.indexOf(flag)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback
}

if (has('--help') || has('-h')) {
  console.log(`Usage: node scripts/hardware-release-smoke.mjs [options]
  --build             Rebuild production-bundled debug APK before testing
  --install           Install built APK onto each target device (auto-frees space via uninstall -k on low-storage TVs)
  --pkg <id>          Android package ID (default: watch.shiro.dev)
  --serial <id>       Test only one ADB serial (default: all online devices)`)
  process.exit(0)
}

function resolveAdb () {
  const localSdk = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Android', 'Sdk', 'platform-tools', 'adb.exe') : ''
  if (localSdk && existsSync(localSdk)) return localSdk
  const androidHome = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || ''
  const homeBin = androidHome ? join(androidHome, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb') : ''
  if (homeBin && existsSync(homeBin)) return homeBin
  return process.platform === 'win32' ? 'adb.exe' : 'adb'
}

const ADB = resolveAdb()
const PKG = val('--pkg', 'watch.shiro.dev')
const APK_PATH = join(REPO_ROOT, 'capacitor', 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk')
const SHOTS_ROOT = join(REPO_ROOT, '.local', 'hardware-smoke')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
function adb (serial, ...args) {
  const full = serial ? ['-s', serial, ...args] : args
  return execFileSync(ADB, full, { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 }).trim()
}
function freePort () {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port
      srv.close(() => resolve(p))
    })
  })
}
async function until (label, fn, ms = 30000, step = 250) {
  const t0 = Date.now()
  let last
  while (true) {
    last = await fn()
    if (last) return last
    if (Date.now() - t0 > ms) throw new Error(`TIMEOUT: ${label} (last=${JSON.stringify(last)})`)
    await sleep(step)
  }
}

function listOnlineDevices () {
  const out = adb('', 'devices', '-l')
  const devices = []
  for (const line of out.split(/\r?\n/).slice(1)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const parts = trimmed.split(/\s+/)
    if (parts[1] === 'device') {
      const modelMatch = trimmed.match(/model:(\S+)/)
      devices.push({ serial: parts[0], model: modelMatch ? modelMatch[1] : parts[0] })
    }
  }
  return devices
}

function installApk (serial) {
  assert.ok(existsSync(APK_PATH), `Built APK missing at ${APK_PATH}. Run with --build first.`)
  console.log(`[${serial}] Installing ${APK_PATH}...`)
  let res = spawnSync(ADB, ['-s', serial, 'install', '-r', APK_PATH], { encoding: 'utf8' })
  if (res.status !== 0 && /INSTALL_FAILED_INSUFFICIENT_STORAGE/i.test(`${res.stdout}\n${res.stderr}`)) {
    console.log(`[${serial}] Low storage during in-place upgrade; trimming old APK while keeping user data (-k)...`)
    try { adb(serial, 'shell', 'cmd', 'package', 'uninstall', '-k', PKG) } catch {}
    res = spawnSync(ADB, ['-s', serial, 'install', '-r', APK_PATH], { encoding: 'utf8' })
  }
  if (res.status !== 0) {
    throw new Error(`[${serial}] adb install failed: ${res.stdout}\n${res.stderr}`)
  }
  console.log(`[${serial}] APK installed successfully.`)
}

async function verifyDevice ({ serial, model }) {
  console.log(`\n=== Verifying Physical Device: ${model} (${serial}) ===`)
  const shotDir = join(SHOTS_ROOT, serial.replace(/[^a-zA-Z0-9._-]/g, '_'))
  mkdirSync(shotDir, { recursive: true })

  if (has('--install')) installApk(serial)

  try { adb(serial, 'shell', 'input', 'keyevent', 'KEYCODE_WAKEUP') } catch {}
  adb(serial, 'logcat', '-c')
  adb(serial, 'shell', 'am', 'force-stop', PKG)
  await sleep(600)
  adb(serial, 'shell', 'monkey', '-p', PKG, '-c', 'android.intent.category.LAUNCHER', '1')

  const pid = await until(`${serial} PID`, () => {
    try {
      const p = adb(serial, 'shell', 'pidof', PKG).split(/\s+/)[0]
      return p || null
    } catch { return null }
  }, 20000, 400)

  const localPort = await freePort()
  const target = await until(`${serial} WebView CDP`, async () => {
    try {
      adb(serial, 'forward', `tcp:${localPort}`, `localabstract:webview_devtools_remote_${pid}`)
      const res = await fetch(`http://127.0.0.1:${localPort}/json/list`).catch(() => null)
      if (!res?.ok) return null
      const list = await res.json()
      return list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl) || null
    } catch { return null }
  }, 30000, 500)

  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true })
    ws.addEventListener('error', reject, { once: true })
    ws.addEventListener('close', () => reject(new Error(`[${serial}] WebView CDP socket closed before open (is the device screen unlocked?)`)), { once: true })
  })

  let nextId = 1
  const pending = new Map()
  const exceptions = []
  ws.addEventListener('close', () => {
    for (const { reject } of pending.values()) reject(new Error(`[${serial}] WebView CDP socket closed unexpectedly (device locked or app backgrounded?)`))
    pending.clear()
  })
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data))
    if (msg.method === 'Runtime.exceptionThrown') {
      const desc = msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text || 'Unknown JS exception'
      exceptions.push(desc)
    }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reject(new Error(msg.error.message))
      else resolve(msg.result)
    }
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
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text)
    return res.result?.value
  }
  const evBlock = (body) => ev(`(async () => { ${body} })()`)
  const clickXY = async (x, y) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' })
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  }
  const saveShot = async (name) => {
    const { data } = await send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(shotDir, name), Buffer.from(data, 'base64'))
  }

  const navigate = async (labels) => {
    const wants = (Array.isArray(labels) ? labels : [labels]).map((s) => s.toLowerCase())
    const pt = await evBlock(`
      const wants = ${JSON.stringify(wants)};
      const items = [...document.querySelectorAll('.sidebar .nav-link, .bottombar .nav-link, .phone-bottombar .nav-link, .navbar .nav-link, nav button, nav [role="button"]')];
      const el = items.find(e => {
        if (e.closest('.drawer')) return false;
        const r = e.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return false;
        const t = (e.textContent || e.getAttribute('title') || e.getAttribute('aria-label') || e.getAttribute('data-shiro-tip') || '').trim().toLowerCase();
        return wants.some(want => t === want || t.includes(want));
      });
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    `)
    if (pt) {
      await clickXY(pt.x, pt.y)
      await sleep(750)
      return true
    }
    // Phone fallback: open "More" sheet for Watch Together / Lobby / Settings
    const alreadyOpen = await evBlock(`
      const d = document.querySelector('.drawer.phone-more-sheet, .drawer');
      if (!d) return false;
      const r = d.getBoundingClientRect();
      const cs = getComputedStyle(d);
      return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && parseFloat(cs.opacity || '1') > 0.1 && r.top < window.innerHeight - 20;
    `)
    if (!alreadyOpen) {
      const more = await evBlock(`
        const el = [...document.querySelectorAll('.phone-bottombar .nav-link, .navbar .nav-link, .bottombar .nav-link, .bottombar button')].find(e => {
          if (e.closest('.drawer')) return false;
          const r = e.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && /more/i.test((e.textContent || e.getAttribute('aria-label') || '').trim());
        });
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      `)
      if (!more) return false
      await clickXY(more.x, more.y)
      await sleep(450)
    }
    const pt2 = await evBlock(`
      const wants = ${JSON.stringify(wants)};
      const el = [...document.querySelectorAll('.drawer .nav-link, .drawer button, .sheet-body button, .bottom-sheet button, .more-sheet button, [role="dialog"] button')].find(e => {
        const r = e.getBoundingClientRect();
        const t = (e.textContent || e.getAttribute('aria-label') || '').trim().toLowerCase();
        return r.width > 0 && r.height > 0 && wants.some(want => t === want || t.includes(want));
      });
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    `)
    if (!pt2) return false
    await clickXY(pt2.x, pt2.y)
    await sleep(750)
    return true
  }

  const auditScreen = async (screen) => {
    const res = await evBlock(`
      const html = document.documentElement;
      const buttons = [...document.querySelectorAll('button, [role="tab"], .btn')].filter(el => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
      });
      const btnPrimary = buttons
        .filter(el => el.classList.contains('btn-primary') && !el.closest('.settings-page, #settings-page'))
        .map(el => (el.textContent || '').trim().slice(0, 40));
      const outlined = [];
      for (const el of buttons) {
        if (el.closest('.settings-page, #settings-page')) continue;
        const cs = getComputedStyle(el);
        const btw = parseFloat(cs.borderTopWidth) || 0;
        const brw = parseFloat(cs.borderRightWidth) || 0;
        const bbw = parseFloat(cs.borderBottomWidth) || 0;
        const blw = parseFloat(cs.borderLeftWidth) || 0;
        const bc = cs.borderTopColor || '';
        const m = bc.match(/rgba\\([^,]+,[^,]+,[^,]+,\\s*([0-9.]+)\\)/);
        const alpha = m ? parseFloat(m[1]) : 1;
        if (btw >= 0.5 && brw >= 0.5 && bbw >= 0.5 && blw >= 0.5 && bc && bc !== 'transparent' && alpha >= 0.05) {
          outlined.push({ text: (el.textContent || '').trim().slice(0, 30), cls: el.className.slice(0, 50), btw, bc });
        }
      }
      return {
        screen: ${JSON.stringify(screen)},
        vw: window.innerWidth,
        vh: window.innerHeight,
        isTv: html.classList.contains('tv'),
        isPhone: html.classList.contains('phone'),
        overflow: Math.max(0, html.scrollWidth - window.innerWidth),
        btnPrimary,
        outlinedCount: outlined.length,
        outlined: outlined.slice(0, 6)
      };
    `)
    assert.ok(res.overflow <= 2, `[${model}] ${screen} horizontal overflow (${res.overflow}px)`)
    assert.equal(res.btnPrimary.length, 0, `[${model}] ${screen} legacy .btn-primary: ${JSON.stringify(res.btnPrimary)}`)
    assert.equal(res.outlinedCount, 0, `[${model}] ${screen} outlined buttons: ${JSON.stringify(res.outlined)}`)
    console.log(`  PASS ${screen}: ${res.vw}x${res.vh} (${res.isTv ? 'TV' : res.isPhone ? 'Phone' : 'Tablet'}), overflow=${res.overflow}, btnPrimary=0, outlined=0`)
    return res
  }

  try {
    await until(`${serial} UI mounted`, () => evBlock(`return !!document.querySelector('.sidebar, .bottombar, .first-launch-modal, [role="dialog"]')`), 25000)
    await sleep(1200)
    await evBlock(`
      const skip = [...document.querySelectorAll('button')].find(b => /^skip$/i.test((b.textContent || '').trim()) && b.getBoundingClientRect().width > 0);
      if (skip) skip.click();
    `)
    await sleep(600)

    await navigate('Home')
    const home = await auditScreen('Home')
    await saveShot('01-home.png')

    assert.equal(await navigate('Schedule'), true, `[${model}] navigated to Schedule`)
    await until('Schedule mounted', () => evBlock(`return /airing|my calendar/i.test(document.body.innerText || '')`), 8000)
    const calTab = await evBlock(`
      const b = [...document.querySelectorAll('button, [role="tab"]')].find(e => e.getBoundingClientRect().width > 0 && /my calendar/i.test(e.textContent || ''));
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    `)
    assert.ok(calTab, `[${model}] My calendar tab visible`)
    await clickXY(calTab.x, calTab.y)
    await sleep(700)
    await auditScreen('MyCalendar')
    if (home.isTv) {
      const copyHidden = await evBlock(`return ![...document.querySelectorAll('button')].some(b => b.getBoundingClientRect().width > 0 && /^copy$/i.test((b.textContent || '').trim()))`)
      assert.equal(copyHidden, true, `[${model}] Copy button stays hidden on TV`)
    }
    await saveShot('02-my-calendar.png')

    const w2gNav = await navigate(['Watch Together', 'Lobby'])
    assert.equal(w2gNav, true, `[${model}] navigated to Watch Together / Lobby`)
    await until('Watch Together mounted', () => evBlock(`return /watch together|create lobby|join/i.test(document.body.innerText || '')`), 8000)
    await auditScreen('WatchTogether')
    await saveShot('03-watch-together.png')

    assert.equal(await navigate('Library'), true, `[${model}] navigated to Library`)
    await until('Library mounted', () => evBlock(`return /watching|planning|library/i.test(document.body.innerText || '')`), 8000)
    await auditScreen('Library')
    await saveShot('04-library.png')

    assert.equal(await navigate('Search'), true, `[${model}] navigated to Search`)
    await until('Search mounted', () => evBlock(`return !!document.querySelector('.search-bar, input[type="search"], [aria-haspopup="listbox"]')`), 8000)
    await auditScreen('Search')
    await saveShot('05-search.png')

    if (home.isTv) {
      adb(serial, 'shell', 'input', 'keyevent', 'KEYCODE_DPAD_RIGHT')
      await sleep(250)
      adb(serial, 'shell', 'input', 'keyevent', 'KEYCODE_DPAD_DOWN')
      await sleep(250)
      const imeShown = adb(serial, 'shell', 'dumpsys', 'input_method').includes('mInputShown=true')
      assert.equal(imeShown, false, `[${model}] unexpected IME popup on TV D-pad navigation`)
      console.log(`  PASS TV D-pad: 0 IME popups`)
    }

    await navigate('Home')
    const logs = adb(serial, 'logcat', '-d')
    const fatal = logs.split('\n').filter((l) => /ANR in watch\.shiro|FATAL EXCEPTION/i.test(l))
    assert.equal(fatal.length, 0, `[${model}] ANR/Fatal in logcat: ${fatal.slice(0, 3).join('\n')}`)
    assert.equal(exceptions.length, 0, `[${model}] Uncaught JS exceptions: ${exceptions.join('; ')}`)
    console.log(`  PASS ${model} (${serial}): 0 ANRs, 0 JS exceptions, screenshots -> ${shotDir}`)
  } finally {
    try { ws.close() } catch {}
    try { adb(serial, 'forward', '--remove', `tcp:${localPort}`) } catch {}
  }
}

async function main () {
  if (has('--build')) {
    console.log('Rebuilding production-bundled Android APK...')
    const env = { ...process.env, NODE_ENV: 'production', CAP_BUNDLED: '1' }
    const res = spawnSync(process.execPath, [join(REPO_ROOT, 'scripts', 'android-deploy.mjs'), '--debug'], { cwd: REPO_ROOT, env, stdio: 'inherit' })
    if (res.status !== 0) process.exit(res.status || 1)
  }

  const wantedSerial = val('--serial')
  const devices = listOnlineDevices().filter((d) => !wantedSerial || d.serial === wantedSerial)
  if (devices.length === 0) {
    console.error(`No online ADB devices found${wantedSerial ? ` matching ${wantedSerial}` : ''}. Connect Phone or TV over USB/Wi-Fi first.`)
    process.exit(1)
  }

  for (const dev of devices) {
    await verifyDevice(dev)
  }
  console.log(`\nALL PHYSICAL HARDWARE SMOKE CHECKS PASSED (${devices.length} device(s))!`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
