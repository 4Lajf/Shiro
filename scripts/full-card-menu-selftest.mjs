/**
 * The full show card has the same right-click menu as every other card (owner R171: "unify the context menus"; open work 3.17):
 * FullCard.svelte carries the seam SmallCard.svelte and EpisodeCard.svelte carry (the one show menu, its card from the show,
 * right-click opening it, linking a file keeping right-click as its pick), and still compiles.
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/full-card-menu-selftest.mjs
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

console.log('full-card-menu selftest: ok')
