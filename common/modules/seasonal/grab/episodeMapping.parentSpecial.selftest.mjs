// node common/modules/seasonal/grab/episodeMapping.parentSpecial.selftest.mjs
// Shapes from the MAL top-10k benchmark's hand-judged mappings (parent-special-v1, 2026-10-29).
import assert from 'node:assert/strict'
import { parentSpecialEpisodeTitles, parentSpecialIdentity } from './episodeMapping.js'

const date = (s) => { const [year, month, day] = s.split('-').map(Number); return { year, month, day } }
const parentEdge = (id, romaji, extra = {}) => ({ relationType: 'PARENT', node: { id, type: 'ANIME', format: 'TV', title: { romaji, english: romaji }, ...extra } })
const media = ({ id = 1, format = 'SPECIAL', romaji, english = null, synonyms = [], start, duration, episodes = 1, parent }) => ({
  id, format, title: { romaji, english }, synonyms, startDate: date(start), duration, episodes, relations: { edges: [parent] }
})
const parentRecord = (anilistId, aid, episodes, titles = {}) => ({ mappings: { anilist_id: anilistId, anidb_id: aid }, titles, episodes })
const row = (title, { airdate = '', airDate, length, season, episode, eid = 100, ja } = {}) => ({
  title: { en: title, ...(ja ? { ja } : {}) }, airdate, ...(airDate ? { airDate } : {}), length, anidbEid: eid,
  ...(season != null ? { seasonNumber: season, episodeNumber: episode } : {})
})

// A two-episode entry named for both its specials: its premiere singles out the first among those its names name, and the parent holds
// a run of two from there (`Angel Beats! Tokubetsu-hen`: S2 `Stairway to Heaven`, S3 `Hell's Kitchen`; S1 is a 3-minute epilogue).
const angelParent = parentEdge(6547, 'Angel Beats!')
const angelRecord = parentRecord(6547, 6564, {
  1: row('Departure to the Afterlife', { airdate: '2010-04-03', length: 25 }),
  13: row('Graduation Day Arrives', { airdate: '2010-06-26', length: 25 }),
  S1: row('Another Epilogue', { airdate: '2010-12-22', length: 3, eid: 126387 }),
  S2: row('Stairway to Heaven', { airdate: '2010-12-04', airDate: '2010-12-22', length: 25, season: 0, episode: 1, eid: 126311 }),
  S3: row('Hell`s Kitchen', { airdate: '2015-06-24', length: 30, season: 0, episode: 3, eid: 164820 }),
  S5: row('Weekly Toro Station 29: Angel Beats! Joint', { airdate: '2010-05-21', length: 25, season: 1, episode: 8 })
})
const tokubetsu = media({ romaji: 'Angel Beats! Tokubetsu-hen', english: 'Angel Beats! Specials', synonyms: ['Angel Beats!: Stairway to Heaven', "Angel Beats!: Hell's Kitchen"],
  start: '2010-12-22', duration: 28, episodes: 2, parent: angelParent })
const identity = parentSpecialIdentity(tokubetsu, null, angelRecord)
assert.equal(identity?.key, 'S2')
assert.equal(identity.aid, 6564)
assert.equal(identity.eid, 126311)
assert.equal(identity.tvdbSpecial, 1)
assert.deepEqual(identity.evidence, ['title', 'date', 'length'])

// One episode named by the special's own title, its air date AniDB's: `Another Epilogue` (3 minutes).
const epilogue = media({ romaji: 'Angel Beats!: Another Epilogue', start: '2010-12-22', duration: 3, parent: angelParent })
assert.equal(parentSpecialIdentity(epilogue, null, angelRecord)?.key, 'S1')
// The special's titles are the entry's own episode titles, the parent's other keys another key's; only for its first episode.
const titles = parentSpecialEpisodeTitles(epilogue, null, angelRecord, 1)
assert.deepEqual(titles.own, ['anotherepilogue'])
assert.ok(titles.other.includes('stairwaytoheaven') && titles.other.includes('weeklytorostation29angelbeatsjoint'))
assert.ok(!('extras' in titles) && !('through' in titles), 'the parent keys number none of the entry\'s own')
assert.equal(parentSpecialEpisodeTitles(epilogue, null, angelRecord, 2), null)
// The parent's regular episodes count within the broadcast half-year around the special only (key 13 six months before it, key 1
// eight and a half).
assert.ok(titles.other.includes('graduationdayarrives') && !titles.other.includes('departuretotheafterlife'))

// A TVDB number on a row TVDB merged onto a regular episode (season 1) is no special number.
const toro = media({ romaji: 'Angel Beats! Shuukan Toro Station', synonyms: ['Weekly Toro Station 29: Angel Beats! Joint'], start: '2010-05-21', duration: 25, parent: angelParent })
assert.equal(parentSpecialIdentity(toro, null, angelRecord)?.tvdbSpecial, null)

// An entry ani.zip maps to an AniDB work of its own is that work.
assert.equal(parentSpecialIdentity(epilogue, { mappings: { anidb_id: 999 } }, angelRecord), null)
// A parent record of another AniList id is no parent's.
assert.equal(parentSpecialIdentity(epilogue, null, { ...angelRecord, mappings: { anilist_id: 1, anidb_id: 6564 } }), null)

// Two specials aired on the premiere and neither named: no pick (`Urusei Yatsura: Haru da, Tobidase!`).
const uyParent = parentEdge(1293, 'Urusei Yatsura')
const uyRecord = parentRecord(1293, 1, {
  S1: row('Urusei Yatsura All-Star All-Out Attack', { airdate: '1982-04-02', length: 25 }),
  S2: row('The School Excursion! Run, Kunoichi!', { airdate: '1982-04-02', length: 20 })
})
assert.equal(parentSpecialIdentity(media({ romaji: 'Urusei Yatsura: Haru da, Tobidase!', start: '1982-04-02', duration: 23, parent: uyParent }), null, uyRecord), null)

// The same words in another order name the special, ahead of another dated that day (`... Venice Film Festival Footage`).
const ffParent = parentEdge(317, 'Final Fantasy VII: Advent Children')
const ffRecord = parentRecord(317, 1208, {
  S2: row('Reminiscence of Final Fantasy VII', { airdate: '2005-09-14', length: 25 }),
  S4: row('Footage at the Venice Film Festival', { length: 25 })
})
assert.equal(parentSpecialIdentity(media({ romaji: 'Final Fantasy VII: Advent Children - Venice Film Festival Footage', start: '2005-09-14', duration: 23, parent: ffParent }),
  null, ffRecord)?.key, 'S4')

// A spelled title outranks the words: the full OVA, not its dated parts (`Arifureta ... Maboroshi no Bouken`: P1, P2, Full; the entry's
// native title spells the full one's, its English the parts' words).
const arParent = parentEdge(112323, 'Arifureta Shokugyou de Sekai Saikyou 2nd season')
const arRecord = parentRecord(112323, 15135, {
  S16: row('The Miraculous Meeting and The Phantasmagorical Adventure P1', { airdate: '2022-09-25', length: 20, ja: '幻の冒険と奇跡の邂逅 P1' }),
  S17: row('The Miraculous Meeting and The Phantasmagorical Adventure P2', { airdate: '2022-09-25', length: 30, ja: '幻の冒険と奇跡の邂逅 P2' }),
  S18: row('The Miraculous Meeting and The Phantasmagorical Adventure Full', { length: 43, ja: '幻の冒険と奇跡の邂逅' })
})
const arifureta = media({ format: 'OVA', romaji: 'Arifureta Shokugyou de Sekai Saikyou: Maboroshi no Bouken to Kiseki no Kaigou',
  english: "Arifureta - From Commonplace to World's Strongest: The Miraculous Meeting and the Phantasmagorical Adventure", start: '2022-09-25', duration: 40, parent: arParent })
arifureta.title.native = 'ありふれた職業で世界最強 幻の冒険と奇跡の邂逅'
assert.equal(parentSpecialIdentity(arifureta, null, arRecord)?.key, 'S18')

// A length AniDB and AniList disagree on is another special's: a 1-minute FLASH entry beside 4-minute picture dramas.
const cgParent = parentEdge(2904, 'Code Geass: Hangyaku no Lelouch R2')
const cgRecord = parentRecord(2904, 5373, Object.fromEntries(Array.from({ length: 9 }, (_, i) =>
  [`S${i + 1}`, row(`Picture Drama ${i + 1}`, { airdate: new Date(Date.UTC(2008, 7 + i, 22)).toISOString().slice(0, 10), length: 4 + (i % 3) })])))
assert.equal(parentSpecialIdentity(media({ romaji: 'Code Geass: Hangyaku no Lelouch R2 FLASH Flash', start: '2008-08-22', duration: 1, episodes: 9, parent: cgParent }), null, cgRecord), null)
assert.equal(parentSpecialIdentity(media({ romaji: 'Code Geass: Hangyaku no Lelouch R2 Picture Drama', start: '2008-08-22', duration: 5, episodes: 9, parent: cgParent }), null, cgRecord)?.key, 'S1')

// A run shorter than AniList's count: its first episode is an earlier special (seven picture dramas, AniList's premiere on the third).
const sakiParent = parentEdge(5671, 'Saki')
const sakiRecord = parentRecord(5671, 6246, Object.fromEntries(Array.from({ length: 7 }, (_, i) =>
  [`S${i + 1}`, row(`Picture Drama ${i + 1}`, { airdate: `2009-${String(7 + i).padStart(2, '0')}-02`, length: 10 })])))
assert.equal(parentSpecialIdentity(media({ romaji: 'Saki Picture Drama', start: '2009-09-02', duration: 8, episodes: 7, parent: sakiParent }), null, sakiRecord), null)

// Several episodes named alike and no special aired on the premiere: no pick (`Shaman King Tokubetsu Soushuuhen`).
assert.equal(parentSpecialIdentity(media({ romaji: 'Saki Picture Drama', start: '2011-01-01', duration: 10, episodes: 2, parent: sakiParent }), null, sakiRecord), null)

console.log('parentSpecial selftest passed')
