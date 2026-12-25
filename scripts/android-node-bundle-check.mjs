/**
 * Whether the engine of the Android app (torrents, TorBox, the search index) comes up: loads the bundle that goes into the APK in a
 * Node like the one there (android-node-like.cjs). One pattern that Node does not know ends the whole app at its start, and nothing on a
 * PC shows it. android-deploy.mjs runs this before each APK.
 *
 * Run: node scripts/android-node-bundle-check.mjs [folder of the bundle]
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const READY_WITHIN_MS = 30_000

/** @param {string} dir @returns {Promise<string>} what went wrong, or nothing */
export async function checkAndroidNodeBundle (dir) {
  // One written out in the code is read by this Node before anything can be put in its way, and it may stand in what came with a package.
  for (const file of fs.readdirSync(dir).filter((name) => name.endsWith('.js'))) {
    const [found] = /(?<![\\\w])\\[pP]\{[\w=]{1,40}\}/.exec(fs.readFileSync(path.join(dir, file), 'utf8').replace(/^\s*(?:\/\/|\*).*$/gm, '').replace(/\\\\/g, '__')) || []
    if (found) return `${file} has ${found} in a pattern`
  }
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-android-node-'))
  try {
    // Started in a folder of its own, so that whatever it writes stays out of the APK.
    const child = spawn(process.execPath, ['--require', path.join(root, 'scripts/android-node-like.cjs'), path.join(dir, 'index.js')], { cwd: data, env: { ...process.env, ANDROID_DATA_DIR: data, ANDROID_NODE_START: '1', TMPDIR: data, NODE_OPTIONS: '', NODE_PATH: '' }, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] })
    let said = ''
    child.stderr.on('data', (part) => { said = (said + part).slice(-20_000) })
    const ended = new Promise((resolve) => child.on('close', (code) => resolve(`it ended with ${code}`)))
    // "torrentRequest" is what the page waits for before it asks for a film.
    const ready = new Promise((resolve) => child.on('message', (what) => { if (what === 'torrentRequest') resolve('') }))
    let timer = null
    const late = new Promise((resolve) => { timer = setTimeout(() => resolve('the torrent engine did not say that it is ready'), READY_WITHIN_MS) })
    const problem = await Promise.race([ended, ready, late])
    clearTimeout(timer)
    child.kill()
    await ended
    return problem && `${problem}\n${(said.match(/^\w*Error.*$/gm) || [said.slice(-600)]).join('\n').slice(0, 2000)}`
  } finally { fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 }) }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problem = await checkAndroidNodeBundle(path.resolve(process.argv[2] || path.join(root, 'capacitor/android/app/src/main/assets/public/nodejs')))
  if (problem) { console.error(`The engine of the Android app does not come up: ${problem}`); process.exit(1) }
  console.log('The engine of the Android app comes up.')
}
