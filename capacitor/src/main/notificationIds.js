const KEY = 'shiro-last-notification-id'
const FIRST = 1_000_000_000 // above those of the "My calendar" reminders (preload.js)
const LAST = 2_147_000_000 // Android's ids are 32-bit
let last = 0

/**
 * An id for a notification that no earlier one has, also after a restart: Android replaces a notification still on the screen
 * when a new one has its id. Counted on from the last one; without a stored one, from the time.
 */
export function nextNotificationId () {
  let stored = 0
  try { stored = Number(localStorage.getItem(KEY)) || 0 } catch {}
  const previous = Math.max(last, stored)
  last = previous >= FIRST && previous < LAST ? previous + 1 : FIRST + Math.floor(Date.now() / 1000) % (LAST - FIRST)
  try { localStorage.setItem(KEY, String(last)) } catch {}
  return last
}
