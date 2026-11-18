/**
 * The UI Kit's Library scene (R339): the app's own Library page (LibraryPage.svelte) on made-up lists, one stand-in per state.
 * Only the lists are made up; the page, its tabs, rows, details panel and words are the app's own.
 */
import { BUCKET_STATUSES } from '@/modules/library/lists.js'
import { media, mediaB, mediaC, mediaPlanning, mediaPaused, mediaCompleted, mediaDropped, makeMedia } from './fixtures.js'

export const LIBRARY_STATES = [
  { id: 'populated', label: 'Every tab' },
  { id: 'empty', label: 'Empty' },
  { id: 'loading', label: 'Loading' },
  { id: 'failed', label: 'Lists failed' },
  { id: 'signed-out', label: 'Signed out' }
]

const mediaRewatching = makeMedia({
  id: 900041,
  title: { userPreferred: 'Rewatching Showcase' },
  status: 'FINISHED',
  mediaListEntry: { id: 41, progress: 4, status: 'REPEATING', score: 8, repeat: 1 }
})

/** The lists as the app's loader gives them (lists.js `flattenUserLists`): a show in every tab, Watching with a rewatch. */
function madeUpLists () {
  const lists = Object.fromEntries(BUCKET_STATUSES.map((status) => [status, []]))
  for (const m of [media, mediaB, mediaC, mediaRewatching, mediaPlanning, mediaPaused, mediaCompleted, mediaDropped]) {
    lists[m.mediaListEntry.status].push(structuredClone(m))
  }
  return lists
}

/**
 * The page's `listSource` for a state.
 * @param {string} state one of LIBRARY_STATES' ids
 * @returns {{ hasList: () => boolean, loadLists: () => Promise<Record<string, any[]>> }}
 */
export function standInLists (state) {
  return {
    hasList: () => state !== 'signed-out',
    loadLists: () => {
      if (state === 'loading') return new Promise(() => {})
      if (state === 'failed') return Promise.reject(new Error('stand-in: the lists did not load'))
      return Promise.resolve(state === 'empty' ? Object.fromEntries(BUCKET_STATUSES.map((status) => [status, []])) : madeUpLists())
    }
  }
}
