// The app never asks Chromium to switch a sandbox off, on any system (sandboxSwitches.js). The second part loads the app's
// real list (util.js) with a stand-in for Electron that keeps what the app sets, as Windows, Linux and macOS.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module electron/src/main/sandboxSwitches.selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { keepingTheSandbox, SANDBOX_OFF } from './sandboxSwitches.js'

// ---------- the rule ----------
assert.deepEqual(keepingTheSandbox([['enable-zero-copy'], ['disable-gpu-sandbox'], ['no-zygote'], ['disk-cache-size', '5']]), [['enable-zero-copy'], ['disk-cache-size', '5']])
for (const off of ['no-sandbox', 'disable-gpu-sandbox', 'no-zygote', 'disable-setuid-sandbox', 'disable-seccomp-filter-sandbox', 'disable-namespace-sandbox', 'in-process-gpu', 'single-process']) {
  assert.ok(SANDBOX_OFF.includes(off), off)
  assert.deepEqual(keepingTheSandbox([[off], ['--' + off], [off.toUpperCase()], ['autoplay-policy', 'no-user-gesture-required']]), [['autoplay-policy', 'no-user-gesture-required']], `${off}: however it is written`)
}
assert.deepEqual(keepingTheSandbox([]), [])
// A switch whose VALUE names one of them is another switch.
assert.deepEqual(keepingTheSandbox([['disable-features', 'no-sandbox']]), [['disable-features', 'no-sandbox']])

// ---------- what the app sets ----------
const profile = mkdtempSync(join(tmpdir(), 'shiru-switches-'))
globalThis.__switches = { set: [], profile }
const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const electron = stub(`const kept = globalThis.__switches
const nothing = () => {}
export const app = { getPath: () => kept.profile, getVersion: () => '0.0.0', isPackaged: false, on: nothing, once: nothing, whenReady: () => new Promise(nothing), commandLine: { appendSwitch: (flag, value) => { kept.set.push([flag, value]) }, hasSwitch: () => false, getSwitchValue: () => '' } }
export const ipcMain = { handle: nothing, on: nothing, once: nothing, removeListener: nothing }
export const shell = { openExternal: async () => {} }
export const screen = {}
export const net = { fetch: async () => { throw new Error('this test asks the network nothing') } }
export default { app, ipcMain, shell, screen, net }`)
register(stub(`export async function resolve (specifier, context, next) { return specifier === 'electron' ? { shortCircuit: true, url: ${JSON.stringify(electron)} } : next(specifier, context) }`))
const system = Object.getOwnPropertyDescriptor(process, 'platform')
try {
  let loads = 0
  for (const platform of ['win32', 'linux', 'darwin']) {
    Object.defineProperty(process, 'platform', { value: platform })
    globalThis.__switches.set.length = 0
    await import(pathToFileURL(join(import.meta.dirname, 'util.js')).href + `?as=${platform}&n=${++loads}`)
    const set = globalThis.__switches.set.map(([flag]) => flag)
    assert.ok(set.length > 8, `${platform}: the app's list was read (${set.length} switches)`)
    for (const off of SANDBOX_OFF) assert.ok(!set.includes(off), `${platform}: the app does not set '${off}'`)
    // The rest of the list is still set: the ones the player's speed leans on, and the ANGLE choice.
    for (const kept of ['enable-zero-copy', 'ignore-gpu-blocklist', 'autoplay-policy', 'disable-renderer-backgrounding', 'use-angle']) assert.ok(set.includes(kept), `${platform}: '${kept}' is still set`)
  }
} finally {
  Object.defineProperty(process, 'platform', system)
  rmSync(profile, { recursive: true, force: true })
}
console.log('sandboxSwitches selftest: ok')
