/**
 * One MyAnimeList sign-in on a PC and its paired TV (the TV takes it from the PC). MyAnimeList takes each renewal key once, so
 * whichever of the two renews first leaves the other with a used one. So they tell each other: the PC hands out its newest, and a TV
 * brings back the one it renewed, or asks for the PC's newer one before it says "expired".
 *
 * Filled in by settings.js (the sign-ins kept here) and remoteServer/client.js (the way to the PC), which cannot import each other for it.
 */
const renewedListeners = new Set()

export const signInNews = {
  /** @param {(profile: any) => void} fn called after this device renewed a sign-in itself */
  onRenewed (fn) { renewedListeners.add(fn) },
  /** @param {any} profile */
  renewed (profile) {
    for (const fn of renewedListeners) {
      try { fn(profile) } catch {}
    }
  },
  /** A newer one of this sign-in from the paired PC, or null. @type {(profile: any) => Promise<any>} */
  askNewer: async () => null,
  /** Keeps one that arrived in place of the same account's older one. @type {(incoming: any) => Promise<boolean>} */
  take: async () => false,
  /** The MyAnimeList sign-ins kept here. @type {() => any[]} */
  kept: () => []
}

/** Both of one account already: whether `incoming` was renewed after `own`. @param {any} incoming @param {any} own */
export function isNewerSignIn (incoming, own) {
  return !!incoming?.refresh && !incoming.reauth && incoming.refresh !== own?.refresh && (Number(incoming.refresh_in) || 0) > (Number(own?.refresh_in) || 0)
}
