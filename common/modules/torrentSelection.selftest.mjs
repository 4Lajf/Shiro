// Which files a download holds (torrentSelection.js). Owner 2026-11-11: "by default you should only download the episode and
// thats it / But if the release has other files than they should be visible in the downloads tab ... with option to bring them in
// too". Checked on real release file lists (fixtures/realReleaseFiles.json, read from the releases' Nyaa pages) and on small
// made-up ones for the shapes those two do not have.
// Run: node --experimental-default-type=module common/modules/torrentSelection.selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { wantedFiles, deliveredFiles, selectedFiles, wantedProgress, episodeCompanions, sideFileOwners, otherFileRows, sideFileKind, canBeBroughtIn, bringInAnswer, bringInQuestion, NO_QUESTION_EXTENSIONS, droppedAfterRequest } from './torrentSelection.js'

let passed = 0
const ok = (name, fn) => { fn(); passed++; console.log(`  ok ${name}`) }
const real = JSON.parse(readFileSync(new URL('./fixtures/realReleaseFiles.json', import.meta.url), 'utf8')).releases
const filesOf = (key) => real[key].files.map(([path, length]) => ({ path, name: path.split('/').pop(), length }))
const file = (path, length = 100) => ({ path, name: path.split('/').pop(), length })
const sorted = (set) => [...set].sort((a, b) => a - b)
const pathsOf = (files, set) => sorted(set).map((index) => files[index].path)
const under = (files, set, folder) => pathsOf(files, set).filter((path) => path.includes(`/${folder}/`))

ok('real pack, [Kawaiika-Raws] Owarimonogatari (111 files): episode 1 brings its video, its two subtitle files with their fonts, and its commentary track', () => {
  const files = filesOf('kawaiika-owarimonogatari-2015')
  const episode = files.findIndex((f) => /S1E01 .*\.mkv$/.test(f.path) && !f.path.includes('/Bonus/'))
  assert.ok(episode >= 0)
  const { wanted } = wantedFiles(files, { intents: [{ wantedEpisodes: [1] }] })
  assert.deepEqual(sorted(wanted), [episode], 'one video is wanted')
  const held = deliveredFiles(files, wanted)
  const paths = pathsOf(files, held)
  assert.equal(paths.filter((p) => p.endsWith('.mkv')).length, 1, 'one video')
  assert.deepEqual(paths.filter((p) => p.endsWith('.ass')).map((p) => p.split('/').slice(-2).join('/')), [
    'ENG Subs/[Kawaiika-Raws] Owarimonogatari S1E01 [BDRip 1920x1080 HEVC FLAC].eng.[Commie].ass',
    'RUS Subs/[Kawaiika-Raws] Owarimonogatari S1E01 [BDRip 1920x1080 HEVC FLAC].rus.[BRT].ass'
  ], "the episode's own English and Russian subtitles, no other episode's")
  assert.equal(under(files, held, 'ENG Subs/fonts').length, 34, 'every font of the English subtitles')
  assert.equal(under(files, held, 'RUS Subs/fonts').length, 14, 'every font of the Russian subtitles')
  assert.deepEqual(paths.filter((p) => p.endsWith('.mka')).map((p) => p.split('/').pop()), ['[Kawaiika-Raws] Owarimonogatari S1E01 [BDRip 1920x1080 HEVC FLAC].jpn.opus.mka'], "the episode's own commentary track")
  assert.equal(held.size, 1 + 2 + 34 + 14 + 1)
  // Left out: the 12 other episodes, the six creditless openings and endings, the five menu pictures, 24 other subtitle files, 12 other commentary tracks.
  assert.equal(paths.filter((p) => p.includes('/Bonus/') && p.endsWith('.mkv')).length, 0, 'no creditless opening or ending')
  assert.equal(paths.filter((p) => p.endsWith('.png')).length, 0, 'no menu picture')
  assert.equal(files.length - held.size, 59)
})

ok('real pack, [OZR] Owarimonogatari (Extras/ with NCED and NCOP): episode 3 brings one file', () => {
  const files = filesOf('ozr-owarimonogatari')
  const { wanted } = wantedFiles(files, { intents: [{ wantedEpisodes: [3] }] })
  const held = pathsOf(files, deliveredFiles(files, wanted))
  assert.equal(held.length, 1)
  assert.match(held[0], /Owarimonogatari - 03 \(BD 1080p HEVC FLAC\)/)
  assert.ok(!held.some((p) => p.includes('/Extras/')), 'nothing from Extras')
})

ok('a file the viewer brings in comes too; a blocked one never does; leaving it out again takes it back out', () => {
  const files = filesOf('kawaiika-owarimonogatari-2015')
  const { wanted } = wantedFiles(files, { intents: [{ wantedEpisodes: [1] }] })
  const picture = files.findIndex((f) => f.path.endsWith('BD menu/Vol.1.png'))
  const otherSub = files.findIndex((f) => /S1E02 .*\.eng\.\[Commie\]\.ass$/.test(f.path))
  const before = deliveredFiles(files, wanted)
  assert.ok(!before.has(picture) && !before.has(otherSub))
  const after = deliveredFiles(files, wanted, { broughtIn: [picture, otherSub] })
  assert.deepEqual(sorted(after), sorted([...before, picture, otherSub]))
  assert.deepEqual(sorted(selectedFiles(files, wanted, { broughtIn: [picture] })), sorted([...before, picture]), 'the engine selects it')
  assert.deepEqual(sorted(deliveredFiles(files, wanted, { broughtIn: [] })), sorted(before), 'left out again')
  const withProgram = [...files, file(`${files[0].path.split('/')[0]}/Bonus/setup.ex:e`, 5000)]
  const program = withProgram.length - 1
  assert.ok(!deliveredFiles(withProgram, wanted, { broughtIn: [program] }).has(program), 'a file the app never writes cannot be brought in')
})

ok('the download is finished when the episode and what belongs to it are here; a brought-in file counts until it is here too', () => {
  const files = filesOf('ozr-owarimonogatari').map((f) => ({ ...f, done: false, downloaded: 0 }))
  const { wanted } = wantedFiles(files, { intents: [{ wantedEpisodes: [3] }] })
  const episode = sorted(wanted)[0]
  files[episode].done = true
  assert.equal(wantedProgress(files, wanted).done, true)
  assert.equal(wantedProgress(files, wanted).size, files[episode].length, 'the size is the episode, not the pack')
  const extra = files.findIndex((f) => f.path.includes('NCOP1'))
  assert.equal(wantedProgress(files, wanted, { broughtIn: [extra] }).done, false)
  files[extra].done = true
  assert.equal(wantedProgress(files, wanted, { broughtIn: [extra] }).done, true)
})

ok('the Downloads list gets every file that is not a video, with what it is and where it stands', () => {
  const files = [
    { ...file('Show/Show - 01.mkv', 1000), done: true },
    { ...file('Show/Show - 02.mkv', 1000) },
    { ...file('Show/Show - 01.ass', 50), done: true },
    { ...file('Show/Show - 02.ass', 50) },
    { ...file('Show/Fonts/Sans.ttf', 20), downloaded: 5 },
    { ...file('Show/Extras.zip', 9000) },
    { ...file('Show/Booklet.pdf', 700), downloaded: 700, done: true },
    { ...file('Show/Show - 01.mkv.ex:e', 400), done: true },
    { ...file('Show/readme.txt', 10) }
  ]
  const { rows, more } = otherFileRows(files, [0], { broughtIn: [6, 7] })
  assert.equal(more, 0)
  assert.deepEqual(rows.map((r) => [r.index, r.name, r.kind, r.state, r.withEpisode, r.broughtIn, r.downloaded]), [
    [2, 'Show - 01.ass', 'subtitle', 'downloaded', true, false, 50],
    [3, 'Show - 02.ass', 'subtitle', 'not_downloaded', false, false, 0],
    [4, 'Sans.ttf', 'font', 'downloading', true, false, 5],
    [5, 'Extras.zip', 'other', 'ask', false, false, 0],
    [6, 'Booklet.pdf', 'other', 'downloaded', false, true, 700],
    [7, 'Show - 01.mkv.exe', 'other', 'blocked', false, false, 0],
    [8, 'readme.txt', 'other', 'not_downloaded', false, false, 0]
  ])
  assert.deepEqual(rows[0], { index: 2, path: 'Show/Show - 01.ass', name: 'Show - 01.ass', size: 50, kind: 'subtitle', state: 'downloaded', withEpisode: true, broughtIn: false, downloaded: 50 })
  const capped = otherFileRows(files, [0], { limit: 3 })
  assert.equal(capped.rows.length, 3)
  assert.equal(capped.more, 4)
})

ok('bringing a file in by hand passes the same check as writing one: no program however its path is written, no type Windows acts on', () => {
  const video = file('Show/Show - 01.mkv', 1000)
  const refusedWhenBroughtIn = (path) => {
    const files = [video, file(path)]
    const held = deliveredFiles(files, [0], { broughtIn: [1] })
    const row = otherFileRows(files, [0], { broughtIn: [1] }).rows.find((r) => r.index === 1)
    return !held.has(1) && !canBeBroughtIn(path) && row?.state === 'blocked' && row?.broughtIn === false
  }
  // Every shape of the security audit's store tool (tools/secaudit-store-attack.mjs), for each program type it uses.
  for (const ext of ['exe', 'lnk', 'scr', 'bat', 'apk', 'sh']) {
    const n = `evil.${ext}`
    for (const path of [n, `${n}/`, `${n}\\`, `${n}//`, `${n}/.`, `${n}/x/..`, `${n}:/`, `${n}/:`, `${n}/ `, `${n}/\u0001`, `${n}/?`, `sub/${n}`, `evil.${ext[0]}:${ext.slice(1)}`,
      `${n}:`, `${n}.:`, `${n} :`, `a.mkv:${n}`, n.toUpperCase(), `${'a'.repeat(250)}.${ext}`, `${'a'.repeat(250)}.${ext}?`, `C:/${n}`, `../../${n}`, `sub\\${n}`, `sub\\${n}\\`]) {
      assert.ok(refusedWhenBroughtIn(path), JSON.stringify(path))
    }
  }
  // Device names, archives, disk images, office files with macros, script and shortcut types beyond the never-written list.
  for (const path of ['aux.ass', 'prn.ttf', 'CON', 'NUL.mkv', 'Disc.iso', 'pack.tar', 'pack.gz', 'pack.zipx', 'Booklet.docm', 'sheet.xlsm', 'x.psm1', 'x.svg',
    'x.appinstaller', 'x.library-ms', 'x.settingcontent-ms', 'x.mht', 'x.jnlp', 'x.desktop', 'x.rdp', 'x.pyw', 'x.mjs', 'Disc.iso/', 'Disc.is:o', 'Extras.zip.exe', 'Extras.zip/../setup.exe/']) {
    assert.ok(refusedWhenBroughtIn(path), path)
  }
  // An archive (.zip, .rar, .7z) is asked about first: listed as 'ask', and held only once it is in the brought-in set, which
  // the engine fills only after the viewer said yes. The list shows every file under the name it will be written as.
  for (const [path, written] of [['Extras.zip', 'Extras.zip'], ['Scans.rar', 'Scans.rar'], ['Fonts.7z', 'Fonts.7z'], ['Extras.zip/', 'Extras.zip'], ['Extras.zi:p', 'Extras.zip'], ['EXTRAS.ZIP', 'EXTRAS.ZIP']]) {
    const files = [video, file(path)]
    assert.equal(bringInAnswer(path), 'ask', path)
    const row = otherFileRows(files, [0]).rows.find((r) => r.index === 1)
    assert.deepEqual([row.state, row.name, row.broughtIn], ['ask', written, false], path)
    assert.ok(!deliveredFiles(files, [0]).has(1), `${path} never comes by itself`)
    assert.ok(deliveredFiles(files, [0], { broughtIn: [1] }).has(1), `${path} comes once confirmed and brought in`)
    assert.equal(otherFileRows(files, [0], { broughtIn: [1] }).rows.find((r) => r.index === 1).state, 'downloading')
  }
  for (const path of ['Scans/cover.jpg', 'Show - 02.ass']) assert.equal(bringInAnswer(path), 'yes', path)
  // The rule turned round (security audit 2026-11-12): no question only for media files, pictures and plain text; what was
  // refused stays refused; EVERYTHING else is asked about, also a type nobody listed and a file with no extension.
  assert.deepEqual(NO_QUESTION_EXTENSIONS, ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'txt', 'nfo', 'md', 'sfv', 'md5', 'log'])
  for (const ext of [...NO_QUESTION_EXTENSIONS, 'mkv', 'mp4', 'ass', 'srt', 'sup', 'ttf', 'otf', 'mka', 'flac', 'mp3']) {
    assert.equal(bringInAnswer(`Show/extra.${ext}`), 'yes', ext)
    assert.equal(bringInQuestion(`Show/extra.${ext}`), null, ext)
    assert.equal(bringInAnswer(`Show/EXTRA.${ext.toUpperCase()}`), 'yes', ext)
  }
  for (const ext of ['pdf', 'r00', 'r01', '001', 'z01', 'tgz', 'bz2', 'xz', 'zst', 'cbz', 'cbr', 'bin', 'cue', 'nrg', 'mdf', 'vmdk', 'doc', 'xls', 'ppt', 'rtf', 'docx', 'epub',
    'xapk', 'apks', 'ipa', 'appimage', 'torrent', 'nzb', 'm3u', 'pls', 'xml', 'json', 'csv', 'par2', 'dat', 'mpd', 'swf', 'somethingnew']) {
    const path = `Show/extra.${ext}`
    assert.equal(bringInAnswer(path), 'ask', ext)
    assert.equal(bringInQuestion(path), 'file', ext)
    const files = [video, file(path)]
    assert.ok(!deliveredFiles(files, [0]).has(1), `${ext} never comes by itself`)
    assert.ok(deliveredFiles(files, [0], { broughtIn: [1] }).has(1), `${ext} comes once the engine took it into the brought-in set (after the viewer's yes)`)
  }
  for (const path of ['Show/README', 'Show/LICENSE', 'Show/extra.']) assert.deepEqual([bringInAnswer(path), bringInQuestion(path)], ['ask', 'file'], path)
  for (const ext of ['zip', 'rar', '7z']) assert.deepEqual([bringInAnswer(`x.${ext}`), bringInQuestion(`x.${ext}`)], ['ask', 'archive'], ext)
  // Judged by the name it is written under: a picture's name around a program is the program, a media name around nothing is asked about.
  assert.equal(bringInAnswer('cover.jpg.exe'), 'no')
  assert.equal(bringInAnswer('cover.exe.jpg'), 'yes')
  assert.equal(bringInAnswer('notes.txt/'), 'yes')
  assert.equal(bringInAnswer('Show/extra.pd:f'), 'ask', 'written as extra.pdf')
  // The row says which question a file gets; a file that needs none carries no `ask`.
  assert.deepEqual(otherFileRows([video, file('Extras.zip'), file('Booklet.pdf'), file('cover.jpg'), file('setup.exe')], [0]).rows.map((r) => [r.name, r.state, r.ask ?? null]),
    [['Extras.zip', 'ask', 'archive'], ['Booklet.pdf', 'ask', 'file'], ['cover.jpg', 'not_downloaded', null], ['setup.exe', 'blocked', null]])
  assert.equal(otherFileRows([video, file('Booklet.pdf')], [0], { broughtIn: [1] }).rows[0].ask, undefined, 'none once it is being downloaded')
  for (const path of ['setup.exe', 'evil.exe/', 'aux.ass', 'Disc.iso', 'x.docm']) assert.equal(bringInAnswer(path), 'no', path)
  assert.deepEqual(otherFileRows([video, file('evil.scr/:'), file('Scans/cov?er.jpg')], [0]).rows.map((r) => [r.name, r.state]), [['evil.scr', 'blocked'], ['cover.jpg', 'not_downloaded']],
    'a row is named as the file would be written')
  // What can be brought in at all (some of it only after the question): pictures, documents, text, other subtitles and audio.
  for (const path of ['Scans/cover.jpg', 'Scans/page 01.png', 'Booklet.pdf', 'readme.txt', 'info.nfo', 'Show - 02.ass', 'OST/01.flac', 'Show: notes?.txt']) {
    const files = [video, file(path)]
    assert.ok(canBeBroughtIn(path) && deliveredFiles(files, [0], { broughtIn: [1] }).has(1), path)
  }
})

ok('what belongs to an episode, shape by shape', () => {
  const belongs = (paths, wantedPath) => {
    const files = paths.map((p) => file(p))
    return pathsOf(files, episodeCompanions(files, [paths.indexOf(wantedPath)]))
  }
  // a subtitle folder named after the video (scene style)
  assert.deepEqual(belongs(['P/Show.S01E01.mkv', 'P/Show.S01E02.mkv', 'P/Subs/Show.S01E01/2_English.srt', 'P/Subs/Show.S01E02/2_English.srt'], 'P/Show.S01E01.mkv'), ['P/Subs/Show.S01E01/2_English.srt'])
  // bare numbers: "01" owns "01.ass" and "01.eng.ass", never "010.ass"
  assert.deepEqual(belongs(['P/01.mkv', 'P/010.mkv', 'P/01.ass', 'P/01.eng.ass', 'P/010.ass'], 'P/01.mkv'), ['P/01.ass', 'P/01.eng.ass'])
  // a pack's own Fonts folder above the season folder; not the Extras' fonts
  assert.deepEqual(belongs(['P/Season 1/01.mkv', 'P/Season 1/02.mkv', 'P/Fonts/a.ttf', 'P/Extras/Fonts/b.ttf', 'P/Season 1/c.otf', 'P/Season 2/d.ttf'], 'P/Season 1/01.mkv'), ['P/Fonts/a.ttf', 'P/Season 1/c.otf'])
  // one video: every subtitle, font and audio file is its own, whatever it is called; nothing else
  assert.deepEqual(belongs(['Show - 01.mkv', 'Subs/english.ass', 'attachments/x.ttf', 'OST/track.flac', 'cover.jpg', 'Extras.rar', 'notes.txt'], 'Show - 01.mkv'), ['Subs/english.ass', 'attachments/x.ttf', 'OST/track.flac'])
  // no wanted video: nothing belongs to it
  const files = ['P/01.mkv', 'P/01.ass'].map((p) => file(p))
  assert.deepEqual(sorted(episodeCompanions(files, [])), [])
  assert.deepEqual(sorted(deliveredFiles(files, [])), [], 'and nothing downloads')
})

ok('a dub in an .m4a file is no second video; with nothing else in the release it is what plays', () => {
  const held = (paths, episode) => { const files = paths.map((p) => file(p)); const { wanted } = wantedFiles(files, { intents: [{ wantedEpisodes: [episode] }] }); return [pathsOf(files, wanted), pathsOf(files, deliveredFiles(files, wanted))] }
  const film = ['M/Movie.mkv', 'M/Movie.pol.m4a', 'M/Subs/2_English.srt']
  assert.deepEqual(held(film, 1), [['M/Movie.mkv'], film])
  const episode = ['S/[G] Show - 05 [1080p].mkv', 'S/Show - 05.pol.m4a', 'S/05.ass']
  assert.deepEqual(held([...episode, 'S/[G] Show - 06 [1080p].mkv'], 5), [[episode[0]], episode])
  assert.deepEqual(held(['A/Show - 01.m4a', 'A/Show - 02.m4a'], 2), [['A/Show - 02.m4a'], ['A/Show - 02.m4a']])
  assert.deepEqual(held(['A/Show - 01.m4v', 'A/Show - 02.mp4'], 2)[0], ['A/Show - 02.mp4'])
})

ok('a subtitle file is one video\'s or nobody\'s', () => {
  const owners = (...paths) => Object.fromEntries([...sideFileOwners(paths.map((p) => file(p)))].map(([index, videos]) => [paths[index], [...videos].map((video) => paths[video]).join()]))
  assert.deepEqual(owners('Show 1.mkv', 'Show 10.mkv', 'Show 1.ass', 'Show 10.ass', 'Show 1.5.ass', 'Show 1-2.ass'), { 'Show 1.ass': 'Show 1.mkv', 'Show 10.ass': 'Show 10.mkv' })
  assert.deepEqual(owners('M.mkv', 'M 2.mkv', 'M 2.ass', 'M 3.ass'), { 'M 2.ass': 'M 2.mkv' })
  // A language that reads as a numeral, and numbered tracks, are its own; a sequel's file and the recap between two episodes are not.
  const tracks = ['Show - 05.vi.srt', 'Show - 05.vi.forced.ass', 'Show - 05 VI.mka', 'Show - 05.2.eng.srt', 'Show - 05_3_vie.srt', 'Subtitles/Vietnamese/Show - 05.vi.srt']
  assert.deepEqual(owners('Show - 05.mkv', 'Show - 06.mkv', ...tracks, 'Show - 05.5.eng.ass'), Object.fromEntries(tracks.map((path) => [path, 'Show - 05.mkv'])))
  assert.deepEqual(owners('Movie.mkv', 'Other.mkv', 'Movie.vi.srt', 'Movie.2.eng.srt', 'Movie 2.ass', 'Movie 2.eng.srt', 'Movie VI.srt', 'Movie_2_eng.srt', 'Movie.2.srt'), { 'Movie.vi.srt': 'Movie.mkv', 'Movie.2.eng.srt': 'Movie.mkv' })
  assert.deepEqual(owners('P/S1/01.mkv', 'P/S2/01.mkv', 'P/S1/01.ass', 'P/Subs/S2/01.ass', 'P/Subs/01.ass'), { 'P/S1/01.ass': 'P/S1/01.mkv', 'P/Subs/S2/01.ass': 'P/S2/01.mkv' })
})

ok('a subtitle or audio file named only by its episode number comes with that episode (owner 2026-11-12 "can we fix that")', () => {
  const belongs = (paths, ...wantedPaths) => {
    const files = paths.map((p) => file(p))
    return pathsOf(files, episodeCompanions(files, wantedPaths.map((wantedPath) => paths.indexOf(wantedPath))))
  }
  const V4 = 'P/[Group] Long Show Name - 04 [1080p].mkv'
  const V5 = 'P/[Group] Long Show Name - 05 [1080p].mkv'
  const V6 = 'P/[Group] Long Show Name - 06 [1080p].mkv'
  // Each way such a file is named, beside the videos: episode 5's come, episode 4's and 6's do not.
  for (const form of [(n) => `${n}.ass`, (n) => `E${n}.en.ass`, (n) => `Show - ${n}.srt`, (n) => `ep${n}.eng.srt`, (n) => `S01E${n}.ass`, (n) => `Episode ${Number(n)}.ass`, (n) => `Other Name ${n}.ssa`, (n) => `${n}.jpn.mka`, (n) => `Commentary - ${n}.flac`]) {
    const paths = [V4, V5, V6, `P/${form('04')}`, `P/${form('05')}`, `P/${form('06')}`]
    assert.deepEqual(belongs(paths, V5), [`P/${form('05')}`], form('05'))
    assert.deepEqual(belongs(paths, V4, V6), [`P/${form('04')}`, `P/${form('06')}`], `${form('04')} and ${form('06')}`)
  }
  // In a subtitles folder right inside the videos' folder, with the fonts that lie with them.
  for (const folder of ['Subs', 'subtitles', 'ENG Subs', 'Subs_ENG', 'Sub']) {
    const paths = [V4, V5, `P/${folder}/04.ass`, `P/${folder}/05.ass`, `P/${folder}/fonts/a.ttf`]
    assert.deepEqual(belongs(paths, V5), [`P/${folder}/05.ass`, `P/${folder}/fonts/a.ttf`], folder)
  }
  // The same on the release's top level (no folder at all).
  assert.deepEqual(belongs(['Show - 04.mkv', 'Show - 05.mkv', '04.ass', '05.ass', 'Subs/05.srt'], 'Show - 05.mkv'), ['05.ass', 'Subs/05.srt'])
  // The pictured case, whole: what comes, and what is left out and listed.
  const pack = [V4, V5, 'P/04.ass', 'P/05.ass', 'P/05.eng.srt', 'P/Fonts/x.ttf', 'P/cover.jpg', 'P/05.zip', 'P/05.exe', 'P/05.txt']
  const files = pack.map((p) => file(p))
  const held = deliveredFiles(files, [1])
  assert.deepEqual(pathsOf(files, held), [V5, 'P/05.ass', 'P/05.eng.srt', 'P/Fonts/x.ttf'], 'only its subtitle files and the fonts: no picture, archive, program or text, whatever number they carry')
  assert.deepEqual(otherFileRows(files, [1]).rows.filter((row) => row.path.endsWith('/04.ass')).map((row) => [row.kind, row.state, row.withEpisode]), [['subtitle', 'not_downloaded', false]], 'the other episode\'s subtitle is listed, not taken')
  assert.deepEqual(otherFileRows(files, [1]).rows.filter((row) => row.path.endsWith('/05.ass')).map((row) => [row.state, row.withEpisode]), [['downloading', true]], 'and its own is shown as coming with the episode')

  // What stays out.
  // Never another episode's file, and never a number with a decimal after it (5.5 is another episode).
  assert.deepEqual(belongs([V4, V5, 'P/06.ass', 'P/15.ass', 'P/050.ass', 'P/05.5.ass', 'P/5.5.ass'], V5), [])
  // Two videos of that number in the folder (two releases, or a v2 beside the first): the file is nobody's.
  assert.deepEqual(belongs([V5, 'P/[Other] Show - 05 [720p].mkv', V4, 'P/05.ass', 'P/04.ass'], V5), [])
  assert.deepEqual(belongs([V5, 'P/[Other] Show - 05 [720p].mkv', V4, 'P/05.ass', 'P/04.ass'], V4), ['P/04.ass'], 'the number only one video has still works')
  // A video that covers two episodes shares both numbers.
  assert.deepEqual(belongs(['P/Show - 05-06.mkv', 'P/Show - 05.mkv', 'P/05.ass'], 'P/Show - 05.mkv'), [])
  // Not beside the video: another season's folder, a folder two levels down, a folder that is not for subtitles.
  assert.deepEqual(belongs(['P/Season 1/Show - 05.mkv', 'P/Season 1/Show - 04.mkv', 'P/Season 2/05.ass', 'P/Season 1/Subs/eng/05.ass', 'P/Season 1/Extras/05.ass', 'P/05.ass'], 'P/Season 1/Show - 05.mkv'), [])
  // Two folders each with an episode 5: each takes the file beside it; a subtitles folder that itself holds a video 5 is shared, so nobody's.
  assert.deepEqual(belongs(['P/S1/Show - 05.mkv', 'P/S1/Show - 04.mkv', 'P/S2/Show - 05.mkv', 'P/S2/Show - 04.mkv', 'P/S1/05.ass', 'P/S2/05.ass'], 'P/S1/Show - 05.mkv'), ['P/S1/05.ass'])
  assert.deepEqual(belongs(['P/Show - 05.mkv', 'P/Show - 04.mkv', 'P/Subs/Raw - 05.mkv', 'P/Subs/Raw - 04.mkv', 'P/Subs/05.ass'], 'P/Show - 05.mkv'), [])
  // Another season, where both names say one.
  assert.deepEqual(belongs(['P/Show S01E05.mkv', 'P/Show S01E04.mkv', 'P/S02E05.ass', 'P/S01E05.srt'], 'P/Show S01E05.mkv'), ['P/S01E05.srt'])
  // The video is not wanted: its numbered file does not come with another video.
  assert.deepEqual(belongs([V4, V5, 'P/05.ass'], V4), [])
  // Names with no episode number, and the release's extras, are as before.
  assert.deepEqual(belongs([V4, V5, 'P/english.ass', 'P/NCOP1.ass', 'P/Subs/signs.ass', 'P/1080p.ass'], V5), [])
  // Nothing the name check refuses, whatever number it carries.
  const sly = [V4, V5, 'P/05.ass.exe', 'P/05.ass/', 'P/Subs/05.srt.lnk'].map((p) => file(p))
  assert.deepEqual(pathsOf(sly, deliveredFiles(sly, [1])), [V5])
  // A font is never taken by a number in its name: fonts come with the folder they lie in, as before.
  assert.deepEqual(belongs([V4, V5, 'P/Elsewhere/05.ttf'], V5), [])

  // A bare four-digit number is not read as an episode (it could be a year): left out, as before.
  assert.deepEqual(belongs(['P/Show - 0500.mkv', 'P/Show - 0499.mkv', 'P/0500.ass'], 'P/Show - 0500.mkv'), [])
  // What it costs: a pack of 900 episodes, each with a numbered subtitle beside it and one in Subs/.
  const big = Array.from({ length: 900 }, (_, i) => String(i + 1).padStart(3, '0'))
  const bigFiles = [...big.map((n) => `Big/[Group] Big Show - ${n} [1080p].mkv`), ...big.map((n) => `Big/${n}.ass`), ...big.map((n) => `Big/Subs/${n}.srt`)].map((p) => file(p))
  const from = performance.now()
  const took = pathsOf(bigFiles, episodeCompanions(bigFiles, [499]))
  const ms = performance.now() - from
  assert.deepEqual(took, ['Big/500.ass', 'Big/Subs/500.srt'])
  console.log(`     2,700 files, one episode wanted: ${ms.toFixed(0)} ms`)
  assert.ok(ms < 5000)
})

ok('a release with no video is held the same way: its audio, subtitle and font files come, the rest only when brought in', () => {
  const files = ['Album/01.flac', 'Album/cover.jpg', 'Album/notes.txt', 'Album/rip.exe', 'Album/evil.exe/', 'Album/Scans.zip'].map((p) => file(p))
  assert.deepEqual(sorted(deliveredFiles(files, [])), [0], 'a pasted torrent with no video writes no program, no archive, no picture by itself')
  assert.deepEqual(sorted(deliveredFiles(files, [], { broughtIn: [1, 2, 3, 4] })), [0, 1, 2], 'the picture and the text file once brought in; never the programs')
  assert.deepEqual(otherFileRows(files, []).rows.map((r) => r.state), ['downloading', 'not_downloaded', 'not_downloaded', 'blocked', 'blocked', 'ask'])
  const onlyPictures = ['Art/01.png', 'Art/02.png'].map((p) => file(p))
  assert.deepEqual(sorted(deliveredFiles(onlyPictures, [])), [], 'nothing downloads until the viewer brings a file in')
})

const numbered0 = () => ['Pack/Show - 01.mkv', 'Pack/Show - 02.mkv'].map((p) => file(p))

ok('a named episode that no file name carries: NONE of the videos is taken and the download says so; a file that carries it, or a single video, is taken', () => {
  // Owner: "by default you should only download the episode". What the download's row reads then: "Shiro could not tell which
  // file is the episode you asked for, so it downloaded none of them. Choose the file below."
  const pack = ['Pack/Opening Night.mkv', 'Pack/The Long Road.mkv', 'Pack/Farewell.mkv', 'Pack/notes.txt'].map((p) => file(p))
  const none = wantedFiles(pack, { intents: [{ wantedEpisodes: [2] }] })
  assert.deepEqual(sorted(none.wanted), [], 'none of the pack, not all of it')
  assert.equal(none.wholePackFallback, true)
  assert.deepEqual(sorted(deliveredFiles(pack, none.wanted)), [], 'so nothing of the release is fetched')
  assert.equal(wantedProgress(pack, none.wanted).done, false, 'and it is not "finished": it waits for the viewer')
  // The viewer says which file it is ("Download this file too" makes it a played file): that one comes, and only that one.
  const chosen = wantedFiles(pack, { intents: [{ wantedEpisodes: [2] }], played: [1] })
  assert.deepEqual(sorted(chosen.wanted), [1])
  // The server's proven files that are no longer at their place, with names that say nothing: the same.
  const moved = wantedFiles(pack, { intents: [{ wantedEpisodes: [2], fileIndexHints: [{ index: 7, path: 'Pack/Gone.mkv', source: 'index' }] }] })
  assert.deepEqual([sorted(moved.wanted), moved.wholePackFallback], [[], true])
  // Two requests, one of which matches: its file is taken, the other request's is the viewer's to say; nothing stands in for it.
  const mixed = wantedFiles([...numbered0(), file('Pack/Farewell.mkv')], { intents: [{ wantedEpisodes: [1] }, { wantedEpisodes: [9] }] })
  assert.deepEqual([sorted(mixed.wanted), mixed.wholePackFallback], [[0], true])
  const numbered = numbered0()
  const hit = wantedFiles(numbered, { intents: [{ wantedEpisodes: [2] }] })
  assert.deepEqual(sorted(hit.wanted), [1])
  assert.equal(hit.wholePackFallback, false)
  const one = wantedFiles([file('Film/The Film.mkv')], { intents: [{ wantedEpisodes: [2] }] })
  assert.deepEqual(sorted(one.wanted), [0])
  assert.equal(one.wholePackFallback, false, 'one video is not a pack: nothing to tell apart')
  // No episode named (a whole release queued by hand): everything, and nothing to say.
  const whole = wantedFiles(pack, {})
  assert.deepEqual(sorted(whole.wanted), [0, 1, 2])
  assert.equal(whole.wholePackFallback, false)
})

ok('a film is asked for as episode 1: its own file is taken, never an extra with that number; what is numbered or in parts goes by its number', () => {
  const film = (intent = {}) => ({ wantedEpisodes: [1], isFilm: true, ...intent })
  const taken = (files, intent = film()) => pathsOf(files, wantedFiles(files, { intents: [intent] }).wanted)
  const release = (...list) => list.map(([path, length]) => file(path, length))
  for (const name of ['Film/Your.Name.2016.1080p.BluRay.x264.mkv', '[G] Your Name (BD 1080p).mkv', 'Film.mkv']) {
    for (const extras of [['Extras/Interview 1.mkv', 'Extras/Interview 2.mkv'], ['Film - Making of.mkv'], ['Your Name - Bonus - 01.mkv'], ['Film - NCOP.mkv', 'sample.mkv']]) {
      const files = release(...extras.map((path) => [path, 100]), [name, 900])
      assert.deepEqual(taken(files), [name], extras.join())
      assert.equal(wantedFiles(files, { intents: [film()] }).wholePackFallback, false)
      assert.deepEqual(droppedAfterRequest(files, [0, extras.length], film()), [0], 'asked for again, it is the film that is wanted again')
      assert.deepEqual(wantedFiles(files, { intents: [film({ isFilm: 1 })] }).wanted, new Set([extras.length]), 'as it is saved')
    }
  }
  assert.deepEqual(taken(release(['Interview 1.m4a', 100], ['Film.m4a', 900])), ['Film.m4a'], 'a release of sound alone')
  const extra = release(['Interview 1.mkv', 100], ['Film.mkv', 900])
  assert.deepEqual(taken(extra, film({ isFilm: undefined })), ['Interview 1.mkv'], 'a request that does not say it is a film goes by the number')
  assert.deepEqual(taken(extra, film({ fileIndexHints: [{ index: 0, path: 'Interview 1.mkv', source: 'index' }] })), ['Interview 1.mkv'], "the server's proven file goes first")
  assert.deepEqual(taken(release(['Making of.mkv', 100], ['Film.mkv', 900]), film({ isFilm: undefined })), [])
  for (const [names, one] of [[['Film - 01.mkv', 'Film - 02.mkv'], 'Film - 01.mkv'], [['Film Movie 1 - Dawn.mkv', 'Film Movie 2 - Dusk.mkv'], 'Film Movie 1 - Dawn.mkv']]) assert.deepEqual(taken(release([names[0], 100], [names[1], 900])), [one], names.join())
  // Parts, versions and the next film: which one it is stays the viewer's to say.
  for (const names of [['Film CD1.mkv', 'Film CD2.mkv'], ['Film Part I.mkv', 'Film Part II.mkv'], ['Film CD2.mkv', 'Film.mkv'], ['Film 1080p.mkv', 'Film 2160p.mkv'], ['Film 2.mkv', 'Film.2016.BluRay.x264.mkv'], ['Film 2 - Dusk.mkv', 'Film 3 - Night.mkv'], ['Opening Night.mkv', 'Farewell.mkv']]) {
    const isAlike = names[0] === 'Opening Night.mkv'
    const files = release([names[0], isAlike ? 800 : 100], [names[1], 900])
    assert.deepEqual(taken(files), taken(files, film({ isFilm: undefined })), names.join())
  }
})

ok('of several films the one asked for is taken by its titles, and none when no name tells', () => {
  const taken = (titles, ...list) => { const files = list.map(([path, length]) => file(path, length)); return pathsOf(files, wantedFiles(files, { intents: [{ wantedEpisodes: [1], isFilm: true, filmTitles: titles }] }).wanted) }
  const big = ['Shinkai/Kimi no Na wa (2016) [BD 1080p].mkv', 1200]
  const small = ['Shinkai/Kotonoha no Niwa (2013) [BD 1080p].mkv', 400]
  assert.deepEqual(taken(['Kotonoha no Niwa', 'The Garden of Words', '言の葉の庭'], big, small), [small[0]])
  assert.deepEqual(taken(['Kimi no Na wa.', 'Your Name.'], big, small), [big[0]])
  assert.deepEqual(taken(['The Garden of Words', '言の葉の庭'], big, small), [], 'named in another language: asked about')
  assert.deepEqual(taken(['言の葉の庭'], ['P/君の名は。.mkv', 1200], ['P/言の葉の庭 1080p.mkv', 400]), ['P/言の葉の庭 1080p.mkv'])
  assert.deepEqual(taken(['Film'], ['Film Zenpen.mkv', 900], ['Film Kouhen.mkv', 400]), [], 'two halves')
  // In another language than the titles, but everything beside it is plainly an extra.
  assert.deepEqual(taken(['Spirited Away'], ['P/El viaje de Chihiro.mkv', 900], ['P/Extras/01.mkv', 100], ['P/Interview 1.mkv', 90]), ['P/El viaje de Chihiro.mkv'])
  assert.deepEqual(taken(['Spirited Away'], ['P/El viaje de Chihiro.mkv', 900], ['P/Spirited Away - Art Gallery.mkv', 50]), [], 'a small file that only holds the title is not it')
  // Numbered films: the one whose own title is asked for, else the number.
  const numbered = [['Film Movie 1 - Dawn.mkv', 900], ['Film Movie 2 - Dusk.mkv', 850]]
  assert.deepEqual(taken(['Film Movie 2: Dusk'], ...numbered), ['Film Movie 2 - Dusk.mkv'])
  assert.deepEqual(taken(['Film'], ['Film - 01.mkv', 100], ['Film - 02.mkv', 900]), ['Film - 01.mkv'])
  for (const names of [['Film CD1.mkv', 'Film CD2.mkv'], ['Film 1080p.mkv', 'Film 2160p.mkv']]) assert.deepEqual(taken(['Film'], [names[0], 100], [names[1], 900]), [], names.join())
  assert.deepEqual(taken(['Film Part 2'], ['Film Part 1.mkv', 900], ['Film Part 2.mkv', 400]), ['Film Part 2.mkv'])
  // In the pack of its series, whose name its title begins with.
  const series = Array.from({ length: 12 }, (_, i) => [`P/Demon Slayer - ${String(i + 1).padStart(2, '0')}.mkv`, 300])
  const titles = ['Demon Slayer -Kimetsu no Yaiba- The Movie: Mugen Train', 'Kimetsu no Yaiba: Mugen Ressha-hen']
  assert.deepEqual(taken(titles, ...series, ['P/Demon Slayer Mugen Train.mkv', 500]), ['P/Demon Slayer Mugen Train.mkv'])
  assert.deepEqual(taken(titles, ...series), [], 'the film is not in it')
})

ok('file kinds', () => {
  for (const [path, kind] of [['a.ass', 'subtitle'], ['a.SRT', 'subtitle'], ['a.sup', 'subtitle'], ['a.idx', 'subtitle'], ['f.ttf', 'font'], ['f.OTF', 'font'], ['f.woff2', 'font'],
    ['c.mka', 'audio'], ['c.flac', 'audio'], ['c.ac3', 'audio']]) assert.equal(sideFileKind(path), kind, path)
  for (const path of ['a.zip', 'a.rar', 'a.7z', 'a.iso', 'a.pdf', 'a.jpg', 'a.png', 'a.txt', 'a.nfo', 'a.svg', 'a.docm', 'a.mkv', 'a.ass.zip', 'ass', 'folder.ass/x']) assert.equal(sideFileKind(path), null, path)
})

// Owner 2026-11-11: "doing anything as final is scary". A file the viewer dropped from a pack was never fetched from it again:
// queuing the same pack for that episode downloaded nothing.
ok('a request by hand for an episode lifts the earlier drop of its file; another file\'s drop stays, and a request naming no episode lifts nothing', () => {
  const files = [file('Pack/[G] Show - 01 [1080p].mkv'), file('Pack/[G] Show - 02 [1080p].mkv'), file('Pack/[G] Show - 03 [1080p].mkv')]
  const dropped = [1, 2]
  assert.deepEqual(sorted(wantedFiles(files, { intents: [{ wantedEpisodes: [2] }], dropped }).wanted), [], 'before: asked for again, still nothing is wanted')
  const left = droppedAfterRequest(files, dropped, { wantedEpisodes: [2] })
  assert.deepEqual(left, [2], 'episode 2\'s file is no longer dropped; episode 3\'s is')
  assert.deepEqual(sorted(wantedFiles(files, { intents: [{ wantedEpisodes: [2] }], dropped: left }).wanted), [1], 'and it is wanted')
  assert.deepEqual(droppedAfterRequest(files, new Set(dropped), { wantedEpisodes: [1] }), [1, 2], 'a request for another episode lifts nothing')
  assert.deepEqual(droppedAfterRequest(files, dropped, { wantedEpisodes: [] }), [1, 2], 'a request naming no episode lifts nothing')
  assert.deepEqual(droppedAfterRequest(files, dropped, null), [1, 2])
})

console.log(`torrentSelection selftest: ${passed} passed`)
