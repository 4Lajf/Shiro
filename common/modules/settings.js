import { cache, caches } from '@/modules/cache.js'
import { persisted } from 'svelte-persisted-store'
import { writable } from 'simple-store-svelte'
import { defaults } from '@/modules/util.js'
import { getProfileKey } from './profileKey.js'
export { getProfileKey }
import { settingsTrackersAtStart } from '@/modules/retiredTrackers.js'
import { applySettingsMoves } from '@/modules/settingsMoves.js'
import { unreadStoreGuard } from '@/modules/notFinal.js'
import { toast } from 'svelte-sonner'
import { COMMON, TORRENT } from '@/modules/bridge.js'
import { signInGate } from '@/modules/signInGate.js'
import { tokenNote } from '@/modules/logSecrets.js'
import { malRefreshVerdict, MAL_REFRESH_LATER, createSecondLook, askAniListWhoIsSignedIn, ANILIST_LOOK_AGAIN_MS } from '@/modules/providers/signInVerdict.js'
import Debug from 'debug'
const debug = Debug('ui:settings')

function safeParseLocalStorage (key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

/** @type {{viewer: import('./providers/anilist/al.d.ts').Query<{Viewer: import('./providers/anilist/al.d.ts').Viewer}>, token: string, expires_in: number, reauth: boolean } | null} */
export let alToken = safeParseLocalStorage('ALviewer', null)
/** @type {{viewer: import('./providers/myanimelist/mal.d.ts').Query<{Viewer: import('./providers/myanimelist/mal.d.ts').Viewer}>, token: string, refresh: string, refresh_in: number, reauth: boolean} | null} */
export let malToken = safeParseLocalStorage('MALviewer', null)

export const debugStore = persisted('debug', '', { serializer: { parse: e => e, stringify: e => e }})

/**
 * Ensures that the webtorrent service is reloaded when the app is reloaded.
 * This is triggered by a `location.reload()` or force reload event.
 */
const _onbeforeunload = window.onbeforeunload
window.onbeforeunload = function (event) {
  TORRENT.reload()
  if (typeof _onbeforeunload === 'function') {
    const result = _onbeforeunload(event)
    if (typeof result === 'string') return result
  }
}

let storedSettings = cache.getEntry(caches.GENERAL, 'settings')
let scopedDefaults
try {
  setDefaults()
} catch (e) {
  storedSettings = { ...defaults }
  setDefaults()
}

function setDefaults() {
  const feeds = Array.isArray(storedSettings?.rssFeedsNew) && storedSettings.rssFeedsNew.every(Array.isArray) ? storedSettings.rssFeedsNew : defaults.rssFeedsNew
  const custom = Array.isArray(storedSettings?.customSections) && storedSettings.customSections.every(Array.isArray) ? storedSettings.customSections : defaults.customSections
  scopedDefaults = {
    homeSections: [...feeds.map(([title]) => [title, ['N/A'], ['N/A']]), ['New on Shiru', ['N/A'], ['N/A']], ...custom.map(([title]) => [title, 'TRENDING_DESC', ['TV', 'MOVIE']]), ['Subbed Releases', 'N/A', ['TV', 'MOVIE', 'OVA', 'ONA']], ['Dubbed Releases', 'N/A', ['TV', 'MOVIE', 'OVA', 'ONA']], ['Continue Watching', 'UPDATED_TIME_DESC', []], ['Sequels You Missed', 'POPULARITY_DESC', []], ['Planning List', 'POPULARITY_DESC', []], ['Popular This Season', 'N/A', ['TV', 'MOVIE']], ['Trending Now', 'N/A', ['TV', 'MOVIE']]]
  }
}

const storedProfiles = (() => {
  const parsed = safeParseLocalStorage('profiles', [])
  return Array.isArray(parsed) ? parsed : []
})()

/** @type {import('simple-store-svelte').Writable<string[]>} */
export const sync = writable((cache.getEntry(caches.GENERAL, 'sync') || []).flatMap(id => typeof id === 'number' ? storedProfiles.filter(profile => profile?.viewer?.data?.Viewer?.id === id).map(getProfileKey) : [id]))

sync.subscribe(value => {
  cache.setEntry(caches.GENERAL, 'sync', value)
})

const initialSettings = { ...defaults, ...scopedDefaults, ...storedSettings }

// A stored tracker list keeps what the defaults once held, including trackers that no longer exist: those are taken out once
// (retiredTrackers.js). A host the viewer adds back afterwards is theirs and stays.
initialSettings.trackers = settingsTrackersAtStart(initialSettings)

// Settings the app no longer has (the cut of 2026-11-10: the app does one thing there): dropped from the stored copy, so nothing
// keeps an old choice nobody can see or change.
for (const key of ['downloadDrawerAutoExpand', 'airingTimeOneLine', 'libraryScanOnStartup', 'libraryHoistOnDisk', 'libraryEpClick', 'libraryEpDblClick',
  'libraryEpMiddleClick', 'libraryEpRightClick', 'syncplayHost', 'syncplayPort', 'syncplayCustomServers']) delete initialSettings[key]
if (initialSettings.torrentClickAction === 'online') initialSettings.torrentClickAction = 'download' // "Watch online" was never built
applySettingsMoves(initialSettings, storedSettings === defaults) // one-time changes for older installs (settingsMoves.js)

/** @type {import('simple-store-svelte').Writable<typeof defaults>} */
export const settings = writable(initialSettings)

// Settings that could not be read at this start are not written over with the defaults the app then starts on: nothing is
// saved until something really changes (notFinal.js `unreadStoreGuard`).
const maySaveSettings = unreadStoreGuard(!!cache.unreadStores?.has(caches.GENERAL.key), initialSettings)
settings.subscribe(value => {
  if (maySaveSettings(value)) cache.setEntry(caches.GENERAL, 'settings', value)
})

function resetSettings () {
  storedSettings = { ...defaults }
  setDefaults()
  settings.value = { ...defaults, ...scopedDefaults, ...storedSettings }
}

/** @type {import('simple-store-svelte').Writable<typeof defaults>} */
export const profiles = writable(storedProfiles)

profiles.subscribe(value => {
  localStorage.setItem('profiles', JSON.stringify(value))
})

export function isAuthorized() {
  return alToken || malToken
}

window.addEventListener('paste', (event) => {
  const target = event.target
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
    return
  }
  const { clipboardData } = event
  if (clipboardData.items?.[0]) {
    if (clipboardData.items[0].type === 'text/plain' && clipboardData.items[0].kind === 'string') {
      const text = clipboardData.getData('text/plain')
      if (text.includes('access_token=')) { // is an AniList token
        let token = text.split('access_token=')?.[1]?.split('&token_type')?.[0]
        if (token) {
          if (token.endsWith('/')) token = token.slice(0, -1)
          event.preventDefault()
          handleToken(token)
        }
      } else if (text.includes('code=') && text.includes('&state')) { // is a MyAnimeList authorization
        let code = text.split('code=')[1]?.split('&state')[0]
        let state = text.split('&state=')[1]
        if (code && state) {
          if (code.endsWith('/')) code = code.slice(0, -1)
          if (state.endsWith('/')) state = state.slice(0, -1)
          if (state.includes('%')) {
            try { state = decodeURIComponent(state) } catch { return }
          }
          // remove linefeed characters from the state
          code = code.replace(/(\r\n|\n|\r)/gm, '')
          state = state.replace(/(\r\n|\n|\r)/gm, '')
          event.preventDefault()
          handleMalToken(code, state)
        }
      } else if (/^shiru:\/\/pair\b/i.test(text.trim())) {
        event.preventDefault()
        import('@/modules/remoteServer/client.js').then(({ handlePairingLink }) => handlePairingLink(text.trim()))
      } else {
        const anilistRegex = /(?:https?:\/\/)?anilist\.co\/anime\/(\d+)/
        const malRegex = /(?:https?:\/\/)?myanimelist\.net\/anime\/(\d+)/
        const anilistMatch = text.match(anilistRegex)
        const malMatch = text.match(malRegex)
        let protocol = text
        if (anilistMatch || malMatch || text.match('shiru://')) event.preventDefault()
        if (anilistMatch) {
          protocol = `shiru://anime/${anilistMatch[1]}`
        } else if (malMatch) {
          protocol = `shiru://malanime/${malMatch[1]}`
        }
        COMMON.handleProtocol(protocol)
      }
    }
  }
}, true)

// A sign-in answer is taken only while a sign-in the viewer started in the app is waiting; one that arrives by itself (a link on a
// web page) is dropped (signInGate.js; security audit 2026-11-11).
COMMON.onProviderToken(signInGate.only((provider, opts) => {
  if (provider.match(/anilist/i)) handleToken(opts.token)
  else if (provider.match(/myanimelist/i)) handleMalToken(opts.code, opts.state)
  else debug(`onProviderToken: unknown provider ${provider}`)
}, (provider) => {
  debug(`onProviderToken: no ${provider} sign-in was started here, dropped`)
  toast.error("Shiru didn't sign in", { description: 'Start signing in from Profiles in the app, and finish within ten minutes.', duration: 10_000 })
}))
async function handleToken (token) {
  const { anilistClient } = await import('./providers/anilist/anilist.js')
  const viewer = await anilistClient.viewer({ token })
  if (!viewer.data?.Viewer) {
    toast.error('Failed to sign in with AniList. Please try again.', { raw: viewer?.errors || viewer })
    debug('Failed to sign in with AniList:', JSON.stringify(viewer))
    return
  }
  // AniList tokens are "long-lived" with no ability to refresh them. Tokens expire ~12 months from when they are issued, so we set our expiry to a month prior.
  await swapProfiles({ token, expires_in: Math.floor((Date.now() + 335 * 24 * 60 * 60 * 1000) / 1000), reauth: false, viewer }, true)
}
/**
 * Backfill Viewer.mediaListOptions.scoreFormat for sessions created before we queried it.
 * No-op when already present or when not signed into AniList.
 */
export async function ensureAniListScoreFormat () {
  if (!alToken?.token || !alToken?.viewer?.data?.Viewer) return
  if (alToken.viewer.data.Viewer.mediaListOptions?.scoreFormat) return
  try {
    const { anilistClient } = await import('./providers/anilist/anilist.js')
    const viewer = await anilistClient.viewer({ token: alToken.token })
    const scoreFormat = viewer?.data?.Viewer?.mediaListOptions?.scoreFormat
    if (!scoreFormat) return
    alToken.viewer.data.Viewer.mediaListOptions = {
      ...(alToken.viewer.data.Viewer.mediaListOptions || {}),
      scoreFormat
    }
    localStorage.setItem('ALviewer', JSON.stringify(alToken))
  } catch (err) {
    debug('Failed to backfill AniList scoreFormat', err)
  }
}

/** An AniList sign-in's stored fields changed (the current account's, or one of the other profiles'). */
function setAniListSignIn (token, change) {
  if (alToken?.token === token) {
    Object.assign(alToken, change)
    localStorage.setItem('ALviewer', JSON.stringify(alToken))
  } else {
    profiles.update(profiles => profiles.map(profile => profile.token === token ? { ...profile, ...change } : profile))
  }
}
// The clock never marks an AniList sign-in "sign in again", and a mark is not for good: AniList itself is asked whether the sign-in
// still works (signInVerdict.js). It still works: the mark goes, and the sign-in is looked at again in a month. AniList refuses it:
// marked, with the message. No answer (offline, AniList busy): nothing changes, asked again later.
const aniListSecondLook = createSecondLook({
  ask: (token) => askAniListWhoIsSignedIn(token, (url, init) => fetch(url, init)),
  onOk: (token) => setAniListSignIn(token, { reauth: false, expires_in: Math.floor((Date.now() + ANILIST_LOOK_AGAIN_MS) / 1_000) }),
  onRefused: (token) => validateToken(token, true, true)
})

export function validateToken (token, error = false, refused = false) {
  if (!token) return true
  const profile = alToken?.token === token ? alToken : profiles.value.find(profile => profile.token === token)
  const now = Math.floor(Date.now() / 1_000)
  if (profile && profile.reauth) {
    if (!refused) aniListSecondLook.look(token)
    return false
  } else if (profile && !refused && !error && profile.expires_in && now >= profile.expires_in) {
    aniListSecondLook.look(token)
    return true
  } else if (profile && !profile.reauth && (refused || (error && !profile.expires_in) || (profile.expires_in && now >= profile.expires_in))) {
    // Tokens should function for ~12 months, so it's best to allow a month to "softly" expire.
    const isExpired = error || now >= (profile.expires_in + 30 * 24 * 60 * 60)
    if (alToken?.token === token) {
      alToken.reauth = true
      localStorage.setItem('ALviewer', JSON.stringify(alToken))
    } else {
      profiles.update(profiles => profiles.map(profile => profile.token === token ? { ...profile, reauth: true } : profile))
    }
    toast.error(`Sign-in ${isExpired ? 'expired' : 'expires soon'}`, {
      description: `Your AniList sign-in for ${profile.viewer.data.Viewer.name} ${isExpired ? 'has expired' : 'expires soon'}. Open Profiles and sign in again to keep your list up to date.`,
      duration: Infinity
    })
    return false
  }
  return true
}

async function handleMalToken (code, state) {
  const { clientID, malClient } = await import('./providers/myanimelist/myanimelist.js')
  if (!state || !code) {
    toast.error('Failed to sign in with MyAnimeList. Please try again.', { raw: 'MyAnimeList sent back no state or code' })
    debug(`Failed to get the state and code from MyAnimeList.`)
    return
  }
  let verifier = null
  const storageKey = `malOauth:${state}`
  try {
    const raw = localStorage.getItem(storageKey)
    localStorage.removeItem(storageKey)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed.v === 'string' && parsed.v && (!parsed.exp || Date.now() <= parsed.exp)) {
        verifier = parsed.v
      }
    }
  } catch {}
  try {
    const legacy = sessionStorage.getItem(state)
    sessionStorage.removeItem(state)
    if (!verifier && legacy) verifier = legacy
  } catch {}
  // Sweep any expired MAL OAuth entries left behind in localStorage.
  try {
    const now = Date.now()
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i)
      if (!k?.startsWith('malOauth:')) continue
      try {
        const entry = JSON.parse(localStorage.getItem(k) || 'null')
        if (!entry || (entry.exp && now > entry.exp)) localStorage.removeItem(k)
      } catch {
        localStorage.removeItem(k)
      }
    }
  } catch {}
  if (!verifier) {
    toast.error('Failed to sign in with MyAnimeList. Please try again.', { raw: 'Invalid or expired MyAnimeList OAuth state' })
    debug('Rejected MyAnimeList OAuth callback with missing or unknown state verifier.')
    return
  }
  const response = await fetch('https://myanimelist.net/v1/oauth2/token', {
    method: 'POST',
    headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
        client_id: clientID,
        grant_type: 'authorization_code',
        code: code,
        code_verifier: verifier
    })
  })
  if (!response.ok) {
    toast.error('Failed to sign in with MyAnimeList. Please try again.', { raw: response })
    debug('Failed to get MyAnimeList User Token:', JSON.stringify(response))
    return
  }
  const oauth = await response.json()
  const viewer = await malClient.viewer(oauth.access_token)
  if (!viewer?.data?.Viewer?.id) {
    toast.error('Failed to sign in with MyAnimeList. Please try again.', { raw: viewer?.errors || viewer })
    debug('Failed to sign in with MyAnimeList:', JSON.stringify(viewer))
    return
  }
  await swapProfiles({ token: oauth.access_token, refresh: oauth.refresh_token, refresh_in: Math.floor((Date.now() + 14 * 24 * 60 * 60 * 1000) / 1000), reauth: false, viewer }, true)
}

export async function refreshMalToken (token) {
  const { clientID } = await import('./providers/myanimelist/myanimelist.js')
  const profile = malToken?.token === token ? malToken : profiles.value.find(profile => profile.token === token)
  const refresh = profile?.refresh
  // Never a token's value in the log: only that it is there, and its length (logSecrets.js; security audit 2026-11-11).
  debug(`Refreshing the MyAnimeList sign-in (access token: ${tokenNote(token)}; refresh token: ${tokenNote(refresh)})`)
  let response
  if (refresh && refresh.length > 0) {
    response = await fetch('https://myanimelist.net/v1/oauth2/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        client_id: clientID,
        grant_type: 'refresh_token',
        refresh_token: refresh
      })
    })
  }
  // Only MyAnimeList's own refusal (or no refresh token at all) marks the sign-in: offline, "too many requests" or a server error is
  // no answer about it, nothing is stored, and the client tries again (signInVerdict.js).
  const verdict = malRefreshVerdict({ refresh, response })
  if (verdict === 'later') {
    debug(`MyAnimeList gave no answer about the sign-in (status ${response?.status ?? 'none'}): not marked, tried again later`)
    return MAL_REFRESH_LATER
  }
  if (verdict === 'expired') {
    if (profile && !profile.reauth) {
      toast.error('Sign-in expired', {
        description: `Your MyAnimeList sign-in for ${profile.viewer.data.Viewer.name} has expired. Open Profiles and sign in again to keep your list up to date.`,
        duration: Infinity
      })
    }
    debug(`Failed to refresh MyAnimeList User Token ${ !refresh || refresh.length <= 0 ? 'as the refresh token could not be fetched!' : 'the refresh token has likely expired: ' + JSON.stringify(response)}`)
    if (malToken?.token === token) {
      malToken.reauth = true
      localStorage.setItem('MALviewer', JSON.stringify(malToken))
    } else {
      profiles.update(profiles => profiles.map(profile => profile.token === token ? { ...profile, reauth: true } : profile))
    }
    return
  }
  const oauth = await response.json()
  const { malClient } = await import('./providers/myanimelist/myanimelist.js')
  const fetchedViewer = await malClient.viewer(oauth.access_token)
  const hasValidViewer = Boolean(fetchedViewer?.data?.Viewer?.id)
  const refresh_in = Math.floor((Date.now() + 14 * 24 * 60 * 60 * 1000) / 1000)
  if (malToken?.token === token) {
    malToken = { viewer: hasValidViewer ? fetchedViewer : malToken.viewer, token: oauth.access_token, refresh: oauth.refresh_token, refresh_in: refresh_in, reauth: false }
    localStorage.setItem('MALviewer', JSON.stringify(malToken))
  } else {
    profiles.update(profiles =>
        profiles.map(profile => {
          if (profile.token === token) {
            return { viewer: hasValidViewer ? fetchedViewer : profile.viewer, token: oauth.access_token, refresh: oauth.refresh_token, refresh_in: refresh_in, reauth: false }
          }
          return profile
        })
    )
  }
  debug(`Refreshed the MyAnimeList sign-in (new access token: ${tokenNote(oauth.access_token)}; new refresh token: ${tokenNote(oauth.refresh_token)})`)
  return oauth
}

export async function swapProfiles(profile, newProfile) {
  await import('@/modules/player/volume.js').then((m) => m.flushVolumeSettings?.()).catch(() => {})
  await cache.flush().catch(() => {})
  const currentProfile = isAuthorized()
  const isSameProfile = candidate => getProfileKey(candidate) === getProfileKey(profile)
  if (!isAuthorized() && profile != null) await cache.abandon(getProfileKey(profile), { preserveOld: false })

  if (profile == null && profiles.value.length > 0) {
    let firstProfile
    profiles.update(profiles => {
        firstProfile = profiles[0]
        setViewer(firstProfile)
        return profiles.slice(1)
    })
  } else if (profile != null) {
    if (newProfile && isSameProfile(currentProfile)) {
      localStorage.setItem(alToken ? 'ALviewer' : 'MALviewer', JSON.stringify(profile))
    } else if (newProfile && profiles.value.some(isSameProfile)) {
      profiles.update(profiles => profiles.map(p => isSameProfile(p) ? profile : p))
    } else {
      if (currentProfile) profiles.update(currentProfiles => [currentProfile, ...currentProfiles])
      setViewer(profile)
      profiles.update(profiles => profiles.filter(p => !isSameProfile(p)))
    }
  } else {
    // Preserve signed-out account's IndexedDB and leave the guest ('default') profile untouched.
    localStorage.removeItem(alToken ? 'ALviewer' : 'MALviewer')
    alToken = null
    malToken = null
  }
  if (profile != null || profiles.value.length > 0) {
    // Switching profiles reloads into another per-user IndexedDB database. Carry over
    // any active remoteServer pairing once if the destination profile has none configured yet.
    try {
      const rs = settings.value?.remoteServer
      if (typeof sessionStorage !== 'undefined' && rs?.enabled && rs?.url) {
        sessionStorage.setItem('shiru:remoteServerCarryover', JSON.stringify({
          remoteServer: rs,
          savedAt: Date.now()
        }))
      }
    } catch {}
  }
  location.reload()
}

function setViewer (profile) {
  localStorage.removeItem(alToken ? 'ALviewer' : 'MALviewer')
  if (profile?.viewer?.data?.Viewer?.avatar) {
    alToken = profile
    malToken = null
  } else {
    malToken = profile
    alToken = null
  }
  localStorage.setItem(profile.viewer?.data?.Viewer?.avatar ? 'ALviewer' : 'MALviewer', JSON.stringify(profile))
}

function sanitizeSyncedAccount (raw) {
  if (!raw || typeof raw !== 'object') return null
  const tok = typeof raw.token === 'string' ? raw.token.trim() : ''
  if (!tok || tok.length > 8192) return null
  const viewer = raw.viewer && typeof raw.viewer === 'object' ? raw.viewer : null
  if (!viewer?.data?.Viewer?.id) return null
  const out = { token: tok, reauth: Boolean(raw.reauth), viewer }
  if (Number.isFinite(Number(raw.expires_in)) && Number(raw.expires_in) > 0) out.expires_in = Number(raw.expires_in)
  if (typeof raw.refresh === 'string' && raw.refresh.trim() && raw.refresh.length <= 8192) out.refresh = raw.refresh.trim()
  if (Number.isFinite(Number(raw.refresh_in)) && Number(raw.refresh_in) > 0) out.refresh_in = Number(raw.refresh_in)
  return out
}

/**
 * Snapshot of active + secondary AniList / MyAnimeList OAuth accounts on this device
 * for PC-to-TV pairing sign-in (never stored in non-secret remote profile files).
 */
export function buildLocalAccountsSnapshot () {
  const al = sanitizeSyncedAccount(alToken)
  const mal = sanitizeSyncedAccount(malToken)
  const extra = Array.isArray(profiles.value)
    ? profiles.value.map(sanitizeSyncedAccount).filter(Boolean).slice(0, 6)
    : []
  const syncList = Array.isArray(sync.value)
    ? sync.value.filter((s) => typeof s === 'string' && s.trim()).slice(0, 12)
    : []
  return {
    updatedAt: Date.now(),
    alToken: al,
    malToken: mal,
    profiles: extra,
    sync: syncList
  }
}

/**
 * Apply OAuth accounts synced from a paired Shiru PC onto this device (used for TV OAuth via pairing).
 * @param {any} snapshot
 * @returns {Promise<{ ok: boolean, count: number, changed: boolean, error?: string }>}
 */
export async function applyRemoteAccountsSnapshot (snapshot) {
  if (!snapshot || typeof snapshot !== 'object') {
    return { ok: false, count: 0, changed: false, error: 'No account data received from paired PC.' }
  }
  const incomingAl = sanitizeSyncedAccount(snapshot.alToken)
  const incomingMal = sanitizeSyncedAccount(snapshot.malToken)
  const incomingExtra = Array.isArray(snapshot.profiles)
    ? snapshot.profiles.map(sanitizeSyncedAccount).filter(Boolean).slice(0, 6)
    : []
  const primary = incomingAl || incomingMal || incomingExtra[0] || null
  if (!primary) {
    return { ok: false, count: 0, changed: false, error: 'No AniList or MyAnimeList account is signed in on Shiru PC.' }
  }
  const primaryKey = getProfileKey(primary)
  const secondary = []
  const seen = new Set(primaryKey ? [primaryKey] : [])
  const candidates = [...(incomingAl && primary !== incomingAl ? [incomingAl] : []), ...(incomingMal && primary !== incomingMal ? [incomingMal] : []), ...incomingExtra]
  for (const item of candidates) {
    const key = getProfileKey(item)
    if (key && seen.has(key)) continue
    if (key) seen.add(key)
    secondary.push(item)
    if (secondary.length >= 5) break
  }
  const incomingSync = Array.isArray(snapshot.sync)
    ? snapshot.sync.filter((s) => typeof s === 'string' && s.trim()).slice(0, 12)
    : []

  const prevSnapshot = JSON.stringify({
    al: sanitizeSyncedAccount(alToken),
    mal: sanitizeSyncedAccount(malToken),
    profiles: (profiles.value || []).map(sanitizeSyncedAccount).filter(Boolean),
    sync: sync.value || []
  })
  const nextAl = primary.viewer?.data?.Viewer?.avatar ? primary : null
  const nextMal = nextAl ? null : primary
  const nextSnapshot = JSON.stringify({
    al: nextAl,
    mal: nextMal,
    profiles: secondary,
    sync: incomingSync
  })
  const count = 1 + secondary.length
  if (prevSnapshot === nextSnapshot) {
    return { ok: true, count, changed: false }
  }

  await import('@/modules/player/volume.js').then((m) => m.flushVolumeSettings?.()).catch(() => {})
  await cache.flush().catch(() => {})
  if (!isAuthorized() && primaryKey) {
    await cache.abandon(primaryKey, { preserveOld: false }).catch(() => {})
  }
  localStorage.removeItem('ALviewer')
  localStorage.removeItem('MALviewer')
  alToken = nextAl
  malToken = nextMal
  if (nextAl) localStorage.setItem('ALviewer', JSON.stringify(nextAl))
  if (nextMal) localStorage.setItem('MALviewer', JSON.stringify(nextMal))
  profiles.set(secondary)
  sync.set(incomingSync)
  return { ok: true, count, changed: true }
}
