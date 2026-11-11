// Owner 2026-11-10: "prepare this app to take the upstream repo upgrades while keeping our improvements". Five of the original app's
// files are kept exactly as the original has them, so its changes to them merge without conflict, while the app shows our own files
// in their place. Nothing may import them: the original's results list sorts and searches by itself (the owner's rules: the list
// comes ranked from our server, no Sort menu, no local search), and its download card shows leechers. The tests of those rules read
// our files, so an import of an original would show it again with nothing failing. This test fails on any such import.
// Run: node --experimental-default-type=module scripts/original-files-unused-selftest.mjs
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, posix, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = fileURLToPath(new URL('..', import.meta.url))
/** The original's file, and ours that the app shows instead. */
const ORIGINAL_ONLY = [
  ['common/modals/torrent/components/TorrentResults.svelte', 'common/modals/torrent/components/ReleaseSearch.svelte'],
  ['common/modals/TrailerModal.svelte', 'common/modals/ShowVideos.svelte'],
  ['common/modals/notification/components/NotificationCard.svelte', 'common/modals/notification/components/NotificationRow.svelte'],
  ['common/components/skeletons/NotificationCardSk.svelte', 'common/components/skeletons/NotificationRowSk.svelte'],
  ['common/routes/torrentManager/components/TorrentCard.svelte', 'common/routes/library/components/DownloadRow.svelte']
]
const originals = ORIGINAL_ONLY.map(([original]) => original)
// Where code that can reach the window lives ('@/' is common/ in every build).
const SOURCE_DIRS = ['common', 'web/src', 'electron/src', 'capacitor/src', 'client']
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)(['"`])([^'"`\n]+)\1/g

/** @param {string} dir @returns {string[]} every .svelte, .js, .mjs and .cjs file under it */
function sourceFiles (dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory()
    ? (e.name === 'node_modules' ? [] : sourceFiles(join(dir, e.name)))
    : (/\.(svelte|[cm]?js)$/.test(e.name) ? [join(dir, e.name)] : []))
}

/**
 * The repo files one source text imports, as repo paths: static and dynamic imports and require, '@/x' read as common/x, a
 * relative path read from the importing file's folder. Packages and node builtins are left out.
 * @param {string} src @param {string} from the importing file's repo path
 * @returns {string[]}
 */
export function importedPaths (src, from) {
  const out = []
  for (const match of src.matchAll(SPECIFIER)) {
    const spec = match[2].split('?')[0]
    if (spec.startsWith('@/')) out.push(posix.normalize('common/' + spec.slice(2)))
    else if (spec.startsWith('.')) out.push(posix.normalize(posix.join(posix.dirname(from), spec)))
  }
  return out
}

/** @param {string} src @param {string} from @returns {string[]} the originals this source imports */
export function originalsImported (src, from) {
  return importedPaths(src, from).filter((path) => originals.includes(path) || originals.includes(path + '.svelte'))
}

let passed = 0
const ok = (name, fn) => { fn(); passed++; console.log(`  ok ${name}`) }

try {
  ok('the checker sees an import of an original by alias, by relative path, in a dynamic import and without its extension; not a mention or our own file', () => {
    assert.deepEqual(originalsImported("import TorrentResults from '@/modals/torrent/components/TorrentResults.svelte'", 'common/modals/torrent/TorrentModal.svelte'), ['common/modals/torrent/components/TorrentResults.svelte'])
    assert.deepEqual(originalsImported("import Card from './components/NotificationCard.svelte'", 'common/modals/notification/NotificationModal.svelte'), ['common/modals/notification/components/NotificationCard.svelte'])
    assert.deepEqual(originalsImported("const m = await import('../../modals/TrailerModal.svelte')", 'common/routes/home/Home.svelte'), ['common/modals/TrailerModal.svelte'])
    assert.deepEqual(originalsImported('import Sk from "@/components/skeletons/NotificationCardSk"', 'common/App.svelte'), ['common/components/skeletons/NotificationCardSk'])
    assert.deepEqual(originalsImported("// the original's TorrentResults.svelte sorts by itself\nimport TorrentResults from '@/modals/torrent/components/ReleaseSearch.svelte'", 'common/modals/torrent/TorrentModal.svelte'), [])
    assert.deepEqual(originalsImported("import TorrentCard from '@/modals/torrent/components/TorrentCard.svelte'", 'common/modals/torrent/components/ReleaseSearch.svelte'), [], "the release window's own card is another file than the Downloads card")
  })

  ok('each original kept for merging is there, and so is our file shown in its place', () => {
    for (const [original, ours] of ORIGINAL_ONLY) {
      assert.ok(existsSync(join(repo, original)), `${original} is gone: take its line out of ORIGINAL_ONLY`)
      assert.ok(existsSync(join(repo, ours)), `${ours}, shown in place of ${original}, is gone`)
    }
  })

  ok('no file of the app imports an original (another original may: neither is shown)', () => {
    const importers = []
    let read = 0
    for (const dir of SOURCE_DIRS) {
      for (const file of sourceFiles(join(repo, dir))) {
        const from = relative(repo, file).replace(/\\/g, '/')
        if (originals.includes(from)) continue
        read++
        for (const original of originalsImported(readFileSync(file, 'utf8'), from)) importers.push(`${from} imports ${original}`)
      }
    }
    assert.ok(read > 300, `only ${read} source files were read: the walk is broken`)
    assert.deepEqual(importers, [], "an original app file is shown again; the app shows ours in its place (ORIGINAL_ONLY), and the owner-rule tests read ours:\n" + importers.join('\n'))
  })

  ok('our files are the ones imported', () => {
    const read = (path) => readFileSync(join(repo, path), 'utf8')
    assert.ok(originalsImported(read('common/modals/torrent/TorrentModal.svelte'), 'common/modals/torrent/TorrentModal.svelte').length === 0)
    assert.match(read('common/modals/torrent/TorrentModal.svelte'), /from '@\/modals\/torrent\/components\/ReleaseSearch\.svelte'/)
    assert.match(read('common/modals/details/DetailsModal.svelte'), /from '@\/modals\/ShowVideos\.svelte'/)
    assert.match(read('common/modals/notification/NotificationModal.svelte'), /from '@\/modals\/notification\/components\/NotificationRow\.svelte'/)
    assert.match(read('common/modals/notification/NotificationModal.svelte'), /from '@\/components\/skeletons\/NotificationRowSk\.svelte'/)
  })

  console.log(`original-files-unused selftest: ${passed} passed`)
} catch (error) {
  console.error(error)
  process.exit(1)
}
