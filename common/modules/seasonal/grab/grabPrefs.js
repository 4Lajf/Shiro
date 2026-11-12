/**
 * The viewer's own AutoGrab preferences read off the settings and the continuity record: the group a show is held to, and the quiet
 * hours. Not a judge: what the server ranks with is `rankPrefs.js`; this is what the app itself reads to ask (`lastUsed`), to state the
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
