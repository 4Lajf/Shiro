/**
 * The watch on the Library's folders (half-built audit 2026-11-12, HB23).
 *
 * common/modules/library/index.js says "the folder watch and the manual Rescan cover it", and there was no folder watch: a
 * video put into a Library folder, or saved there by the viewer's Usenet app, counted as "on the device" only after the
 * Library was opened or Rescan pressed. This watches the folders and says "something changed" once the changes have settled;
 * the page then makes its quiet scan (which lists the folders itself: this never names a file to the page).
 *
 * Only a video file that appears, goes or is renamed counts, and it is told of when it is finished: a file still being
 * written (a copy from another drive, a Usenet program unpacking, the app's own download) is waited for, each file by itself,
 * so one long download never holds back the news of another file. "Finished" is: nothing happened to it for `settleMs`, and
 * its size was the same at two looks that far apart.
 *
 * A whole folder moved in or out on the same drive is told of by the system as one name, the folder's, with nothing of the videos
 * in it: a name that can be a folder is looked at too. One that is there brings its videos in as if each had appeared; one that
 * went may have held videos, and the scan finds out.
 */
import fs from 'node:fs'
import path from 'node:path'
import * as libraryFs from './libraryFs.js'

const MEDIA_EXT = new Set([...libraryFs.VIDEO_EXT, ...libraryFs.AUDIO_EXT])
/** Endings that are files and never a show's folder: their coming and going is no news. */
const OTHER_FILE_EXT = new Set([
  '.part', '.tmp', '.temp', '.crdownload', '.download', '.!qb', '.!ut', '.aria2', '.torrent', '.nzb', '.par2', '.sfv', '.md5',
  '.srt', '.ass', '.ssa', '.vtt', '.sub', '.idx', '.sup', '.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.ico',
  '.txt', '.nfo', '.log', '.json', '.xml', '.html', '.pdf', '.cue', '.url', '.lnk', '.ini', '.db', '.zip', '.rar', '.7z', '.exe',
  '.ttf', '.otf', '.ignore', '.plexignore', '.nomedia'
])
const extOf = (name) => path.extname(name).toLowerCase()
/** The videos and audio files in a folder and the folders inside it. @param {string} folder @returns {Promise<string[]>} */
const mediaIn = async (folder) => (await fs.promises.readdir(folder, { recursive: true }))
  .filter((name) => MEDIA_EXT.has(extOf(name))).map((name) => path.join(folder, name))
/** The most folders watched at once (the download folder, the app's own, and the ones the viewer added). */
export const MOST_WATCHED = 32
/** The most files waited for at once; with more, the ones already waited for bring the telling (the scan lists every file). */
export const MOST_WAITED_FOR = 2_000

/**
 * @param {{
 *   onChange: () => void,
 *   watch?: typeof fs.watch,
 *   stat?: (file: string) => Promise<{ size: number, isDirectory?: () => boolean }>,
 *   list?: (folder: string) => Promise<string[]>,
 *   settleMs?: number,
 *   apartMs?: number,
 *   now?: () => number
 * }} o `onChange`: a video appeared or went in a watched folder, and is finished; `settleMs`: how long a file must be still
 *   (twice, with the same size) before it is told of; `apartMs`: the least time between two tellings
 */
export function makeLibraryWatch ({ onChange, watch = fs.watch, stat = fs.promises.stat, list = mediaIn, settleMs = 5_000, apartMs = 60_000, now = Date.now, allowUncRoot = null }) {
  /** @type {Map<string, { close: () => void }>} */
  const watchers = new Map()
  /** The files that appeared, went or were renamed and are not told of yet: full path to when something last happened to it and its size at the last look. `other`: no video by its name, so perhaps a folder. @type {Map<string, { root: string, at: number, size?: number, other?: boolean }>} */
  const waited = new Map()
  let timer = null
  let looking = false
  let saidAt = -Infinity
  let closed = false

  /** The next look: when the file waited for longest may be still, and not sooner than `apartMs` after the last telling. */
  const plan = () => {
    if (closed || looking || timer || !waited.size) return
    let first = Infinity
    for (const entry of waited.values()) first = Math.min(first, entry.at)
    timer = setTimeout(look, Math.max(first + settleMs - now(), saidAt + apartMs - now(), 20))
    timer.unref?.()
  }
  const look = async () => {
    timer = null
    if (closed) return
    looking = true
    let finished = 0
    // One clock reading for the whole look: files looked at together stay together, so a burst is told of once even when
    // the looks at its files take uneven times (a slow first look, a busy machine).
    const lookedAt = now()
    try {
      for (const [file, entry] of [...waited]) {
        const at = entry.at
        if (lookedAt - at < settleMs) continue
        let size = -1 // not there (it went, or was renamed away)
        let inside = null
        try {
          const found = await stat(file)
          size = Number(found.size)
          if (entry.other) inside = found.isDirectory?.() ? await list(file) : []
        } catch (_) {
          if (size !== -1) inside = []
        }
        if (closed) return
        if (waited.get(file) !== entry || entry.at !== at) continue // something happened to it meanwhile
        if (inside) {
          // Its videos are waited for like any other: one still being copied is not told of early.
          waited.delete(file)
          for (const video of inside) if (!waited.has(video) && waited.size < MOST_WAITED_FOR) waited.set(video, { root: entry.root, at: lookedAt })
          continue
        }
        if (entry.size === size) {
          waited.delete(file)
          finished++
        } else {
          entry.size = size
          entry.at = lookedAt
        }
      }
    } finally {
      looking = false
    }
    if (finished) {
      saidAt = now()
      try { onChange() } catch (_) {}
    }
    plan()
  }
  const seen = (root) => (event, file) => {
    if (closed || !watchers.has(root) || typeof file !== 'string' || !file || OTHER_FILE_EXT.has(extOf(file))) return
    const full = path.join(root, file)
    const entry = waited.get(full)
    // 'rename': a name appeared, went or changed. 'change': a file's content is being written, which is news only for a file
    // already waited for (it is not finished yet).
    if (entry) entry.at = now()
    else if (event === 'rename' && waited.size < MOST_WAITED_FOR) waited.set(full, { root, at: now(), ...(MEDIA_EXT.has(extOf(file)) ? {} : { other: true }) })
    else return
    plan()
  }
  const stop = (root) => {
    try { watchers.get(root)?.close() } catch (_) {}
    watchers.delete(root)
    for (const [file, entry] of [...waited]) if (entry.root === root) waited.delete(file)
  }

  return {
    /**
     * The folders to watch from now on: those no longer named are let go, new ones are watched. A folder that is not there
     * or cannot be watched is left out (it is tried again the next time the folders are named).
     * @param {unknown} roots @returns {string[]} the folders watched now
     */
    set (roots) {
      if (closed) return []
      const wanted = [...new Set((Array.isArray(roots) ? roots : [])
        .filter((root) => typeof root === 'string' && root.trim() && path.isAbsolute(root))
        .map((root) => path.resolve(root))
        .filter((root) => !libraryFs.isUncOrDevicePath(root) || (typeof allowUncRoot === 'function' && allowUncRoot(root)))
      )].slice(0, MOST_WATCHED)
      for (const root of [...watchers.keys()]) if (!wanted.includes(root)) stop(root)
      for (const root of wanted) {
        if (watchers.has(root)) continue
        try {
          const watcher = watch(root, { recursive: true, persistent: false }, seen(root))
          watchers.set(root, watcher)
          watcher.on?.('error', () => stop(root))
        } catch (_) {
          // Not there (yet), or not a folder this system can watch.
        }
      }
      return [...watchers.keys()]
    },
    /** The folders watched now. */
    watched: () => [...watchers.keys()],
    /** The app is closing. */
    close () {
      closed = true
      if (timer) clearTimeout(timer)
      timer = null
      for (const root of [...watchers.keys()]) stop(root)
    }
  }
}

/**
 * The app's two calls for it: the page names the Library's folders ('common:watchLibraryFolders', answered with how many are
 * watched), and the window that named them last is sent 'common:onLibraryFoldersChanged', with nothing in it, when a video
 * appeared or went there.
 * @param {{ handle: (channel: string, listener: (event: any, ...args: any[]) => any) => void }} ipcMain
 * @param {{ watch?: typeof fs.watch, settleMs?: number, apartMs?: number }} [options] as `makeLibraryWatch`
 */
export function serveLibraryWatch (ipcMain, options = {}) {
  let page = null
  const fromApp = typeof options.fromApp === 'function' ? options.fromApp : null
  const libraryWatch = makeLibraryWatch({
    ...options,
    allowUncRoot: options.allowUncRoot || ((root) => libraryFs.isLexicallyInRegisteredRoots(root)),
    onChange: () => { try { if (page && !page.isDestroyed?.()) page.send('common:onLibraryFoldersChanged') } catch (_) {} }
  })
  ipcMain.handle('common:watchLibraryFolders', (event, roots) => {
    if (fromApp && !fromApp(event)) return 0
    page = event.sender
    return libraryWatch.set(roots).length
  })
  return libraryWatch
}
