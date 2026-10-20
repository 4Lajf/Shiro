/**
 * Benchmark-only stand-in for `common/modules/networking.js` (opt-in:
 * SHIRU_BENCHMARK_NETWORKING_STUB=1, which shiru-node-env.mjs sets for every
 * `.local/scripts/library-search-audit.mjs` process: probes, lane workers, the report's offline
 * re-execution).
 *
 * The app's module is an outage monitor: at import it pings cp.cloudflare.com (300 ms), wraps
 * `window.fetch`, and on a failed ping or a failed fetch flips its `status` store to
 * 'offline', after which every offline-gated lookup returns empty without a request
 * (`fetchSeadexTorrents` returns [] and no failure is recorded). In a benchmark process that
 * makes a row's pool depend on whether a third-party ping host answered at process start, and
 * the report's re-execution (network blocked by design) on reaching it live. A benchmark row's
 * every request is retried until served and recorded instead (strict transport v11), so here
 * the client is always online: no pings, no fetch wrapper, no outage state.
 *
 * Exports the names the app's modules import from it (status, printError, isOffline), plus the
 * rest of its surface, and a marker the probe asserts before it runs.
 */
import { writable } from 'simple-store-svelte'

/** The probe refuses to run without this (library-search-audit.mjs `assertBenchmarkNetworking`). */
export const BENCHMARK_NETWORKING_STUB = true

export const status = writable('online')

export async function printError () {}

export async function isOffline () { return false }

export async function isAnilistDown () { return false }

/** Same classification as the app's (a host-specific TLS failure, never an outage). */
export function isCertificateError (error) {
  if (!error) return false
  const msg = String(error.message || error.statusText || error || '')
  return (/ERR_CERT|ERR_SSL|ERR_ECH|certificate|SSL|TLS|CERT_AUTHORITY_INVALID|CERT_COMMON_NAME_INVALID/i).test(msg)
}
