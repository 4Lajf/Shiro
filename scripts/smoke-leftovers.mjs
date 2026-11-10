// Processes a test run left behind: found by a marker in their command line (the run's own temp profile folder name), listed, and
// ended. `pnpm smoke` once left a window of its app running for two hours at more than a full processor (2026-11-10): the run now
// ends what it started and says so.
import { spawn } from 'node:child_process'

function run (cmd, args) {
  return new Promise((resolve) => {
    const c = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let out = ''
    c.stdout.on('data', (d) => { out += d })
    c.on('error', () => resolve(''))
    c.on('close', () => resolve(out))
  })
}

/**
 * The running processes whose command line contains `marker` (letters, digits, `-` and `_` only), other than this one.
 * @param {string} marker
 * @param {{ name?: string }} [o] the executable's name without extension (Windows asks the system for these only: far quicker)
 * @returns {Promise<Array<{ pid: number, ppid: number, kind: string }>>} kind: the `--type=` of an app window, else `main`
 */
export async function processesMatching (marker, { name = 'electron' } = {}) {
  if (!/^[\w-]{6,}$/.test(marker)) throw new Error(`not a safe marker: ${marker}`)
  if (!/^[\w.-]+$/.test(name)) throw new Error(`not a safe process name: ${name}`)
  let rows = []
  if (process.platform === 'win32') {
    const ps = `Get-CimInstance Win32_Process -Filter "Name='${name}.exe'" | Where-Object { $_.CommandLine -like '*${marker}*' } | ForEach-Object { "$($_.ProcessId)|$($_.ParentProcessId)|$($_.CommandLine)" }`
    rows = (await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps])).split(/\r?\n/).map((l) => l.split('|')).filter((p) => p.length >= 3).map(([pid, ppid, ...cmd]) => ({ pid: Number(pid), ppid: Number(ppid), cmd: cmd.join('|') }))
  } else {
    rows = (await run('ps', ['-eo', 'pid=,ppid=,args='])).split('\n').map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter((m) => m && m[3].includes(marker)).map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), cmd: m[3] }))
  }
  return rows.filter((r) => r.pid && r.pid !== process.pid).map((r) => ({ pid: r.pid, ppid: r.ppid, kind: (r.cmd.match(/--type=([\w-]+)/) || [])[1] || 'main' }))
}

/**
 * Ends every running process whose command line contains `marker` and returns what it ended (an empty list: nothing was left).
 * @param {string} marker
 * @param {{ name?: string }} [o]
 */
export async function endLeftovers (marker, o = {}) {
  const left = await processesMatching(marker, o)
  for (const p of left) { try { process.kill(p.pid) } catch {} }
  return left
}
