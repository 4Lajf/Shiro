/**
 * The full show card has the same right-click menu as every other card (owner R171: "unify the context menus"; open work 3.17):
 * FullCard.svelte carries the seam SmallCard.svelte and EpisodeCard.svelte carry (the one show menu, its card from the show,
 * right-click opening it, linking a file keeping right-click as its pick), and still compiles.
 *
 * Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/full-card-menu-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compile } from 'svelte/compiler'

const read = (name) => readFileSync(new URL(`../common/components/cards/${name}`, import.meta.url), 'utf8')
const full = read('FullCard.svelte')
compile(full, { filename: 'FullCard.svelte', generate: 'dom' })

for (const [name, src] of [['FullCard', full], ['SmallCard', read('SmallCard.svelte')]]) {
  assert.match(src, /import ShowContextMenu from '@\/components\/ShowContextMenu\.svelte'/, `${name}: the one show menu`)
  assert.match(src, /\$: menuCard = media \? showCardFromMedia\(media\) : null/, `${name}: its card from the show`)
  assert.match(src, /\{#if menuCard\}<ShowContextMenu bind:this=\{showMenu\} card=\{menuCard\} \/>\{\/if\}/, `${name}: the menu is placed`)
  assert.match(src, /if \(_variables\?\.fileEdit \|\| !menuCard\) return viewMedia\(\)\s*showMenu\?\.open\(e\)/, `${name}: linking a file keeps right-click as its pick`)
  assert.match(src, /data-held-menu/, `${name}: says its right-click opens a menu`)
}
assert.match(full, /full-card-ct' use:click=\{viewMedia\} on:contextmenu\|preventDefault=\{openMenu\} data-held-menu>/, 'right-click on the full card opens it')

// A menu's row (NestedDropdown.svelte, compiled and not drawn) with the app's real `use:click` runs once for one press, on every kind of
// device. On a TV both took the OK button: a switch went on and off again, and a server was chosen and let go.
const page = Object.assign(new EventTarget(), { body: {}, documentElement: {} })
globalThis.document ??= page
globalThis.window.addEventListener ??= () => {}
const { SUPPORTS } = await import('@/modules/support.js')
const { click } = await import('@/modules/lib/click.js')
const internal = await import('svelte/internal')
const stand = { ...await import('svelte'), SUPPORTS, default: class {}, baseFontSize: { subscribe: () => () => {} } }
const given = (from) => from === 'svelte/internal' ? internal : stand
const code = compile(readFileSync(new URL('../common/components/overlays/NestedDropdown.svelte', import.meta.url), 'utf8'), { filename: 'NestedDropdown.svelte', generate: 'dom', css: 'none' }).js.code
  .replace(/^import\s+(\w+) from ["']([^"']+)["'];?$/gm, 'const { default: $1 } = given("$2");')
  .replace(/^import\s+\{([^}]*)\} from ["']([^"']+)["'];?$/gm, (_, names, from) => `const {${names.replace(/ as /g, ': ')}} = given("${from}");`)
  .replace(/^import ["'][^"']+["'];?$/gm, '')
  .replace('export default', 'return')
const NestedDropdown = new Function('given', code)(given)
internal.set_current_component({ $$: { root: {}, context: new Map(), on_destroy: [] } })
const menu = new NestedDropdown({ props: {} })
const handler = (name) => menu.$$.ctx.find((value) => typeof value === 'function' && value.name === name)
for (const [device, is, keys] of [
  ['TV', { isAndroid: true, isTV: true }, ['Enter', ' ']],
  ['phone with a keyboard', { isAndroid: true, isTV: false }, ['Enter', ' ']],
  ['PC', { isAndroid: false, isTV: false }, ['Enter', ' ']]
]) {
  Object.assign(SUPPORTS, is)
  let ran = 0
  const item = { label: 'Transfer Stats', onSelect: () => { ran++ } }
  const row = Object.assign(new EventTarget(), { tagName: 'LI', hasAttribute: () => true })
  click(row, () => handler('pick')(item))
  row.addEventListener('keydown', (event) => handler('onKey')(event, item))
  for (const key of keys) {
    ran = 0
    row.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key }))
    assert.equal(ran, 1, `${device}: one press of "${key}" runs the row once`)
  }
}

// A controller's Play / Pause is Space while the player is open: under a window over it, it does not press what has the focus.
{
  const { initGamepadNavigation } = await import('@/modules/lib/gamepadNavigate.js')
  const names = ['HTMLElement', 'KeyboardEvent', 'navigator', 'requestAnimationFrame', 'cancelAnimationFrame']
  const before = names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)])
  const give = (name, value) => Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  globalThis.window.removeEventListener ??= () => {}
  const focused = document.activeElement
  let frame = null
  let down = []
  let ran = 0
  let heard = 0
  const row = Object.assign(new EventTarget(), { tagName: 'DIV', hasAttribute: () => false, getAttribute: (name) => (name === 'role' ? 'button' : null), setAttribute () {} })
  try {
    give('HTMLElement', class {})
    give('KeyboardEvent', class extends Event { constructor (type, { key, code, repeat, ...init }) { super(type, init); Object.assign(this, { key, code, repeat }) } })
    give('navigator', { userAgent: 'Windows', getGamepads: () => [{ connected: true, id: 'Pad', mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: down.includes(i) })) }] })
    give('requestAnimationFrame', (fn) => { frame = fn; return 1 })
    give('cancelAnimationFrame', () => {})
    click(row, () => { ran++ })
    row.addEventListener('keydown', (e) => { if (e.key === ' ') heard++ })
    document.activeElement = row
    const stop = initGamepadNavigation({ isInPlayer: () => true })
    for (const button of [2, 9]) { down = [button]; frame(); down = []; frame() }
    stop()
    assert.deepEqual([ran, heard], [0, 2], 'X and Start do not press the row')
    row.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', cancelable: true }))
    assert.equal(ran, 1, 'Space on a keyboard does')
  } finally {
    document.activeElement = focused
    for (const [name, was] of before) if (was) Object.defineProperty(globalThis, name, was); else delete globalThis[name]
  }
}

console.log('full-card-menu selftest: ok')
