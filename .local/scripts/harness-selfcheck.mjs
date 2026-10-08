/**
 * Refuse to run a probe in an environment that will quietly produce wrong answers.
 *
 * This exists because of a specific failure. `networking.js` seeds its status store from
 * `navigator.onLine`, which does not exist under Node, so the store settled on `offline`.
 * Nineteen call sites across eight modules gate on `status.value === 'offline'` and return
 * empty — `fetchSeadexTorrents` returns `[]`, `getTorrentResults` returns `[]`, the ani.zip
 * and Kitsu mapping lookups return `undefined`. None of them throw. Every probe run in this
 * repo was missing whole classes of data and reported success, and the resulting numbers
 * were used to draw conclusions about the app.
 *
 * Those nineteen guards are *correct application code* — a genuinely offline client should
 * return empty rather than hang. The defect was the environment lying and nothing noticing.
 * So the fix is not to touch them: it is to make the environment truthful, and to make an
 * untruthful one fatal before a single row is fetched.
 *
 * Every check here throws. A probe that starts is a probe whose environment is sound.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, extname } from 'node:path'

/** @param {string} msg */
function fail (msg) {
  throw new Error(`harness self-check failed: ${msg}\n  Run probes via: node --import ./scripts/shiru-node-hooks.mjs <script>`)
}

/**
 * Named exports the renderer imports from `.svelte` modules, re-derived from source.
 *
 * ESM resolves named exports statically, so `scripts/ui-stub.mjs` must export every name any module
 * imports from a component — a Proxy cannot cover them. Missing one makes an entire module
 * unloadable under Node, which is how `common/modules/torrent.js` importing `files` kept
 * three seasonal modules out of every load check without anyone noticing.
 *
 * @param {string} root
 * @returns {string[]}
 */
function svelteNamedImports (root) {
  /** @type {Set<string>} */
  const names = new Set()
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      if (entry === 'node_modules' || entry.startsWith('.')) continue
      const full = join(dir, entry)
      const st = statSync(full)
      if (st.isDirectory()) { walk(full); continue }
      if (!['.js', '.svelte', '.mjs'].includes(extname(entry))) continue
      const src = readFileSync(full, 'utf8')
      const re = /import\s*\{([^}]+)\}\s*from\s*'[^']*\.svelte'/g
      let m
      while ((m = re.exec(src))) {
        for (const raw of m[1].split(',')) {
          const name = raw.trim().split(/\s+as\s+/)[0].trim()
          if (name) names.add(name)
        }
      }
    }
  }
  walk(root)
  return [...names].sort()
}

/**
 * @param {{ root?: string, skipNetwork?: boolean, allowAniListOutage?: boolean }} [opts]
 */
export async function assertHarnessReady (opts = {}) {
  const root = opts.root || new URL('../../common', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')

  // --- environment globals the renderer reads at module scope -------------------------
  if (typeof globalThis.window === 'undefined') fail('`window` is not defined')
  if (typeof globalThis.localStorage === 'undefined') fail('`localStorage` is not defined')
  if (globalThis.navigator?.onLine !== true) {
    fail(`navigator.onLine is ${globalThis.navigator?.onLine} — networking.js will report "offline" and every gated lookup returns empty`)
  }

  // localStorage must actually round-trip: group affinity is stored there, and a no-op
  // implementation would silently disable every group-preference rule.
  const probeKey = '__shiru_harness_probe__'
  globalThis.localStorage.setItem(probeKey, 'ok')
  if (globalThis.localStorage.getItem(probeKey) !== 'ok') fail('localStorage does not round-trip')
  globalThis.localStorage.removeItem(probeKey)
  if (globalThis.localStorage.getItem(probeKey) !== null) fail('localStorage.removeItem does not clear')

  // --- the status store, which is what actually went wrong ----------------------------
  const { status } = await import('../../common/modules/networking.js')
  if (status.value !== 'online') {
    fail(`networking status is "${status.value}" — every offline-gated lookup will return empty without throwing`)
  }

  // --- the title parser every ranking decision depends on -----------------------------
  const { parseReleaseTitle } = await import('../../common/modules/anime/anitomyParse.js')
  const parsed = await parseReleaseTitle('[SubsPlease] Frieren - 04 (1080p) [ABCD1234].mkv')
  // `episodeNumber` keeps its leading zero ("04") — compare numerically, not as a string.
  if (parsed?.releaseGroup !== 'SubsPlease' || Number(parsed?.episodeNumber) !== 4) {
    fail(`anitomy is not parsing correctly (got group=${parsed?.releaseGroup} ep=${parsed?.episodeNumber})`)
  }

  // --- the svelte stub must cover every name the source imports -----------------------
  const needed = svelteNamedImports(root)
  const stub = await import('../../scripts/ui-stub.mjs')
  const missing = needed.filter((n) => !(n in stub))
  if (missing.length) {
    fail(`scripts/ui-stub.mjs is missing named export(s) imported from .svelte modules: ${missing.join(', ')}\n  ` +
      'ESM resolves these statically, so a Proxy cannot cover them — add them literally.')
  }

  // --- live canary --------------------------------------------------------------------
  // The static checks above would NOT have caught the original bug: the environment looked
  // fine and simply returned nothing. Only asking a real source for data it certainly has
  // distinguishes "working" from "quietly empty".
  if (!opts.skipNetwork) {
    const { fetchSeadexTorrents } = await import('../../common/modules/anime/seadex.js')
    const torrents = await fetchSeadexTorrents(11061) // Hunter x Hunter (2011) — known to have entries
    if (!torrents.length) {
      fail('SeaDex returned 0 torrents for a show known to have them — the environment looks online but is not fetching')
    }

    // The coverage and download audits build their targets from AniList. SeaDex alone is
    // therefore not enough: during the 2026 AniList 403 outage every media lookup failed,
    // but the audit still printed a harmless-looking 0/0 summary. Check a stable public
    // record directly, before any probe can substitute a pinned mapping fallback.
    // Prefer OAuth — public GraphQL is often gated while authenticated calls still work.
    const { anilistGraphql, anilistRequestHeaders } = await import('./anilist-auth.mjs')
    const { auth: alAuth } = anilistRequestHeaders({
      'User-Agent': 'Shiru-Library-Search-Audit/1.0'
    })
    if (!alAuth && !opts.allowAniListOutage) {
      fail('AniList canary has no OAuth token (set ANILIST_TOKEN or log into Shiru). Public GraphQL is often 403; matching audits need auth.')
    }
    if (alAuth) console.log(`harness self-check: AniList auth via ${alAuth.source}`)
    let resStatus = 0
    let payload = null
    try {
      payload = await anilistGraphql(
        'query { Media(id: 11061, type: ANIME) { id title { romaji } } }',
        {},
        { retries: 4, headers: { 'User-Agent': 'Shiru-Library-Search-Audit/1.0' } }
      )
      resStatus = 200
    } catch (e) {
      const msg = String(e?.message || e)
      const m = msg.match(/AniList HTTP (\d+)/)
      resStatus = m ? Number(m[1]) : 0
      payload = { errors: [{ message: msg }] }
    }
    const media = payload?.data?.Media
    const outageMsg = String(payload?.errors?.[0]?.message || '')
    const knownOutage = /temporarily disabled|stability issues/i.test(outageMsg)
    if (media?.id === 11061 && media?.title?.romaji) {
      // healthy
    } else if ((knownOutage || (resStatus === 403 && !media)) && opts.allowAniListOutage && !alAuth) {
      // Download / file-selection probes can continue on ani.zip fallback, but only when
      // the caller opted in *and* we have no token to retry with. Ranking gates must stay
      // hard-fail so a green 0/0 cannot return.
      console.warn(`harness self-check: AniList outage (HTTP ${resStatus}) — continuing with fallback metadata`)
    } else if (resStatus && resStatus !== 200) {
      fail(`AniList canary returned HTTP ${resStatus}${alAuth ? ' (with auth)' : ''}`)
    } else {
      fail('AniList canary did not return its stable media record — metadata-driven audit results are not trustworthy')
    }
  }

  return true
}

// Runnable directly: `node --import ./scripts/shiru-node-hooks.mjs scripts/harness-selfcheck.mjs`
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  await assertHarnessReady()
  console.log('harness self-check passed')
}
