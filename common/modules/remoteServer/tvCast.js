/**
 * TV Cast & Phone-as-Remote coordinator.
 *
 * - On TV (or any connected Shiru client): listens for incoming `cast` commands over the
 *   authenticated SSE channel (`/remote/v1/events`) and executes them (open show, play episode,
 *   search, play/pause/seek/volume/next/prev/stop).
 * - On Phone/PC: exposes helpers to open `TvRemoteModal`, list online TVs, and send commands.
 */
import { writable, derived } from 'simple-store-svelte'
import { toast } from 'svelte-sonner'
import { page, modal, triggerBackButton } from '@/modules/navigation.js'
import { settings } from '@/modules/settings.js'
import { setAnimeProgress } from '@/modules/anime/animeprogress.js'
import {
  onRemoteCastCommand,
  remoteConnectedDevices,
  remoteLibraryEpisodes,
  remoteServerEnabled,
  refreshRemoteLibrary,
  playRemoteEpisode,
  sendCastCommand,
  flushRemoteProgressPush,
  publishPlaybackHandoff,
  remoteHandoffState
} from './client.js'
import { remoteHostStatus } from './hostBridge.js'
import { findRemoteEpisode } from './protocol.js'
import Debug from 'debug'

const debug = Debug('ui:tv-cast')

export const tvRemoteOpen = writable(false)
/** When true on Phone/PC, picking an episode or release casts it directly to the selected TV. */
export const tvCastBrowseMode = writable(false)
/** Selected target TV deviceId for casting and remote control. */
export const tvCastTargetId = writable('')
/** Live list of currently connected TV devices (host + paired companion SSE). */
export const onlineTvDevices = derived([remoteHostStatus, remoteConnectedDevices], ([$host, $client]) => {
  const map = new Map()
  for (const d of [...($host?.connectedDevices || []), ...($client || [])]) {
    if (d?.deviceId && d.deviceKind === 'tv') map.set(d.deviceId, d)
  }
  return [...map.values()]
})
onlineTvDevices.subscribe((list) => {
  if (!list.length) {
    if (tvCastBrowseMode.value) tvCastBrowseMode.set(false)
    return
  }
  if (!tvCastTargetId.value || !list.some((d) => d.deviceId === tvCastTargetId.value)) {
    tvCastTargetId.set(list[0].deviceId)
  }
})
/** Live local player snapshot registered by PlayerPage for 1-tap Handoff ("Continue on TV"). */
export const localPlaybackSnapshot = writable(null)

function dispatchRemoteDpadKey (keyName) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  const map = {
    up: { key: 'ArrowUp', code: 'ArrowUp' },
    down: { key: 'ArrowDown', code: 'ArrowDown' },
    left: { key: 'ArrowLeft', code: 'ArrowLeft' },
    right: { key: 'ArrowRight', code: 'ArrowRight' },
    ok: { key: 'Enter', code: 'Enter' },
    back: { key: 'Escape', code: 'Escape' }
  }
  const spec = map[keyName]
  if (!spec) return
  if (keyName === 'back' && typeof triggerBackButton === 'function') {
    triggerBackButton()
    return
  }
  const target = document.activeElement && document.activeElement !== document.body
    ? document.activeElement
    : document.body || window
  const ev = new KeyboardEvent('keydown', {
    key: spec.key,
    code: spec.code,
    bubbles: true,
    cancelable: true
  })
  target.dispatchEvent(ev)
  if (keyName === 'ok' && !ev.defaultPrevented && document.activeElement instanceof HTMLElement) {
    const tag = document.activeElement.tagName
    if (tag === 'BUTTON' || tag === 'A' || document.activeElement.getAttribute('role') === 'button' || document.activeElement.getAttribute('role') === 'tab' || document.activeElement.getAttribute('role') === 'radio') {
      document.activeElement.click()
    }
  }
}

/** @type {Set<(cmd: { command: string, payload: any, fromDeviceName: string }) => void>} */
const playerListeners = new Set()
let initialized = false

export function onTvCastPlayerCommand (fn) {
  if (typeof fn !== 'function') return () => {}
  playerListeners.add(fn)
  return () => playerListeners.delete(fn)
}

async function handleIncomingCast (ev) {
  if (!ev?.command) return
  const cmd = String(ev.command)
  const payload = ev.payload || {}
  const from = ev.fromDeviceName || 'Remote'
  debug('incoming cast command:', cmd, payload, 'from', from)

  if (cmd === 'search') {
    const query = String(payload.query || '').trim()
    if (query) {
      try {
        const { search, key } = await import('@/modules/sections.js')
        if (search && typeof search.update === 'function') {
          search.update((s) => ({ ...(s || {}), search: query }))
        }
        if (key && typeof key.set === 'function') key.set({})
      } catch {}
      page.navigateTo(page.SEARCH)
      toast.info(`Search from ${from}`, { description: query })
    }
    return
  }

  if (cmd === 'openShow') {
    const anilistId = Number(payload.anilistId)
    if (Number.isSafeInteger(anilistId) && anilistId > 0) {
      try {
        const { anilistClient } = await import('@/modules/providers/anilist/anilist.js')
        const res = await anilistClient.searchIDSingle({ id: anilistId })
        if (res?.data?.Media) {
          modal.open(modal.ANIME_DETAILS, res.data.Media)
          toast.info(`Opened from ${from}`)
        }
      } catch {}
    }
    return
  }

  if (cmd === 'dpad') {
    const key = String(payload.key || '').trim().toLowerCase()
    if (key === 'home') {
      try { modal.clear?.() } catch {}
      page.navigateTo(page.HOME)
      return
    }
    if (key === 'menu') {
      if (playerListeners.size > 0 && page.value === page.PLAYER) {
        for (const fn of playerListeners) {
          try { fn({ command: 'menu', payload, fromDeviceName: from }) } catch {}
        }
      } else {
        dispatchRemoteDpadKey('back')
      }
      return
    }
    dispatchRemoteDpadKey(key)
    return
  }

  if (cmd === 'playRelease') {
    const anilistId = Number(payload.anilistId)
    const episode = payload.episode != null ? Number(payload.episode) : 1
    let media = null
    if (Number.isSafeInteger(anilistId) && anilistId > 0) {
      try {
        const { anilistClient } = await import('@/modules/providers/anilist/anilist.js')
        const res = await anilistClient.searchIDSingle({ id: anilistId })
        media = res?.data?.Media || null
      } catch {}
    }

    // If the release is already a saved episode on the Companion / NAS server, stream it directly.
    if (payload.remoteEpisodeId) {
      let remoteEp = (remoteLibraryEpisodes.value || []).find((e) => e.id === payload.remoteEpisodeId)
      if (!remoteEp && remoteServerEnabled.value) {
        await refreshRemoteLibrary({ quiet: true, force: true }).catch(() => {})
        remoteEp = (remoteLibraryEpisodes.value || []).find((e) => e.id === payload.remoteEpisodeId)
      }
      if (remoteEp) {
        try { modal.clear?.() } catch {}
        toast.info(`Playing from ${from}`, { description: payload.title || remoteEp.name })
        await playRemoteEpisode(remoteEp, { media, episode, startSec: Math.max(0, Number(payload.startTime) || 0) })
        return
      }
    }

    const isBase64 = Boolean(payload.torrentBase64 && typeof payload.torrentBase64 === 'string')
    const torrentId = isBase64 ? payload.torrentBase64 : (typeof payload.magnet === 'string' ? payload.magnet.trim() : '')
    if (torrentId) {
      try { modal.clear?.() } catch {}
      try {
        const { nowPlaying } = await import('@/components/MediaHandler.svelte')
        if (nowPlaying && typeof nowPlaying.set === 'function') {
          nowPlaying.set({ media, episode, accuracy: payload.accuracy || undefined })
        }
      } catch {}
      const { add } = await import('@/modules/torrent.js')
      const asked = {
        media,
        episode,
        listed: true,
        ...(Array.isArray(payload.servedFiles) && payload.servedFiles.length ? { servedFiles: payload.servedFiles } : {}),
        ...(payload.delivery ? { delivery: payload.delivery } : {})
      }
      const label = payload.title || media?.title?.userPreferred || media?.title?.romaji || payload.releaseName || 'Episode'
      toast.info(`Casting from ${from}`, { description: `${label}${episode != null ? ` · Ep ${episode}` : ''}` })
      add(torrentId, asked, payload.hash || undefined, undefined, isBase64)
      page.navigateTo(page.PLAYER)
      return
    }
    return
  }

  if (cmd === 'playEpisode') {
    const anilistId = Number(payload.anilistId)
    const episode = payload.episode != null ? Number(payload.episode) : null
    const lookupRemoteEp = () => (payload.remoteEpisodeId
      ? (remoteLibraryEpisodes.value || []).find((e) => e.id === payload.remoteEpisodeId)
      : (Number.isSafeInteger(anilistId) && episode != null ? findRemoteEpisode(remoteLibraryEpisodes.value, anilistId, episode) : null))
    let remoteEp = lookupRemoteEp()
    if (!remoteEp && (payload.remoteEpisodeId || remoteServerEnabled.value)) {
      await refreshRemoteLibrary({ quiet: true, force: true }).catch(() => {})
      remoteEp = lookupRemoteEp()
    }

    let media = null
    if (Number.isSafeInteger(anilistId) && anilistId > 0) {
      try {
        const { anilistClient } = await import('@/modules/providers/anilist/anilist.js')
        const res = await anilistClient.searchIDSingle({ id: anilistId })
        media = res?.data?.Media || null
      } catch {}
    }

    const startSec = Math.max(0, Number(payload.startTime) || 0)
    if (remoteEp) {
      toast.info(`Continuing from ${from}`, { description: payload.title || remoteEp.name })
      await playRemoteEpisode(remoteEp, { media, episode, startSec })
      return
    }
    if (media && episode != null) {
      if (startSec > 0) {
        const dur = Math.max(startSec + 60, (Number(media.duration) || 24) * 60)
        setAnimeProgress({
          name: `${media.title?.userPreferred || media.title?.romaji || `Anime ${media.id}`} - ${episode}`,
          mediaId: media.id,
          episode,
          currentTime: startSec,
          safeduration: dur
        })
      }
      toast.info(`Starting from ${from}`, { description: `${media.title?.userPreferred || ''} · Ep ${episode}`.trim() })
      const { playAnime } = await import('@/modals/torrent/TorrentModal.svelte')
      if (typeof playAnime === 'function') {
        playAnime(media, episode)
        const snap = localPlaybackSnapshot.value
        if (startSec > 0 && snap?.media?.id === media.id && Number(snap.episode) === Number(episode)) {
          for (const fn of playerListeners) {
            try { fn({ command: 'seek', payload: { position: startSec }, fromDeviceName: from }) } catch {}
          }
        }
      } else modal.open(modal.ANIME_DETAILS, media)
    }
    return
  }

  // Playback transport commands -> forward directly to active PlayerPage
  for (const fn of playerListeners) {
    try { fn({ command: cmd, payload, fromDeviceName: from }) } catch {}
  }
}

export function initTvCastReceiver () {
  if (initialized) return
  initialized = true
  onRemoteCastCommand((ev) => {
    handleIncomingCast(ev).catch((err) => debug('cast handler error:', err))
  })
}

/**
 * True 1-tap Live Handoff: flushes the exact current timestamp, pauses local playback,
 * and opens the episode on the target TV/device at that exact second.
 */
export async function handoffPlaybackToDevice (targetDeviceId = '') {
  const snap = localPlaybackSnapshot.value
  if (!snap?.media?.id) return { ok: false, error: 'Nothing is playing right now' }
  const currentTime = Math.max(0, Number(snap.getCurrentTime?.() ?? snap.currentTime) || 0)
  const duration = Math.max(0, Number(snap.duration) || 0)
  const title = snap.media.title?.userPreferred || snap.media.title?.romaji || ''
  try { snap.pause?.() } catch {}
  try { snap.saveProgressNow?.() } catch {}
  await flushRemoteProgressPush().catch(() => {})
  await publishPlaybackHandoff({
    mediaId: snap.media.id,
    episode: snap.episode ?? 1,
    title,
    currentTime,
    duration,
    paused: true
  }).catch(() => {})
  const res = await castToTv('playEpisode', {
    anilistId: snap.media.id,
    episode: snap.episode ?? 1,
    title,
    startTime: currentTime
  }, targetDeviceId)
  if (res?.ok) {
    toast.success('Handed off to TV', { description: `${title}${snap.episode != null ? ` · Ep ${snap.episode}` : ''}` })
  }
  return res
}

/**
 * Reverse 1-tap Live Handoff: pull active playback reported by TV/PC onto this device at exact timestamp.
 */
export async function resumeFromRemoteHandoff (handoff = null) {
  const h = handoff || remoteHandoffState.value
  if (!h?.mediaId) return { ok: false }
  const ep = Number(h.episode) || 1
  const startSec = Math.max(0, Number(h.currentTime) || 0)
  let media = null
  try {
    const { anilistClient } = await import('@/modules/providers/anilist/anilist.js')
    const res = await anilistClient.searchIDSingle({ id: Number(h.mediaId) })
    media = res?.data?.Media || null
  } catch {}
  let remoteEp = findRemoteEpisode(remoteLibraryEpisodes.value, Number(h.mediaId), ep)
  if (!remoteEp && remoteServerEnabled.value) {
    await refreshRemoteLibrary({ quiet: true, force: true }).catch(() => {})
    remoteEp = findRemoteEpisode(remoteLibraryEpisodes.value, Number(h.mediaId), ep)
  }
  if (remoteEp) {
    remoteHandoffState.set(null)
    return playRemoteEpisode(remoteEp, { media, episode: ep, startSec })
  }
  if (media) {
    const { playAnime } = await import('@/modals/torrent/TorrentModal.svelte')
    if (typeof playAnime === 'function') {
      if (startSec > 0) {
        const dur = Math.max(startSec + 60, Number(h.duration) || (Number(media.duration) || 24) * 60)
        setAnimeProgress({
          name: `${media.title?.userPreferred || media.title?.romaji || `Anime ${media.id}`} - ${ep}`,
          mediaId: media.id,
          episode: ep,
          currentTime: startSec,
          safeduration: dur
        })
      }
      remoteHandoffState.set(null)
      playAnime(media, ep)
      const snap = localPlaybackSnapshot.value
      if (startSec > 0 && snap?.media?.id === media.id && Number(snap.episode) === Number(ep)) {
        for (const fn of playerListeners) {
          try { fn({ command: 'seek', payload: { position: startSec }, fromDeviceName: h.fromDeviceName || 'Remote' }) } catch {}
        }
      }
      return { ok: true }
    }
  }
  return { ok: false }
}

/**
 * Return the display name of the selected (or first online) TV device.
 * @param {string} [targetDeviceId]
 */
export function getTargetTvName (targetDeviceId = '') {
  const list = onlineTvDevices.value || []
  const id = targetDeviceId || tvCastTargetId.value
  const match = (id ? list.find((d) => d.deviceId === id) : null) || list[0]
  return match?.deviceName || 'TV'
}

/**
 * Cast a picked release (either a saved remote episode OR a torrent/magnet release from ReleaseSearch)
 * directly onto the connected TV so it launches identically to picking it with the TV remote.
 */
export async function castReleaseToTv ({
  result = null,
  media = null,
  episode = 1,
  payloadId = '',
  payloadBase64 = '',
  served = null,
  targetDeviceId = ''
} = {}) {
  const tvId = targetDeviceId || tvCastTargetId.value || ''
  const tvName = getTargetTvName(tvId)
  const title = media?.title?.userPreferred || media?.title?.romaji || result?.title || 'Episode'
  const epNum = episode != null && Number.isFinite(Number(episode)) ? Number(episode) : 1

  if (result?.kind === 'remote' && result?.remoteEpisode) {
    const res = await castToTv('playEpisode', {
      remoteEpisodeId: result.remoteEpisode.id,
      anilistId: Number(media?.id || result.remoteEpisode.anilistId || 0) || undefined,
      episode: epNum,
      title
    }, tvId)
    if (res?.ok) {
      toast.success(`Playing on ${tvName}`, {
        description: `${title}${epNum != null ? ` · Ep ${epNum}` : ''}`,
        action: { label: 'Remote', onClick: () => tvRemoteOpen.set(true) }
      })
    }
    return res
  }

  const res = await castToTv('playRelease', {
    anilistId: Number(media?.id || 0) || undefined,
    episode: epNum,
    title,
    magnet: typeof payloadId === 'string' ? payloadId : '',
    torrentBase64: typeof payloadBase64 === 'string' ? payloadBase64 : '',
    hash: result?.hash || '',
    releaseName: result?.title || '',
    releaseGroup: result?.parseObject?.release_group || '',
    accuracy: result?.accuracy || '',
    servedFiles: Array.isArray(served?.paths) ? served.paths : [],
    delivery: served || null
  }, tvId)
  if (res?.ok) {
    toast.success(`Casting to ${tvName}`, {
      description: `${title}${epNum != null ? ` · Ep ${epNum}` : ''}`,
      action: { label: 'Remote', onClick: () => tvRemoteOpen.set(true) }
    })
  }
  return res
}

/**
 * Send a playback or navigation command to an online TV.
 * @param {string} command
 * @param {object} [payload]
 * @param {string} [targetDeviceId]
 */
export async function castToTv (command, payload = {}, targetDeviceId = '') {
  const fromDeviceName = settings.value?.remoteServer?.deviceName || 'Shiru Remote'
  const resolvedId = targetDeviceId || tvCastTargetId.value || ''
  const res = await sendCastCommand({
    command,
    payload,
    fromDeviceName,
    ...(resolvedId ? { targetDeviceId: resolvedId } : { targetKind: 'tv' })
  })
  if (!res?.ok) {
    toast.error('Could not reach TV', { description: res?.error || 'Make sure Shiru is open on your TV.' })
  }
  return res
}
