/**
 * Benchmark-only stand-in for `cross-fetch-ponyfill` (opt-in: SHIRU_BENCHMARK_STUBS=1).
 *
 * parse-torrent imports the ponyfill's default `fetch` and uses it only in its `remote()`
 * export, which no replay path imports or calls. The real Node entry statically imports
 * node-fetch (node:http, https, zlib, net, stream, fetch-blob, formdata-polyfill) and reads the
 * lazy undici globals, which costs every replay child a few hundred milliseconds. It also
 * captures the real global fetch before the replay installs its offline blocker, so a remote
 * fetch would bypass the blocked-request counter. This stub resolves `globalThis.fetch` at call
 * time instead, keeping any such call inside the replay's offline guard.
 *
 * Only `fetch`/default are exported on purpose: a new importer that needs Headers, Request,
 * etc. fails at link time instead of silently getting a different implementation.
 */
export function fetch (...args) {
  return globalThis.fetch(...args)
}
export default fetch
