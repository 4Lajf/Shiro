/**
 * The UI Kit's lists of pop-ups and hover texts come from the app's own code (R339): the collector (common/routes/showcase/
 * collectTexts.mjs) still finds them, and the list the kit shows (texts.generated.js) is one it wrote. Not compared entry by entry
 * with the code: other work changes pop-ups and hover texts and must not fail here (the review of 17 Nov 18:21). Also: every reason
 * code the poster mark can show is listed by reasons.js for the kit's reasons scene.
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/ui-kit-texts-selftest.mjs
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { collect } from '../common/routes/showcase/collectTexts.mjs'

const now = collect()
assert.ok(now.popups.length > 50 && now.hovers.length > 50, `pop-ups ${now.popups.length}, hover texts ${now.hovers.length}`)
assert.ok(now.popups.some((p) => p.kind === 'error' && p.file === 'common/components/MediaHandler.svelte' && p.title === 'Could not open the file'), 'a known pop-up is found with its words')
assert.ok(now.hovers.some((h) => h.kind === 'hoverTip' && h.madeBy === 'groupTip'), 'a hover text made at run time is found by its name')
const kit = await import('../common/routes/showcase/texts.generated.js')
assert.ok(kit.POPUPS.length > 50 && kit.HOVER_TEXTS.length > 50, 'the kit has its lists')
assert.ok(kit.POPUPS.every((p) => p.kind && p.file) && kit.HOVER_TEXTS.every((h) => h.file && (h.text || h.madeBy)), 'each entry names its file and its words')

// The kit's scene table names only scenes that exist, each once.
const table = readFileSync(new URL('../common/routes/showcase/scenes.js', import.meta.url), 'utf8')
const files = [...table.matchAll(/from '\.\/(scenes\/\w+\.svelte)'/g)].map((m) => m[1])
assert.ok(files.length >= 13, `scenes: ${files.length}`)
for (const f of files) assert.ok(existsSync(new URL(`../common/routes/showcase/${f}`, import.meta.url)), f)
const ids = [...table.matchAll(/\{ id: '([\w-]+)'/g)].map((m) => m[1])
assert.equal(new Set(ids).size, ids.length, 'each scene id once')
// The Downloads scene mounts the app's own drawer, not a copy of its markup (R339: the same code drives the kit).
const downloads = readFileSync(new URL('../common/routes/showcase/scenes/DownloadsScene.svelte', import.meta.url), 'utf8')
assert.match(downloads, /import DownloadDrawer from '@\/routes\/library\/components\/DownloadDrawer\.svelte'/, 'Downloads scene imports the app drawer')
assert.match(downloads, /<DownloadDrawer\b/, 'Downloads scene mounts the app drawer')
assert.doesNotMatch(downloads, /DownloadRow\.svelte/, 'Downloads scene draws no rows of its own')

const reasons = await import('../common/modules/seasonal/grab/reasons.js')
assert.ok(reasons.REASON_CODES.length > 40, `reason codes: ${reasons.REASON_CODES.length}`)
for (const code of reasons.REASON_CODES) assert.notEqual(reasons.reasonInfo(code).label, reasons.reasonInfo('no-such-code').label, `${code} has its own words`)
for (const cause of reasons.ENQUEUE_CAUSE_CODES) assert.ok(reasons.enqueueCauseInfo(cause).label, cause)
console.log(`ui-kit-texts selftest: ok (${now.popups.length} pop-ups, ${now.hovers.length} hover texts, ${reasons.REASON_CODES.length} reasons)`)
