// p7-7-15: a row of the episode column keeps one promise for its answers while the column grows, so it is not redrawn.
// run: node --experimental-default-type=module common/modules/anime/episodeRowAnswers.selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRowAnswers } from './episodeRowAnswers.js'
import { shownEpisodes, outByNext, pageOfNext } from '../../modals/details/components/shownEpisodes.js'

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
  assert.match(svelte, /\{#await rowAnswers\(currentEpisodes\[index\], prevEp\)\}/)
  assert.doesNotMatch(svelte, /\{#await Promise\.all\(\[title, filler/)
}

// 5. Which rows are shown: what is out and the next one, never pages to come; a show nobody gives dates for keeps its rows, none of
// them said to be out.
{
  const now = Date.UTC(2027, 0, 1)
  const day = (n) => new Date(now + n * 86_400_000)
  const list = (count, dateOf = () => null) => Array.from({ length: count }, (_, i) => ({ episode: i + 1, airdate: dateOf(i + 1) }))
  const look = (media, episodes, progress = 0) => {
    const { rows, stateOf } = shownEpisodes(media, episodes, { progress, now })
    return [rows.length, rows.map((row) => stateOf(row)[0]).join('')]
  }
  const airing = { status: 'RELEASING' }
  const next = (episode, at) => ({ ...airing, nextAiringEpisode: { episode, airingAt: day(at) / 1000 } })
  assert.deepEqual(look(airing, list(12, (n) => day((n - 3.5) * 7))), [4, 'oooa'], 'three out, the next one, no pages to come')
  assert.deepEqual(look(airing, list(5)), [5, 'ouuuu'], 'no dates at all')
  assert.deepEqual(look({ status: 'HIATUS' }, list(5), 3), [5, 'ooouu'], 'watched ones are out')
  assert.deepEqual(look(next(4, 2), list(12)), [4, 'oooa'])
  assert.deepEqual(look(next(4, -1), list(12)), [5, 'ooooa'], 'the stored next one has aired since')
  assert.deepEqual(look(airing, list(6, (n) => (n === 4 ? day(-1) : null))), [5, 'oooou'], 'rows before one that is out are out')
  assert.deepEqual(look({ status: 'NOT_YET_RELEASED' }, list(12)), [1, 'a'])
  assert.deepEqual(look({ status: 'NOT_YET_RELEASED' }, list(12, (n) => day(n * 7))), [1, 'a'])
  assert.deepEqual(look({ status: 'FINISHED' }, list(3)), [3, 'ooo'])
  const drop = day(5)
  assert.deepEqual(look(airing, list(6, (n) => (n < 3 ? day(-n) : n < 6 ? drop : day(9)))), [5, 'ooaaa'], 'out together, shown together')
  assert.equal(outByNext(airing, now), null)
}

// 6. The column opens on the page of the next episode, also where the list counts an episode 0 as its first.
{
  const column = (first, count, zeroEpisode) => Array.from({ length: count }, (_, i) => ({ episode: first + i, zeroEpisode }))
  const opens = (rows) => [0, 11, 12, 24, 25].map((progress) => pageOfNext(rows, progress, 12))
  assert.deepEqual(opens(column(1, 25, null)), [0, 0, 1, 2, 0])
  assert.deepEqual(opens(column(0, 25, [{}])), [0, 0, 1, 2, 0], 'after 11 counted comes episode 11, the last of the first page')
  assert.equal(pageOfNext(column(1, 25, null).reverse(), 1, 12), 1, 'newest first')
}

console.log('episodeRowAnswers selftest: ok')
