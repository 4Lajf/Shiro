/**
 * Selftest for Continue Watching fullscreen filter helpers (`filterCatchUp.js`).
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module common/modules/seasonal/grab/filterCatchUp.selftest.mjs
 */
import assert from 'node:assert/strict'
import { filterCatchUpCards, catchUpFilterOptions } from './filterCatchUp.js'

const cards = [
  {
    media: { id: 1, title: { userPreferred: 'The Fable', english: 'The Fable' }, format: 'TV', genres: ['Action', 'Comedy'], seasonYear: 2024 },
    nextEpisode: 1, behind: 25
  },
  {
    media: { id: 2, title: { userPreferred: 'Dark Gathering' }, synonyms: ['DG'], format: 'TV', genres: ['Horror', 'Supernatural'], seasonYear: 2023 },
    nextEpisode: 2, behind: 12
  },
  {
    media: { id: 3, title: { userPreferred: 'Summer Pockets' }, format: 'MOVIE', genres: ['Drama', 'Romance'], seasonYear: 2025 },
    nextEpisode: 4, behind: 6
  }
]
const ctx = {
  diskMap: { '1:1': true },
  grabQueue: [{ anilistId: 2, episode: 2, status: 'downloading' }]
}

assert.deepEqual(catchUpFilterOptions(cards), {
  formats: ['MOVIE', 'TV'],
  genres: ['Action', 'Comedy', 'Drama', 'Horror', 'Romance', 'Supernatural'],
  years: [2025, 2024, 2023]
})

assert.deepEqual(filterCatchUpCards(cards, {}, ctx).map((c) => c.media.id), [1, 2, 3])
assert.deepEqual(filterCatchUpCards(cards, { query: 'fable' }, ctx).map((c) => c.media.id), [1])
assert.deepEqual(filterCatchUpCards(cards, { query: 'dg' }, ctx).map((c) => c.media.id), [2])
assert.deepEqual(filterCatchUpCards(cards, { availability: 'ready' }, ctx).map((c) => c.media.id), [1])
assert.deepEqual(filterCatchUpCards(cards, { availability: 'downloading' }, ctx).map((c) => c.media.id), [2])
assert.deepEqual(filterCatchUpCards(cards, { availability: 'missing' }, ctx).map((c) => c.media.id), [2, 3])
assert.deepEqual(filterCatchUpCards(cards, { format: 'MOVIE' }, ctx).map((c) => c.media.id), [3])
assert.deepEqual(filterCatchUpCards(cards, { genre: 'Horror' }, ctx).map((c) => c.media.id), [2])
assert.deepEqual(filterCatchUpCards(cards, { year: 2024 }, ctx).map((c) => c.media.id), [1])

console.log('filterCatchUp selftest: ok')
