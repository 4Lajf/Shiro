import assert from 'node:assert/strict'
import { isShortRomajiSynonym, splitSynonyms } from './shortRomajiSynonyms.js'

// Accepts short romaji nicknames and contractions.
const shouldAccept = [
  'Daiseijo',
  'KonoSuba',
  'TenSura',
  'DanMachi',
  'Oregairu',
  'Hamefura',
  'Bofuri',
  'Roshidere',
  'Makeine',
  'Kagejitsu',
  'BokuYaba',
  'AoButa',
  'KanoKari',
  'KanoKano',
  'HigeHiro',
  'WataOshi',
  'SukaSuka',
  'Anohana',
  'Kisekoi',
  'Gotoubun',
  '5-toubun',
  'BokuBen',
  'YouZitsu',
  'You-Zitsu',
  'Tsukimichi',
  'Honzuki',
  'Kusuriya',
  'Shoushimin',
  'Nokotan',
  'Shikanoko',
  'Dandadan',
  'Nigoriri',
  'SasaPii',
  'KimiTodo',
  'Osamake',
  'Oresuki',
  'HoriMiya',
  'TadaKoi',
  'Bocchi',
  'Kaguya-sama',
  'Takagi-san',
  'Komi-san',
  'Alya-san',
  'Kyuuketsuki-chan',
  'Iruma-kun',
  'Oshi no Ko',
  'Mato Seihei',
  'Chiyu Mahou',
  'Maou Gakuin',
  'Gimai Seikatsu',
  'Isekai Ojisan',
  'Youjo Senki',
  'Re:Zero',
  'KimiUso',
  'Sempai',
  'Ren\'ai',
  'Kōsoku',
  'Toradora!'
]

for (const sample of shouldAccept) {
  assert.equal(isShortRomajiSynonym(sample), true, `expected short romaji: ${sample}`)
}

// Rejects non-Latin scripts, English titles, acronyms, release tags, and long titles.
const shouldReject = [
  '大聖女',
  'リゼロ',
  '転スラ',
  'Поднятие уровня',
  '나 혼자만 레벨업',
  'Tensei shita Daiseijo wa, Seijo de Aru Koto wo Hitakakusu',
  'Tensei shita Daiseijo',
  'The Great Saint',
  'Great Saint',
  'Attack on Titan',
  'Demon Slayer',
  'Solo Leveling',
  'Jobless Reincarnation',
  'Pseudo Harem',
  'My Dress-Up Darling',
  'Blue Box',
  'Blue Lock',
  'Death Note',
  'Food Wars!',
  'Chainsaw Man',
  'La Grande Sainte',
  'Die große Heilige',
  'SAO',
  'JJK',
  'MHA',
  'BNHA',
  'COTE',
  'FMAB',
  'AoT',
  'HxH',
  'OVA',
  'ONA',
  'Season 2',
  'Movie',
  'Hero',
  'Demon',
  'Game',
  'Zero',
  'Fate',
  'Time',
  'Gate',
  '86',
  'No',
  ''
]

for (const sample of shouldReject) {
  assert.equal(isShortRomajiSynonym(sample), false, `expected rejected: ${sample}`)
}

// Splits Daiseijo cleanly without duplicating it in "other".
{
  const media = {
    title: {
      romaji: 'Tensei shita Daiseijo wa, Seijo de Aru Koto wo Hitakakusu',
      english: 'A Tale of a Thousand Years',
      native: '転生した大聖女は、聖女であることをひた隠す'
    },
    synonyms: ['大聖女', 'Daiseijo', 'daiseijo', 'A Tale of a Thousand Years']
  }
  assert.deepEqual(splitSynonyms(media), {
    shortRomaji: ['Daiseijo'],
    other: ['大聖女']
  })
}

// Deduplicates spacing/hyphen variants like "YouZitsu" and "You-Zitsu" and drops main titles.
{
  const media = {
    title: {
      romaji: 'Youkoso Jitsuryoku Shijou Shugi no Kyoushitsu e',
      english: 'Classroom of the Elite',
      native: 'ようこそ実力至上主義の教室へ'
    },
    synonyms: ['COTE', 'YouZitsu', 'You-Zitsu', 'Classroom of the Elite', 'よう実']
  }
  assert.deepEqual(splitSynonyms(media), {
    shortRomaji: ['YouZitsu'],
    other: ['COTE', 'よう実']
  })
}

// Rejects an English-title word that does not appear in the romaji title.
{
  const media = {
    title: {
      romaji: 'Yuusha ga Kaeru',
      english: 'Aria of Dawn'
    },
    synonyms: ['Aria']
  }
  assert.deepEqual(splitSynonyms(media), {
    shortRomaji: [],
    other: ['Aria']
  })
}

// Caps promoted short synonyms at 3 and moves extras to `other` with no loss or duplication.
{
  const media = {
    title: { romaji: 'Long Title' },
    synonyms: ['Daiseijo', 'KonoSuba', 'TenSura', 'DanMachi']
  }
  assert.deepEqual(splitSynonyms(media), {
    shortRomaji: ['Daiseijo', 'KonoSuba', 'TenSura'],
    other: ['DanMachi']
  })
}

console.log('shortRomajiSynonyms selftest: ok')
