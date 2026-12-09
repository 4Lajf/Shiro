/**
 * Tracked CDP helper fallback for `scripts/uikit-walk.mjs` (H10).
 * Launches an Electron build directory with `--remote-debugging-port` and provides the minimal
 * CDP driver interface (`ev`, `at`, `mouse`, `send`, `on`, `shot`, `waitFor`, `stop`) when
 * `.local/scripts/cdp.mjs` is not present on a developer or CI machine.
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import net from 'node:net'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export function maxRunTime (ms, label = '') {
  const t = setTimeout(() => {
    console.error(`time limit reached ${label}`.trim())
    process.exit(4)
  }, ms)
  t.unref?.()
  return t
}

async function freePort () {
  return new Promise((res, rej) => {
    const s = net.createServer()
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port
      s.close(() => res(p))
    })
    s.on('error', rej)
  })
}

async function waitForPageTarget (port, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json`)
      if (r.ok) {
        const list = await r.json()
        const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
        if (page) return page
      }
    } catch {}
    await sleep(250)
  }
  throw new Error(`CDP target did not appear on port ${port} within ${timeoutMs}ms`)
}

export async function launch (buildDir, { cwd, env = {} } = {}) {
  const electronBin = require('electron')
  const port = await freePort()
  const userDataDir = mkdtempSync(join(tmpdir(), 'shiru-cdp-profile-'))
  const child = spawn(
    electronBin,
    [resolve(buildDir), `--remote-debugging-port=${port}`, `--user-data-dir=${userDataDir}`],
    {
      cwd: cwd || process.cwd(),
      env: { ...process.env, NODE_ENV: 'production', ...env },
      stdio: 'ignore'
    }
  )

  const target = await waitForPageTarget(port)
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true })
    ws.addEventListener('error', rej, { once: true })
  })

  let nextId = 1
  const pending = new Map()
  const listeners = new Set()

  ws.addEventListener('message', (evt) => {
    const msg = JSON.parse(String(evt.data))
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)))
      else res(msg.result)
    } else {
      for (const fn of listeners) {
        try { fn(msg) } catch {}
      }
    }
  })

  const send = (method, params = {}) => new Promise((res, rej) => {
    const id = nextId++
    pending.set(id, { res, rej })
    ws.send(JSON.stringify({ id, method, params }))
  })

  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r?.exceptionDetails) throw new Error(r.exceptionDetails.text || 'Runtime.evaluate error')
    return r?.result?.value
  }

  const at = async (findExpr) => ev(`(() => { const el = ${findExpr}; if (!el) return null; el.scrollIntoView({ block: 'nearest', behavior: 'instant' }); const r = el.getBoundingClientRect(); if (r.width <= 0 || r.height <= 0) return null; return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)

  const mouse = async ({ x, y }) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' })
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  }

  const shot = async (filePath) => {
    const { data } = await send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(filePath, Buffer.from(data, 'base64'))
  }

  const waitFor = async (expr, timeoutMs = 15_000) => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const v = await ev(expr).catch(() => null)
      if (v) return v
      await sleep(200)
    }
    return null
  }

  const on = (fn) => { listeners.add(fn); return () => listeners.delete(fn) }

  const stop = async () => {
    try { ws.close() } catch {}
    try { child.kill() } catch {}
    await sleep(300)
    try { rmSync(userDataDir, { recursive: true, force: true }) } catch {}
  }

  return { send, ev, at, mouse, shot, waitFor, on, stop }
}
