// The fansubdb scraper's rules (owner rule C2): green only, no simulcasts, no crossed-out group unless every group for that show
// is crossed out, no placeholder names; the payload's shows only name listed groups. Fixed HTML in fansubdb's row layout, no network.
import assert from 'node:assert/strict'
import { parseGroupCell, keptGroups, parseSeasonPage, buildPayload, isPlaceholderGroup, moduleSource, mergeMissingShows, decodeBody } from './scrape-fansubdb.mjs'
import zlib from 'node:zlib'

const green = (name) => `<span style="color:green">${name}</span>`
const struck = (name) => `<span style="color:green; text-decoration:line-through;">${name}</span>`
const row = (title, groupsHtml) =>
  `<tr><td>1</td><td><a href="#">${title}</a></td><td>TV</td><td>12</td><td>${groupsHtml}</td></tr>`

// 1. One cell: green kept with its strike state; simulcast / planned / promo / placeholders dropped; joined names split.
assert.deepEqual(parseGroupCell([
  green('Commie, Cynic &amp; Derp'),
  struck('Kaleido-subs'),
  '<span style="color:darkblue">Simulcast: Crunchyroll</span>',
  '<span style="color:green">Simulcast: Funimation</span>',
  '<span style="color:black">PlannedGroup</span>',
  '<span style="color:red">PromoGroup</span>',
  green('Anonymous'),
  green('Unknown'),
  green('N/A'),
  green('/a/nonymous'),
  green('﻿ANBU-umai')
].join(' ')), [
  { name: 'Commie', struck: false },
  { name: 'Cynic', struck: false },
  { name: 'Derp', struck: false },
  { name: 'Kaleido-subs', struck: true },
  { name: '/a/nonymous', struck: false },
  { name: 'ANBU-umai', struck: false }
])

// The strikeout rule: struck dropped when anyone else is live; kept when every group for the show is struck.
assert.deepEqual(keptGroups([{ name: 'A', struck: false }, { name: 'B', struck: true }]), ['A'])
assert.deepEqual(keptGroups([{ name: 'B', struck: true }, { name: 'C', struck: true }]), ['B', 'C'])
assert.deepEqual(keptGroups([]), [])

for (const p of ['Anonymous', 'anonymous', 'ANON', 'Unknown', 'N/A', 'TBA', 'Various', '???']) assert.ok(isPlaceholderGroup(p), p)
for (const g of ['Commie', '/a/nonymous', 'Anonymous-Subs', 'Kaleido-subs']) assert.ok(!isPlaceholderGroup(g), g)

// 2. A page: per-show groups with the rule applied row by row.
const page = parseSeasonPage(`<table>
  <tr><th>#</th><th>Title</th></tr>
  ${row('Steins;Gate', `${green('Commie')} ${green('Steins;Sub')}`)}
  ${row('Dropped Show', struck('OnlyDropped'))}
  ${row('Mixed Show', `${struck('StruckHere')} ${green('Live')}`)}
  ${row('Anon Show', green('Anonymous'))}
</table>`)
assert.deepEqual(page.groups.sort(), ['Commie', 'Live', 'OnlyDropped', 'Steins;Sub'])
assert.deepEqual(page.shows, [
  { title: 'Steins;Gate', groups: ['Commie', 'Steins;Sub'] },
  { title: 'Dropped Show', groups: ['OnlyDropped'] },
  { title: 'Mixed Show', groups: ['Live'] }
])

// 3. The payload: shows keyed by folded title, every show group is a listed group, unions across seasons.
const later = parseSeasonPage(`<table>${row('Steins;Gate', green('Kaleido-subs'))}</table>`)
const payload = buildPayload([page, later])
assert.deepEqual(payload.groups, ['Commie', 'Kaleido-subs', 'Live', 'OnlyDropped', 'Steins;Sub'])
assert.deepEqual(payload.shows.steinsgate, ['Commie', 'Kaleido-subs', 'Steins;Sub'])
assert.ok(!payload.groups.includes('StruckHere'), 'struck where another group is live: not a group at all')
const listed = new Set(payload.groups)
for (const groups of Object.values(payload.shows)) for (const g of groups) assert.ok(listed.has(g), g)

// 3b. Shows no archived page covers come from an earlier scrape, minus placeholders; a key the new run has is its verdict alone.
const merged = mergeMissingShows(payload, {
  shows: { steinsgate: ['Commie', 'OldOnly'], magi: ['Commie', 'gg', 'anon'], anonshow: ['Anonymous'] }
})
assert.deepEqual(merged.merged, ['magi'])
assert.deepEqual(merged.payload.shows.magi, ['Commie', 'gg'])
assert.deepEqual(merged.payload.shows.steinsgate, payload.shows.steinsgate)
assert.ok(!merged.payload.groups.includes('OldOnly') && !merged.payload.groups.includes('anon'))
assert.ok(merged.payload.groups.includes('gg'))
for (const groups of Object.values(merged.payload.shows)) for (const g of groups) assert.ok(merged.payload.groups.includes(g), g)

// 4. The wrapper module states the counts, the rule and the regenerate command.
const src = moduleSource(payload, { fromYear: 2010, toYear: 2026, pages: 2, live: 0, wayback: 2 })
assert.match(src, new RegExp(`${payload.groups.length} groups and ${Object.keys(payload.shows).length} shows across 2 season pages`))
assert.match(src, /node --import \.\/scripts\/shiru-node-hooks\.mjs --experimental-default-type=module scripts\/scrape-fansubdb\.mjs/)
assert.match(src, /unless every group for the show is struck/)
assert.match(src, /import data from '\.\/fansubGroups\.json' with \{ type: 'json' \}/)

// 5. A capture the Wayback Machine replays still compressed is decoded (Summer 2021 arrived as raw zstd).
const html = '<tr><td>x</td></tr>'
assert.equal(decodeBody(Buffer.from(html)), html)
assert.equal(decodeBody(zlib.gzipSync(html)), html)
if (typeof zlib.zstdCompressSync === 'function') assert.equal(decodeBody(zlib.zstdCompressSync(html)), html)

console.log('scrape-fansubdb selftest: ok')
