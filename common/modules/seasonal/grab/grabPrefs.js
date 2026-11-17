/**
 * The viewer's own AutoGrab preferences read off the settings and the continuity record: the group a show is held to, the wait for
 * the last group (`lastGroupWait`), and the quiet hours. Not a judge: what the server ranks with is `rankPrefs.js`; this is what the app itself reads to ask (`lastUsed`), to state the
 * group on a poster (`groupTip.js`) and to stay quiet at night (`notify.js`, the poll).
 *
 * **Not a pure module.** `lastGroupFor` reads `localStorage`; Node selftests get it from `scripts/shiru-node-hooks.mjs`.
 */
import { lastGroupFor } from './groupAffinity.js'
import { foldGroupFamily } from './groupFold.js'

/**
 * The two group signals of a target, kept apart:
 * - `lastPlayedGroup`: what this show is actually being watched in. A run-level lock (a multi-episode download that settled on a
 *   group, `target.preferredGroup` naming another group than the pin) wins over the stored record.
 * - `preferredGroup`: the pinned per-mission setting (`autoGrabGroup` for AutoGrab, `preferredGroup` for the modal).
 * - `lastPlayedLine`: the resolution and size per episode that group was last taken in, when the record is of that group.
 * @param {{ anilistId?: number, groupScope?: 'autograb' | 'modal', preferredGroup?: string } | null | undefined} target
 * @param {{ perShow?: Record<string, any> } | null | undefined} settings
 * @returns {{ lastPlayedGroup: string, preferredGroup: string, lastPlayedLine?: { resolution: string | null, bytesPerEpisode: number | null } }}
 */
export function groupPreferencesFor (target, settings) {
  const per = settings?.perShow?.[/** @type {any} */ (target?.anilistId)]
  const scoped = String((target?.groupScope === 'autograb' ? per?.autoGrabGroup : per?.preferredGroup) || '').trim()
  // `workQueue` hands the pinned per-show group down as `target.preferredGroup` when no run lock is set: that value is the pin,
  // never the last-played group; only a run lock naming another group is one.
  const onTarget = String(target?.preferredGroup || '').trim()
  const runLock = onTarget && foldGroupFamily(onTarget) !== foldGroupFamily(scoped) ? onTarget : ''
  const record = lastGroupFor(target?.anilistId)
  const learned = String(record?.group || '').trim()
  const lastPlayedGroup = runLock || learned
  const lastPlayedLine = record && lastPlayedGroup && foldGroupFamily(learned) === foldGroupFamily(lastPlayedGroup) &&
    (record.resolution || Number(record.bytesPerEpisode) > 0)
    ? { resolution: record.resolution || null, bytesPerEpisode: Number(record.bytesPerEpisode) || null }
    : null
  return {
    lastPlayedGroup,
    preferredGroup: scoped,
    ...(lastPlayedLine ? { lastPlayedLine } : {})
  }
}

/**
 * The one group a target is held to: a group on the target (a run lock), else the mission's pinned group, else the show's last-used
 * group (shared by the modal and AutoGrab).
 * @param {{ anilistId?: number, groupScope?: 'autograb' | 'modal', preferredGroup?: string } | null | undefined} target
 * @param {{ perShow?: Record<string, any> } | null | undefined} settings
 * @returns {string}
 */
export function configuredGroup (target, settings) {
  const onTarget = String(target?.preferredGroup || '').trim()
  if (onTarget) return onTarget
  const per = settings?.perShow?.[/** @type {any} */ (target?.anilistId)]
  const scoped = target?.groupScope === 'autograb' ? per?.autoGrabGroup : per?.preferredGroup
  const pinned = String(scoped || '').trim()
  if (pinned) return pinned
  return String(lastGroupFor(target?.anilistId)?.group || '').trim()
}

/** The wait for the last group when the setting holds none (owner 2026-11-13, R334: "the default being 1h"). */
export const LAST_GROUP_WAIT_DEFAULT_MINS = 60
/** The longest wait the setting takes: a week, the server's own ceiling for a group wait (`groupLadderStepMins`). */
export const LAST_GROUP_WAIT_MAX_MINS = 10080

/**
 * The wait for the last group, in minutes, as the setting holds it (`lastGroupWaitMins`): whole minutes from 0 to a week; anything
 * else is the default hour.
 * @param {{ lastGroupWaitMins?: unknown } | null | undefined} settings
 */
export function lastGroupWaitMins (settings) {
  const raw = settings?.lastGroupWaitMins
  const n = raw == null || raw === '' ? NaN : Number(raw)
  return Number.isFinite(n) && n >= 0 ? Math.min(LAST_GROUP_WAIT_MAX_MINS, Math.round(n)) : LAST_GROUP_WAIT_DEFAULT_MINS
}

/**
 * The "Last group" setting of automatic downloads (owner 2026-11-13 R334, its words R495, "One after another" folded into it R426):
 * - "Prefer" (`groupPriority: 'equivalent'`, the default): the group the show was last taken in is waited for until the wait after
 *   the episode aired is over; then any good download is taken, listed or not.
 * - "Always wait" (`groupPriority: 'ladder'`): only your groups are taken, however long that takes (the server's group ladder; the
 *   pending-decisions banner asks after a day). The wait is not read.
 *
 * `waiting`: under "Prefer", the wait holds now (the show has a last group, the episode's airing time is known and the wait after it
 * is not over). A show with no last group, or an episode with no known airing time (an old show), has no wait. The wait is the
 * app's own (`lastGroupWaitMins`, never sent to the server). Pure: the clock is given.
 * @param {{ lastGroup?: string, airedAt?: unknown, settings?: { groupPriority?: string, lastGroupWaitMins?: unknown } | null, now?: number }} [o]
 *   `lastGroup`: `groupPreferencesFor(...).lastPlayedGroup`; `airedAt`: when the episode aired, in ms
 * @returns {{ mode: 'prefer' | 'wait', waiting: boolean, until: number | null }}
 */
export function lastGroupWait ({ lastGroup = '', airedAt = null, settings = null, now = Date.now() } = {}) {
  const mode = settings?.groupPriority === 'ladder' ? 'wait' : 'prefer'
  const aired = Number(airedAt)
  if (mode === 'wait' || !String(lastGroup || '').trim() || !Number.isFinite(aired) || aired <= 0) return { mode, waiting: false, until: null }
  const until = aired + lastGroupWaitMins(settings) * 60_000
  return { mode, waiting: now < until, until }
}

/**
 * The "Last group" setting's wait (owner 2026-11-13 R334, R495, R426): under "Prefer", an automatic download of another group than the
 * one the show was last taken in waits until the wait after the episode aired is over (`lastGroupWaitMins`, 1 hour by default), and is
 * recorded meanwhile as a `wrong_group` hold with its end (`heldUntil`), which the pending-decisions banner does not ask about. A
 * download by hand, a second download beside one, and the last group's own release are never held. null when nothing is held.
 * @param {any} target @param {{ group?: string | null, item?: any }} delivery @param {any} settings @param {number} [now]
 * @returns {{ reason: 'wrong_group', detail: { cause: string, waitingFor: string, heldUntil: number, transient: true } } | null}
 */
export function lastGroupHold (target, delivery, settings, now = Date.now()) {
  if (target?.userInitiated || target?.beside) return null
  const lastGroup = groupPreferencesFor(target, settings).lastPlayedGroup
  const wait = lastGroupWait({ lastGroup, airedAt: target?.airedAt, settings, now })
  if (!wait.waiting || wait.until == null) return null
  const group = String(delivery?.group || delivery?.item?.releaseGroup || '').trim()
  if (group && foldGroupFamily(group) === foldGroupFamily(lastGroup)) return null
  return { reason: 'wrong_group', detail: { cause: 'last_group_wait', waitingFor: lastGroup, heldUntil: wait.until, transient: true } }
}

/**
 * @param {Date | number} [now]
 * @param {{ start: string, end: string } | null | undefined} quietHours
 * @returns {boolean}
 */
export function inQuietHours (now = Date.now(), quietHours) {
  if (!quietHours?.start || !quietHours?.end) return false
  const d = new Date(now)
  const cur = d.getHours() * 60 + d.getMinutes()
  const [sh, sm] = quietHours.start.split(':').map(Number)
  const [eh, em] = quietHours.end.split(':').map(Number)
  if (![sh, sm, eh, em].every(Number.isFinite)) return false
  const start = sh * 60 + sm
  const end = eh * 60 + em
  if (start === end) return false
  if (start < end) return cur >= start && cur < end
  // overnight e.g. 22:00–06:00 wraps
  return cur >= start || cur < end
}

/**
 * How long until the quiet hours that hold now are over, in milliseconds; 0 outside them.
 * @param {Date | number} [now]
 * @param {{ start: string, end: string } | null | undefined} quietHours
 * @returns {number}
 */
export function msUntilQuietEnds (now = Date.now(), quietHours) {
  if (!inQuietHours(now, quietHours)) return 0
  const d = new Date(now)
  const [eh, em] = quietHours.end.split(':').map(Number)
  const cur = d.getHours() * 60 + d.getMinutes()
  const minutes = ((eh * 60 + em - cur) % 1440 + 1440) % 1440 || 1440
  return Math.max(1000, minutes * 60_000 - d.getSeconds() * 1000 - d.getMilliseconds())
}
