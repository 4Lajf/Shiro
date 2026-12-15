// Selftest for desktop system-browser OAuth (AniList + MyAnimeList), flexible shiru:// protocol callback parsing,
// and null-userID safety in malClient when signed in only to AniList or signed out.
// Run: node --experimental-default-type=module scripts/oauth-browser-and-mal-null-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { register } from 'node:module'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const commonRoot = pathToFileURL(join(ROOT, 'common') + '/').href

// 1. Desktop app.js must open AniList & MyAnimeList OAuth in the real system browser (shell.openExternal)
//    on normal desktop runs; any embedded fallback BrowserWindow may only be reached for isolated `--user-data-dir=` runs.
const appSrc = readFileSync(join(ROOT, 'electron', 'src', 'main', 'app.js'), 'utf8')
const linkBlock = appSrc.match(/ipcMain\.handle\('common:linkAccount'[\s\S]*?^\s{4}\}\)/m)?.[0] || ''
assert.ok(linkBlock.length > 0, 'common:linkAccount handler present in electron/src/main/app.js')
assert.match(linkBlock, /allowedHosts\s*=\s*new Set\(\['anilist\.co',\s*'www\.anilist\.co',\s*'myanimelist\.net',\s*'www\.myanimelist\.net'\]\)/, 'allowlists AniList & MyAnimeList hosts')
assert.match(linkBlock, /parsedUrl\.protocol\s*!==\s*'https:'/, 'enforces https:// only')
assert.match(linkBlock, /shell\.openExternal\(parsedUrl\.toString\(\)\)/, 'opens OAuth in system browser via shell.openExternal')
assert.match(linkBlock, /return null/, 'returns null so signInGate stays armed for shiru:// callback')
const openIdx = linkBlock.indexOf('shell.openExternal(')
const bwIdx = linkBlock.indexOf('new BrowserWindow')
if (bwIdx !== -1) {
  assert.ok(openIdx > 0 && openIdx < bwIdx, 'normal desktop runs must open external browser and return before any fallback BrowserWindow')
  assert.match(linkBlock.slice(0, bwIdx), /--user-data-dir=/, 'fallback BrowserWindow must be strictly gated behind --user-data-dir= isolated profiles')
  assert.match(linkBlock.slice(bwIdx), /sandbox:\s*true/, 'isolated fallback auth BrowserWindow keeps sandbox: true')
  assert.match(linkBlock.slice(bwIdx), /contextIsolation:\s*true/, 'isolated fallback auth BrowserWindow keeps contextIsolation: true')
  assert.match(linkBlock.slice(bwIdx), /nodeIntegration:\s*false/, 'isolated fallback auth BrowserWindow keeps nodeIntegration: false')
}

// 2. protocol.js protocolRx must accept both shiru://malauth/?code=... and shiru://malauth?code=... (and alauth with or without '/')
//    and must register OS protocols only inside Protocol's constructor (never at top-level import in secondary instances or --user-data-dir runs)
const protoSrc = readFileSync(join(ROOT, 'electron', 'src', 'main', 'protocol.js'), 'utf8')
assert.match(protoSrc, /function registerDefaultProtocols\s*\(\)/, 'protocol registration lives inside registerDefaultProtocols()')
assert.match(protoSrc, /--user-data-dir=/, 'isolated --user-data-dir runs do not overwrite OS shiru:// handler')
assert.match(protoSrc, /constructor\s*\(window\)\s*\{[\s\S]*?registerDefaultProtocols\(\)/, 'registerDefaultProtocols() runs only in primary instance Protocol constructor')
const rxMatch = protoSrc.match(/protocolRx\s*=\s*(\/[^\r\n]+\/[gimsuy]*)/)
assert.ok(rxMatch, 'protocolRx found in electron/src/main/protocol.js')
const protocolRx = eval(rxMatch[1]) // eslint-disable-line no-eval
for (const [url, expectedKey, expectedPayload] of [
  ['shiru://malauth/?code=abc123&state=xyz789', 'malauth', '?code=abc123&state=xyz789'],
  ['shiru://malauth?code=abc123&state=xyz789', 'malauth', '?code=abc123&state=xyz789'],
  ['shiru://alauth/#access_token=tok1&token_type=Bearer', 'alauth', '#access_token=tok1&token_type=Bearer'],
  ['shiru://alauth#access_token=tok1&token_type=Bearer', 'alauth', '#access_token=tok1&token_type=Bearer'],
  ['shiru://w2g/deadbeef', 'w2g', 'deadbeef']
]) {
  const m = url.match(protocolRx)
  assert.ok(m, `protocolRx matched ${url}`)
  assert.equal(m[1].toLowerCase(), expectedKey)
  assert.equal(m[2] ?? m[3] ?? '', expectedPayload)
}

// 3. ProfilesModal.svelte shows browser-continuation guidance when COMMON.linkAccount resolves null
const profilesSrc = readFileSync(join(ROOT, 'common', 'modals', 'ProfilesModal.svelte'), 'utf8')
assert.match(profilesSrc, /Continue in your browser/, 'ProfilesModal notifies user to finish sign-in in browser')

// 4. Runtime check: malClient never throws TypeError when signed out / AniList-only (this.userID === null)
const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) } }
globalThis.localStorage = mem()
globalThis.sessionStorage = mem()
globalThis.window = globalThis
globalThis.addEventListener = () => {}
globalThis.location = { reload () {} }
const fetchCalls = []
globalThis.fetch = async (url, init = {}) => {
  fetchCalls.push({ url: String(url), auth: init?.headers?.Authorization || '' })
  return { ok: true, status: 200, statusText: 'OK', headers: new Map(), json: async () => ({ id: 42, name: 'TestMalUser' }) }
}

const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const wStub = `const writable = (v) => ({ value: v, subscribe (fn) { fn(v); return () => {} }, set (x) { this.value = x }, update (fn) { this.value = fn(this.value) } });`
const stubs = {
  '/common/modules/cache.js': stub(`${wStub} export const caches = { GENERAL: 'general' }; export const cache = { getEntry: () => ({}), setEntry () {} }; export const mediaCache = writable({})`),
  '/common/modules/settings.js': stub(`${wStub} export const malToken = null; export const alToken = { token: 'al-only' }; export const settings = writable({}); export const refreshMalToken = async () => null`),
  '/common/modules/networking.js': stub(`${wStub} export const status = writable('online'); export function printError () {}`),
  '/common/modules/providers/helper.js': stub(`export default { isMalAuth: () => false, isAniAuth: () => true }`),
  '/common/modules/providers/lib/mutationqueue.js': stub(`export class MutationQueue { enqueue (fn) { return fn() } }`),
  '/common/modules/providers/lib/refusedUpdates.js': stub(`export function malTook () {} export function malRefused () {}`),
  '/common/modules/providers/lib/refusedUpdateNotice.js': stub(`export function tellDroppedUpdate () {}`),
  '/common/modules/util.js': stub(`export const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); export const uniqueStore = (v) => v`)
}
const loaderSrc = `
const commonRoot = ${JSON.stringify(commonRoot)}
const stubs = ${JSON.stringify(stubs)}
export async function resolve (specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    const resolved = new URL(specifier.slice(2), commonRoot).href
    for (const [suffix, target] of Object.entries(stubs)) {
      if (resolved.endsWith(suffix)) return { url: target, shortCircuit: true }
    }
    return nextResolve(resolved, context)
  }
  const r = await nextResolve(specifier, context)
  for (const [suffix, target] of Object.entries(stubs)) {
    if (r.url.endsWith(suffix)) return { url: target, shortCircuit: true }
  }
  return r
}
`
register('data:text/javascript,' + encodeURIComponent(loaderSrc))

const { malClient } = await import(new URL('modules/providers/myanimelist/myanimelist.js', commonRoot).href)
assert.equal(malClient.userID, null, 'malClient.userID is null when only AniList is signed in')

// Calling malRequest without a token while userID is null must return {} cleanly (zero TypeError, zero network call)
const noTokRes = await malClient.malRequest({ type: 'GET', path: 'users/@me' })
assert.deepEqual(noTokRes, {}, 'malRequest returns {} cleanly when userID is null and no token passed')
assert.equal(fetchCalls.length, 0, 'no MAL network request made when no MAL token exists')

// Calling viewer(eToken) while userID is null must succeed without crashing on this.userID.token
const viewerRes = await malClient.viewer('explicit-oauth-access-token')
assert.equal(viewerRes?.data?.Viewer?.id, 42, 'malClient.viewer(eToken) succeeds cleanly even when this.userID is null')
assert.equal(fetchCalls.length, 1)
assert.equal(fetchCalls[0].auth, 'Bearer explicit-oauth-access-token')

// Calling refreshToken({}) while userID is null must return null cleanly without throwing
const refRes = await malClient.refreshToken({})
assert.equal(refRes, null, 'malClient.refreshToken returns null cleanly when userID is null')

console.log('oauth-browser-and-mal-null-selftest: PASS')
process.exit(0)
