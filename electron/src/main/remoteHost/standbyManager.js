import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawn, execFile, execFileSync } from 'node:child_process'
import { app } from 'electron'
import log from 'electron-log'
import { readJsonSafe, writeJsonAtomic } from '../atomicJson.js'

const WIN_RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
const WIN_RUN_VALUE = 'ShiroStandby'
const MAC_PLIST_NAME = 'watch.shiro.standby.plist'
const LINUX_DESKTOP_NAME = 'shiro-standby.desktop'

function isProcessAlive (pid) {
  const n = Number(pid)
  if (!Number.isInteger(n) || n <= 1) return false
  try {
    process.kill(n, 0)
    return true
  } catch (err) {
    return err?.code === 'EPERM'
  }
}

const verifiedStandbyPids = new Map()
const pendingPidVerifications = new Map()
const PID_VERIFY_TTL_MS = 30_000

/**
 * Asynchronously confirm that `pid` is actually Shiro's standby helper process (never blocking Electron's main thread).
 */
function verifyStandbyHelperProcessAsync (pid, { bypassCache = false } = {}) {
  const n = Number(pid)
  if (!Number.isInteger(n) || n <= 1 || n === process.pid) return Promise.resolve(false)
  if (!isProcessAlive(n)) {
    verifiedStandbyPids.delete(n)
    return Promise.resolve(false)
  }
  if (!bypassCache) {
    const cached = verifiedStandbyPids.get(n)
    if (cached && (Date.now() - cached.at) < PID_VERIFY_TTL_MS) return Promise.resolve(cached.ok)
  }
  const inflight = pendingPidVerifications.get(n)
  if (inflight) return inflight

  const p = new Promise((resolve) => {
    const finish = (cmdline) => {
      const ok = /(?:remote-standby|standbyworker)\.cjs/i.test(String(cmdline || ''))
      verifiedStandbyPids.set(n, { ok, at: Date.now() })
      resolve(ok)
    }
    try {
      if (process.platform === 'linux') {
        fs.promises.readFile(`/proc/${n}/cmdline`, 'utf8')
          .then((raw) => finish(raw.replace(/\0/g, ' ')))
          .catch(() => finish(''))
        return
      }
      const cmd = process.platform === 'win32' ? 'powershell.exe' : 'ps'
      const args = process.platform === 'win32'
        ? ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${n}").CommandLine`]
        : ['-p', String(n), '-o', 'command=']
      execFile(cmd, args, { encoding: 'utf8', timeout: 2500, windowsHide: true }, (_err, stdout) => {
        finish(stdout || '')
      })
    } catch {
      finish('')
    }
  }).finally(() => {
    pendingPidVerifications.delete(n)
  })
  pendingPidVerifications.set(n, p)
  return p
}

/**
 * Non-blocking synchronous check using the verified PID cache, refreshing stale entries asynchronously in the background.
 */
function isStandbyHelperProcess (pid) {
  const n = Number(pid)
  if (!Number.isInteger(n) || n <= 1 || n === process.pid) return false
  if (!isProcessAlive(n)) {
    verifiedStandbyPids.delete(n)
    return false
  }
  const cached = verifiedStandbyPids.get(n)
  if (cached && (Date.now() - cached.at) < PID_VERIFY_TTL_MS) return cached.ok
  verifyStandbyHelperProcessAsync(n).catch(() => {})
  return cached ? cached.ok : false
}

/**
 * Locate the bundled standalone `remote-standby.cjs` script for both packaged and dev builds.
 */
export function resolveStandbyScriptPath () {
  const candidates = []
  if (app.isPackaged && process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'remote-standby.cjs'))
  }
  try {
    candidates.push(path.join(app.getAppPath(), 'build', 'remote-standby.cjs'))
  } catch {}
  candidates.push(path.join(__dirname, 'remote-standby.cjs'))
  candidates.push(path.resolve(__dirname, '..', 'build', 'remote-standby.cjs'))
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p
  }
  return candidates[0] || ''
}

/**
 * Resolve the exact command + args the standby helper should spawn to wake Shiro minimized to tray.
 */
export function resolveAppLaunchTarget () {
  if (app.isPackaged) {
    return {
      appExecPath: process.execPath,
      appArgs: ['--minimized'],
      appCwd: path.dirname(process.execPath)
    }
  }
  let entry = ''
  try {
    const appPath = app.getAppPath()
    const directMain = path.join(appPath, 'main.js')
    const nestedMain = path.join(appPath, 'build', 'main.js')
    if (fs.existsSync(directMain)) entry = directMain
    else if (fs.existsSync(nestedMain)) entry = nestedMain
    else if (fs.existsSync(appPath)) entry = appPath
  } catch {}
  if (!entry && process.argv[1] && fs.existsSync(process.argv[1])) {
    entry = path.resolve(process.argv[1])
  }
  return {
    appExecPath: process.execPath,
    appArgs: entry ? [entry, '--minimized'] : ['--minimized'],
    appCwd: entry ? path.dirname(path.dirname(entry)) : path.dirname(process.execPath)
  }
}

export function writeStandbyMetadata (rootDir, { enabled }) {
  const standbyPath = path.join(rootDir, 'standby.json')
  const helperScriptPath = resolveStandbyScriptPath()
  const target = resolveAppLaunchTarget()
  const payload = {
    enabled: Boolean(enabled),
    helperScriptPath,
    ...target,
    updatedAt: Date.now()
  }
  try {
    writeJsonAtomic(standbyPath, payload, { pretty: true })
  } catch (err) {
    log.warn('[remote-standby] failed writing standby.json:', err?.message || err)
  }
  return payload
}

function vbsEscape (str) {
  return String(str || '').replace(/"/g, '""')
}

/**
 * Register or remove the per-user OS logon autostart entry for the lightweight standby helper.
 * Uses zero admin rights and zero flashing console windows.
 */
export function syncStandbyAutoStart ({ enabled, rootDir, helperScriptPath }) {
  const execPath = process.execPath
  const scriptPath = helperScriptPath || resolveStandbyScriptPath()
  if (process.platform === 'win32') {
    const vbsPath = path.join(rootDir, 'standby-launch.vbs')
    if (enabled && execPath && scriptPath && fs.existsSync(scriptPath)) {
      try {
        fs.mkdirSync(rootDir, { recursive: true })
        const cmd = `"${execPath}" "${scriptPath}" "${rootDir}"`
        const vbs = [
          'Set sh = CreateObject("WScript.Shell")',
          'sh.Environment("Process")("ELECTRON_RUN_AS_NODE") = "1"',
          `sh.Run "${vbsEscape(cmd)}", 0, False`,
          ''
        ].join('\r\n')
        // Windows Script Host reads UTF-16LE with BOM reliably for non-ASCII Windows profile paths (e.g. Łukasz).
        fs.writeFileSync(vbsPath, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(vbs, 'utf16le')]))
        const regCmd = `wscript.exe //B //Nologo "${vbsPath}"`
        execFileSync('reg.exe', ['add', WIN_RUN_KEY, '/v', WIN_RUN_VALUE, '/t', 'REG_SZ', '/d', regCmd, '/f'], {
          stdio: 'ignore',
          windowsHide: true
        })
        return { ok: true, registered: true }
      } catch (err) {
        log.warn('[remote-standby] failed to register Windows Run key:', err?.message || err)
        return { ok: false, registered: false, error: String(err?.message || err) }
      }
    } else {
      try {
        execFileSync('reg.exe', ['delete', WIN_RUN_KEY, '/v', WIN_RUN_VALUE, '/f'], {
          stdio: 'ignore',
          windowsHide: true
        })
      } catch {}
      try { if (fs.existsSync(vbsPath)) fs.unlinkSync(vbsPath) } catch {}
      return { ok: true, registered: false }
    }
  }

  if (process.platform === 'darwin') {
    const plistPath = path.join(os.homedir(), 'Library', 'LaunchAgents', MAC_PLIST_NAME)
    if (enabled && execPath && scriptPath && fs.existsSync(scriptPath)) {
      try {
        fs.mkdirSync(path.dirname(plistPath), { recursive: true })
        const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>watch.shiro.standby</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xmlEsc(execPath)}</string>
    <string>${xmlEsc(scriptPath)}</string>
    <string>${xmlEsc(rootDir)}</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict><key>ELECTRON_RUN_AS_NODE</key><string>1</string></dict>
  <key>RunAtLoad</key><true/>
</dict>
</plist>
`
        fs.writeFileSync(plistPath, plist, 'utf8')
        return { ok: true, registered: true }
      } catch (err) {
        return { ok: false, registered: false, error: String(err?.message || err) }
      }
    } else {
      try { if (fs.existsSync(plistPath)) fs.unlinkSync(plistPath) } catch {}
      return { ok: true, registered: false }
    }
  }

  if (process.platform === 'linux') {
    const desktopPath = path.join(os.homedir(), '.config', 'autostart', LINUX_DESKTOP_NAME)
    if (enabled && execPath && scriptPath && fs.existsSync(scriptPath)) {
      try {
        fs.mkdirSync(path.dirname(desktopPath), { recursive: true })
        const desktop = [
          '[Desktop Entry]',
          'Type=Application',
          'Name=Shiro Standby Helper',
          `Exec=env ELECTRON_RUN_AS_NODE=1 "${execPath}" "${scriptPath}" "${rootDir}"`,
          'Hidden=false',
          'NoDisplay=true',
          'X-GNOME-Autostart-enabled=true',
          ''
        ].join('\n')
        fs.writeFileSync(desktopPath, desktop, 'utf8')
        return { ok: true, registered: true }
      } catch (err) {
        return { ok: false, registered: false, error: String(err?.message || err) }
      }
    } else {
      try { if (fs.existsSync(desktopPath)) fs.unlinkSync(desktopPath) } catch {}
      return { ok: true, registered: false }
    }
  }

  return { ok: false, registered: false }
}

/**
 * Ask any running standby helper on `127.0.0.1:<port>` to immediately release the port so Shiro can bind it.
 */
export async function yieldStandbyHelper ({ port, token, pid = process.pid, rootDir = '' }) {
  if (!port || !token) return false
  try {
    const res = await fetch(`http://127.0.0.1:${port}/remote/v1/_internal/yield`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ pid }),
      signal: AbortSignal.timeout(1200)
    })
    if (res.ok) {
      if (rootDir) {
        const pidInfo = readJsonSafe(path.join(rootDir, 'standby.pid'))
        if (pidInfo?.pid && isProcessAlive(pidInfo.pid)) {
          verifiedStandbyPids.set(Number(pidInfo.pid), { ok: true, at: Date.now() })
        }
      }
      // Brief settle so OS finishes closing the listening socket before Shiro binds.
      await new Promise((r) => setTimeout(r, 120))
      return true
    }
  } catch {}
  return false
}

/**
 * Stop any running standby helper (via loopback shutdown + PID fallback).
 */
export async function shutdownStandbyHelper ({ port, token, rootDir }) {
  if (port && token) {
    try {
      await fetch(`http://127.0.0.1:${port}/remote/v1/_internal/shutdown`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(1000)
      })
    } catch {}
  }
  const pidFile = path.join(rootDir, 'standby.pid')
  const info = readJsonSafe(pidFile)
  if (info?.pid && await verifyStandbyHelperProcessAsync(info.pid, { bypassCache: true })) {
    try { process.kill(Number(info.pid), 'SIGTERM') } catch {}
    verifiedStandbyPids.delete(Number(info.pid))
  }
  try { if (fs.existsSync(pidFile)) fs.unlinkSync(pidFile) } catch {}
}

/**
 * Ensure one detached lightweight standby helper is running (either watching our PID or binding immediately).
 */
export async function ensureStandbyHelperRunning ({ rootDir, watchPid = 0, helperScriptPath }) {
  const scriptPath = helperScriptPath || resolveStandbyScriptPath()
  if (!scriptPath || !fs.existsSync(scriptPath)) {
    log.warn('[remote-standby] helper script missing at:', scriptPath)
    return false
  }
  const pidFile = path.join(rootDir, 'standby.pid')
  const pidInfo = readJsonSafe(pidFile)
  if (pidInfo?.pid && await verifyStandbyHelperProcessAsync(pidInfo.pid)) {
    return true
  }
  if (pidInfo?.pid) {
    // Stale or reused PID file — clear it so the real standby helper can start cleanly.
    try { if (fs.existsSync(pidFile)) fs.unlinkSync(pidFile) } catch {}
  }
  try {
    const args = [scriptPath, rootDir]
    if (watchPid > 1) args.push(`--watch-pid=${watchPid}`)
    const child = spawn(process.execPath, args, {
      cwd: path.dirname(scriptPath),
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    })
    if (child.pid) verifiedStandbyPids.set(child.pid, { ok: true, at: Date.now() })
    child.unref()
    return true
  } catch (err) {
    log.warn('[remote-standby] failed spawning standby helper:', err?.message || err)
    return false
  }
}

export function isStandbyHelperAlive (rootDir) {
  const pidInfo = readJsonSafe(path.join(rootDir, 'standby.pid'))
  return Boolean(pidInfo?.pid && isStandbyHelperProcess(pidInfo.pid))
}
