/**
 * Playing download row in DownloadDrawer remounts when `$loadedTorrent.infoHash` changes
 * (`{#key $loadedTorrent.infoHash}`), and DownloadRow keeps `infoHash` reactive (`$: infoHash = data?.infoHash`)
 * with its pointer listener bound to the current `infoHash`, so Pause/Resume/Stop/Delete never act on
 * the previously played torrent (item 11.2).
 *
 * Run: node --experimental-default-type=module scripts/download-row-key-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compile } from 'svelte/compiler'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

const drawer = read('common/routes/library/components/DownloadDrawer.svelte')
const row = read('common/routes/library/components/DownloadRow.svelte')

// 1. DownloadDrawer keys the current playing TorrentCard on $loadedTorrent.infoHash.
assert.match(
  drawer,
  /\{#key \$loadedTorrent\.infoHash\}\s*<TorrentCard data=\{\$loadedTorrent\} current=\{true\}[^/]*\/>\s*\{\/key\}/,
  'DownloadDrawer wraps the current playing TorrentCard in {#key $loadedTorrent.infoHash}'
)

// 2. DownloadRow derives infoHash reactively instead of freezing it in a const at mount.
assert.doesNotMatch(row, /\bconst infoHash\s*=/, 'DownloadRow must not capture infoHash in a mount-time const')
assert.match(row, /\$:\s*infoHash\s*=\s*data\?\.infoHash/, 'DownloadRow derives infoHash reactively from data?.infoHash')
assert.match(row, /\$:\s*if \(mounted\)[\s\S]*createListener\(/, 'DownloadRow rebinds createListener reactively when infoHash changes')

// 3. Both components compile cleanly with Svelte.
for (const [name, source] of [['DownloadDrawer.svelte', drawer], ['DownloadRow.svelte', row]]) {
  const out = compile(source, { filename: name })
  assert.ok(out.js?.code?.length > 0, `${name} compiles cleanly`)
}

console.log('download-row-key selftest: ok')
