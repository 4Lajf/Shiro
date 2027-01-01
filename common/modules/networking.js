import { toast } from 'svelte-sonner'
import { writable } from 'simple-store-svelte'
import { alToken } from '@/modules/settings.js'
import { codes, getRandomInt } from '@/modules/util.js'
import { plainStatusLine, plainErrorNote } from '@/modules/plainWords.js'
import '@/modules/errorDetails.js' // every error pop-up takes `raw` (the "Show error details" switch)
import '@/modules/popupMessages.js' // and every pop-up follows "Pop-up messages"
import { patientAbort } from '@/modules/patientAbort.js'
import Debug from 'debug'
const trace = Debug('net:networking')

/** AniList OAuth header when the user is signed in (same binding as `anilistClient.alRequest`). */
function anilistAuthHeader () {
  const token = alToken?.token
  if (!token || alToken?.reauth) return {}
  return { Authorization: token }
}

function hasAniListSession () {
  return !!(alToken?.token && !alToken?.reauth)
}

let offlineController = new AbortController()
const OFFLINE_ABORT_REASON = new DOMException('Failed to fetch: client is offline', 'AbortedOffline')

export const status = writable(navigator.onLine ? 'online' : 'offline')
export async function printError(title, description, error) {
  if (error.status !== 429 && (await isOffline(error) || await isAnilistDown(error))) return
  trace(`Error: ${error.status || 429} - ${error.message || codes[error.status || 429]}`)
  const note = plainErrorNote(title, description, error)
  toast.error(note.title, {
    description: note.description,
    // The caller's own words and the error itself, for "Show error details" (errorDetails.js).
    raw: [`${title}: ${String(description || '').trim().replace(/\n+/g, ' ')}`, error],
    duration: 10_000
  })
}

// When we go offline, abort all in-flight requests and reset the controller
status.subscribe(_status => {
  if (_status === 'offline') {
    offlineController.abort(OFFLINE_ABORT_REASON)
    offlineController = new AbortController()
  }
})

function isPrivateOrLanHost (hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '')
  if (!h) return true
  if (
    h === 'localhost' ||
    h === '::1' ||
    h === String(location?.hostname || '').toLowerCase() ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.lan') ||
    h.endsWith('.ts.net')
  ) return true
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])]
    if (a === 10 || a === 127) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 100 && b >= 64 && b <= 127) return true // Tailscale CGNAT
    return false
  }
  if (h.includes(':')) {
    return /^(?:f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/.test(h)
  }
  return false
}

const fetch = window.fetch
/**
 * A request that ends when its signal says so, also where the fetch under it pays it no attention: on Android every request but a GET goes
 * through the system (Capacitor's patched fetch), which knows no signal and waits without end. It is only no longer waited for there, so
 * what it asked for may still be done.
 * @param {any} url @param {RequestInit} [options]
 */
function fetchUntil (url, options) {
  const signal = options?.signal
  if (!signal) return fetch(url, options)
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason ?? new DOMException('The request was given up', 'AbortError'))
    if (signal.aborted) return stop()
    signal.addEventListener('abort', stop, { once: true })
    fetch(url, options).then(resolve, reject).finally(() => signal.removeEventListener('abort', stop))
  })
}
const fetchError = (error) => isOffline(error) || isAnilistDown(error)
window.fetch = async (...args) => {
  let [url, options = {}] = args

  // Do not intercept local/LAN/Tailscale/wasm/blob fetches, only public internet URLs.
  // LAN/Tailscale peers (like a paired Shiro PC) must remain reachable even when internet
  // pings fail (or Android backgrounded Doze briefly marked the app offline), and an offline
  // LAN peer must never trip global internet outage detection.
  const urlString = typeof url === 'string' ? url : url?.url ?? ''
  const isExternal = (() => {
    try {
      const { protocol, hostname } = new URL(urlString)
      if (protocol !== 'http:' && protocol !== 'https:') return false
      return !isPrivateOrLanHost(hostname)
    } catch {
      return false
    }
  })()
  if (!isExternal) return fetchUntil(url, options)
  if (status.value === 'offline') return { message: 'failed to fetch: client is offline' }

  try {
    // The caller's own signal (its timeout) applies beside the offline one; replacing it dropped every caller's timeout.
    const signal = options.signal ? AbortSignal.any([options.signal, offlineController.signal]) : offlineController.signal
    const res = await fetchUntil(url, { ...options, signal })
    if (!res?.ok && res?.status !== 404 && res?.status !== 429 && res?.status !== 451) fetchError({ response: res?.response, status: res?.status, message: res?.message })
    return res
  } catch (error) {
    // A caller that gave up (its timeout) is not an outage.
    if (error.name !== 'AbortedOffline' && !options.signal?.aborted) fetchError(error)
    throw error
  }
}

const networkPing = (timeout = 2_000) => pingWith({
  url: 'https://cp.cloudflare.com/generate_204?cacheBust=' + Date.now(),
  options: {
    method: 'HEAD',
    mode: 'no-cors',
    cache: 'no-cache',
    headers: { 'Pragma': 'no-cache' }
  },
  timeout
})

// Check the connection at start. The usual 2 s, not 300 ms: at start the window is at its busiest, and a check cut short there left
// the app offline with the network up. A PC with no network at all still answers at once (navigator.onLine, in pingWith).
// When starting while already offline (`navigator.onLine === false`), ensure the recovery monitor actually starts instead of
// early-returning because `status.value` was initialized to `'offline'`.
networkPing().then(success => {
  if (!success) isOffline({ message: 'failed to fetch: client is offline' })
  else if (status.value === 'offline') {
    status.value = 'online'
    window.dispatchEvent(new CustomEvent('online'))
  }
})

// React immediately to browser/Electron OS online/offline transitions so cold-start offline and wake-from-sleep recover promptly.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('online', () => {
    if (status.value !== 'offline') return
    networkPing().then(success => {
      if (success && status.value === 'offline') {
        status.value = 'online'
        window.dispatchEvent?.(new CustomEvent('online'))
        trace('Browser online event verified, connection restored!')
      } else if (!success) {
        isOffline({ message: 'failed to fetch: client is offline' })
      }
    })
  })
  window.addEventListener('offline', () => {
    isOffline({ message: 'failed to fetch: client is offline' })
  })
}
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || status.value !== 'offline') return
    networkPing().then(success => {
      if (success && status.value === 'offline') {
        status.value = 'online'
        window.dispatchEvent?.(new CustomEvent('online'))
        trace('Visibility restored and network verified, connection restored!')
      }
    })
  })
}

function isCertificateError(error) {
  if (!error) return false
  const msg = String(error.message || error.statusText || error || '')
  return (/ERR_CERT|ERR_SSL|ERR_ECH|certificate|SSL|TLS|CERT_AUTHORITY_INVALID|CERT_COMMON_NAME_INVALID/i).test(msg)
}

function isNetworkError(error) {
  if (!error || error.response || (error.status && error.status >= 400)) return false
  // Cert / ECH failures are host-specific — not a general offline outage
  if (isCertificateError(error)) return false
  return (/request failed|failed to fetch|resolve host|network\s?error/i).test(error.message || '')
}

export { isCertificateError }

function isAnilistError(error) {
  if (!error || error.response || (error.status && error.status !== 403)) return false
  return (/anilist/i).test(error.message || '') && (/temporarily disabled/i).test(error.message || '')
}

export const isOffline = newOutageChecker({
  key: 'Network',
  ping: networkPing,
  detect: isNetworkError,
  offlineEvent: 'offline',
  onlineEvent: 'online',
  retryRange: [3, 5]
})

export const isAnilistDown = newOutageChecker({
  key: 'Anilist API',
  // Public GraphQL is sometimes gated (403) while OAuth still works — ping with the
  // same Authorization header the app uses so a signed-in session is not marked offline.
  ping: (timeout = 2_000) => pingWith({
    url: 'https://graphql.anilist.co',
    options: {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        ...anilistAuthHeader()
      },
      body: JSON.stringify({ query: `query { Page(page: 1, perPage: 1) { media { id } }}` })
    },
    timeout,
    validate: async (res) => {
      try {
        const json = await res.json()
        for (const error of json?.errors || []) {
          if (isAnilistError(error)) return false
        }
      } catch (err) {
        return !isAnilistError(err)
      }
      return true
    }
  }),
  detect: isAnilistError,
  offlineEvent: 'offline_anilist',
  onlineEvent: 'online',
  retryRange: [15, 25],
  outageToast: (error) => {
    if (hasAniListSession()) {
      return {
        title: 'AniList is not answering',
        description: 'Shiro keeps trying.',
        duration: 45_000
      }
    }
    return {
      title: 'AniList Unavailable',
      description: 'Public AniList access is limited. Sign in with AniList to keep loading shows; until then Shiro shows only what it already loaded.',
      duration: 60_000,
      class: 'toast-stacked',
      action: {
        label: 'Sign in',
        onClick: () => {
          import('@/modules/navigation.js').then(({ modal }) => modal.open(modal.PROFILE))
        }
      }
    }
  }
})

async function pingWith({ url, options, timeout = 2_000, validate }) {
  if (!navigator.onLine) return false
  const controller = new AbortController()
  // A limit the app cannot trip by being busy itself (patientAbort.js).
  const cancel = patientAbort(controller, timeout)
  trace(`Pinging ${url} to check for connection within ${timeout}ms`)
  try {
    const res = await fetchUntil(url, { ...options, signal: controller.signal })
    // A `no-cors` ping answered in a browser is opaque (`ok` false, status 0): the host was reached.
    if (!res.ok && res.type !== 'opaque') {
      trace(`Ping to ${url} failed, network or host is likely offline...`)
      return false
    }
    trace(`Ping to ${url} successful.${validate ? ' Validating...' : ''}`)
    if (validate) return await validate(res)
    return true
  } catch {
    trace(`Ping to ${url} failed, network or host is likely offline...`)
    return false
  } finally {
    cancel()
  }
}

function newOutageChecker({ key, ping, detect, offlineEvent, onlineEvent, retryRange = [3, 5], outageToast }) {
  let monitor
  let promise
  let resolvePromise
  let throttleWait = false

  const startMonitor = () => {
    if (monitor) return
    monitor = (() => {
      let stop = false
      async function checkLoop () {
        if (stop) return
        // Somebody else said it is over (the browser's "online", the window shown again): the next outage starts a new monitor.
        if (status.value !== offlineEvent) {
          stop = true
          monitor = null
          return
        }
        const result = await ping()
        if (result && status.value === offlineEvent) {
          status.value = 'online'
          window.dispatchEvent(new CustomEvent(onlineEvent))
          trace(`Detected that the ${key} connection restored!`)
          stop = true
          monitor = null
        } else if (!result) {
          trace(`${key} still offline...`)
        }
        if (!stop) {
          const [min, max] = retryRange
          setTimeout(checkLoop, getRandomInt(min, max) * 1_000).unref?.()
        }
      }
      const [min, max] = retryRange
      setTimeout(checkLoop, getRandomInt(min, max) * 1_000).unref?.()
      return () => (stop = true)
    })()
  }

  // One check at a time and at most one every 5 s; a check that is not run answers "not offline" at once, so a caller waiting on
  // the answer always gets one (two separate 5 s gates could drop a call between them and leave every later caller waiting).
  const runCheck = async (error) => {
    if (status.value === offlineEvent) {
      startMonitor()
      resolvePromise?.(true)
      return
    }
    trace(`Detected error during fetch(), checking for ${key} outage...`)
    if (!detect(error)) {
      resolvePromise?.(false)
      return
    }
    trace(`Verified suspicious error, navigator.onLine=${navigator.onLine}, verifying with ${key} ping...`)
    const result = await ping()
    if (!result) {
      trace(`${key} confirmed offline, starting up periodic checks...`)
      status.value = offlineEvent
      window.dispatchEvent(new CustomEvent(offlineEvent))
      if (outageToast) {
        const opts = typeof outageToast === 'function' ? outageToast(error) : outageToast
        if (opts) {
          const { title, description, duration, action, class: toastClass } = opts
          const detail = description != null
            ? description
            : plainStatusLine(error)
          toast.error(title, {
            description: detail,
            raw: error,
            duration: duration ?? 45_000,
            ...(toastClass ? { class: toastClass } : {}),
            ...(action ? { action } : {})
          })
        }
      }
      startMonitor()
      resolvePromise?.(true)
    } else {
      if (status.value === offlineEvent) {
        status.value = 'online'
        window.dispatchEvent(new CustomEvent(onlineEvent))
      }
      trace(`${key} ping succeeded, online.`)
      resolvePromise?.(false)
    }
  }
  const throttledCheck = (error) => {
    if (throttleWait) {
      resolvePromise?.(false)
      return
    }
    throttleWait = true
    setTimeout(() => { throttleWait = false }, 5_000).unref?.()
    runCheck(error).catch(() => resolvePromise?.(false))
  }

  return async function check(error) {
    if (status.value === offlineEvent) {
      startMonitor()
      return true
    }
    if (!detect(error)) return false
    if (!promise) {
      promise = new Promise(resolve => { resolvePromise = resolve })
      promise.finally(() => {
        promise = null
        resolvePromise = null
      })
    } else return (await promise) || (status.value === offlineEvent)
    throttledCheck(error)
    return (await promise) || (status.value === offlineEvent)
  }
}