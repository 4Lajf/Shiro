// p7-7-15: a row of the episode column keeps one promise for its answers while the column grows, so it is not redrawn.
// run: node --experimental-default-type=module common/modules/anime/episodeRowAnswers.selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRowAnswers } from './episodeRowAnswers.js'

const dub = (n) => Promise.resolve(n % 2 ? { airdate: null, text: `d${n}` } : undefined)
const rows = Array.from({ length: 1181 }, (_, i) => ({ episode: i + 1, title: i % 3 ? `t${i + 1}` : Promise.resolve(`late ${i + 1}`), filler: Promise.resolve(i === 5 ? { filler: true } : null), dubAiring: dub(i + 1) }))

// 1. The answers: the row's title, mark and dub, then its neighbour's dub.
{
  const rowAnswers = createRowAnswers()
  assert.deepEqual(await rowAnswers(rows[0], undefined), ['late 1', null, { airdate: null, text: 'd1' }, undefined])
  assert.deepEqual(await rowAnswers(rows[5], rows[4]), ['t6', { filler: true }, undefined, { airdate: null, text: 'd5' }])
}

// 2. Same row, same neighbour: the same promise (the row's {#await} keeps its drawn card). A new neighbour dub: a new promise.
{
  const rowAnswers = createRowAnswers()
  const first = rowAnswers(rows[10], rows[9])
  assert.equal(rowAnswers(rows[10], rows[9]), first)
  assert.equal(rowAnswers(rows[10], { dubAiring: rows[9].dubAiring }), first, 'only the neighbour\'s dub date counts')
  assert.notEqual(rowAnswers(rows[10], rows[11]), first, 'reverse order compares with the next row: new answers')
  const lastOfBatch = rowAnswers(rows[14], undefined)
  assert.notEqual(rowAnswers(rows[14], rows[15]), lastOfBatch, 'the row after it came: new answers')
  assert.notEqual(createRowAnswers()(rows[10], rows[9]), first, 'each column keeps its own')
}

// 3. The column growing 15 rows at a time to all 1181 (One Piece), as the template asks each render: new promises only for new rows.
for (const ascending of [true, false]) {
  const rowAnswers = createRowAnswers()
  const order = ascending ? rows : [...rows].reverse()
  const made = new Set()
  let asked = 0
  for (let shown = 15; ; shown = Math.min(shown + 15, order.length)) {
    const current = order.slice(0, shown)
    current.forEach((_, index) => { asked++; made.add(rowAnswers(current[index], current[ascending ? index - 1 : index + 1])) })
    if (shown === order.length) break
  }
  assert.equal(asked > 40_000, true, `the column asked ${asked} times while it grew`)
  // ascending: one per row; reverse: also one more per batch's last row, once the row after it is shown
  const most = order.length + (ascending ? 0 : Math.ceil(order.length / 15))
  assert.equal(made.size <= most, true, `${made.size} promises made for ${order.length} rows (at most ${most})`)
}

// 4. The column uses it: no row's {#await} builds a fresh Promise.all on every render.
{
  const svelte = readFileSync(new URL('../../modals/details/components/EpisodeList.svelte', import.meta.url), 'utf8')
  assert.match(svelte, /\{#await rowAnswers\(currentEpisodes\[index\], currentEpisodes\[episodeOrder \? index - 1 : index \+ 1\]\)\}/)
  assert.doesNotMatch(svelte, /\{#await Promise\.all\(\[title, filler/)
}

console.log('episodeRowAnswers selftest: ok')
