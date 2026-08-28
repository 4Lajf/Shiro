/**
 * Load AniList OAuth token for Node harness scripts, and POST GraphQL with 429 backoff.
 *
 * Prefer `ANILIST_TOKEN` / `AL_TOKEN` env; else `.al-token` under the library-audit dir;
 * else scrape Shiru Electron Local Storage (`ALviewer`).
 *
 * Every coverage / A/B / E2E harness should call `anilistGraphql` instead of raw
 * `fetch('https://graphql.anilist.co')` — concurrent year-coverage + edge E2E runs
 * otherwise die mid-export on "Too Many Requests" with no retry.
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const AL_TOKEN_FILE = path.join(__dirname, '..', 'downloads', 'library-search-audit', '.al-token')
const ANILIST_URL = 'https://graphql.anilist.co'

/**
 * @returns {{ token: string, source: string } | null}
 */
export function loadAniListToken () {
  const fromEnv = String(process.env.ANILIST_TOKEN || process.env.AL_TOKEN || '').trim()
  if (fromEnv) {
    return {
      token: fromEnv.replace(/^Bearer\s+/i, ''),
      source: process.env.ANILIST_TOKEN ? 'env:ANILIST_TOKEN' : 'env:AL_TOKEN'
    }
  }

  if (fs.existsSync(AL_TOKEN_FILE)) {
    const t = fs.readFileSync(AL_TOKEN_FILE, 'utf8').trim().replace(/^Bearer\s+/i, '')
    if (t) return { token: t, source: 'file:.al-token' }
  }

  const root = path.join(os.homedir(), 'AppData', 'Roaming', 'shiru')
  if (!fs.existsSync(root)) return null

  /** @param {string} d @param {string[]} [acc] */
  function walk (d, acc = []) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p, acc)
      else acc.push(p)
    }
    return acc
  }

  for (const f of walk(root)) {
    let buf
    try {
      const st = fs.statSync(f)
      if (st.size > 40e6 || st.size < 20) continue
      buf = fs.readFileSync(f)
    } catch {
      continue
    }
    if (!buf.includes(Buffer.from('ALviewer'))) continue
    const s = buf.toString('utf8')
    const keyIdx = s.indexOf('ALviewer')
    if (keyIdx < 0) continue
    const window = s.slice(keyIdx, keyIdx + 12_000)
    const m = window.match(/"token"\s*:\s*"([^"]+)"/) ||
      window.match(/\\"token\\"\s*:\s*\\"([^\\"]+)\\"/)
    if (m?.[1]) {
      return {
        token: m[1].replace(/^Bearer\s+/i, ''),
        source: `shiru:${path.relative(root, f)}`
      }
    }
  }
  return null
}

/**
 * Headers for graphql.anilist.co — include Authorization when a token is available.
 * Matches production (`alRequest` attaches the raw token) and new-lycoris Bearer style.
 * @param {Record<string, string>} [extra]
 * @param {string | null} [tokenOverride]
 */
export function anilistRequestHeaders (extra = {}, tokenOverride = null) {
  const loaded = tokenOverride
    ? { token: String(tokenOverride).replace(/^Bearer\s+/i, ''), source: 'override' }
    : loadAniListToken()
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    ...extra
  }
  if (loaded?.token) {
    // Both `Bearer <token>` and raw token work; prefer Bearer for clarity.
    headers.Authorization = `Bearer ${loaded.token}`
  }
  return { headers, auth: loaded }
}

function sleep (ms) {
  return new Promise((r) => setTimeout(r, ms))
}

/**
 * POST to AniList GraphQL with auth + exponential backoff on HTTP 429 / "Too Many Requests".
 *
 * @param {string} query
 * @param {Record<string, unknown>} [variables]
 * @param {{ retries?: number, token?: string | null, headers?: Record<string, string>, quiet?: boolean }} [opts]
 * @returns {Promise<any>} parsed JSON body
 */
export async function anilistGraphql (query, variables = {}, opts = {}) {
  const retries = Number.isFinite(opts.retries) ? Math.max(0, Number(opts.retries)) : 8
  const quiet = !!opts.quiet
  const { headers } = anilistRequestHeaders(opts.headers || {}, opts.token ?? null)

  for (let attempt = 0; ; attempt++) {
    const res = await fetch(ANILIST_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify({ query, variables })
    })
    let json = null
    try {
      json = await res.json()
    } catch {
      json = null
    }
    const errMsg = json?.errors?.map((e) => e.message).join('; ') || ''
    const rateLimited = res.status === 429 || /too many requests/i.test(errMsg)
    if (rateLimited && attempt < retries) {
      const wait = Math.min(90_000, 2500 * (2 ** attempt))
      if (!quiet) {
        console.warn(`  AniList rate-limited (attempt ${attempt + 1}/${retries}) — sleep ${Math.round(wait / 1000)}s`)
      }
      await sleep(wait)
      continue
    }
    if (!res.ok && !json?.data) {
      throw new Error(`AniList HTTP ${res.status}${errMsg ? `: ${errMsg}` : ''}`)
    }
    if (json?.errors?.length && !json?.data) {
      throw new Error(`AniList GraphQL: ${errMsg}`)
    }
    return json
  }
}
