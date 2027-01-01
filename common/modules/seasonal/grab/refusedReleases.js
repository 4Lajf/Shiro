/**
 * Releases the viewer's Download Server refused, where nothing else may fetch them ("regular downloads on error" is off). The engine
 * says it (torrent.js `onRefusedDownload`); before, the download just vanished and the next check picked the same release again.
 *
 * Its reason (relayServerConfig.js `relayRefusalReason`) decides two things:
 * - whether the release is left out of the episode's picks for a day, as one that lost to a second download is (besideRace.js
 *   `besideLost`): when it is about this release. A `limit` can be the release's size or the whole pass, so it is left out as well;
 * - whether the episode waits an hour before it is asked about again: when another release would fare no better (the pass, the disk).
 */
import { withLost } from './besideRace.js'

export const REFUSED_WAIT_MS = 60 * 60_000

/** The record's reason for what stops every release, not only this one. Any other: `server_refused`. @type {Record<string, 'server_pass_refused' | 'no_disk_space'>} */
const HOLDS = { pass: 'server_pass_refused', limit: 'server_pass_refused', no_space: 'no_disk_space' }

/** What was refused in this run, until it is asked for again: the word can come before the episode's record names the release. @type {Map<string, string>} */
const refused = new Map()
const lower = (v) => String(v || '').toLowerCase()

/** @param {string} hash @param {unknown} why */
export function noteRefused (hash, why) { if (hash) refused.set(lower(hash), String(why || 'other')) }
/** @param {string} hash */
export function forgetRefused (hash) { refused.delete(lower(hash)) }
/** @param {string} hash @returns {string | null} */
export const refusedAs = (hash) => refused.get(lower(hash)) || null

/** What the episode's record says then. @param {{ besideLost?: Record<string, number> } | null | undefined} ev @param {string} hash @param {unknown} why @param {number} [now] */
export function refusedRow (ev, hash, why, now = Date.now()) {
  return {
    status: /** @type {const} */ ('failed'),
    reason: /** @type {const} */ ((Object.hasOwn(HOLDS, String(why)) && HOLDS[String(why)]) || 'server_refused'),
    detail: undefined,
    beside: null,
    ...(why !== 'pass' && why !== 'no_space' ? { besideLost: withLost(ev, hash, now) } : {}),
    updatedAt: now
  }
}

/** Whether an automatic check still waits after such a refusal. @param {{ grabReason?: string | null, grabUpdatedAt?: number } | null | undefined} flags @param {number} [now] */
export const waitsAfterRefusal = (flags, now = Date.now()) => Object.values(HOLDS).includes(flags?.grabReason) && now - (Number(flags.grabUpdatedAt) || 0) < REFUSED_WAIT_MS
