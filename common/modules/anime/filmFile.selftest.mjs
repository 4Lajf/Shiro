/**
 * Which file of a release is the film (filmFile.js), on names as releases have them: one row a case. Three reviews in a row found a film
 * taken for another one here, so every case they found stays in this table.
 */
import assert from 'node:assert/strict'
import { filmFiles, filmMark } from './filmFile.js'
import { wantedEpisodeFileIndexes } from './episodeFromName.js'

/** @param {string} romaji @param {string} [english] @param {...string} synonyms */
const film = (romaji, english, ...synonyms) => filmMark({ format: 'MOVIE', episodes: 1, title: { userPreferred: romaji, romaji, english }, synonyms }).filmTitles
const two = (n) => String(n).padStart(2, '0')
/** @param {number} count @param {(n: string) => string} name */
const row = (count, name, size = 14, write = two) => Array.from({ length: count }, (_, i) => [name(write(i + 1)), size])

const CONAN_1 = film('Meitantei Conan: Tokei Jikake no Matenrou', 'Case Closed: The Time Bombed Skyscraper', 'Detective Conan Movie 1')
const CONAN_5 = film('Meitantei Conan: Tengoku e no Countdown', 'Case Closed Movie 5: Countdown to Heaven', 'Detective Conan Movie 05: Countdown to Heaven')
const NARUTO_1 = film('NARUTO: Dai Katsugeki!', 'Naruto the Movie: Ninja Clash in the Land of Snow', 'Naruto Movie 1')
const ONE_PIECE = film('ONE PIECE', 'ONE PIECE: The Movie', 'One Piece Movie 1')
const RED = film('ONE PIECE FILM: RED', 'ONE PIECE FILM RED')
const TRAIN = film('Kimetsu no Yaiba: Mugen Ressha-hen', 'Demon Slayer -Kimetsu no Yaiba- The Movie: Mugen Train', '劇場版「鬼滅の刃」無限列車編')
const JJK_0 = film('Jujutsu Kaisen 0', 'JUJUTSU KAISEN 0', 'Jujutsu Kaisen Movie')
const ABYSS_3 = film('Made in Abyss Movie 3: Fukaki Tamashii no Reimei', 'Made in Abyss: Dawn of the Deep Soul')
const END = film('Shin Seiki Evangelion Movie: THE END OF EVANGELION', 'Neon Genesis Evangelion: The End of Evangelion', 'EoE')
const EVA = [
  film('Evangelion Shin Movie: Jo', 'Evangelion: 1.0 You Are (Not) Alone', 'Evangelion: 1.11'),
  film('Evangelion Shin Movie: Ha', 'Evangelion: 2.0 You Can (Not) Advance', 'Evangelion: 2.22'),
  film('Evangelion Shin Movie: Kyuu', 'Evangelion: 3.0 You Can (Not) Redo', 'Evangelion: 3.33'),
  film('Shin Evangelion Movie:||', 'Evangelion: 3.0+1.0 Thrice Upon a Time')
]
const HF_2 = film("Fate/stay night: Heaven's Feel II. lost butterfly", "Fate/stay night [Heaven's Feel] II. lost butterfly")
const KARA_5 = film('Kara no Kyoukai 5: Mujun Rasen', 'the Garden of sinners Chapter 5: Paradox Paradigm')
const YOUR_NAME = film('Kimi no Na wa.', 'Your Name.', '君の名は。')
const SHELL = film('Ghost in the Shell: Koukaku Kidoutai', 'Ghost in the Shell')

const conanFilms = row(25, (n) => `Detective Conan Movie ${n} [1080p].mkv`, 40)
const jjk = row(24, (n) => `[G] Jujutsu Kaisen - ${n} (1080p).mkv`)
const abyss = row(13, (n) => `Made in Abyss/Season 01/Made in Abyss - S01E${n}.mkv`)
const evaDots = [['Evangelion.1.11.You.Are.Not.Alone.2007.1080p.mkv', 90], ['Evangelion.2.22.You.Can.Not.Advance.2009.1080p.mkv', 100], ['Evangelion.3.33.You.Can.Not.Redo.2012.1080p.mkv', 90], ['Evangelion.3.0+1.01.Thrice.Upon.a.Time.2021.1080p.mkv', 150]]
const evaShort = [['Evangelion 1.11.mkv', 90], ['Evangelion 2.22.mkv', 100], ['Evangelion 3.33.mkv', 90], ['Evangelion 3.0+1.0.mkv', 150]]
const onePiece = [['One Piece Film Z.mkv', 40], ['One Piece Film Gold.mkv', 50], ['One Piece Film Red.mkv', 60], ['One Piece Stampede.mkv', 150]]
const evaSeries = row(26, (n) => `Neon Genesis Evangelion - ${n}.mkv`)
const fate = [["Fate stay night Heaven's Feel I. presage flower.mkv", 90], ["Fate stay night Heaven's Feel II. lost butterfly.mkv", 100], ["Fate stay night Heaven's Feel III. spring song.mkv", 110]]

/** @type {Array<[string, string[], any[][], string | null]>} what it is about, the film's titles, the files with their sizes, the file that is the film */
const CASES = [
  ['one film with its extras', YOUR_NAME, [['Your.Name.2016.MULTi.1080p.BluRay.x264-GRP.mkv', 90], ['Your.Name.2016.Interview.Shinkai.mkv', 5], ['Trailers/Your Name.mkv', 1]], 'Your.Name.2016.MULTi.1080p.BluRay.x264-GRP.mkv'],
  ['a making-of that names it', YOUR_NAME, [['Your Name (2016) [1080p].mkv', 90], ['Making of Your Name.mkv', 20]], 'Your Name (2016) [1080p].mkv'],
  ['an extra with its number', YOUR_NAME, [['[G] Kimi no Na wa. [BD 1080p].mkv', 90], ['[G] Kimi no Na wa. - Interview 1.mkv', 10]], '[G] Kimi no Na wa. [BD 1080p].mkv'],
  ['a name in Japanese', YOUR_NAME, [['P/君の名は。.mkv', 90], ['P/天気の子.mkv', 200]], 'P/君の名は。.mkv'],
  ['a bigger film beside it', YOUR_NAME, [['Your Name.mkv', 80], ['Weathering With You.mkv', 200]], 'Your Name.mkv'],
  ['another language, beside extras only', YOUR_NAME, [['Il tuo nome.mkv', 90], ['Extras/Intervista.mkv', 10]], 'Il tuo nome.mkv'],
  ['another language, an interview in it', TRAIN, [['Demon.Slayer.Il.Treno.Mugen.2020.ITA.JPN.1080p.mkv', 90], ['Demon.Slayer.Il.Treno.Mugen.Intervista.mkv', 5]], 'Demon.Slayer.Il.Treno.Mugen.2020.ITA.JPN.1080p.mkv'],
  ['another language, beside another film', YOUR_NAME, [['Il tuo nome.mkv', 90], ['La forma della voce.mkv', 40]], null],
  ['two versions', TRAIN, [['[G] Kimetsu no Yaiba Mugen Ressha-hen [1080p].mkv', 90], ['[G] Kimetsu no Yaiba Mugen Ressha-hen [720p].mkv', 30]], null],
  ['two discs', film('Koe no Katachi', 'A Silent Voice'), [['A Silent Voice CD1.mkv', 7], ['A Silent Voice CD2.mkv', 7]], null],
  ['two halves', film('Koe no Katachi', 'A Silent Voice'), [['[G] Koe no Katachi - Part 1.mkv', 40], ['[G] Koe no Katachi - Part 2.mkv', 40]], null],

  ['"Movie 1" is not Movie 10', NARUTO_1, row(10, (n) => `Naruto Movie ${n}.mkv`, 30), 'Naruto Movie 01.mkv'],
  ['nor is it where the pack begins later', NARUTO_1, row(3, (n) => `Naruto Movie ${n}.mkv`, 30, (n) => String(n + 9)), null],
  ['"Movie 2" is not Movie 20', film('Pokemon: Lugia Bakutan', 'Pokemon: The Movie 2000', 'Pokemon Movie 2'), row(20, (n) => `Pokemon Movie ${n}.mkv`, 30), 'Pokemon Movie 02.mkv'],
  ['the first of 25', CONAN_1, conanFilms, 'Detective Conan Movie 01 [1080p].mkv'],
  ['the first, without leading zeros', CONAN_1, row(25, (n) => `Detective Conan Movie ${n}.mkv`, 40, String), 'Detective Conan Movie 1.mkv'],
  ['the fifth of 25', CONAN_5, conanFilms, 'Detective Conan Movie 05 [1080p].mkv'],
  ['the fifth by its own title, beside a bigger one', CONAN_5, [['Detective Conan Movie 05 - Countdown to Heaven.mkv', 40], ['Detective Conan Movie 27 - Million Dollar Pentagram 2160p.mkv', 120]], 'Detective Conan Movie 05 - Countdown to Heaven.mkv'],
  ['the fifth from a pack without it', CONAN_5, [['Detective Conan Movie 01.mkv', 40], ['Detective Conan Movie 06.mkv', 43]], null],
  ['the fifth, and the sixth with an interview', CONAN_5, [['Detective Conan Movie 06.mkv', 43], ['Interview.mkv', 2]], null],

  ['One Piece Film Red', RED, onePiece, 'One Piece Film Red.mkv'],
  ['One Piece Film Z', film('ONE PIECE FILM: Z', 'ONE PIECE FILM Z'), onePiece, 'One Piece Film Z.mkv'],
  ['One Piece Film Z from a pack without it', film('ONE PIECE FILM: Z', 'ONE PIECE FILM Z'), onePiece.slice(1), null],
  ['a film called as its series, among the later films', ONE_PIECE, onePiece, null],
  ['and among two films of other names', ONE_PIECE, [['One Piece Film Z.mkv', 40], ['One Piece Stampede.mkv', 150]], null],
  ['and among the series', ONE_PIECE, row(8, (n) => `One Piece - 0${n}.mkv`), null],
  ['and with its number', ONE_PIECE, [['One Piece Movie 1.mkv', 20], ['One Piece Movie 2.mkv', 20], ['One Piece Film Z.mkv', 50]], 'One Piece Movie 1.mkv'],

  ['Jujutsu Kaisen 0 from the series alone', JJK_0, jjk, null],
  ['Jujutsu Kaisen 0 in the series', JJK_0, [...jjk, ['Jujutsu Kaisen 0 [1080p].mkv', 90]], 'Jujutsu Kaisen 0 [1080p].mkv'],
  ['Jujutsu Kaisen 0 as a scene release', JJK_0, [...jjk, ['Jujutsu.Kaisen.0.2021.1080p.BluRay.x264.mkv', 90]], 'Jujutsu.Kaisen.0.2021.1080p.BluRay.x264.mkv'],
  ['The End of Evangelion from the series alone', END, evaSeries, null],
  ['The End of Evangelion in the series', END, [...evaSeries, ['Neon Genesis Evangelion - Death and Rebirth.mkv', 50], ['Neon Genesis Evangelion - The End of Evangelion.mkv', 60]], 'Neon Genesis Evangelion - The End of Evangelion.mkv'],
  ['Mugen Train said shorter', TRAIN, [...row(26, (n) => `Demon Slayer - ${n}.mkv`), ['Demon.Slayer.Mugen.Train.2020.1080p.mkv', 90]], 'Demon.Slayer.Mugen.Train.2020.1080p.mkv'],
  ['Mugen Train in Japanese', TRAIN, [['劇場版「鬼滅の刃」無限列車編 1080p.mkv', 90], ['特典映像.mkv', 20]], '劇場版「鬼滅の刃」無限列車編 1080p.mkv'],
  ['Mugen Train, and the series made of it', TRAIN, row(7, (n) => `Demon Slayer - Mugen Train Arc - S02E${n}.mkv`), null],
  ['the same, without a season', TRAIN, row(7, (n) => `[G] Kimetsu no Yaiba - Mugen Ressha-hen - ${n}.mkv`), null],

  ['Made in Abyss 3 in a folder of specials', ABYSS_3, [...abyss, ['Made in Abyss/Specials/Made in Abyss Movie 3 - Dawn of the Deep Soul.mkv', 90]], 'Made in Abyss/Specials/Made in Abyss Movie 3 - Dawn of the Deep Soul.mkv'],
  ['Made in Abyss 3 as a special of season 0', ABYSS_3, [...abyss, ['Made in Abyss - S00E03 - Dawn of the Deep Soul.mkv', 90]], 'Made in Abyss - S00E03 - Dawn of the Deep Soul.mkv'],
  ['Made in Abyss 3 by its number', ABYSS_3, [1, 2, 3].map((n) => [`Made in Abyss Movie ${n}.mkv`, 50]), 'Made in Abyss Movie 3.mkv'],
  ['Made in Abyss 3 from the series alone', ABYSS_3, row(13, (n) => `Made in Abyss - ${n}.mkv`), null],
  ...EVA.map((titles, at) => /** @type {any} */ ([`Evangelion ${at + 1} of 4`, titles, evaDots, evaDots[at][0]])),
  ...EVA.map((titles, at) => /** @type {any} */ ([`Evangelion ${at + 1} of 4, by number`, titles, evaShort, evaShort[at][0]])),
  ["Heaven's Feel II", HF_2, fate, fate[1][0]],
  ['Kara no Kyoukai 5 in a row without a word of a film', KARA_5, row(7, (n) => `Kara no Kyoukai - ${n}.mkv`, 40), 'Kara no Kyoukai - 05.mkv'],
  ['Kara no Kyoukai 5 with its own title', KARA_5, [['Kara no Kyoukai 1 - Fukan Fuukei.mkv', 30], ['Kara no Kyoukai 2 - Satsujin Kousatsu.mkv', 30], ['Kara no Kyoukai 5 - Mujun Rasen.mkv', 70]], 'Kara no Kyoukai 5 - Mujun Rasen.mkv'],
  ['Ghost in the Shell beside its sequel', SHELL, [['Ghost in the Shell (1995).mkv', 90], ['Ghost in the Shell 2 Innocence (2004).mkv', 100]], 'Ghost in the Shell (1995).mkv'],
  ['Ghost in the Shell from the sequel and the series', SHELL, [['Ghost in the Shell 2 Innocence (2004).mkv', 100], ['Ghost in the Shell SAC - 01.mkv', 10]], null],
  ['the first of a row called as the row is', film('Film'), [['Film - 01.mkv', 10], ['Film - 02.mkv', 90]], 'Film - 01.mkv'],
  ['a film called as its series, beside two episodes', film('Show', 'Show the Movie'), [['Show - 01.mkv', 30], ['Show - 02.mkv', 30], ['Show The Movie.mkv', 90]], 'Show The Movie.mkv'],
  ['a small file that only holds the title', film('Sen to Chihiro', 'Spirited Away'), [['El viaje de Chihiro.mkv', 90], ['Art Gallery - Spirited Away.mkv', 5]], null],
  ['a film with a number in its title', film('Byousoku 5 Centimeter', '5 Centimeters per Second'), [['5 Centimeters Per Second (2007).mkv', 40], ['Kotonoha no Niwa (2013).mkv', 40]], '5 Centimeters Per Second (2007).mkv']
]

const wrong = CASES.flatMap(([about, titles, files, expected]) => {
  const list = files.map(([path, size]) => ({ path, length: size * 1e8 }))
  const numbered = wantedEpisodeFileIndexes(list.map(({ path }) => path), [1])
  // The order of a release's files says nothing.
  return [list, [...list].reverse()].flatMap((inOrder) => {
    const found = filmFiles(inOrder, inOrder === list ? numbered : numbered.map((index) => list.length - 1 - index), titles).map((index) => inOrder[index].path)
    return JSON.stringify(found) === JSON.stringify(expected ? [expected] : []) ? [] : [`${about}: ${found.join(', ') || 'none'} (should be ${expected || 'none'})`]
  })
})
assert.deepEqual(wrong, [])
console.log(`filmFile: ${CASES.length} releases, each with its film or none`)
