/**
 * Launch `webos/build` inside LG webOS TV Simulator (supports webOS 6.0, 22, 23, 24, 25, 26).
 * Usage:
 *   pnpm -C webos simulator
 *   pnpm -C webos simulator -- --version 26
 *   pnpm -C webos simulator -- --version 6.0
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const WEBOS_DIR = path.resolve(import.meta.dirname, '..')
const REPO_ROOT = path.resolve(WEBOS_DIR, '..')
const BUILD_DIR = path.join(WEBOS_DIR, 'build')

if (!fs.existsSync(path.join(BUILD_DIR, 'appinfo.json'))) {
  console.error('webos/build/appinfo.json not found. Run `pnpm -C webos build` first.')
  process.exit(1)
}

function parseVersionArg () {
  const args = process.argv.slice(2)
  for (let i = 0; i < args.length; i++) {
    if ((args[i] === '--version' || args[i] === '-v' || args[i] === '-s') && args[i + 1]) {
      return String(args[i + 1]).trim()
    }
    const m = /^--version=(.+)$/.exec(args[i])
    if (m) return m[1].trim()
  }
  return String(process.env.WEBOS_VERSION || '').trim()
}

function findExeRecursive (dir) {
  if (!dir || !fs.existsSync(dir)) return ''
  const found = []
  const stack = [dir]
  while (stack.length) {
    const cur = stack.pop()
    for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, ent.name)
      if (ent.isDirectory()) stack.push(full)
      else if (/webOS_TV_.*Simulator.*\.exe$/i.test(ent.name)) found.push(full)
    }
  }
  // Prefer unpacked direct Electron executables over NSIS portable wrappers.
  found.sort((a, b) => (/[\\/]unpacked[\\/]/i.test(b) ? 1 : 0) - (/[\\/]unpacked[\\/]/i.test(a) ? 1 : 0))
  return found[0] || ''
}

function findSimulator (requestedVersion = '') {
  const envPath = String(process.env.WEBOS_SIMULATOR_PATH || '').trim()
  if (envPath && fs.existsSync(envPath)) {
    const m = /webOS_TV_([\d.]+)_Simulator/i.exec(envPath)
    return { exePath: fs.statSync(envPath).isFile() ? envPath : findExeRecursive(envPath), simPath: envPath, version: m ? m[1] : (requestedVersion || '24') }
  }

  const localRoot = path.join(REPO_ROOT, '.local', 'webos-simulator')
  const candidates = []

  // Check unpacked webOS 24 exe
  const unpacked24 = path.join(localRoot, 'unpacked', 'webOS_TV_24_Simulator.exe')
  if (fs.existsSync(unpacked24)) {
    candidates.push({ version: '24', num: 24, exePath: unpacked24, simPath: path.join(localRoot, 'webOS_TV_24_Simulator_1.4.1') })
  }

  // Check multi-version directory `.local/webos-simulator/versions/<ver>/`
  const versionsDir = path.join(localRoot, 'versions')
  if (fs.existsSync(versionsDir)) {
    for (const ent of fs.readdirSync(versionsDir, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue
      const exePath = findExeRecursive(path.join(versionsDir, ent.name))
      if (exePath) {
        candidates.push({ version: ent.name, num: Number(ent.name) || 0, exePath, simPath: path.dirname(exePath) })
      }
    }
  }

  // Check direct folders under `.local/webos-simulator/`
  if (fs.existsSync(localRoot)) {
    for (const ent of fs.readdirSync(localRoot, { withFileTypes: true })) {
      if (!ent.isDirectory() || !/^webOS_TV_([\d.]+)_Simulator/i.test(ent.name)) continue
      const m = /^webOS_TV_([\d.]+)_Simulator/i.exec(ent.name)
      const ver = m ? m[1] : '24'
      if (!candidates.some((c) => c.version === ver)) {
        const dir = path.join(localRoot, ent.name)
        candidates.push({ version: ver, num: Number(ver) || 0, exePath: findExeRecursive(dir), simPath: dir })
      }
    }
  }

  if (requestedVersion) {
    const exact = candidates.find((c) => c.version === requestedVersion || c.version === `${requestedVersion}.0` || c.version.replace(/\.0$/, '') === requestedVersion)
    if (exact) return exact
  }
  candidates.sort((a, b) => b.num - a.num)
  return candidates[0] || { exePath: '', simPath: '', version: requestedVersion || '24' }
}

const requested = parseVersionArg()
const { exePath, simPath, version } = findSimulator(requested)
const aresBin = path.join(
  WEBOS_DIR,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'ares-launch.cmd' : 'ares-launch'
)

// Clear ELECTRON_RUN_AS_NODE so Electron-based webOS TV Simulator boots as a GUI app even when launched from Electron IDEs/terminals.
const cleanEnv = { ...process.env }
delete cleanEnv.ELECTRON_RUN_AS_NODE

if (process.platform === 'win32' && exePath && fs.existsSync(exePath)) {
  console.log(`Launching Shiru in LG webOS TV ${version} Simulator (${exePath})...`)
  const res = spawnSync(exePath, [BUILD_DIR, '{}'], {
    cwd: WEBOS_DIR,
    env: cleanEnv,
    stdio: 'inherit'
  })
  process.exit(res.status ?? 0)
}

const args = ['-s', version]
if (simPath) args.push('-sp', simPath)
args.push(BUILD_DIR)
console.log(`Launching Shiru in LG webOS TV ${version} Simulator${simPath ? ` (${simPath})` : ''}...`)
const res = spawnSync(aresBin, args, {
  cwd: WEBOS_DIR,
  env: cleanEnv,
  stdio: 'inherit',
  shell: process.platform === 'win32'
})
process.exit(res.status ?? 0)
