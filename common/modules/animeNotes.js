/**
 * Runtime Anime Notes coordinator built on top of `animeNotesCore.js`.
 * Unifies reading, editing, saving, and live UI reactivity across Home, Schedule,
 * Library, Details, ShowContextMenu, and Scoring with ONE single source of truth.
 */
import { writable } from 'simple-store-svelte'
import { mediaCache } from '@/modules/cache.js'
import { localList } from '@/modules/localList/index.js'
import Helper from '@/modules/providers/helper.js'
import { anilistClient } from '@/modules/providers/anilist/anilist.js'
import { toast } from 'svelte-sonner'
import {
  MAX_NOTE_LENGTH,
  MAX_LABEL_LENGTH,
  NOTE_HUES,
  normalizeNoteKey,
  noteOf,
  resolveLiveNote,
  parseAnimeNote,
  composeAnimeNote,
  noteHueFor,
  collectKnownNoteLabels,
  buildNoteVariables,
  compareByNote,
  matchesNoteFilter
} from './animeNotesCore.js'

export {
  MAX_NOTE_LENGTH,
  MAX_LABEL_LENGTH,
  NOTE_HUES,
  normalizeNoteKey,
  noteOf,
  resolveLiveNote,
  parseAnimeNote,
  composeAnimeNote,
  noteHueFor,
  collectKnownNoteLabels,
  buildNoteVariables,
  compareByNote,
  matchesNoteFilter
}

const LOCAL_NOTES_KEY = 'shiru-local-anime-notes'

/** @returns {Record<string, { text: string, updatedAt: number }>} */
function readLocalNotes () {
  try {
    if (typeof localStorage === 'undefined') return {}
    const raw = localStorage.getItem(LOCAL_NOTES_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

/** @param {Record<string, { text: string, updatedAt: number }>} map */
function writeLocalNotes (map) {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(LOCAL_NOTES_KEY, JSON.stringify(map))
  } catch {}
}

let localNotesMap = readLocalNotes()

/** Monotonic version counter bumped whenever any note is saved, so all surfaces react immediately. */
export const notesVersion = writable(0)

localList.onChange?.(({ source }) => {
  if (source === 'remote') notesVersion.update((n) => n + 1)
})

/** Singleton editor state for `<AnimeNoteModal />` mounted once in `App.svelte`. */
export const noteEditorState = writable(null)

/**
 * A show's note as it is now. Checks the live list entry in mediaCache / media first, then
 * falls back to Shiru's local-only note store (for shows not on any list, so notes never alter list status).
 * @param {any} media
 * @returns {string}
 */
export function liveNoteOf (media) {
  const own = noteOf(media)
  if (media?.id == null) return own
  const cached = mediaCache.value?.[media.id]
  const cachedNotes = cached && cached !== media ? cached.mediaListEntry?.notes : undefined
  const localText = localNotesMap[String(media.id)]?.text
  return resolveLiveNote({ own, cachedNotes, localText })
}

/**
 * Open the unified note editor for a show from anywhere in the app.
 * @param {any} media
 */
export function openNoteEditor (media) {
  if (!media?.id) return
  const latest = mediaCache.value?.[media.id] || media
  noteEditorState.set({ media: latest, openedAt: Date.now() })
}

export function closeNoteEditor () {
  noteEditorState.set(null)
}

/**
 * The shows with a note kept only on this device (shows on no list), by AniList id.
 * @returns {number[]}
 */
export function localNoteIds () {
  const ids = []
  for (const [id, entry] of Object.entries(localNotesMap)) {
    const n = Number(id)
    if (Number.isInteger(n) && n > 0 && String(entry?.text || '').trim()) ids.push(n)
  }
  return ids
}

/**
 * Gather all distinct note labels currently present in the app's media cache and local-only notes.
 * @param {any[]} [extraMedias]
 * @param {{ limit?: number }} [opts]
 */
export function getKnownNoteLabels (extraMedias = [], opts = {}) {
  const cached = Object.values(mediaCache.value || {})
  const localEntries = Object.entries(localNotesMap).map(([id, entry]) => ({
    id: `local-${id}`,
    mediaListEntry: { notes: entry?.text || '', updatedAt: entry?.updatedAt || 0 }
  }))
  return collectKnownNoteLabels([...(extraMedias || []), ...cached, ...localEntries], opts)
}

/**
 * Save (or clear with `''`) an anime's note without ever changing the show's media list status.
 * Shows already on a list sync their note via `Helper.entry` (preserving their existing status);
 * shows not on any list store their note locally in Shiru without adding them to Planning.
 * @param {any} media
 * @param {string} nextNoteText
 * @returns {Promise<{ ok: boolean, notes: string, addedToPlanning: boolean }>}
 */
export async function saveAnimeNote (media, nextNoteText) {
  if (!media?.id) return { ok: false, notes: '', addedToPlanning: false }
  const cached = mediaCache.value?.[media.id] || media
  const localEntry = !Helper.isAuthorized() ? localList.get?.(media.id) : null
  const effectiveEntry = cached?.mediaListEntry?.status
    ? cached.mediaListEntry
    : (media?.mediaListEntry?.status ? media.mediaListEntry : (localEntry?.status ? localEntry : null))
  const latest = effectiveEntry && !cached?.mediaListEntry?.status
    ? { ...cached, mediaListEntry: effectiveEntry }
    : cached
  const wasOnList = Boolean(latest?.mediaListEntry?.status)
  const cleanNote = String(nextNoteText || '').slice(0, MAX_NOTE_LENGTH)

  // Unlisted shows keep notes locally so saving a note never changes the show's media list status.
  if (!wasOnList) {
    const key = String(latest.id)
    const nextMap = { ...localNotesMap }
    if (cleanNote.trim()) {
      nextMap[key] = { text: cleanNote, updatedAt: Math.floor(Date.now() / 1000) }
    } else {
      delete nextMap[key]
    }
    localNotesMap = nextMap
    writeLocalNotes(nextMap)
    notesVersion.update((n) => n + 1)
    return { ok: true, notes: cleanNote, addedToPlanning: false }
  }

  const variables = buildNoteVariables(latest, cleanNote, { isAniAuth: Helper.isAniAuth() })
  try {
    const res = await Helper.entry(latest, variables)
    const savedEntry = res?.data?.SaveMediaListEntry || null
    if (!savedEntry) {
      toast.error(anilistClient.title(latest) || 'Could not save note', {
        description: 'Could not save the note right now. Check your connection and try again.',
        duration: 5_000
      })
      return { ok: false, notes: liveNoteOf(latest), addedToPlanning: false }
    }
    if (localNotesMap[String(latest.id)]) {
      const nextMap = { ...localNotesMap }
      delete nextMap[String(latest.id)]
      localNotesMap = nextMap
      writeLocalNotes(nextMap)
    }
    const mergedEntry = {
      ...(latest.mediaListEntry || {}),
      ...savedEntry,
      notes: savedEntry.notes !== undefined ? savedEntry.notes : cleanNote
    }
    mediaCache.update((cur) => ({
      ...cur,
      [latest.id]: {
        ...(cur[latest.id] || latest),
        mediaListEntry: mergedEntry
      }
    }))
    notesVersion.update((n) => n + 1)
    return { ok: true, notes: mergedEntry.notes, addedToPlanning: false }
  } catch (err) {
    console.error('[animeNotes] failed to save note', err)
    toast.error(anilistClient.title(latest) || 'Could not save note', {
      description: 'Could not save the note right now. Try again in a moment.',
      duration: 5_000
    })
    return { ok: false, notes: liveNoteOf(latest), addedToPlanning: false }
  }
}
