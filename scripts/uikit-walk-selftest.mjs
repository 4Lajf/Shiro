/**
 * The UI Kit walk's rules (common/routes/showcase/walkChecks.mjs, used by scripts/uikit-walk.mjs; R7, U8): which pieces of one box
 * count as saying the same thing, and the report naming every failure.
 *
 * Run: node --experimental-default-type=module scripts/uikit-walk-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { repeatedLabels, repeatedIn, reportMarkdown, collectBoxes, pageSignature } from '../common/routes/showcase/walkChecks.mjs'

// The same words, case, spaces and a trailing colon ignored.
assert.deepEqual(repeatedLabels(['Downloading', 'downloading:']), [{ words: 'downloading', other: 'downloading' }])
assert.equal(repeatedLabels(['Watching', '  WATCHING ']).length, 1)
// A bare number beside the same number with a word, either side.
assert.equal(repeatedLabels(['12', '12 episodes']).length, 1)
assert.equal(repeatedLabels(['Episode 3', '3']).length, 1)
// Different values, or two numbers with different words, are not repeats.
assert.deepEqual(repeatedLabels(['3 days', '3 episodes']), [])
assert.deepEqual(repeatedLabels(['12', '13 episodes']), [])
assert.deepEqual(repeatedLabels(['Play', 'Pause', 'Next']), [])
// One piece, or more than twelve, is not a box the walk reads; empty and very long pieces are left out.
assert.deepEqual(repeatedLabels(['Play']), [])
assert.deepEqual(repeatedLabels(Array(13).fill('x')), [])
assert.deepEqual(repeatedLabels(['', 'Play', 'a'.repeat(90)]), [])
// Three equal pieces are one failure, not three.
assert.equal(repeatedLabels(['Seeding', 'Seeding', 'Seeding']).length, 1)

// Nested boxes that show the same pair again are listed once for that place.
const rows = repeatedIn('Library / Watching', [
  { box: 'div.card', pieces: ['Ep 3', 'Ep 3', 'Play'] },
  { box: 'div.card-inner', pieces: ['Ep 3', 'ep 3'] },
  { box: 'div.row', pieces: ['5', '5 left'] }
])
assert.deepEqual(rows.map((r) => [r.where, r.box, r.words]), [['Library / Watching', 'div.card', 'ep 3'], ['Library / Watching', 'div.row', '5 left']])

// The report names every failure by place, element and words, with its picture, and says when nothing failed.
const md = reportMarkdown({
  at: 'Tue Nov 17 2026 23:59', commit: 'abc123',
  scenes: [{ scene: 'Library', states: ['Watching', 'Empty'] }, { scene: 'Pop-up messages', states: [] }],
  repeated: [{ where: 'Library / Watching', box: 'div.card', words: 'ep 3', other: 'ep 3', picture: '001-x.png' }],
  silent: [{ where: 'Library / Empty', button: 'Refresh', picture: '002-y.png' }],
  notes: []
})
assert.match(md, /2 scenes, 3 states; repeated labels: 1; presses with no visible change: 1/)
assert.match(md, /- Library \/ Watching: "ep 3" beside "ep 3" \(div\.card\) \[001-x\.png\]/)
assert.match(md, /- Library \/ Empty: "Refresh" \[002-y\.png\]/)
assert.match(md, /- Pop-up messages: \(one state\)/)
assert.match(reportMarkdown({ scenes: [], repeated: [], silent: [], notes: [] }), /## Repeated labels\n- none found/)
// A page question a press raised is listed by place, button, kind and words (the walker answers it Cancel; the look of 20 Nov 05:33
// stopped on one: the page answers nothing while it is open).
const asked = reportMarkdown({ scenes: [], repeated: [], silent: [], notes: [], questions: [{ where: 'Library / Populated', button: 'Continue', type: 'confirm', words: 'Clear local downloads for "Dropped Showcase"? (showcase only)' }] })
assert.match(asked, /page questions: 1\./)
assert.match(asked, /## Page questions a press raised \(each answered Cancel\)\n- Library \/ Populated: "Continue" raised a confirm: "Clear local downloads for "Dropped Showcase"\? \(showcase only\)"/)
assert.match(reportMarkdown({ scenes: [], repeated: [], silent: [], notes: [] }), /## Page questions a press raised \(each answered Cancel\)\n- none/)

// The two functions sent into the page use nothing from their module (the walker sends their source text).
for (const fn of [collectBoxes, pageSignature]) {
  const src = fn.toString()
  for (const name of ['normLabel', 'numberOf', 'repeatedLabels', 'repeatedIn', 'reportMarkdown']) assert.ok(!src.includes(name), `${fn.name} uses ${name}`)
  assert.doesNotThrow(() => new Function(`return (${src})`)(), `${fn.name} stands alone`)
}
// pageSignature changes when the page's text changes and not otherwise (a stand-in document).
const doc = (text, html, open = 0) => ({ body: { innerText: text }, querySelector: () => ({ innerHTML: html }), querySelectorAll: () => ({ length: open }) })
assert.equal(pageSignature(doc('a', '<b>')), pageSignature(doc('a', '<b>')))
assert.notEqual(pageSignature(doc('a', '<b>')), pageSignature(doc('ab', '<b>')))
assert.notEqual(pageSignature(doc('a', '<b>')), pageSignature(doc('a', '<b class="x">')))
assert.notEqual(pageSignature(doc('a', '<b>')), pageSignature(doc('a', '<b>', 1)))

// The walker reads the UI Kit by the class names its pages use today; a rename there must fail here, not in a look.
const page = readFileSync(new URL('../common/routes/showcase/ShowcasePage.svelte', import.meta.url), 'utf8')
const shell = readFileSync(new URL('../common/routes/showcase/SceneShell.svelte', import.meta.url), 'utf8')
const walker = readFileSync(new URL('./uikit-walk.mjs', import.meta.url), 'utf8')
for (const [cls, where] of [['showcase-nav', page], ['nav-item', page], ['showcase-main', page], ['scene-toolbar', shell], ['state-chip', shell], ['scene-body', shell]]) {
  assert.ok(walker.includes(cls), `the walker reads .${cls}`)
  assert.ok(where.includes(`'${cls}`) || where.includes(` ${cls}`), `.${cls} is still in the UI Kit's markup`)
}
assert.match(page, />UI Kit</, 'the side list is headed UI Kit')
// The walker cancels page questions (otherwise the walk stops: every later press gets no answer) and gets back from what a press
// left open before the next press.
assert.match(walker, /Page\.javascriptDialogOpening/)
assert.match(walker, /Page\.handleJavaScriptDialog', \{ accept: false \}/)
assert.match(walker, /await A\.send\('Page\.enable'\)/)
assert.match(walker, /await backTo\(scene, state, /)
// ...including a panel over the kit (the downloads panel covered the side list and the scene: the look of 20 Nov 07:45), and a
// scene or state that cannot be opened is tried again after a reload.
assert.match(walker, /const place = \{ overlays: await A\.ev\(OPEN_OVERLAYS\), clear: await A\.ev\(KIT_CLEAR\) \}/)
assert.match(walker, /await backTo\(scene, state, where, b\.words \|\| '\(no words\)', place\)/)
// The press loop's own page signature must not hide the place backTo compares with (it did in dd9175ce5: the check never ran).
assert.doesNotMatch(walker, /const place = await/)
// A scene's state buttons are read only once its own toolbar shows (not the last scene's), and --scenes walks a part of the kit.
assert.match(walker, /waitFor\(`\$\{TITLE\} !== \$\{JSON\.stringify\(lastTitle\)\}`/)
assert.match(walker, /const scenes = ONLY \? all\.filter\(\(s\) => ONLY\.includes\(s\)\) : all/)
// Before pressing a side-list item or state button the walker closes the app's downloads panel when it lies over it; the panel's
// class names are the ones the walker reads (a rename must fail here, not in a look).
assert.match(walker, /if \(!await A\.ev\(ownAt\(find\)\)\)/)
const drawer = readFileSync(new URL('../common/routes/library/components/DownloadDrawer.svelte', import.meta.url), 'utf8')
assert.match(walker, /\.download-drawer\.expanded \.drawer-bar/)
assert.ok(drawer.includes("class='download-drawer ") && drawer.includes('class:expanded') && drawer.includes("class='drawer-bar "), 'the downloads panel is still .download-drawer, .expanded when open, with its .drawer-bar')
// A walk stopped by its time limit still leaves its report: it is written after every state.
assert.match(walker, /save\(\)\r?\n {6}\}/)
assert.match(walker, /elementFromPoint/)
assert.match(walker, /await reach\(scene, state\)/)

console.log('uikit-walk-selftest: ok')
