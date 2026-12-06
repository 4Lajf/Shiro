/**
 * TV Cast & Phone-as-Remote coordinator.
 *
 * - On TV (or any connected Shiru client): listens for incoming `cast` commands over the
 *   authenticated SSE channel (`/remote/v1/events`) and executes them (open show, play episode,
 *   search, play/pause/seek/volume/next/prev/stop).
 * - On Phone/PC: exposes helpers to open `TvRemoteModal`, list online TVs, and send commands.
 */
import { writable } from 'simple-store-svelte'
import { toast } from 'svelte-sonner'
import { page, modal } from '@/modules/navigation.js'
import { settings } from '@/modules/settings.js'
import { setAnimeProgress } from '@/modules/anime/animeprogress.js'
import {
  onRemoteCastCommand,
  remoteLibraryEpisodes,
  playRemoteEpisode,
  sendCastCommand,
  flushRemoteProgressPush,
  publishPlaybackHandoff,
  remoteHandoffState
} from './client.js'
import { findRemoteEpisode } from './protocol.js'
import Debug from 'debug'

const debug = Debug('ui:tv-cast')

export const tvRemoteOpen = writable(false)
/** Live local player snapshot registered by PlayerPage for 1-tap Handoff ("Continue on TV"). */
export const localPlaybackSnapshot = writable(null)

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

  if (cmd === 'playEpisode') {
    const anilistId = Number(payload.anilistId)
    const episode = payload.episode != null ? Number(payload.episode) : null
    const remoteEp = payload.remoteEpisodeId
      ? (remoteLibraryEpisodes.value || []).find((e) => e.id === payload.remoteEpisodeId)
      : (Number.isSafeInteger(anilistId) && episode != null ? findRemoteEpisode(remoteLibraryEpisodes.value, anilistId, episode) : null)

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
  const remoteEp = findRemoteEpisode(remoteLibraryEpisodes.value, Number(h.mediaId), ep)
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
 * Send a playback or navigation command to an online TV.
 * @param {string} command
 * @param {object} [payload]
 * @param {string} [targetDeviceId]
 */
export async function castToTv (command, payload = {}, targetDeviceId = '') {
  const fromDeviceName = settings.value?.remoteServer?.deviceName || 'Shiru Remote'
  const res = await sendCastCommand({
    command,
    payload,
    fromDeviceName,
    ...(targetDeviceId ? { targetDeviceId } : { targetKind: 'tv' })
  })
  if (!res?.ok) {
    toast.error('Could not reach TV', { description: res?.error || 'Make sure Shiru is open on your TV.' })
  }
  return res
}
