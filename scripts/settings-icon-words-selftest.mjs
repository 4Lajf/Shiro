/**
 * Settings buttons that were only a picture say their name on the button itself, not only on hover (open work 9.13; R145, R326):
 * each one's existing words are its visible text, and none is a bare square picture any more.
 *
 * Run: node --experimental-default-type=module scripts/settings-icon-words-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (path) => readFileSync(new URL(`../common/routes/settings/${path}`, import.meta.url), 'utf8')
const cases = [
  ['tabs/PlayerTab.svelte', 'Reset to default font'],
  ['tabs/PlayerTab.svelte', 'Clear'],
  ['tabs/ClientTab.svelte', 'Use the default folder'],
  ['tabs/InterfaceTab.svelte', 'Reset'],
  ['tabs/InterfaceTab.svelte', 'Remove'],
  ['tabs/ExtensionTab.svelte', 'Remove'],
  ['components/LibraryFoldersSetting.svelte', 'Remove']
]
for (const [file, words] of cases) {
  const src = read(file)
  assert.ok(
    src.includes(`<span class='ml-5'>${words}</span></button>`) ||
    src.includes(`<span class='ml-5'>${words}</span>\n`) ||
    src.includes(`<span class='ml-5'>${words}</span>\r\n`) ||
    src.includes(`<span>${words}</span></button>`) ||
    src.includes(`<span>${words}</span>\n`) ||
    src.includes(`<span>${words}</span>\r\n`),
    `${file}: "${words}" is on the button`
  )
  assert.ok(!src.includes(`title='${words}'`), `${file}: "${words}" is no longer a hover-only name`)
}
// Every button is no longer a square picture, and no icon-only input-group delete button remains in InterfaceTab or ExtensionTab (11.5).
for (const [file, words] of cases) assert.ok(!new RegExp(`btn-square[^>]*>\\s*<[A-Z][A-Za-z0-9]* size='1.8rem' /><span class='ml-5'>${words}<`).test(read(file)), `${file}: "${words}" is not a square picture`)
for (const [file, expected] of [['tabs/InterfaceTab.svelte', 2], ['tabs/ExtensionTab.svelte', 2]]) {
  const src = read(file)
  const labelledTrashCount = (src.match(/<Trash2\b[^>]*\/><span(?:\s+class='ml-5')?>Remove<\/span>/g) || []).length
  assert.equal(labelledTrashCount, expected, `${file}: expected ${expected} labelled Remove buttons`)
  assert.doesNotMatch(src, /<button\b[^>]*btn-square[^>]*>[\s\S]{0,120}<Trash2\b/, `${file}: no square icon-only <button> with Trash2`)
}
console.log(`settings-icon-words selftest: ok (${cases.length} buttons)`)
