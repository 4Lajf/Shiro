import assert from 'node:assert/strict'
import { isHiddenByAdult, shownByAdult } from './adultContent.js'

const plain = { id: 1, isAdult: false, genres: ['Drama'] }
const adult = { id: 2, isAdult: true, genres: ['Ecchi'] }
const hentai = { id: 3, isAdult: true, genres: ['Hentai'] }
const unflagged = { id: 4, isAdult: false, genres: ['Hentai'] }
const onMyAnimeList = { id: 5, rating: 'rx', genres: [{ id: 12, name: 'Hentai' }] }
const listed = { ...adult, id: 6, mediaListEntry: { status: 'CURRENT' } }
const all = [plain, adult, hentai, unflagged, onMyAnimeList, listed]

const ids = (setting) => shownByAdult(all, setting).map(({ id }) => id)
assert.deepEqual(ids('none'), [1], 'off: none at all, the viewer\'s own list included')
assert.deepEqual(ids(undefined), [1], 'a setting that is not there is off')
assert.deepEqual(ids('adult'), [1, 2, 6])
assert.deepEqual(ids('hentai'), [1, 2, 3, 4, 5, 6])
assert.equal(isHiddenByAdult(null, 'none'), false, 'nothing is known of it')
assert.deepEqual(shownByAdult([{ media: plain }, { media: hentai }], 'none', (card) => card.media), [{ media: plain }])
assert.deepEqual(shownByAdult(null, 'none'), [])
console.log('adultContent selftest passed')
