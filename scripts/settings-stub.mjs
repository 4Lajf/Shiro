/** Stand-in for `@/modules/settings.js` under Node test runs. */
import { writable } from 'simple-store-svelte'

/** Only the keys seasonal search reads. */
export const defaultSettings = {
  adult: 'none',
  usenet: { enabled: false },
  torrentSpeed: 10,
  enableExternal: false
}

export const settings = writable({ ...defaultSettings })
export const sync = writable([])
export const profiles = writable([])
export const debugStore = writable('')
export let alToken = null
export let malToken = null

export function isAuthorized () { return false }
export function validateToken () { return false }
export async function confirmRefusal () { return 'unknown' }
export async function ensureAniListScoreFormat () {}
export async function refreshMalToken () {}
export async function swapProfiles () {}
