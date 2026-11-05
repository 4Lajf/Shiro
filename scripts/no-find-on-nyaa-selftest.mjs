// "Find on Nyaa" was deleted with the app's own search (b175a7ad, a59afa8f): no text under common/ may send the user there. The
// AutoGrab hints (seasonal/grab/reasons.js, shown in toasts, the debug panel and the ledger hover) name steps that exist instead:
// the "Other names" and "Episode numbering" fields under Fix the search → Edit details.
// Run: node --experimental-default-type=module scripts/no-find-on-nyaa-selftest.mjs
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = fileURLToPath(new URL('..', import.meta.url))

/** @param {string} dir @returns {string[]} */
function sourceFiles (dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory()
    ? (e.name === 'node_modules' ? [] : sourceFiles(join(dir, e.name)))
    : (/\.(js|mjs|cjs|svelte|ts|html|json)$/.test(e.name) ? [join(dir, e.name)] : []))
}

let passed = 0
const ok = (name, fn) => { fn(); passed++; console.log(`  ok ${name}`) }

try {
  ok('nothing under common/ mentions "Find on Nyaa"', () => {
    const found = []
    for (const file of sourceFiles(join(repo, 'common'))) {
      readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, i) => {
        if (/find on nyaa/i.test(line)) found.push(`${relative(repo, file).replace(/\\/g, '/')}:${i + 1}`)
      })
    }
    assert.deepEqual(found, [], `"Find on Nyaa" is gone from the app; still named at:\n${found.join('\n')}`)
  })

  ok('the hints\' Edit details steps name fields that exist in Fix the search', () => {
    const reasons = readFileSync(join(repo, 'common/modules/seasonal/grab/reasons.js'), 'utf8')
    const panel = readFileSync(join(repo, 'common/routes/seasonal/components/PerShowOverridesPanel.svelte'), 'utf8')
    assert.match(reasons, /Fix the search → Edit details/)
    assert.match(panel, /'Edit details'/)
    for (const field of ['Other names', 'Episode numbering']) {
      if (reasons.includes(`${field} in Fix the search`) || reasons.includes(`under ${field} in Fix the search`)) assert.match(panel, new RegExp(`>${field}<`), `${field} is a field there`)
    }
    assert.match(panel, />Absolute episode numbers</, 'the Absolute numbering choice exists')
  })

  console.log(`no-find-on-nyaa-selftest: ${passed} passed`)
} catch (error) {
  console.error(error)
  process.exit(1)
}
