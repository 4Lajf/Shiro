/**
 * A file only played from the release window is listed in the Library by its episodes too (owner R325; item
 * p1-1-27-played-file-in-library). A download's proof of what a file holds is written by the engine only for a download (a
 * delivery intent); a play gets none, so a file holding several episodes was listed as the one episode asked. The release window
 * knows better at Play: the server proved that row's file and stated what it holds (`selectedFiles[].joined`). That statement,
 * read the one way the app reads it (torrentDelivery.js `servedFileIndexHints`, joinedFile.js `catalogueSpan`), is kept here per
 * download, and the Library counts the download for each episode the file holds (library/index.js).
 *
 * Only the server's own statement on exactly one proven file is kept; a row with no proof, or several files, keeps nothing (as
 * before). Nothing here changes what is fetched, played or kept on disk. Kept in this install's storage
 * (`shiru.library.playedFiles`), newest 300.
 *
 * Selftest: scripts/played-file-in-library-selftest.mjs.
 */
import { servedFileIndexHints } from '../torrentDelivery.js'
import { provenSpan } from '../anime/joinedFile.js'

const KEY = 'shiru.library.playedFiles'
const KEEP = 300

/**
 * What a play from the release window proves its file holds: `{ mediaId, span }`, or null.
 * @param {any} delivery the row's delivery (`result.delivery`: `selectedFiles` with `joined`)
 * @param {{ media?: { id?: number }, episode?: number } | null | undefined} search the show and episode the window was opened for
 */
export function playedSpan (delivery, search) {
  const mediaId = Number(search?.media?.id)
  if (!Number.isInteger(mediaId) || mediaId <= 0) return null
  const selected = Array.isArray(delivery?.selectedFiles) ? delivery.selectedFiles : []
  if (selected.length !== 1) return null
  const hints = servedFileIndexHints(selected, search?.episode ?? null)
  const span = hints.length === 1 ? provenSpan(hints[0].span) : null
  return span ? { mediaId, span } : null
}

/**
 * A download's record with the played file's episodes added, when it is still filed under that show (a record the viewer moved to
 * another show, or one with no show, is left as it is).
 * @param {any} item the download's record (animehash.js `getId`) @param {{ mediaId: number, span: { first: number, last: number } } | null | undefined} played
 */
export function withPlayedSpan (item, played) {
  if (!item || !played) return item
  const files = Array.isArray(item.files) ? item.files : []
  const filedThere = item.mediaId === played.mediaId || files.some((f) => f?.mediaId === played.mediaId)
  if (!filedThere) return item
  const own = files.length ? files : (item.mediaId ? [{ mediaId: item.mediaId, episode: item.episode }] : [])
  return { ...item, files: [...own, { mediaId: played.mediaId, episode: played.span.first, span: played.span, played: true }] }
}

/** @param {{ load: () => any, save: (v: any) => void, now?: () => number }} io */
export function createPlayedFiles ({ load, save, now = Date.now }) {
  const read = () => { try { const v = load(); return v && typeof v === 'object' && !Array.isArray(v) ? v : {} } catch { return {} } }
  return {
    /** Keep what a play proves of its file. @param {unknown} hash @param {any} search @param {any} delivery */
    remember (hash, search, delivery) {
      const key = String(hash || '').trim().toLowerCase()
      const played = key ? playedSpan(delivery, search) : null
      if (!played) return false
      const all = read()
      all[key] = { ...played, at: now() }
      const newest = Object.entries(all).sort((a, b) => (b[1]?.at || 0) - (a[1]?.at || 0)).slice(0, KEEP)
      try { save(Object.fromEntries(newest)) } catch {}
      return true
    },
    /** @param {unknown} hash */
    of (hash) {
      const v = read()[String(hash || '').trim().toLowerCase()]
      const span = provenSpan(v?.span)
      return span && Number.isInteger(v?.mediaId) ? { mediaId: v.mediaId, span } : null
    }
  }
}

export const playedFiles = createPlayedFiles({
  load: () => JSON.parse(globalThis.localStorage?.getItem(KEY) || 'null'),
  save: (v) => globalThis.localStorage?.setItem(KEY, JSON.stringify(v))
})

/** The release window's Play (ReleaseSearch.svelte): keep what the played row's proven file holds. */
export const rememberPlayedFile = (hash, search, delivery) => playedFiles.remember(hash, search, delivery)
/** A download's record with its played file's episodes (library/index.js). */
export const withPlayedFile = (hash, item) => withPlayedSpan(item, playedFiles.of(hash))
