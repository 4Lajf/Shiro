// R12 guard (owner, relayed 2026-11-03: "The entire thing should be moved to the API and removed from Shiru entirely"; "Straight
// to the switch … No second place ever runs it"). The benchmark harness lives in the release index repo now (anime-release-index:
// src/shiru, tools/daytona, docs/harness.md). This fails if a harness file or script comes back here; once the app switch has
// removed the finder (cascadeSearch.js gone), it also fails if a finder/judge module comes back or is imported.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const REMOVED = JSON.parse(readFileSync(new URL('./harness-moved.json', import.meta.url), 'utf8'))

// 1. No removed harness file is back.
assert.deepEqual(REMOVED.files.filter((f) => existsSync(join(root, f))), [], 'harness files belong to the release index repo')

// 2. No harness entry point in package.json, and no script runs a removed file.
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
assert.deepEqual(Object.keys(pkg.scripts).filter((k) => REMOVED.scripts.includes(k) || /^(benchmark|report):/.test(k)), [],
  'benchmark / report scripts belong to the release index repo')
const runs = Object.values(pkg.scripts).join(' ')
assert.deepEqual(REMOVED.files.filter((f) => runs.includes(f)), [], 'a package.json script runs a removed harness file')

// 3. After the app switch: no finder/judge module, and nothing imports one.
const FINDER = ['common/modules/seasonal/grab/cascadeSearch.js', 'common/modules/seasonal/grab/pick.js',
  'common/modules/seasonal/grab/verifiedSelection.js', 'common/modules/seasonal/grab/benchmarkVerifier.js',
  'common/modules/seasonal/grab/candidateInspection.js', 'common/modules/seasonal/grab/identity.js',
  'common/modules/seasonal/grab/identityService.js']
const switched = !existsSync(join(root, FINDER[0]))
if (switched) {
  assert.deepEqual(FINDER.filter((f) => existsSync(join(root, f))), [], 'the finder lives in the release index (R12)')
  const names = FINDER.map((f) => '/' + f.split('/').pop())
  const importers = []
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      // Build output (`**/build/`, `dist/`: gitignored webpack bundles) is not source; a stale bundle names old modules.
      if (name === 'node_modules' || name === 'build' || name === 'dist' || name.startsWith('.')) continue
      const full = join(dir, name)
      if (statSync(full).isDirectory()) walk(full)
      // The guards themselves name the finder modules to assert they are gone (this file, the UI branch's finder-moved and
      // no-local-ranking checks).
      else if (/\.(m?js|svelte)$/.test(name) && !/(harness-moved|finder-moved|no-local-ranking)-selftest\.mjs$/.test(full)) {
        const src = readFileSync(full, 'utf8')
        if (names.some((n) => src.includes(n))) importers.push(full)
      }
    }
  }
  for (const d of ['common', 'client', 'electron', 'capacitor', 'scripts']) if (existsSync(join(root, d))) walk(join(root, d))
  assert.deepEqual(importers, [], 'a module names a finder module (R12)')
}

console.log(`harness-moved selftest: ok (${REMOVED.files.length} harness files and ${REMOVED.scripts.length} scripts stay out; ` +
  `finder check ${switched ? 'on' : 'waits for the app switch'})`)
