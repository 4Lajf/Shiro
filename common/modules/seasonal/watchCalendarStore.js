/**
 * My calendar: the leaf stores. Depends on nothing but `simple-store-svelte`, so the show menu and other always-mounted
 * surfaces can ask "does this show have a schedule?" without loading the calendar's shell (`watchCalendar.js`), which
 * publishes into these.
 */
import { writable } from 'simple-store-svelte'

/** Every schedule kept on this device (all accounts), as published by `watchCalendar.js`. */
export const watchPlans = writable(/** @type {any[]} */ ([]))

/** Bumped whenever something a calendar card reads changes (schedules, list entries, show data, Episode 0 checks). */
export const watchCalendarVersion = writable(0)

/** The open schedule editor (`WatchPlanModal`), or null. */
export const watchPlanEditorState = writable(/** @type {any} */ (null))

/** The one schedule each show's menu acts on, for the account signed in now (`selectPrimaryVisiblePlan`). */
export const visiblePlansByMedia = writable(/** @type {Map<number, any>} */ (new Map()))

/** Whether the signed-in AniList account's lists have loaded (`Helper.hasUserListData`). */
export const aniListsReady = writable(false)

/** Whether the signed-in MyAnimeList account's lists have loaded (`Helper.hasUserListData`). */
export const malListsReady = writable(false)

/**
 * Unresolved concurrent offline schedule conflicts detected during LAN or Remote Host merges.
 * Each item: `{ planId, mediaId, kind: 'edit' | 'delete', local, remote, winner, detectedAt }`.
 */
export const calendarConflicts = writable(/** @type {any[]} */ ([]))

/** Whether a show has a schedule visible on this device. @param {number | string | null | undefined} mediaId */
export function hasWatchPlan (mediaId) {
  const id = Number(mediaId)
  return Number.isInteger(id) && id > 0 && Boolean(visiblePlansByMedia.value?.has(id))
}

/**
 * Open the schedule editor.
 * @param {{ media?: any, mediaId?: number, planId?: string | null, mode?: 'add' | 'edit' | 'move' | 'add-extra', exKey?: string, fromExKey?: string, slotTime?: string | null, defaultDate?: string }} [opts]
 *   `planId`: the exact schedule; else the show's visible one, else a new one. `exKey` / `slotTime`: the session being moved.
 */
export function openWatchPlanEditor (opts = {}) {
  const mediaId = Number(opts.media?.id ?? opts.mediaId)
  const planId = opts.planId ?? (Number.isInteger(mediaId) && mediaId > 0 ? visiblePlansByMedia.value?.get(mediaId)?.id : null) ?? null
  watchPlanEditorState.set({
    ...opts,
    mediaId: Number.isInteger(mediaId) && mediaId > 0 ? mediaId : null,
    planId,
    mode: opts.mode || (planId ? 'edit' : 'add'),
    openedAt: Date.now()
  })
}

export function closeWatchPlanEditor () {
  watchPlanEditorState.set(null)
}

/**
 * Cycle-free bridge populated by `watchCalendar.js` so `remoteServer/client.js` and `hostBridge.js`
 * can sync `watchCalendar` without pulling `anime.js` / `sections.js` ahead of `settings.js`.
 */
const pendingChangeListeners = new Set()
export const calendarSyncBridge = {
  /** @type {() => any} */
  getSnapshot: () => null,
  /** @type {(incoming: any) => boolean} */
  applyRemote: () => false,
  /** @type {(snap?: any) => void} */
  markSynced: () => {},
  /** @type {(resets: any) => number} */
  clearSeenRatios: () => 0,
  /** @type {(fn: (e: { source: string }) => void) => () => void} */
  onChange: (fn) => {
    if (typeof fn !== 'function') return () => {}
    pendingChangeListeners.add(fn)
    return () => pendingChangeListeners.delete(fn)
  },
  /** @param {{ getSnapshot: () => any, applyRemote: (incoming: any) => boolean, markSynced?: (snap?: any) => void, clearSeenRatios: (resets: any) => number, onChange: (fn: any) => () => void }} impl */
  bind (impl) {
    this.getSnapshot = impl.getSnapshot
    this.applyRemote = impl.applyRemote
    if (typeof impl.markSynced === 'function') this.markSynced = impl.markSynced
    this.clearSeenRatios = impl.clearSeenRatios
    this.onChange = impl.onChange
    for (const fn of [...pendingChangeListeners]) {
      pendingChangeListeners.delete(fn)
      try { impl.onChange(fn) } catch {}
    }
  }
}
