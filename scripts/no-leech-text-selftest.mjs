// Owner 2026-11-02 14:01 "we dont need leechers"; 2026-11-03 13:04 "9 no leechers" (the Downloads page): no user-facing Svelte under
// common/routes, common/components or common/modals shows leechers or the word "leech". Checked: the markup's text and every quoted
// string (labels, attributes, values a script hands to the markup). Identifiers (`numLeechers`, the `leechers` counts posted to the
// index server) are plumbing, not text, and stay.
// Run: node --experimental-default-type=module scripts/no-leech-text-selftest.mjs
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = fileURLToPath(new URL('..', import.meta.url))
const roots = ['common/routes', 'common/components', 'common/modals']
const LEECH = /leech/i
// Upstream's own files, kept as upstream has them only so its changes merge without conflict, and imported by nothing (so never shown:
// asserted below). Owner 2026-11-10: prepare the app to take upstream's upgrades.
const UPSTREAM_ONLY = ['common/routes/torrentManager/components/TorrentCard.svelte']

/** @param {string} dir @returns {string[]} */
function svelteFiles (dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory()
    ? (e.name === 'node_modules' ? [] : svelteFiles(join(dir, e.name)))
    : (e.name.endsWith('.svelte') ? [join(dir, e.name)] : []))
}

/** @param {string} dir @returns {string[]} every .svelte, .js and .mjs file under it */
function sourceFiles (dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory()
    ? (e.name === 'node_modules' ? [] : sourceFiles(join(dir, e.name)))
    : (/\.(svelte|m?js)$/.test(e.name) ? [join(dir, e.name)] : []))
}

/** Every "leech" a user could read in one Svelte file: quoted strings anywhere, and the markup's own text. */
export function leechText (src) {
  const hits = []
  const code = src.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
  for (const m of code.matchAll(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g)) if (LEECH.test(m[0])) hits.push(m[0])
  const markup = code.replace(/<script[\s\S]*?<\/script>/g, '')
  let text = markup
  for (let i = 0; i < 5; i++) text = text.replace(/\{[^{}]*\}/g, ' ')
  text = text.replace(/<[^>]*>/g, ' ')
  for (const m of text.matchAll(/[^\s]*leech[^\s]*/gi)) hits.push(m[0])
  return hits
}

let passed = 0
const ok = (name, fn) => { fn(); passed++; console.log(`  ok ${name}`) }

try {
  ok('the checker finds a leech label in markup, in a script string and in an attribute; not in an identifier', () => {
    assert.deepEqual(leechText("<span class='adv-label'>Leechers</span> {data.numLeechers}"), ['Leechers'])
    assert.deepEqual(leechText("<script>function t () { return 'Leeching' }</script><b>{t()}</b>"), ["'Leeching'"])
    assert.deepEqual(leechText('<div title="3 leechers">{x}</div>'), ['"3 leechers"'])
    assert.deepEqual(leechText('<script>post({ leechers: row.leechers })</script><i>{row.numLeechers}</i>'), [])
  })

  ok('no user-facing Svelte under common/routes, common/components or common/modals shows "leech"', () => {
    const found = []
    for (const root of roots) {
      for (const file of svelteFiles(join(repo, root))) {
        if (UPSTREAM_ONLY.includes(relative(repo, file).replace(/\\/g, '/'))) continue
        const hits = leechText(readFileSync(file, 'utf8'))
        if (hits.length) found.push(`${relative(repo, file).replace(/\\/g, '/')}: ${hits.join(', ')}`)
      }
    }
    assert.deepEqual(found, [], `leecher text shown to the user:\n${found.join('\n')}`)
  })

  ok('the upstream-only files left out above are imported by nothing, so no viewer can see them', () => {
    const importers = []
    for (const dir of ['common', 'web/src', 'electron/src', 'capacitor/src']) {
      for (const file of sourceFiles(join(repo, dir))) {
        const src = readFileSync(file, 'utf8')
        for (const upstream of UPSTREAM_ONLY) {
          // As an import names it: '@/routes/torrentManager/components/TorrentCard.svelte', or by a relative path ending the same way.
          const tail = upstream.replace(/^common\//, '')
          if (src.includes(tail) && !file.replace(/\\/g, '/').endsWith(upstream)) importers.push(`${relative(repo, file).replace(/\\/g, '/')} names ${upstream}`)
        }
      }
    }
    assert.deepEqual(importers, [], 'an upstream-only file is shown again: it must pass the leech check, or leave UPSTREAM_ONLY')
  })

  ok('the Downloads card keeps Seeders and the ratio words without "leech"', () => {
    const card = readFileSync(join(repo, 'common/routes/library/components/DownloadRow.svelte'), 'utf8')
    assert.match(card, /<span class='adv-label'>Seeders<\/span>/)
    assert.match(card, /return 'Downloading'/)
    assert.match(card, /return 'Low'/)
  })

  console.log(`no-leech-text-selftest: ${passed} passed`)
} catch (error) {
  console.error(error)
  process.exit(1)
}
