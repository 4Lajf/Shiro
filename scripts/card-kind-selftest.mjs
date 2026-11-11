// Card.svelte works a card's kind out again whenever the card changes (a Home row hands a placeholder card its episodes later):
// the compiler must see `type` as a reactive declaration, not a value fixed when the card was created. Fails on the old
// `const type = card.type || $settings.cards`, which drew an episode as a show card ("reading 'seasonYear'", 2026-11-10/11).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(new URL('../common/package.json', import.meta.url))
const { compile } = require('svelte/compiler')
const file = new URL('../common/components/cards/Card.svelte', import.meta.url)
const { vars } = compile(readFileSync(file, 'utf8'), { filename: 'Card.svelte' })
const type = vars.find((v) => v.name === 'type')
assert.ok(type, 'Card.svelte has a `type`')
assert.equal(type.injected, true, '`type` must be a reactive declaration ($: type = ...), so a card whose data changes is drawn as its new kind')
// SmallCard.svelte: a show not in the cache yet (an unresolved list entry) falls back to the card's own data, so its template
// (media.seasonYear, media.status ...) never reads from nothing.
const small = readFileSync(new URL('../common/components/cards/SmallCard.svelte', import.meta.url), 'utf8')
assert.match(small, /\$: media = fromCache\(\$mediaCache, media \?\? mediaCache\.value\[data\?\.id\] \?\? data\)/, 'SmallCard falls back to its own data when the show is not cached')
console.log('card-kind selftest: ok')
