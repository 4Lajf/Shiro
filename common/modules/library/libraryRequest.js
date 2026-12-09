import { writable } from 'simple-store-svelte'

/**
 * Navigation request into the Library page from elsewhere in the app (for example Home's
 * Continue Watching row opening Library on the Watching tab with matching sort and scope).
 * LibraryPage reads, applies, and clears it.
 *
 * @typedef {{
 *   status?: 'CURRENT' | 'PLANNING' | 'PAUSED' | 'COMPLETED' | 'DROPPED',
 *   sort?: 'recent' | 'behind' | 'title' | 'progress' | 'episodes' | 'watched' | 'size' | 'score' | 'note',
 *   asc?: boolean,
 *   availability?: 'all' | 'downloaded' | 'not_downloaded',
 *   behindOnly?: boolean,
 *   finishedOnly?: boolean
 * }} LibraryNavRequest
 *
 * @type {import('simple-store-svelte').Writable<LibraryNavRequest | null>}
 */
export const libraryRequest = writable(null)
