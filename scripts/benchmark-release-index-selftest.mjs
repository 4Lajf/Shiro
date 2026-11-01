// Spec audit item 3: certified numbers count no hash-proof delivery the app cannot make. The strict report connects the release
// index's snapshot only when the app connects the index, and otherwise only for a labelled with-index number that never certifies.
//   node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/benchmark-release-index-selftest.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { RELEASE_INDEX_APP_CONNECTED } from '../common/modules/seasonal/grab/releaseIndexProof.js'
import { WITH_RELEASE_INDEX_FLAG, releaseIndexConnected, releaseIndexMode, releaseIndexModeLine } from './benchmark-release-index.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// The modes.
assert.equal(releaseIndexMode({}), 'none')
assert.equal(releaseIndexMode({ snapshot: 'snap.json', appConnected: false }), 'withheld', 'the app connects no index: withheld')
assert.equal(releaseIndexMode({ snapshot: 'snap.json', withIndex: true, appConnected: false }), 'with_index')
assert.equal(releaseIndexMode({ snapshot: 'snap.json', appConnected: true }), 'app', 'once the app connects it, the snapshot certifies')
assert.equal(releaseIndexMode({ snapshot: 'snap.json', withIndex: true, appConnected: true }), 'app')
assert.throws(() => releaseIndexMode({ withIndex: true }), /needs SHIRU_RELEASE_INDEX_SNAPSHOT/)
assert.deepEqual(['none', 'withheld', 'with_index', 'app'].map(releaseIndexConnected), [false, false, true, true])
assert.equal(releaseIndexModeLine('none'), null)
assert.match(releaseIndexModeLine('withheld'), /withheld .* count no hash-proof delivery; --with-release-index/)
assert.match(releaseIndexModeLine('with_index'), /^WITH INDEX \(benchmark only\).*never certified$/)

// The flag says what the app does: no app code connects a release index while it is false (and a change that connects one must
// set it true, or this fails).
const appConnects = []
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) { if (entry.name !== 'node_modules' && entry.name !== 'fixtures') walk(full); continue }
    if (!/\.(js|mjs|svelte|ts)$/.test(entry.name) || /selftest/.test(entry.name)) continue
    if (/releaseIndex(Proof|Search)\.js$/.test(entry.name)) continue
    if (/\bsetReleaseIndex(Proof|Candidate)Source\s*\(/.test(fs.readFileSync(full, 'utf8'))) appConnects.push(path.relative(root, full))
  }
}
for (const dir of ['common', path.join('electron', 'src')]) if (fs.existsSync(path.join(root, dir))) walk(path.join(root, dir))
assert.equal(RELEASE_INDEX_APP_CONNECTED, appConnects.length > 0,
  `RELEASE_INDEX_APP_CONNECTED is ${RELEASE_INDEX_APP_CONNECTED} but app code connecting an index: ${appConnects.join(', ') || 'none'}`)

// The report: it connects the snapshot by mode only, re-executes walks without it when withheld, labels the with-index
// headline, records the mode, and never certifies a with-index run.
const report = fs.readFileSync(path.join(root, 'scripts', 'seasonal-benchmark-report.mjs'), 'utf8').replace(/\r\n/g, '\n')
assert.ok(report.includes('if (releaseIndexConnected(RELEASE_INDEX_MODE)) {\n  const releaseIndexSnapshot ='), 'the proof source is connected by mode')
assert.ok(!/if \(process\.env\.SHIRU_RELEASE_INDEX_SNAPSHOT\) \{/.test(report), 'never on the env alone')
assert.ok(report.includes("if (!releaseIndexConnected(RELEASE_INDEX_MODE)) delete env.SHIRU_RELEASE_INDEX_SNAPSHOT"))
assert.ok(report.includes("env: reexecutionEnv(),") && !report.includes("env: { ...process.env }, ...(signal"), 're-executed walks prove what the report proves')
assert.ok(report.includes("&& RELEASE_INDEX_MODE !== 'with_index'"), 'a with-index run never certifies')
assert.ok(report.includes("RELEASE_INDEX_MODE === 'with_index' ? `with index: ${headlineLine}` : headlineLine"), 'the with-index number is labelled')
assert.ok(report.includes('releaseIndex: { mode: RELEASE_INDEX_MODE, connected: releaseIndexConnected(RELEASE_INDEX_MODE) }'))
assert.ok(report.includes("withIndex: RELEASE_INDEX_MODE === 'with_index',"))
assert.ok(report.includes('else if (arg === WITH_RELEASE_INDEX_FLAG) out.withReleaseIndex = true'))

console.log('PASS release index in the benchmark: withheld from certified numbers until the app connects it; a labelled with-index number never certifies')
