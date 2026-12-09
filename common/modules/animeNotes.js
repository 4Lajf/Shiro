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
  parseAnimeNote,
  composeAnimeNote,
  noteHueFor,
  collectKnownNoteLabels,
  buildNoteVariables,
  compareByNote,
  matchesNoteFilter
}

/** Monotonic version counter bumped whenever any note is saved, so all surfaces react immediately. */
export const notesVersion = writable(0)

localList.onChange?.(({ source }) => {
  if (source === 'remote') notesVersion.update((n) => n + 1)
})

/** Singleton editor state for `<AnimeNoteModal />` mounted once in `App.svelte`. */
export const noteEditorState = writable(null)

/**
 * A show's note as it is now. A screen may hold its own copy of a show (a Library row, the open show page): a note saved a
 * moment ago is in the app's show data before that copy is replaced, so that one is read when it carries a note.
 * @param {any} media
 * @returns {string}
 */
export function liveNoteOf (media) {
  const own = noteOf(media)
  if (media?.id == null) return own
  const cached = mediaCache.value?.[media.id]
  if (!cached || cached === media) return own
  const notes = cached.mediaListEntry?.notes
  if (notes === undefined) return own
  return typeof notes === 'string' ? notes : ''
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
 * Gather all distinct note labels currently present in the app's media cache (plus optional extra list).
 * @param {any[]} [extraMedias]
 * @param {{ limit?: number }} [opts]
 */
export function getKnownNoteLabels (extraMedias = [], opts = {}) {
  const cached = Object.values(mediaCache.value || {})
  return collectKnownNoteLabels([...(extraMedias || []), ...cached], opts)
}

/**
 * Save (or clear with `''`) an anime's note through the ONE unified list writer (`Helper.entry`),
 * keeping AniList, MyAnimeList, LocalList, Companion Sync, and mediaCache 100% in sync.
 * @param {any} media
 * @param {string} nextNoteText
 * @returns {Promise<{ ok: boolean, notes: string, addedToPlanning: boolean }>}
 */
export async function saveAnimeNote (media, nextNoteText) {
  if (!media?.id) return { ok: false, notes: '', addedToPlanning: false }
  const latest = mediaCache.value?.[media.id] || media
  const wasOnList = Boolean(latest?.mediaListEntry)
  const cleanNote = String(nextNoteText || '').slice(0, MAX_NOTE_LENGTH)

  // Clearing a note on a show that is not on any list is a clean no-op.
  if (!wasOnList && !cleanNote.trim()) {
    return { ok: true, notes: '', addedToPlanning: false }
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
      return { ok: false, notes: noteOf(latest), addedToPlanning: false }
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
    return { ok: true, notes: mergedEntry.notes, addedToPlanning: !wasOnList }
  } catch (err) {
    console.error('[animeNotes] failed to save note', err)
    toast.error(anilistClient.title(latest) || 'Could not save note', {
      description: 'Could not save the note right now. Try again in a moment.',
      duration: 5_000
    })
    return { ok: false, notes: noteOf(latest), addedToPlanning: false }
  }
}
