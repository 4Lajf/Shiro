/**
 * One kind of Watch Together at a time (coordinator 2026-11-10): joining the online lobby leaves a Syncplay room and connecting to
 * Syncplay leaves the online lobby, and the viewer is told which one was left. Each kind registers how to leave itself.
 */
import { toast } from 'svelte-sonner'

/** @type {Map<'online' | 'syncplay', () => boolean | Promise<boolean>>} */
const leavers = new Map()
const LEFT = { online: 'Left the online lobby', syncplay: 'Left the Syncplay room' }

/**
 * How to leave this kind; returns whether there was something to leave.
 * @param {'online' | 'syncplay'} kind
 * @param {() => boolean | Promise<boolean>} leave
 */
export function registerLeave (kind, leave) {
  leavers.set(kind, leave)
}

/**
 * Before joining `kind`: leave the other kind, if in one.
 * @param {'online' | 'syncplay'} kind
 */
export async function claimWatchTogether (kind) {
  for (const [other, leave] of leavers) {
    if (other === kind) continue
    try {
      if (await leave()) toast.message(LEFT[other])
    } catch {}
  }
}
