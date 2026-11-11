/**
 * A sign-in answer is taken only while a sign-in the viewer started in the app is waiting (security audit 2026-11-11, second
 * pass, row 34). The answer arrives as an app link (`shiru://alauth/…`, `shiru://malauth/…`), and any web page can carry such a
 * link: one click signed the viewer into whatever AniList account the link named, and the app then wrote the viewer's watching
 * into a stranger's list.
 *
 * Pressing a sign-in button (Profiles) opens the wait for that service; the first answer for it closes the wait and is taken. An
 * answer with no wait open, for the other service, or later than SIGN_IN_WAIT_MS is dropped. The wait is also kept in the
 * browser's storage: on a phone the sign-in happens in the browser and the app can be restarted before the answer comes back.
 * A token the viewer pastes into the app by hand does not pass through here: that is the viewer's own act.
 */
const KEY = 'signInWaiting'
/** How long a started sign-in waits for its answer: long enough to type a password and a second step in the browser. */
export const SIGN_IN_WAIT_MS = 10 * 60_000

/** @param {unknown} provider @returns {'anilist' | 'myanimelist' | ''} */
function kindOf (provider) {
  const name = String(provider || '')
  if (/myanimelist/i.test(name)) return 'myanimelist'
  if (/anilist/i.test(name)) return 'anilist'
  return ''
}

/**
 * @param {{ storage?: { getItem: (key: string) => string | null, setItem: (key: string, value: string) => void, removeItem: (key: string) => void } | null, now?: () => number }} [opts]
 */
export function makeSignInGate ({ storage = globalThis.localStorage ?? null, now = () => Date.now() } = {}) {
  /** @type {{ provider: string, until: number } | null} */
  let waiting = null
  const stored = () => {
    try {
      const value = JSON.parse(storage?.getItem(KEY) || 'null')
      return value && typeof value.provider === 'string' && Number.isFinite(value.until) ? { provider: value.provider, until: value.until } : null
    } catch {
      return null
    }
  }
  const clear = () => {
    waiting = null
    try { storage?.removeItem(KEY) } catch {}
  }
  const gate = {
    /** The viewer pressed a sign-in button for this service. */
    started (provider) {
      const kind = kindOf(provider)
      if (!kind) return
      waiting = { provider: kind, until: now() + SIGN_IN_WAIT_MS }
      try { storage?.setItem(KEY, JSON.stringify(waiting)) } catch {}
    },
    /** The sign-in the viewer started was given up (its window was closed, it failed). */
    ended () {
      clear()
    },
    /**
     * Whether an answer for this service may be taken now. A yes closes the wait: one started sign-in, one answer.
     * @param {unknown} provider
     */
    take (provider) {
      const open = waiting || stored()
      if (!open) return false
      const left = open.until - now()
      // Past its time, or a time no sign-in started here could have written.
      if (!(left >= 0 && left <= SIGN_IN_WAIT_MS)) {
        clear()
        return false
      }
      if (open.provider !== kindOf(provider)) return false
      clear()
      return true
    },
    /**
     * Wraps what handles a sign-in answer: it runs only for an answer the gate takes.
     * @template {(provider: string, opts: any) => any} T
     * @param {T} handle
     * @param {(provider: string) => void} [dropped] told when an answer is dropped
     */
    only (handle, dropped = () => {}) {
      return (provider, opts) => {
        if (gate.take(provider)) return handle(provider, opts)
        dropped(provider)
      }
    }
  }
  return gate
}

/** The app's own gate. */
export const signInGate = makeSignInGate()
