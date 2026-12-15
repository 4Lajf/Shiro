/**
 * Runtime in-app Anime Notes coordinator built on top of `animeNotesCore.js`.
 * Keeps Shiru's short in-app show notes strictly separate from AniList `notes`,
 * MyAnimeList `comments`, and LocalList list-entry `notes`, with instant local persistence
 * and live UI reactivity across Home, Schedule, Library, Details, and ShowContextMenu.
 */
import { writable } from 'simple-store-svelte'
import { mediaCache } from '@/modules/cache.js'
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

/** Monotonic version counter bumped whenever any in-app note is saved, so all surfaces react immediately. */
export const notesVersion = writable(0)

/** Singleton editor state for `<AnimeNoteModal />` mounted once in `App.svelte`. */
export const noteEditorState = writable(null)

/**
 * A show's in-app note as it is now (strictly separate from AniList/MAL/LocalList `mediaListEntry.notes`).
 * @param {any} media
 * @returns {string}
 */
export function liveNoteOf (media) {
  if (media?.id == null) return ''
  const raw = localNotesMap[String(media.id)]?.text
  return typeof raw === 'string' ? raw : ''
}

/**
 * Open the in-app note editor for a show from anywhere in the app.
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
 * The shows with an in-app note on this device, by AniList id.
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
 * Gather all distinct in-app note labels saved in Shiru (never mixing AniList/MAL list notes).
 * @param {any[]} [extraEntries]
 * @param {{ limit?: number }} [opts]
 */
export function getKnownNoteLabels (extraEntries = [], opts = {}) {
  const localEntries = Object.entries(localNotesMap).map(([id, entry]) => ({
    id: `local-${id}`,
    text: entry?.text || '',
    updatedAt: entry?.updatedAt || 0
  }))
  return collectKnownNoteLabels([...(extraEntries || []), ...localEntries], opts)
}

/**
 * Save (or clear with `''`) a show's in-app note locally in Shiru.
 * Never alters AniList/MAL/LocalList list-entry notes or list status.
 * @param {any} media
 * @param {string} nextNoteText
 * @returns {Promise<{ ok: boolean, notes: string, addedToPlanning: boolean }>}
 */
export async function saveAnimeNote (media, nextNoteText) {
  if (!media?.id) return { ok: false, notes: '', addedToPlanning: false }
  const cleanNote = String(nextNoteText || '').slice(0, MAX_NOTE_LENGTH)
  const key = String(media.id)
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
