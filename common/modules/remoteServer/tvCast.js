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
import {
  onRemoteCastCommand,
  remoteLibraryEpisodes,
  playRemoteEpisode,
  sendCastCommand
} from './client.js'
import { findRemoteEpisode } from './protocol.js'
import Debug from 'debug'

const debug = Debug('ui:tv-cast')

export const tvRemoteOpen = writable(false)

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
        const { search } = await import('@/routes/search/SearchPage.svelte')
        if (search && typeof search.update === 'function') {
          search.update((s) => ({ ...(s || {}), search: query }))
        }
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

    if (remoteEp) {
      toast.info(`Playing from ${from}`, { description: payload.title || remoteEp.name })
      await playRemoteEpisode(remoteEp, { media, episode })
      return
    }
    if (media && episode != null) {
      toast.info(`Starting from ${from}`, { description: `${media.title?.userPreferred || ''} · Ep ${episode}`.trim() })
      const { playAnime } = await import('@/components/MediaHandler.svelte')
      if (typeof playAnime === 'function') playAnime(media, episode)
      else modal.open(modal.ANIME_DETAILS, media)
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
