/**
 * Which files of a torrent download. The one set of rules: the torrent worker applies it (`applySelection` in
 * client/core/webtorrent.js is the only caller of select/deselect), and a download that is not loaded is described from its saved
 * entry with the same functions.
 *
 * A torrent's wanted files come from what the viewer asked of it:
 * - the episodes or proven files it was queued for (`intents`, torrentDelivery.js);
 * - the files the viewer played or asked to play from it (`played`);
 * - every video, when it was queued with no episode named, or played with "Streamed Download" off;
 * - never a file the viewer dropped, never a dangerous file (torrentSafety.js).
 * A torrent that was only ever played (`streamOnly`) wants just the played files: watching one episode of a pack never turns into
 * downloading the pack.
 *
 * Beside its wanted videos a download takes only the subtitle, font and audio files that belong to them (`episodeCompanions`), and
 * the files the viewer brought in by hand (`broughtIn`). Every other file of the release is left out and listed (`otherFileRows`):
 * owner 2026-11-11 "by default you should only download the episode and thats it / But if the release has other files than they
 * should be visible in the downloads tab ... with option to bring them in too".
 *
 * What is selected right now is the wanted files, narrowed by state: nothing while paused or waiting behind a higher priority, and
 * with "Streamed Download" on only the file being watched until that file is whole.
 *
 * Pure (no worker, no renderer state).
 */
import { isVideoFilePath, playableTest } from './anime/videoFiles.js'
import { episodesFromFileName, explicitEpisodeFromTitle } from './anime/episodeFromName.js'
import { isSidecarStemMatch } from './library/mediaServerLayout.js'
import { intentFileSelection } from './torrentDelivery.js'
import { dangerousTorrentFileIndexes, isDangerousTorrentFileName, writtenFileName, writtenPathHasColon } from './torrentSafety.js'

/** Whether this runs on Windows, where a colon left in a written path names a stream inside a file or a folder that cannot be made. */
const ON_WINDOWS = globalThis.process?.platform === 'win32'

/** @param {any} file */
const pathOf = (file) => String(file?.path || file?.name || '')

/** @param {unknown} values @returns {number[]} whole, non-negative indexes */
function indexList (values) {
  const list = values == null || typeof values[Symbol.iterator] !== 'function' ? [] : [...values]
  return [...new Set(list.map(Number).filter((index) => Number.isInteger(index) && index >= 0))]
}

/**
 * File types that are never brought in by hand, beside the ones never written at all (torrentSafety.js): what Windows opens with
 * a program, a script host, an installer or a shell handler, and containers that hide such files (archives, disk images, office
 * files with macros). The security audit's list (2026-11-11, tools/secaudit-name-attack.mjs). A file of one of these types is
 * listed as blocked.
 */
export const NEVER_BROUGHT_IN_EXTENSIONS = Object.freeze([
  'psm1', 'psd1', 'ps1xml', 'psc1', 'ps2', 'ps2xml', 'psc2', 'msh', 'msh1', 'msh2', 'mshxml', 'msh1xml', 'msh2xml',
  'wsc', 'sct', 'shb', 'shs', 'xbap', 'application', 'appref-ms', 'appinstaller', 'msixbundle', 'appxbundle', 'settingcontent-ms',
  'library-ms', 'searchconnector-ms', 'search-ms', 'website', 'mht', 'mhtml', 'xhtml', 'shtml', 'svg', 'hlp', 'diagcab', 'diagcfg',
  'diagpkg', 'jnlp', 'xll', 'xlam', 'xla', 'ppam', 'wll', 'docm', 'dotm', 'xlsm', 'xltm', 'pptm', 'potm', 'ppsm', 'sldm', 'ade',
  'adp', 'mde', 'accde', 'accdr', 'iqy', 'slk', 'pyw', 'pyz', 'pyzw', 'pyc', 'theme', 'themepack', 'deskthemepack', 'msstyles',
  'prf', 'crt', 'cer', 'ins', 'isp', 'its', 'mad', 'maf', 'mag', 'mam', 'maq', 'mar', 'mas', 'mat', 'mau', 'mav', 'maw', 'mda',
  'mdb', 'mdt', 'mdw', 'mdz', 'ops', 'pcd', 'plg', 'prg', 'pst', 'tmp', 'vsmacros', 'vsw', 'wim', 'xnk', 'udl', 'grp', 'bas',
  'cla', 'class', 'csh', 'ksh', 'der', 'fxp', 'mcf', 'osd', 'printerexport', 'vbp', 'vsto', 'webpnp', 'iso',
  'arj', 'zipx', 'tar', 'gz', 'ace', 'lzh', 'one', 'onepkg', 'desktop', 'mjs',
  'cjs', 'lua', 'ahk', 'au3', 'rdp', 'contact', 'wsb', 'cdxml', 'xaml', 'xsl', 'xslt'
])
const NEVER_BROUGHT_IN = new Set(NEVER_BROUGHT_IN_EXTENSIONS)

/**
 * Archives a viewer may bring in after being asked once (owner 2026-11-11: other files come "with option to bring them in too").
 * The app cannot look inside one, so it says so first; it never opens or unpacks it. Since 2026-11-12 every type outside the
 * no-question list is asked about (`bringInAnswer`); these three keep their own wording (`bringInQuestion`).
 */
export const ASKED_BEFORE_BRINGING_IN_EXTENSIONS = Object.freeze(['zip', 'rar', '7z'])
const ASKED_FIRST = new Set(ASKED_BEFORE_BRINGING_IN_EXTENSIONS)

/**
 * File types brought in with no question beside video, subtitle, font and audio files (which have their own lists): pictures and
 * plain text, which nothing on a computer runs. Every other type that is not refused is asked about first (security audit
 * 2026-11-12: a list of types to ask about always missed some, such as split-archive parts, other disk images, old office files,
 * other systems' installers, playlists that point elsewhere).
 */
export const NO_QUESTION_EXTENSIONS = Object.freeze(['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'txt', 'nfo', 'md', 'sfv', 'md5', 'log'])
const NO_QUESTION = new Set(NO_QUESTION_EXTENSIONS)
/** Counted as video by the shared list (videoFiles.js), but a pointer to other addresses (.mpd) or a file that runs script (.swf): asked about. */
const ASKED_THOUGH_VIDEO = new Set(['mpd', 'swf'])

/**
 * What the app answers when the viewer wants a file of a release brought in:
 * - 'no': a type it never writes, or one Windows acts on (`canBeBroughtIn`);
 * - 'yes': a video, subtitle, font or audio file, a picture or plain text (`NO_QUESTION_EXTENSIONS`), judged by the name it is
 *   written under;
 * - 'ask': everything else, a file with no extension included: brought in only after the viewer confirmed.
 * @param {string} path a file's path inside a release
 * @returns {'no' | 'ask' | 'yes'}
 */
export function bringInAnswer (path) {
  if (!canBeBroughtIn(path)) return 'no'
  const name = writtenFileName(path).toLowerCase()
  const dot = name.lastIndexOf('.')
  const extension = dot >= 0 ? name.slice(dot + 1) : ''
  if (!extension || ASKED_THOUGH_VIDEO.has(extension)) return 'ask'
  return isVideoFilePath(name) || sideFileKind(name) || NO_QUESTION.has(extension) ? 'yes' : 'ask'
}

/**
 * Which question a file that is asked about gets: 'archive' (.zip, .rar, .7z: "This is an archive…") or 'file' (anything else the
 * app cannot look into); null for a file that is not asked about.
 * @param {string} path a file's path inside a release
 * @returns {'archive' | 'file' | null}
 */
export function bringInQuestion (path) {
  if (bringInAnswer(path) !== 'ask') return null
  const name = writtenFileName(path).toLowerCase()
  const dot = name.lastIndexOf('.')
  return dot >= 0 && ASKED_FIRST.has(name.slice(dot + 1)) ? 'archive' : 'file'
}

/**
 * Whether the viewer may bring this file of a release in by hand: its name, read as it would be written (torrentSafety.js
 * `writtenFileName`), is neither a type the app never writes nor one of `NEVER_BROUGHT_IN_EXTENSIONS`. An archive may, once the
 * viewer confirmed (`bringInAnswer`: the engine takes it into the brought-in set only then).
 * On Windows a file whose written path keeps a colon is never brought in: it would be a stream inside another file
 * (`named.txt:x`), or sit in a folder Windows cannot make (security audit 2026-11-12; torrentSafety.js `writtenPathHasColon`).
 * @param {string} path a file's path inside a release
 * @param {{ windows?: boolean }} [o] `windows`: judge as on Windows (default: where this runs)
 */
export function canBeBroughtIn (path, { windows = ON_WINDOWS } = {}) {
  if (isDangerousTorrentFileName(path)) return false
  if (windows && writtenPathHasColon(path)) return false
  const name = writtenFileName(path).toLowerCase()
  if (!name) return false
  const dot = name.lastIndexOf('.')
  return dot < 0 || !NEVER_BROUGHT_IN.has(name.slice(dot + 1))
}

/** The kinds of file that can belong to an episode beside its video. Everything else is 'other'. */
const SIDE_FILE_EXTENSIONS = {
  // `.sub` comes with its `.idx`; `.sup` is a Blu-ray picture subtitle track
  subtitle: ['ass', 'ssa', 'srt', 'vtt', 'sub', 'idx', 'sup'],
  font: ['ttf', 'ttc', 'otf', 'otc', 'woff', 'woff2'],
  audio: ['m4a', 'm4b', 'm4p', 'm4r', 'mka', 'flac', 'mp3', 'aac', 'ac3', 'eac3', 'dts', 'opus', 'ogg', 'wav']
}
const SIDE_KIND_BY_EXTENSION = new Map(Object.entries(SIDE_FILE_EXTENSIONS).flatMap(([kind, list]) => list.map((ext) => [ext, kind])))
/** A folder that holds a release's fonts. */
const FONT_FOLDER = /^(fonts?|attachments?)$/

/**
 * @param {string} path a file's path inside a release
 * @returns {'subtitle' | 'font' | 'audio' | null} null: a video, or a file that never comes by itself
 */
export function sideFileKind (path) {
  const match = /\.([^./\\]+)$/.exec(String(path || ''))
  return /** @type {any} */ (match ? SIDE_KIND_BY_EXTENSION.get(match[1].toLowerCase()) : null) || null
}

/** A folder of subtitles beside the videos: "Subs", "Subtitles", "ENG Subs", "Subs_ENG" (names lower-cased). */
export const SUBS_FOLDER = /^(?:[a-z]{2,3}[ ._-])?sub(?:title)?s?(?:[ ._-][a-z]{2,3})?$/

/** What a name was read as, kept: the same names are asked about every time a download's files are decided. */
const READ_NAMES = new Map()
/** @param {string} name @returns {number[]} every episode a file's name states */
function statedEpisodes (name) {
  let episodes = READ_NAMES.get(name)
  if (!episodes) {
    if (READ_NAMES.size >= 20000) READ_NAMES.clear()
    READ_NAMES.set(name, episodes = episodesFromFileName(name))
  }
  return episodes
}

/**
 * The one episode a file's name states, with its season when the name states one; null when it states none, several, or a
 * number with a decimal after it ("05.5" is the recap between 5 and 6, not episode 5).
 * @param {string} name a file's own name (no folders)
 * @returns {{ episode: number, season: number | null } | null}
 */
function oneEpisode (name) {
  const episodes = statedEpisodes(name)
  if (episodes.length !== 1) return null
  if (new RegExp(`(?<![\\d.])0*${episodes[0]}[.,]\\d(?!\\d)`).test(name)) return null
  return { episode: episodes[0], season: explicitEpisodeFromTitle(name)?.season ?? null }
}

/**
 * Subtitle and audio files that belong to a video by episode number alone ("05.ass", "E05.en.ass", "Show - 05.srt" beside
 * "[Group] Long Show Name - 05 [1080p].mkv"): owner 2026-11-12 "can we fix that", on such files being left out.
 * A file is a video's when
 * - it lies in the video's folder, or in a subtitles folder right inside it ("Subs/05.ass");
 * - its name states one episode, the video's (and not another season, where both state one);
 * - that folder holds no other video of that episode number: a number two videos share says nothing about whose the file is.
 * A file that two videos could own (each from its own folder) is nobody's. Asked of every video of the release, wanted or
 * not, so that a file is never handed to the wanted video when an unwanted one has the same claim to it.
 * @param {{ index: number, dir: string[], name: string }[]} videos every video of the release
 * @param {{ index: number, kind: string, dir: string[], name: string }[]} side its subtitle and audio files not yet anybody's
 * @returns {Map<number, number>} side file index -> the index of the one video it belongs to
 */
function numberedCompanions (videos, side) {
  /** @type {Map<number, number>} */
  const owners = new Map()
  if (!side.length || !videos.length) return owners
  const key = (dir) => dir.join('/')
  /** @type {Map<string, typeof side>} */
  const sideIn = new Map()
  for (const file of side) sideIn.set(key(file.dir), [...(sideIn.get(key(file.dir)) || []), file])
  /** @type {Map<string, typeof videos>} */
  const videosIn = new Map()
  for (const video of videos) videosIn.set(key(video.dir), [...(videosIn.get(key(video.dir)) || []), video])
  /** @type {Map<number, Set<number>>} side file -> the videos that could own it */
  const claims = new Map()
  const stated = new Map()
  const episodeOf = (name) => { if (!stated.has(name)) stated.set(name, oneEpisode(name)); return stated.get(name) }
  for (const [folder, here] of videosIn) {
    // The side files this folder's videos may own: beside them, or in a subtitles folder right inside.
    const near = [...sideIn].flatMap(([dir, files]) => dir === folder || (dir.startsWith(folder ? folder + '/' : '') && !dir.slice(folder ? folder.length + 1 : 0).includes('/') && SUBS_FOLDER.test(dir.slice(folder ? folder.length + 1 : 0))) ? files : [])
    if (!near.length) continue
    // How many videos of this folder cover each episode number (a file of two episodes covers both).
    const covering = new Map()
    for (const video of here) for (const episode of statedEpisodes(video.name)) covering.set(episode, (covering.get(episode) || 0) + 1)
    /** @type {Map<number, typeof side>} the near files by the one episode each states */
    const nearBy = new Map()
    for (const file of near) {
      const its = episodeOf(file.name)
      if (its) nearBy.set(its.episode, [...(nearBy.get(its.episode) || []), file])
    }
    for (const video of here) {
      const own = episodeOf(video.name)
      if (!own || covering.get(own.episode) !== 1) continue
      for (const file of nearBy.get(own.episode) || []) {
        const its = episodeOf(file.name)
        if (its.season != null && own.season != null && its.season !== own.season) continue
        claims.set(file.index, (claims.get(file.index) || new Set()).add(video.index))
      }
    }
  }
  for (const [file, claimants] of claims) if (claimants.size === 1) owners.set(file, [...claimants][0])
  return owners
}

/** @param {string} path @returns {string[]} its folders and name, lower-cased */
const foldedParts = (path) => String(path || '').replace(/\\/g, '/').split('/').filter(Boolean).map((part) => part.normalize('NFC').toLocaleLowerCase())
/** @param {string[]} parts @param {string[]} start */
const startsWithParts = (parts, start) => start.length <= parts.length && start.every((part, at) => parts[at] === part)

// capacitor-nodejs on Android is built --without-intl (no ICU), so avoid parse-time /\p{L}/u literals.
const WORD_CHAR_RE = (() => {
  try {
    return new RegExp('[\\p{L}\\p{N}]', 'u')
  } catch {
    return /[a-zA-Z0-9\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F\u0370-\u03FF\u0400-\u04FF\u0590-\u05FF\u0600-\u06FF\u0900-\u097F\u0E00-\u0E7F\u1E00-\u1EFF\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A\uFF66-\uFF9F]/
  }
})()

/** The videos of a release that Shiro may hold, and the subtitle, font and audio files beside them. @param {any[]} list */
function videosAndSide (list) {
  const refused = new Set(dangerousTorrentFileIndexes(list))
  const live = (index) => !!list[index] && !list[index]._destroyed && !refused.has(index)
  const isPlayable = playableTest(list)
  const videos = []
  const side = []
  list.forEach((file, index) => {
    if (!live(index)) return
    const parts = foldedParts(pathOf(file))
    const name = parts.at(-1) || ''
    const dir = parts.slice(0, -1)
    if (isPlayable(file)) return void videos.push({ index, dir, name, stem: name.replace(/\.[^.]+$/, '') })
    const kind = sideFileKind(pathOf(file))
    if (kind) side.push({ index, kind, dir, name })
  })
  return { videos, side }
}

/**
 * Of several videos of the same name ("Season 1/01.mkv", "Season 2/01.mkv"), those a file lies with: in or under the video's own
 * folder, else under a folder called like the video's ("Subs/Season 1/01.ass"). None when that does not tell them apart.
 * @param {{ index: number, dir: string[] }[]} sameName @param {string[]} dir the file's folders
 */
function nearestVideos (sameName, dir) {
  if (sameName.length < 2) return sameName
  const nearness = (video) => startsWithParts(dir, video.dir) ? 1 + video.dir.length : video.dir.length && dir.includes(video.dir.at(-1)) ? 0.5 : 0
  const best = Math.max(...sameName.map(nearness))
  const nearest = sameName.filter((video) => nearness(video) === best)
  // The same name twice in one folder is one episode in two files.
  return nearest.every((video) => video.dir.join('/') === nearest[0].dir.join('/')) ? nearest : []
}

/**
 * Whose a release's subtitle and audio files are. The one rule for it: what comes with a download (`episodeCompanions`) and what the
 * player is given (client/core/webtorrent.js, client/lib/localFileServer.js) are both read off it, for every video of the release at
 * once, so that a file is never handed to a video while another has the better claim. A file that nothing ties to one video is
 * nobody's: subtitles of another episode are worse than none.
 * @param {any[]} files the release's files, in its own order
 * @param {{ isRelease?: boolean }} [opts] `isRelease` false: the files of a folder on the disk, where a single video does not own all
 *   the rest
 * @returns {Map<number, Set<number>>} side file index -> the videos it belongs to
 */
export function sideFileOwners (files, { isRelease = true } = {}) {
  const { videos, side: every } = videosAndSide(Array.isArray(files) ? files : [])
  const side = every.filter((file) => file.kind !== 'font')
  /** @type {Map<number, Set<number>>} */
  const owners = new Map()
  if (!videos.length) return owners
  if (isRelease && videos.length === 1) return new Map(side.map((file) => [file.index, new Set([videos[0].index])]))
  /** @type {Map<string, typeof videos>} */
  const byStem = new Map()
  for (const video of videos) if (video.stem) byStem.set(video.stem, [...(byStem.get(video.stem) || []), video])
  const unclaimed = []
  for (const file of side) {
    // In a folder called like the video, else named after it: the longest name that fits ("Show 2.ass" is never "Show.mkv"'s beside a "Show 2.mkv").
    let stem = file.dir.filter((folder) => byStem.has(folder)).at(-1)
    for (let end = file.name.length; !stem && end > 0; end--) {
      const start = file.name.slice(0, end)
      const next = file.name.charAt(end)
      if (!byStem.has(start) || WORD_CHAR_RE.test(next)) continue
      // "Show - 01.ass", "Show - 01.eng.srt", "Show - 01 [5.1].mka"; "Movie 2.ass" and "Show - 05.5.ass" are another's.
      if (!/[[(]/.test(next) && !isSidecarStemMatch(start, start + (/[. _]/.test(next) ? next : ' ') + file.name.slice(end + 1).replace(/\.?[^.]+$/, ''))) break
      stem = start
    }
    if (!stem) { unclaimed.push(file); continue }
    const near = nearestVideos(byStem.get(stem), file.dir)
    if (near.length) owners.set(file.index, new Set(near.map((video) => video.index)))
  }
  // By episode number alone, for what no name claimed.
  for (const [index, owner] of numberedCompanions(videos, unclaimed)) owners.set(index, new Set([owner]))
  return owners
}

/**
 * The files that belong to the wanted videos and come with them: by what a release looks like on disk, never by a file's claim.
 * - A subtitle or audio file named after the video ("Show - 01.mkv": "Show - 01.ass", "Show - 01.eng.srt", "Show - 01 [5.1].mka"),
 *   anywhere in the release, or lying in a folder named exactly like the video ("Subs/Show - 01/2_English.srt"); of two videos of
 *   that name the one it lies with (`sideFileOwners`).
 * - A subtitle or audio file beside the video, or in a subtitles folder right inside its folder, whose name states the video's
 *   episode number and nothing else in common ("05.ass", "E05.en.ass", "Show - 05.srt"), when no other video there has that
 *   number (`numberedCompanions`).
 * - A font beside the video or beside one of its subtitles, or in a Fonts / Font / Attachments folder right under such a folder
 *   ("ENG Subs/fonts/x.ttf" when "ENG Subs/Show - 01.eng.ass" is the episode's), or right under one of the folders above the video
 *   ("Pack/Fonts/x.ttf" for "Pack/Season 1/01.mkv"; not "Pack/Extras/Fonts/x.ttf").
 * - In a release with exactly one video: every subtitle, font and audio file.
 * Never: an archive, a disk image, a picture, a document, a text file, another video.
 * @param {any[]} files the torrent's files, in its own order @param {Iterable<number>} wanted the wanted videos
 * @returns {Set<number>}
 */
export function episodeCompanions (files, wanted) {
  const list = Array.isArray(files) ? files : []
  const { videos, side } = videosAndSide(list)
  const isWanted = new Set(indexList(wanted))
  const kept = videos.filter((video) => isWanted.has(video.index))
  const companions = new Set()
  if (!kept.length) return companions
  if (videos.length === 1) return new Set(side.map((file) => file.index))
  // Where an episode's fonts may lie: the video's folder, and the folder of each subtitle that belongs to it.
  const fontHomes = kept.map((video) => video.dir)
  const owners = sideFileOwners(list)
  for (const file of side) {
    if (![...(owners.get(file.index) || [])].some((video) => isWanted.has(video))) continue
    companions.add(file.index)
    if (file.kind === 'subtitle') fontHomes.push(file.dir)
  }
  const sameParts = (a, b) => a.length === b.length && startsWithParts(a, b)
  for (const file of side) {
    if (file.kind !== 'font') continue
    const belongs =
      // beside the video or one of its subtitles, or in a fonts folder right under that folder
      fontHomes.some((home) => sameParts(file.dir, home) || (file.dir.length > home.length && FONT_FOLDER.test(file.dir[home.length]) && startsWithParts(file.dir, home))) ||
      // or in a fonts folder right under one of the folders above the video (a pack's own Fonts folder)
      kept.some((video) => video.dir.some((_, depth) => file.dir.length > depth && FONT_FOLDER.test(file.dir[depth]) && startsWithParts(file.dir, video.dir.slice(0, depth))))
    if (belongs) companions.add(file.index)
  }
  return companions
}

/**
 * The viewer's drops that still stand after a new request for this download. A request made by hand for an episode lifts the
 * drop of that episode's file: the viewer who dropped it has asked for it again, and queuing the same pack for it used to
 * download nothing (owner 2026-11-11: nothing final in silence). A request that names no episode lifts nothing.
 * @param {any[]} files the torrent's files, in its own order
 * @param {Iterable<number>} dropped
 * @param {any} intent the new request (webtorrent.js `seasonalDeliveryIntent`)
 * @returns {number[]}
 */
export function droppedAfterRequest (files, dropped, intent) {
  const list = Array.isArray(files) ? files : []
  if (!intent || !(intent.wantedEpisodes?.length || intent.fileIndexHints?.length)) return indexList(dropped)
  const asked = new Set(intentFileSelection(list, intent).selectedFileIndexes)
  return indexList(dropped).filter((index) => !asked.has(index))
}

/**
 * The video files a torrent is wanted for.
 * @param {any[]} files the torrent's files, in its own order
 * @param {{ intents?: any[], played?: Iterable<number>, dropped?: Iterable<number>, streamOnly?: boolean, streamedDownload?: boolean }} [record]
 * @returns {{ wanted: Set<number>, whole: boolean, wholePackFallback: boolean, usedFileIndexHint: boolean, hintStatuses: string[] }}
 *   `whole`: every video is wanted because none was named. `wholePackFallback` (the name is from when every video was taken
 *   then): an episode was named, the release has several videos and no file matched it. NONE of them is taken for it (owner:
 *   "by default you should only download the episode"; until 2026-11-12 every video of the pack came down instead). The
 *   download's row says so and lists the videos, each with "Download this file too"; a release with one video is taken as it is, and so
 *   is a film among its extras (anime/filmFile.js).
 */
export function wantedFiles (files, record = {}) {
  const list = Array.isArray(files) ? files : []
  const refused = new Set(dangerousTorrentFileIndexes(list))
  const isPlayable = playableTest(list)
  const videos = list.flatMap((file, index) => file && !file._destroyed && !refused.has(index) && isPlayable(file) ? [index] : [])
  const isVideo = new Set(videos)
  // Sound files are found by their names as videos are when there is nothing else to play.
  const named = videos.some((index) => !isVideoFilePath(pathOf(list[index]))) ? list.map((file, index) => ({ path: pathOf(file) + (isVideo.has(index) ? '.mp4' : ''), length: file?.length })) : list
  const intents = Array.isArray(record.intents) ? record.intents : []
  const wanted = new Set()
  const hintStatuses = []
  let usedFileIndexHint = false
  let wholePackFallback = false
  let fallbackToVideos = false
  for (const intent of intents) {
    // The server's proven files when the request carries them (still at their index and path), else the episodes by file name.
    const selection = intentFileSelection(named, intent)
    if (selection.fileIndexHintStatus !== 'absent') hintStatuses.push(selection.fileIndexHintStatus)
    if (selection.usedFileIndexHint) usedFileIndexHint = true
    const matches = selection.selectedFileIndexes.filter((index) => isVideo.has(index))
    if (!matches.length) {
      // Nothing of this one request matched. Another request's file never stands in for it. One video is the only thing the
      // release can be wanted for: taken. Of several, none: which one is the episode is the viewer's to say, and a guess would
      // download the wrong episode, or all of a pack, unasked.
      if ((intent?.wantedEpisodes?.length || intent?.fileIndexHints?.length) && videos.length) {
        if (videos.length === 1) fallbackToVideos = true
        else wholePackFallback = true
      }
      continue
    }
    for (const index of matches) wanted.add(index)
  }
  const whole = !intents.length && !(record.streamOnly && record.streamedDownload)
  if (whole || fallbackToVideos) for (const index of videos) wanted.add(index)
  for (const index of indexList(record.played)) if (isVideo.has(index)) wanted.add(index)
  // A dropped row is the viewer's decision about that one file, whatever asked for it.
  for (const index of indexList(record.dropped)) wanted.delete(index)
  return { wanted, whole, wholePackFallback, usedFileIndexHint, hintStatuses: [...new Set(hintStatuses)] }
}

/**
 * Every file a download ends up holding: its wanted videos, the subtitle, font and audio files that belong to them
 * (`episodeCompanions`), and the files the viewer brought in. Every other file of the release is left out. Nothing when neither a
 * video is wanted nor a file brought in. A dangerous file is never held, brought in or not, and a file of a type Windows acts on
 * (`canBeBroughtIn`) is never brought in.
 * A torrent with no video at all is held the same way: its subtitle, font and audio files, and what the viewer brings in.
 * @param {any[]} files @param {Iterable<number>} wanted
 * @param {{ broughtIn?: Iterable<number> }} [opts] `broughtIn`: files the viewer asked for by hand in the Downloads list
 * @returns {Set<number>}
 */
export function deliveredFiles (files, wanted, opts = {}) {
  const list = Array.isArray(files) ? files : []
  const refused = new Set(dangerousTorrentFileIndexes(list))
  const keep = new Set(indexList(wanted))
  const live = list.flatMap((file, index) => file && !file._destroyed && !refused.has(index) ? [index] : [])
  const isPlayable = playableTest(list)
  const hasVideo = live.some((index) => isPlayable(list[index]))
  const alive = new Set(live)
  // No video at all (music, pictures, a pasted torrent of anything): its subtitle, font and audio files, and what is brought in.
  const held = hasVideo ? new Set(live.filter((index) => keep.has(index))) : new Set(live.filter((index) => sideFileKind(pathOf(list[index]))))
  for (const index of episodeCompanions(list, held)) held.add(index)
  for (const index of indexList(opts?.broughtIn)) if (alive.has(index) && canBeBroughtIn(pathOf(list[index]))) held.add(index)
  return held
}

/**
 * The files of a release that are not its videos, for the Downloads list (the videos are its episode rows): what each is, whether
 * it comes with the episode, was brought in, is left out, or is a kind the app never writes.
 * @param {Array<{ path?: string, name?: string, length?: number, downloaded?: number, done?: boolean }>} files
 * @param {Iterable<number>} wanted @param {{ broughtIn?: Iterable<number>, limit?: number }} [opts]
 * @returns {{ rows: Array<{ index: number, path: string, name: string, size: number, kind: 'subtitle' | 'font' | 'audio' | 'other',
 *   state: 'blocked' | 'downloaded' | 'downloading' | 'ask' | 'not_downloaded', ask?: 'archive' | 'file', withEpisode: boolean, broughtIn: boolean, downloaded: number }>, more: number }}
 *   state `ask`: not downloaded, and brought in only after the viewer confirmed; the row's `ask` says which question it gets.
 *   `more`: how many rows past `limit` (300) were left off.
 */
export function otherFileRows (files, wanted, opts = {}) {
  const list = Array.isArray(files) ? files : []
  const refused = new Set(dangerousTorrentFileIndexes(list))
  const isPlayable = playableTest(list)
  const held = deliveredFiles(list, wanted, opts)
  const companions = episodeCompanions(list, [...held].filter((index) => isPlayable(list[index])))
  const brought = new Set(indexList(opts?.broughtIn))
  const limit = Number.isInteger(opts?.limit) && Number(opts?.limit) >= 0 ? Number(opts?.limit) : 300
  const rows = []
  let more = 0
  for (const [index, file] of list.entries()) {
    if (!file || /** @type {any} */ (file)._destroyed) continue
    const path = pathOf(file).split('\\').join('/')
    const blocked = refused.has(index) || !canBeBroughtIn(pathOf(file))
    if (!blocked && isPlayable(file)) continue
    if (rows.length >= limit) { more++; continue }
    const size = Number(file.length) || 0
    // A blocked file counts as complete inside the engine so the rest can finish; nothing of it is ever on disk.
    const downloaded = blocked ? 0 : file.done ? size : Math.min(size, Math.max(0, Number(file.downloaded) || 0))
    rows.push({
      index,
      path,
      // The name it will be written under ("evil.exe/:" is the file evil.exe), so the list never shows another name than the disk.
      name: writtenFileName(path) || path.split('/').pop() || path,
      size,
      kind: sideFileKind(path) || 'other',
      state: blocked ? 'blocked' : file.done ? 'downloaded' : held.has(index) ? 'downloading' : bringInAnswer(path) === 'ask' ? 'ask' : 'not_downloaded',
      // Which question an asked-about file gets: 'archive' or 'file' (`bringInQuestion`).
      ...(!blocked && !file.done && !held.has(index) && bringInQuestion(path) ? { ask: bringInQuestion(path) } : {}),
      withEpisode: !blocked && companions.has(index),
      broughtIn: !blocked && brought.has(index),
      downloaded
    })
  }
  return { rows, more }
}

/**
 * The files to select right now.
 * @param {any[]} files @param {Iterable<number>} wanted `wantedFiles(...).wanted`
 * @param {{ paused?: boolean, held?: boolean, current?: boolean, streamedDownload?: boolean, watchedIndex?: number, watching?: boolean, broughtIn?: Iterable<number> }} [state]
 *   `paused`: the viewer paused it. `held`: a higher-priority download goes first. `current`: it is loaded in the player.
 *   `watchedIndex`: the file of this torrent being watched, else -1. `watching`: a watched file, of any torrent, is not whole yet.
 *   `broughtIn`: files the viewer brought in by hand.
 * @returns {Set<number>}
 */
export function selectedFiles (files, wanted, state = {}) {
  const watched = Number.isInteger(state.watchedIndex) && state.watchedIndex >= 0 ? state.watchedIndex : -1
  if (state.paused) return new Set()
  // The watched file gets the whole connection until it is complete.
  if (state.streamedDownload && state.watching) return watched >= 0 ? new Set([watched]) : new Set()
  if (!state.current && state.held) return new Set()
  // Loaded in the player with nothing chosen to watch yet: wait for the choice.
  if (state.current && state.streamedDownload && watched < 0) return new Set()
  const selected = deliveredFiles(files, wanted, { broughtIn: state.broughtIn })
  if (watched >= 0) selected.add(watched)
  return selected
}

/**
 * How far a download is, over the files it is wanted for (`deliveredFiles`), not over the torrent: WebTorrent calls a torrent done
 * only when every file is, so a pack taken for one episode would never finish.
 * @param {Array<{ length?: number, downloaded?: number, done?: boolean }>} files @param {Iterable<number>} wanted
 * @param {{ broughtIn?: Iterable<number> }} [opts] files the viewer brought in count too; files left out never count as missing
 * @returns {{ size: number, downloaded: number, progress: number, done: boolean }}
 */
export function wantedProgress (files, wanted, opts = {}) {
  const list = Array.isArray(files) ? files : []
  const delivered = [...deliveredFiles(list, wanted, opts)]
  let size = 0
  let downloaded = 0
  let done = delivered.length > 0
  for (const index of delivered) {
    const file = list[index]
    const length = Number(file?.length) || 0
    size += length
    downloaded += file?.done ? length : Math.min(length, Math.max(0, Number(file?.downloaded) || 0))
    if (!file?.done) done = false
  }
  return { size, downloaded, progress: done ? 1 : size > 0 ? Math.min(downloaded / size, 0.999) : 0, done }
}

/**
 * A saved torrent's files with how much of each is held, read off its saved piece map: the same shape `wantedProgress` takes from
 * a loaded torrent.
 * @param {{ files?: any[], pieceLength?: number, length?: number, pieces?: any[], _bitfield?: ArrayBufferLike | ArrayLike<number> }} entry
 */
export function savedFiles (entry) {
  const files = Array.isArray(entry?.files) ? entry.files : []
  const pieceLength = Number(entry?.pieceLength) || 0
  const pieceCount = entry?.pieces?.length || 0
  const total = Number(entry?.length) || 0
  const bits = entry?._bitfield ? new Uint8Array(entry._bitfield) : null
  const has = (piece) => !!bits && !!(bits[piece >> 3] & (1 << (7 - (piece & 7))))
  return files.map((file) => {
    const length = Number(file?.length) || 0
    const offset = Number(file?.offset) || 0
    if (!length) return { path: file?.path, name: file?.name, length, offset, downloaded: 0, done: true }
    if (!pieceLength || !pieceCount) return { path: file?.path, name: file?.name, length, offset, downloaded: 0, done: false }
    const first = Math.floor(offset / pieceLength)
    const last = Math.floor((offset + length - 1) / pieceLength)
    let downloaded = 0
    let done = true
    for (let piece = first; piece <= last; piece++) {
      if (!has(piece)) { done = false; continue }
      const from = Math.max(offset, piece * pieceLength)
      const to = Math.min(offset + length, piece === pieceCount - 1 ? total : (piece + 1) * pieceLength)
      downloaded += Math.max(0, to - from)
    }
    return { path: file?.path, name: file?.name, length, offset, downloaded, done }
  })
}
