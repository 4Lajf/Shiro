import { cache, caches } from '@/modules/cache.js'
import { persisted } from 'svelte-persisted-store'
import { writable } from 'simple-store-svelte'
import { defaults } from '@/modules/util.js'
import { getProfileKey } from './profileKey.js'
export { getProfileKey }
import { settingsTrackersAtStart } from '@/modules/retiredTrackers.js'
import { applySettingsMoves } from '@/modules/settingsMoves.js'
import { defaultHomeSections, holdsDownloads, folderOf } from '@/modules/olderStorage.js'
import { unreadStoreGuard } from '@/modules/notFinal.js'
import { toast } from 'svelte-sonner'
import { COMMON, TORRENT } from '@/modules/bridge.js'
import { signInGate } from '@/modules/signInGate.js'
import { tokenNote } from '@/modules/logSecrets.js'
import { malRefreshVerdict, MAL_REFRESH_LATER, createSecondLook, askAniListWhoIsSignedIn, ANILIST_LOOK_AGAIN_MS } from '@/modules/providers/signInVerdict.js'
import { signInNews, isNewerSignIn } from '@/modules/remoteServer/signInNews.js'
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
  scopedDefaults = { homeSections: defaultHomeSections(storedSettings) }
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

const initialSettings = { ...structuredClone(defaults), ...scopedDefaults, ...storedSettings }

// A stored tracker list keeps what the defaults once held, including trackers that no longer exist: those are taken out once
// (retiredTrackers.js). A host the viewer adds back afterwards is theirs and stays.
initialSettings.trackers = settingsTrackersAtStart(initialSettings)

applySettingsMoves(initialSettings, storedSettings === defaults) // one-time changes for older installs (settingsMoves.js)

/** @type {import('simple-store-svelte').Writable<typeof defaults>} */
export const settings = writable(initialSettings)

// Settings that could not be read at this start are not written over with the defaults the app then starts on: nothing is
// saved until something really changes (notFinal.js `unreadStoreGuard`).
const maySaveSettings = unreadStoreGuard(!!cache.isUnread?.(caches.GENERAL, 'settings'), initialSettings)
/** On the way to another account: the settings then hold that account's download folder for the engine, and are not this one's to keep. */
let isLeaving = false
settings.subscribe(value => {
  if (!isLeaving && maySaveSettings(value)) cache.setEntry(caches.GENERAL, 'settings', value)
})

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
      } else if (/^shiro:\/\/pair\b/i.test(text.trim())) {
        event.preventDefault()
        import('@/modules/remoteServer/client.js').then(({ handlePairingLink }) => handlePairingLink(text.trim()))
      } else {
        const anilistRegex = /(?:https?:\/\/)?anilist\.co\/anime\/(\d+)/
        const malRegex = /(?:https?:\/\/)?myanimelist\.net\/anime\/(\d+)/
        const anilistMatch = text.match(anilistRegex)
        const malMatch = text.match(malRegex)
        let protocol = text
        if (anilistMatch || malMatch || text.match('shiro://') || /^magnet:/i.test(text.trim())) event.preventDefault()
        if (anilistMatch) {
          protocol = `shiro://anime/${anilistMatch[1]}`
        } else if (malMatch) {
          protocol = `shiro://malanime/${malMatch[1]}`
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
  toast.error("Shiro didn't sign in", { description: 'Start signing in from Profiles in the app, and finish within ten minutes.', duration: 10_000, always: true })
}))
async function handleToken (token) {
  const { anilistClient } = await import('./providers/anilist/anilist.js')
  const viewer = await anilistClient.viewer({ token })
  if (!viewer.data?.Viewer) {
    toast.error('Failed to sign in with AniList. Please try again.', { raw: viewer?.errors || viewer, always: true })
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
  ask: (token) => askAniListWhoIsSignedIn(token, (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(SIGN_IN_MS) })),
  onOk: (token) => setAniListSignIn(token, { reauth: false, refused: false, expires_in: Math.max(Number(aniListSignIn(token)?.expires_in) || 0, Math.floor((Date.now() + ANILIST_LOOK_AGAIN_MS) / 1_000)) }),
  onRefused: (token) => markRefused(token)
})

const aniListSignIn = (token) => alToken?.token === token ? alToken : profiles.value.find(profile => profile.token === token)

/** AniList itself refused the sign-in when asked about it: marked, no longer sent (signInVerdict.js `signInDropped`), and the viewer is told once. */
function markRefused (token) {
  const profile = aniListSignIn(token)
  if (!profile) return
  const told = profile.reauth
  setAniListSignIn(token, { reauth: true, refused: true })
  if (told) return
  toast.error('Sign-in expired', {
    id: `anilist-sign-in-${profile.viewer.data.Viewer.id}`,
    description: `Your AniList sign-in for ${profile.viewer.data.Viewer.name} has expired. Open Profiles and sign in again to keep your list up to date.`,
    duration: Infinity
  })
}

/**
 * AniList refused the sign-in a request was made with. One refusal is no verdict: AniList is asked about the sign-in itself, and only
 * when it refuses it there too is the sign-in marked.
 * @param {string} token
 * @returns {Promise<'ok' | 'refused' | 'unknown'>} 'unknown': no answer, or not a sign-in kept here
 */
export async function confirmRefusal (token) {
  if (!aniListSignIn(token)) return 'unknown'
  const verdict = await aniListSecondLook.look(token, { refusedJustNow: true })
  if (aniListSignIn(token)?.refused) return 'refused'
  return ['ok', 'settled'].includes(verdict) ? 'ok' : 'unknown'
}

/** Whether a sign-in may be used as it is; one marked or past its date is asked about (`aniListSecondLook`). @param {string} token */
export function validateToken (token) {
  if (!token) return true
  const profile = aniListSignIn(token)
  if (profile?.reauth) {
    aniListSecondLook.look(token)
    return false
  }
  if (profile?.expires_in && Math.floor(Date.now() / 1_000) >= profile.expires_in) aniListSecondLook.look(token)
  return true
}

/** How long a list site has to answer about a sign-in. Every request to MyAnimeList waits for its refresh: one never answered stopped them all. */
const SIGN_IN_MS = 45_000

async function handleMalToken (code, state) {
  const { clientID, malClient } = await import('./providers/myanimelist/myanimelist.js')
  if (!state || !code) {
    toast.error('Failed to sign in with MyAnimeList. Please try again.', { raw: 'MyAnimeList sent back no state or code', always: true })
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
    toast.error('Failed to sign in with MyAnimeList. Please try again.', { raw: 'Invalid or expired MyAnimeList OAuth state', always: true })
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
    }),
    signal: AbortSignal.timeout(SIGN_IN_MS)
  }).catch((error) => error)
  if (!response.ok) {
    toast.error('Failed to sign in with MyAnimeList. Please try again.', { raw: response, always: true })
    debug('Failed to get MyAnimeList User Token:', JSON.stringify(response))
    return
  }
  const oauth = await response.json()
  const viewer = await malClient.viewer(oauth.access_token)
  if (!viewer?.data?.Viewer?.id) {
    toast.error('Failed to sign in with MyAnimeList. Please try again.', { raw: viewer?.errors || viewer, always: true })
    debug('Failed to sign in with MyAnimeList:', JSON.stringify(viewer))
    return
  }
  await swapProfiles({ token: oauth.access_token, refresh: oauth.refresh_token, refresh_in: Math.floor((Date.now() + 14 * 24 * 60 * 60 * 1000) / 1000), reauth: false, viewer }, true)
}

const expiredToastId = (profile) => `mal-sign-in-${profile.viewer?.data?.Viewer?.id}`
const malSignIns = () => [malToken, ...(profiles.value || [])].filter((one) => one?.refresh && !one.viewer?.data?.Viewer?.avatar)
const malSignIn = (key) => malSignIns().find((one) => getProfileKey(one) === key)

/** A sign-in the paired device renewed, in place of the older one of the same account kept here. @returns {Promise<boolean>} whether it was taken */
async function takeSignIn (raw) {
  const incoming = sanitizeSyncedAccount(raw)
  const own = incoming && malSignIn(getProfileKey(incoming))
  if (!own || changing || !isNewerSignIn(incoming, own)) return false
  const { token, refresh, refresh_in } = incoming
  const next = { ...own, token, refresh, refresh_in, reauth: false }
  if (own === malToken) {
    malToken = next
    localStorage.setItem('MALviewer', JSON.stringify(malToken))
    const { malClient } = await import('./providers/myanimelist/myanimelist.js')
    malClient.userID = malToken
  } else profiles.update(profiles => profiles.map(profile => profile === own ? next : profile))
  toast.dismiss?.(expiredToastId(next))
  debug(`Took over the MyAnimeList sign-in the paired device renewed (access token: ${tokenNote(token)})`)
  return true
}
Object.assign(signInNews, { take: takeSignIn, kept: malSignIns })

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
      }),
      signal: AbortSignal.timeout(SIGN_IN_MS)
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
    // The paired PC or TV may have renewed it first: then this one is only used up, and the newer one goes on.
    const newer = profile && await signInNews.askNewer(profile).catch(() => null)
    if (newer) await takeSignIn(newer)
    const kept = profile && malSignIn(getProfileKey(profile))
    if (kept && !kept.reauth && kept.refresh !== refresh) return { access_token: kept.token, refresh_token: kept.refresh }
    if (profile && !profile.reauth) {
      toast.error('Sign-in expired', {
        id: expiredToastId(profile),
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
  // `direct`: the request that needs this refresh holds its turn until it is done. No answer about the name is no reason to lose the sign-in.
  const fetchedViewer = await malClient.viewer(oauth.access_token, { direct: true }).catch(() => null)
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
  signInNews.renewed(malToken?.token === oauth.access_token ? malToken : profiles.value.find((one) => one.token === oauth.access_token))
  debug(`Refreshed the MyAnimeList sign-in (new access token: ${tokenNote(oauth.access_token)}; new refresh token: ${tokenNote(oauth.refresh_token)})`)
  return oauth
}

/** How long the engine gets to write down that it leaves a folder, before the page that asked it is gone. */
const FOLDER_CHANGE_MS = 1_500

/**
 * The downloads and saved episodes of this device go along to the account that is used next (cache.js `moveDownloads`). The lists and
 * the history of each account stay its own.
 *
 * The engine knows a download by what it wrote into the download folder, and each account has its own setting of that folder: with
 * another one it would find none of them and take them off the list. So an account with no folder and no downloads of its own gets this
 * one. For any other the engine is told to change folders first, as it is in Settings: it takes what it knows along. When it cannot be
 * told, the downloads stay where they are, and are there again under this account.
 * @param {string} from @param {string} to
 */
async function takeDownloadsAlong (from, to) {
  if (!to || from === to) return
  try {
    await cache.takeOverOlder(to)
    const [mine, theirs] = [await cache.storedGeneral(from), await cache.storedGeneral(to)]
    const here = folderOf(settings.value)
    const there = folderOf(theirs.settings)
    let torrents = holdsDownloads(mine)
    let given
    if (torrents && here !== there) {
      if (!there && !theirs.settings?.downloadFolderAsked && !holdsDownloads(theirs)) {
        given = { ...structuredClone(theirs.settings || defaults), torrentPathNew: settings.value.torrentPathNew, downloadFolderAsked: settings.value.downloadFolderAsked }
      } else if (TORRENT.isPortReady?.()) {
        isLeaving = true
        settings.value = { ...settings.value, torrentPathNew: theirs.settings?.torrentPathNew }
        await new Promise(resolve => setTimeout(resolve, FOLDER_CHANGE_MS))
      } else torrents = false
    }
    await cache.moveDownloads(from, to, { torrents, settings: given })
  } catch (error) {
    debug('The downloads stay with the account they were made under', error)
  }
}

/** The change to another account that is running: the app starts again at its end, and until then nothing else may change accounts. */
let changing = null

/**
 * Goes on as another account (`null`: signs out). Pressed again meanwhile, it is the same change: a second one signed the next saved
 * account out as well, or kept the one in use twice.
 */
export function swapProfiles(profile, newProfile) {
  if (!changing) changing = changeProfile(profile, newProfile).catch((error) => {
    changing = null
    throw error
  })
  return changing
}

async function changeProfile (profile, newProfile) {
  await import('@/modules/player/volume.js').then((m) => m.flushVolumeSettings?.()).catch(() => {})
  await cache.flush().catch(() => {})
  const isSameProfile = candidate => getProfileKey(candidate) === getProfileKey(profile)
  const from = cache.cacheID
  if (!isAuthorized() && profile != null) await cache.abandon(getProfileKey(profile), { preserveOld: true })
  // Signed in again to an account that is here already: the one in use stays.
  const isStaying = newProfile && profile != null && (isSameProfile(isAuthorized()) || profiles.value.some(isSameProfile))
  const next = profile ?? profiles.value[0]
  if (!isStaying) await takeDownloadsAlong(from, next ? getProfileKey(next) : 'default')
  // Read now: a sign-in can have been renewed while the downloads were moved, and the one before it is used up.
  const currentProfile = isAuthorized()

  if (profile != null && newProfile && isSameProfile(currentProfile)) {
    localStorage.setItem(alToken ? 'ALviewer' : 'MALviewer', JSON.stringify(profile))
  } else if (profile != null && newProfile && profiles.value.some(isSameProfile)) {
    profiles.update(profiles => profiles.map(p => isSameProfile(p) ? profile : p))
  } else if (next) {
    const isNext = candidate => getProfileKey(candidate) === getProfileKey(next)
    setViewer((!newProfile && profiles.value.find(isNext)) || next)
    profiles.update(profiles => [...(profile != null && currentProfile ? [currentProfile] : []), ...profiles].filter(p => !isNext(p)))
  } else {
    // Preserve signed-out account's IndexedDB and leave the guest ('default') profile untouched.
    localStorage.removeItem(alToken ? 'ALviewer' : 'MALviewer')
    alToken = null
    malToken = null
  }
  // Switching profiles (including signing out to guest 'default') reloads into another per-user IndexedDB database.
  // Carry over any active remoteServer pairing once if the destination profile has none configured yet.
  try {
    const rs = settings.value?.remoteServer
    if (typeof sessionStorage !== 'undefined' && rs?.enabled && rs?.url) {
      sessionStorage.setItem('shiro:remoteServerCarryover', JSON.stringify({
        remoteServer: rs,
        savedAt: Date.now()
      }))
    }
  } catch {}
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
 * Apply OAuth accounts synced from a paired Shiro PC onto this device (used for TV OAuth via pairing).
 * @param {any} snapshot
 * @returns {Promise<{ ok: boolean, count: number, changed: boolean, error?: string }>}
 */
export async function applyRemoteAccountsSnapshot (snapshot) {
  if (!snapshot || typeof snapshot !== 'object') {
    return { ok: false, count: 0, changed: false, error: 'No account data received from paired PC.' }
  }
  // One renewed here since the PC handed it out: the PC's is used up.
  const newest = (raw) => {
    const incoming = sanitizeSyncedAccount(raw)
    const own = incoming?.refresh && malSignIn(getProfileKey(incoming))
    return own && isNewerSignIn(own, incoming) ? sanitizeSyncedAccount(own) : incoming
  }
  const incomingAl = sanitizeSyncedAccount(snapshot.alToken)
  const incomingMal = newest(snapshot.malToken)
  const incomingExtra = Array.isArray(snapshot.profiles)
    ? snapshot.profiles.map(newest).filter(Boolean).slice(0, 6)
    : []
  const primary = incomingAl || incomingMal || incomingExtra[0] || null
  if (!primary) {
    return { ok: false, count: 0, changed: false, error: 'No AniList or MyAnimeList account is signed in on Shiro PC.' }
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
  if (changing) return { ok: false, count: 0, changed: false, error: 'Shiro is changing accounts. Try again in a moment.' }
  // Whoever asked starts the app again after this.
  changing = takeAccounts({ primaryKey, nextAl, nextMal, secondary, incomingSync })
  try {
    await changing
  } catch (error) {
    changing = null
    throw error
  }
  return { ok: true, count, changed: true }
}

async function takeAccounts ({ primaryKey, nextAl, nextMal, secondary, incomingSync }) {
  await import('@/modules/player/volume.js').then((m) => m.flushVolumeSettings?.()).catch(() => {})
  await cache.flush().catch(() => {})
  const from = cache.cacheID
  if (!isAuthorized() && primaryKey) {
    await cache.abandon(primaryKey, { preserveOld: true }).catch(() => {})
  }
  await takeDownloadsAlong(from, primaryKey)
  localStorage.removeItem('ALviewer')
  localStorage.removeItem('MALviewer')
  alToken = nextAl
  malToken = nextMal
  if (nextAl) localStorage.setItem('ALviewer', JSON.stringify(nextAl))
  if (nextMal) localStorage.setItem('MALviewer', JSON.stringify(nextMal))
  profiles.set(secondary)
  sync.set(incomingSync)
  // The store above still writes to the storage this start opened; the reload opens the synced account's own.
  if (primaryKey) await cache.writeTo(primaryKey, caches.GENERAL, 'sync', incomingSync).catch((err) => debug('Could not keep which profiles to also update', err))
}
