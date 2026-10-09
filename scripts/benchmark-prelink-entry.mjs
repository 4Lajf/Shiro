/**
 * Recorder child for benchmark-prelink.mjs (run under --import shiru-node-hooks.mjs).
 *
 * usage: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module \
 *          scripts/benchmark-prelink-entry.mjs <specifier>...
 *
 * Imports each specifier in the given order, exactly as tv-selection-replay.mjs does, with a
 * recording hook registered on top of the stock hooks. Then, until the graph is closed, it
 * also imports every string-literal dynamic import of a loaded ES module that never ran, as
 * seen from that module (`shiru-prelink-as:`, see benchmark-prelink-hook.mjs). The modules are
 * evaluated here only to discover the graph; this process is thrown away.
 */
import fs from 'node:fs'
import { register } from 'node:module'
import { fileURLToPath } from 'node:url'
// Loaded before register(), so the lexer itself never appears in the recorded graph.
import { init, parse } from 'es-module-lexer'

const record = process.env.SHIRU_PRELINK_RECORD
register(new URL('./benchmark-prelink-hook.mjs', import.meta.url).href)
for (const specifier of process.argv.slice(2)) await import(specifier)

await init
const lexed = new Set()
for (let round = 1; ; round++) {
  if (round > 16) throw new Error('prelink_dynamic_closure_did_not_converge')
  const events = fs.readFileSync(record, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  const resolved = new Set(events.filter(e => e.event === 'resolve').map(e => e.parent + '\0' + e.specifier))
  const missing = []
  for (const event of events) {
    if (event.event !== 'load' || event.format !== 'module' || !event.url.startsWith('file:') || lexed.has(event.url)) continue
    const [imports] = parse(fs.readFileSync(fileURLToPath(event.url), 'utf8'), fileURLToPath(event.url))
    let pending = false
    for (const entry of imports) {
      if (entry.d > -1 && entry.n !== undefined && !resolved.has(event.url + '\0' + entry.n)) { missing.push([event.url, entry.n]); pending = true }
    }
    if (!pending) lexed.add(event.url)
  }
  if (!missing.length) break
  for (const pair of missing) {
    fs.appendFileSync(record, JSON.stringify({ event: 'closure', parent: pair[0], specifier: pair[1] }) + '\n')
    await import('shiru-prelink-as:' + encodeURIComponent(JSON.stringify(pair)))
  }
}
