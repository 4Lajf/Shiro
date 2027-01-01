/**
 * TV Cast & Phone-as-Remote coordinator.
 *
 * - On TV (or any connected Shiro client): listens for incoming `cast` commands over the
 *   authenticated SSE channel (`/remote/v1/events`) and executes them (open show, play episode,
 *   search, play/pause/seek/volume/next/prev/stop).
 * - On Phone/PC: exposes helpers to open `TvRemoteModal`, list online TVs, and send commands.
 */
import { writable, derived } from 'simple-store-svelte'
import { toast } from 'svelte-sonner'
import { page, modal, triggerBackButton } from '@/modules/navigation.js'
import { navigateDPad } from '@/modules/lib/dpadNavigate.js'
import { settings } from '@/modules/settings.js'
import { SUPPORTS } from '@/modules/support.js'
import { MPV } from '@/modules/bridge.js'
import { getAnimeProgress, setAnimeProgress } from '@/modules/anime/animeprogress.js'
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
import { isPlayedOut, isAsGoodAsOver } from './handoffCard.js'
import { fontSettingByFamily } from './androidFontSetting.js'
import Debug from 'debug'

const debug = Debug('ui:tv-cast')

export const tvRemoteOpen = writable(false)
/** TV QR Companion Drop modal state (shown on Android TV / LG webOS). */
export const tvDropState = writable({
  open: false,
  mode: 'subtitle',
  episodeId: '',
  episodeLabel: '',
  previousInput: null,
  onPickLocalFile: null
})
/** Latest companion drop item received by this TV (used by TvDropModal to show instant confirmation). */
export const lastTvDropReceipt = writable(null)
/** Pending external subtitle sent while the TV player wasn't open yet. */
export const pendingRemoteSubtitle = writable(null)

export function openTvDropModal ({ mode = 'subtitle', episodeId = '', episodeLabel = '', onPickLocalFile = null } = {}) {
  let prevInput = null
  if (typeof document !== 'undefined') {
    const active = document.activeElement
    if (isEditableTextControl(active)) prevInput = active
  }
  tvDropState.set({
    open: true,
    mode: mode === 'all' ? 'all' : 'subtitle',
    episodeId: String(episodeId || ''),
    episodeLabel: String(episodeLabel || ''),
    previousInput: prevInput,
    onPickLocalFile: typeof onPickLocalFile === 'function' ? onPickLocalFile : null
  })
}

export function closeTvDropModal () {
  tvDropState.update((s) => ({ ...s, open: false, onPickLocalFile: null }))
}

function isEditableTextControl (el) {
  if (!el || typeof el !== 'object' || el.disabled || el.readOnly) return false
  const tag = String(el.tagName || '').toUpperCase()
  if (tag === 'TEXTAREA') return true
  if (tag === 'INPUT') {
    const type = String(el.type || 'text').toLowerCase()
    return !['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'range', 'color', 'hidden', 'image', 'number', 'date', 'time', 'datetime-local', 'month', 'week'].includes(type)
  }
  return Boolean(el.isContentEditable)
}

function isElementVisible (el) {
  if (!el || !el.isConnected) return false
  if (typeof el.checkVisibility === 'function') {
    try { return el.checkVisibility() } catch {}
  }
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const style = window.getComputedStyle(el)
    if (style.display === 'none' || style.visibility === 'hidden') return false
  }
  return el.offsetParent !== null || el === document.activeElement
}

function setNativeControlValue (el, value) {
  const tag = String(el.tagName || '').toUpperCase()
  const proto = tag === 'TEXTAREA'
    ? (typeof HTMLTextAreaElement !== 'undefined' ? HTMLTextAreaElement.prototype : null)
    : (typeof HTMLInputElement !== 'undefined' ? HTMLInputElement.prototype : null)
  const desc = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : null
  if (desc && typeof desc.set === 'function') desc.set.call(el, value)
  else el.value = value
}

/**
 * Paste remote text into the currently focused (or visible) input field on TV,
 * triggering reactive `input` / `change` events so Svelte `bind:value` updates cleanly.
 */
export function applyPastedTextToActiveInput (rawText, { submit = false, preferredEl = null } = {}) {
  if (typeof document === 'undefined') return { ok: false, reason: 'no-dom' }
  const text = String(rawText ?? '')
  if (!text) return { ok: false, reason: 'empty' }

  let target = null
  const active = document.activeElement
  if (isEditableTextControl(active) && !active.closest?.('.tvdrop-scrim') && isElementVisible(active)) {
    target = active
  }
  if (!target && preferredEl && isEditableTextControl(preferredEl) && isElementVisible(preferredEl)) {
    target = preferredEl
  }
  if (!target && submit) {
    const searchCandidates = Array.from(document.querySelectorAll('input[type="search"], input[role="searchbox"]'))
    for (let i = searchCandidates.length - 1; i >= 0; i--) {
      const el = searchCandidates[i]
      if (!isEditableTextControl(el) || el.closest?.('.tvdrop-scrim') || !isElementVisible(el)) continue
      target = el
      break
    }
  }
  if (!target) return { ok: false, reason: 'no-input' }

  try { target.focus?.({ preventScroll: true }) } catch {}
  if (target.isContentEditable) {
    target.textContent = text
  } else {
    setNativeControlValue(target, text)
  }
  target.dispatchEvent(new Event('input', { bubbles: true }))
  target.dispatchEvent(new Event('change', { bubbles: true }))
  if (submit) {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }))
    target.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }))
    if (target.form && typeof target.form.requestSubmit === 'function') {
      try { target.form.requestSubmit() } catch {}
    }
  }
  return { ok: true, target }
}

/**
 * Apply remote configuration pushed from Phone / PC (API keys, extension source, settings backup, Android TV font).
 */
export async function applyRemoteConfigImport (payload = {}, from = 'Remote') {
  const applied = []
  if (typeof payload.jimakuApiKey === 'string' && payload.jimakuApiKey.trim()) {
    const key = payload.jimakuApiKey.trim().slice(0, 256)
    settings.update((s) => ({ ...s, jimakuApiKey: key }))
    applied.push('Jimaku key')
  }
  if (typeof payload.subdlApiKey === 'string' && payload.subdlApiKey.trim()) {
    const key = payload.subdlApiKey.trim().slice(0, 256)
    settings.update((s) => ({ ...s, subdlApiKey: key }))
    applied.push('SubDL key')
  }
  if (typeof payload.extensionSource === 'string' && payload.extensionSource.trim()) {
    const src = payload.extensionSource.trim().slice(0, 512)
    try {
      const { extensionManager } = await import('@/modules/extensions/manager.js')
      const err = await extensionManager.addSource(src)
      if (err) {
        toast.error('Could not add extension source', { description: String(err) })
      } else {
        applied.push('extension source')
      }
    } catch (err) {
      toast.error('Could not add extension source', { description: String(err?.message || err) })
    }
  }
  if (typeof payload.fontName === 'string' && typeof payload.fontBase64 === 'string' && payload.fontName && payload.fontBase64) {
    if (SUPPORTS.isAndroid && typeof MPV.importSubtitleFont === 'function') {
      try {
        const res = await MPV.importSubtitleFont({ name: payload.fontName, base64: payload.fontBase64 })
        if (res?.ok) {
          if (res.family) settings.update((s) => ({ ...s, androidSubtitleFont: res.family }))
          applied.push(`font ${res.family || payload.fontName}`)
        } else {
          toast.error('Could not import subtitle font', { description: res?.error || 'Unsupported font file.' })
        }
      } catch (err) {
        toast.error('Could not import subtitle font', { description: String(err?.message || err) })
      }
    } else {
      toast.info('Custom font files apply on Android TV', {
        description: 'LG webOS automatically uses fonts embedded inside your video files.'
      })
    }
  }
  if (payload.settingsBackup && typeof payload.settingsBackup === 'object' && !Array.isArray(payload.settingsBackup)) {
    try {
      const { applyImportedSettingsBackup } = await import('@/modules/settingsImport.js')
      toast.success(`Settings backup received from ${from}`, { description: 'Applying settings and reloading...' })
      await applyImportedSettingsBackup(payload.settingsBackup, { reload: true })
      applied.push('settings backup')
    } catch (err) {
      toast.error('Could not import settings backup', { description: String(err?.message || err) })
    }
  } else if (applied.length) {
    toast.success(`Updated from ${from}`, { description: applied.join(', ') })
  }
  return applied
}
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
/** `updatedAt` timestamp of the last dismissed cross-device handoff card (auto-clears on newer handoff). */
export const dismissedHandoffAt = writable(0)

export function dismissRemoteHandoff (handoff = null) {
  const h = handoff || remoteHandoffState.value
  const ts = Number(h?.updatedAt) || Date.now()
  dismissedHandoffAt.set(ts)
}

function stepSlider (slider, direction) {
  if (slider.disabled) return
  const numberOr = (value, other) => value !== '' && Number.isFinite(Number(value)) ? Number(value) : other
  const min = numberOr(slider.min, 0)
  const max = numberOr(slider.max, 100)
  const step = Number(slider.step) > 0 ? Number(slider.step) : (max - min) / 20
  const current = numberOr(slider.value, min)
  const next = Math.min(max, Math.max(min, current + step * direction))
  if (next === current) return
  slider.value = String(next)
  slider.dispatchEvent(new Event('input', { bubbles: true }))
  slider.dispatchEvent(new Event('change', { bubbles: true }))
}

async function dispatchRemoteDpadKey (keyName) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  const map = {
    up: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
    down: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
    left: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
    right: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
    ok: { key: 'Enter', code: 'Enter', keyCode: 13 },
    back: { key: 'Escape', code: 'Escape', keyCode: 27 }
  }
  const spec = map[keyName]
  if (!spec) return
  if (keyName === 'back' && typeof triggerBackButton === 'function') {
    triggerBackButton()
    return
  }
  const focused = () => {
    const active = document.activeElement
    return active && active !== document.body && active.isConnected ? active : (document.body || document.documentElement || document)
  }
  // The player's shortcuts (read by `code`) answer a made key press only after it has gone round, and the focus (moved by `key`) had
  // moved by then: one arrow did both. They are asked first, and the arrow moves the focus only when they left it, as the TV's own does.
  const isPlayerArrow = spec.key.startsWith('Arrow') && page.value === page.PLAYER
  if (isPlayerArrow) {
    const asked = new KeyboardEvent('keydown', { key: 'Unidentified', code: spec.code, bubbles: true, cancelable: true })
    focused().dispatchEvent(asked)
    await new Promise((resolve) => setTimeout(resolve))
    if (asked.defaultPrevented) return
  }
  const target = focused()
  const ev = new KeyboardEvent('keydown', {
    key: spec.key,
    code: isPlayerArrow ? '' : spec.code,
    keyCode: spec.keyCode,
    which: spec.keyCode,
    bubbles: true,
    cancelable: true
  })
  target.dispatchEvent(ev)
  // A made key press moves no slider by itself. The same as a gamepad's (lib/gamepadNavigate.js), here and for the switches below.
  if ((keyName === 'left' || keyName === 'right') && !ev.defaultPrevented && target.tagName === 'INPUT' && target.type === 'range') {
    stepSlider(target, keyName === 'right' ? 1 : -1)
    return
  }
  if ((keyName === 'up' || keyName === 'down' || keyName === 'left' || keyName === 'right') && !ev.defaultPrevented) {
    // Guarantee directional movement on TV even if activeElement was detached or no keydown listener caught it.
    try { navigateDPad(keyName) } catch {}
    return
  }
  if (keyName === 'ok' && !ev.defaultPrevented && document.activeElement instanceof HTMLElement) {
    const tag = document.activeElement.tagName
    const isSwitch = tag === 'INPUT' && (document.activeElement.type === 'checkbox' || document.activeElement.type === 'radio')
    if (tag === 'BUTTON' || tag === 'A' || isSwitch || ['button', 'tab', 'radio', 'switch', 'menuitem'].includes(document.activeElement.getAttribute('role'))) {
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

/** What was sent here cannot be opened: the device that sent it only knows that it arrived, so it is said on this screen. */
function sayNotOpened (from, name) {
  toast.error(`Could not open what ${from} sent`, { description: `${name ? `${name}: ` : ''}${NOT_FOUND}`, duration: 9_000, always: true })
}
/**
 * Where an episode another device was playing starts here, and how long it is. One that had ended there starts over, and its end is not
 * written down as a place to go on from.
 * @param {{ media: any, episode: number | null, startSec: number, duration?: unknown }} o `duration`: as that device says; an older version does not
 * @returns {{ startSec: number, duration: number }}
 */
function placeFrom ({ media, episode, startSec, duration }) {
  const held = media?.id && episode != null ? getAnimeProgress({ mediaId: media.id, episode })?.safeduration : 0
  const known = [duration, held].map(Number).find((length) => length > 0 && length >= startSec)
  const usual = (Number(media?.duration) || 24) * 60
  const isOver = known ? isPlayedOut(startSec, known) : isAsGoodAsOver(startSec, usual) && startSec <= usual + 60
  return { startSec: isOver ? 0 : startSec, duration: known || Math.max(startSec + 60, usual) }
}

const NOT_FOUND = 'Shiro could not find it. Check the connection and try again.'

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
        const { searchFor } = await import('@/modules/sections.js')
        searchFor(query)
      } catch {}
      page.navigateTo(page.SEARCH)
      toast.info(`Search from ${from}`, { description: query })
    }
    return
  }

  if (cmd === 'openShow') {
    const anilistId = Number(payload.anilistId)
    let media = null
    if (Number.isSafeInteger(anilistId) && anilistId > 0) {
      try {
        const { anilistClient } = await import('@/modules/providers/anilist/anilist.js')
        media = (await anilistClient.searchIDSingle({ id: anilistId }))?.data?.Media || null
      } catch {}
    }
    if (media) {
      modal.open(modal.ANIME_DETAILS, media)
      toast.info(`Opened from ${from}`)
    } else sayNotOpened(from, payload.title)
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
        window.__shiroOpenContextMenu?.() // as the Menu key of the TV's own remote (MainActivity.java)
      }
      return
    }
    await dispatchRemoteDpadKey(key)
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
    if (payload.remoteEpisodeId || (SUPPORTS.isWebOS && Number.isSafeInteger(anilistId) && episode != null)) {
      const findMatch = () => (payload.remoteEpisodeId
        ? (remoteLibraryEpisodes.value || []).find((e) => e.id === payload.remoteEpisodeId)
        : (Number.isSafeInteger(anilistId) && episode != null ? findRemoteEpisode(remoteLibraryEpisodes.value, anilistId, episode) : null))
      let remoteEp = findMatch()
      if (!remoteEp && remoteServerEnabled.value) {
        await refreshRemoteLibrary({ quiet: true, force: true }).catch(() => {})
        remoteEp = findMatch()
      }
      if (remoteEp) {
        try { modal.clear?.() } catch {}
        toast.info(`Playing from ${from}`, { description: payload.title || remoteEp.name })
        const { startSec } = placeFrom({ media, episode, startSec: Math.max(0, Number(payload.startTime) || 0), duration: payload.duration })
        await playRemoteEpisode(remoteEp, { media, episode, startSec })
        return
      }
    }

    if (SUPPORTS.isWebOS) {
      toast.info('Download on PC first to play on this TV', {
        description: payload.title || payload.releaseName || 'This TV streams episodes saved on your paired PC.'
      })
      return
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
    sayNotOpened(from, payload.title || payload.releaseName)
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

    const { startSec, duration } = placeFrom({ media, episode, startSec: Math.max(0, Number(payload.startTime) || 0), duration: payload.duration })
    if (remoteEp) {
      toast.info(`Continuing from ${from}`, { description: payload.title || remoteEp.name })
      await playRemoteEpisode(remoteEp, { media, episode, startSec })
      return
    }
    if (media && episode != null) {
      if (startSec > 0) {
        setAnimeProgress({
          name: `${media.title?.userPreferred || media.title?.romaji || `Anime ${media.id}`} - ${episode}`,
          mediaId: media.id,
          episode,
          currentTime: startSec,
          safeduration: duration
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
    } else sayNotOpened(from, payload.title)
    return
  }

  if (cmd === 'pasteText') {
    const text = typeof payload.text === 'string' ? payload.text : ''
    const submit = payload.submit === true
    const preferredEl = tvDropState.value?.previousInput || null
    const pasted = applyPastedTextToActiveInput(text, { submit, preferredEl })
    if (pasted.ok) {
      lastTvDropReceipt.set({ id: ev.id || String(Date.now()), kind: 'pasteText', label: 'Text pasted', from, at: Date.now() })
      toast.success(`Pasted from ${from}`)
    } else if (submit && text.trim()) {
      // No editable field open: treat submitted text as a quick anime search on TV.
      try {
        const { searchFor } = await import('@/modules/sections.js')
        searchFor(text.trim())
      } catch {}
      page.navigateTo(page.SEARCH)
      lastTvDropReceipt.set({ id: ev.id || String(Date.now()), kind: 'pasteText', label: `Searching "${text.trim()}"`, from, at: Date.now() })
      toast.info(`Search from ${from}`, { description: text.trim() })
    } else {
      toast.info('Open a text field on TV first', {
        description: 'Focus a search bar or input field on your TV, then paste again.'
      })
    }
    return
  }

  if (cmd === 'importConfig') {
    const applied = await applyRemoteConfigImport(payload, from)
    if (applied.length) {
      lastTvDropReceipt.set({ id: ev.id || String(Date.now()), kind: 'importConfig', label: applied.join(', '), from, at: Date.now() })
    }
    return
  }

  if (cmd === 'addSubtitle') {
    const content = typeof payload.content === 'string' ? payload.content : ''
    const name = String(payload.name || 'Subtitle.srt').trim() || 'Subtitle.srt'
    if (!content.trim()) return
    let handledByPlayer = false
    for (const fn of playerListeners) {
      try {
        if (fn({ command: 'addSubtitle', payload: { ...payload, name, content }, fromDeviceName: from }) === true) {
          handledByPlayer = true
        }
      } catch {}
    }
    if (handledByPlayer) {
      lastTvDropReceipt.set({ id: ev.id || String(Date.now()), kind: 'addSubtitle', label: name, from, at: Date.now() })
    } else {
      pendingRemoteSubtitle.set({ name, content, asSecondary: payload.asSecondary === true, from, receivedAt: Date.now() })
      lastTvDropReceipt.set({ id: ev.id || String(Date.now()), kind: 'addSubtitle', label: name, from, at: Date.now() })
      toast.info(`Subtitle received from ${from}`, {
        description: `${name} will load when you start playing an episode.`
      })
    }
    return
  }

  // Playback transport commands -> forward directly to active PlayerPage
  for (const fn of playerListeners) {
    try { fn({ command: cmd, payload, fromDeviceName: from }) } catch {}
  }
}

/** An imported font was once chosen by its file name, which the player does not find: the setting is put right once. */
async function repairAndroidFontSetting () {
  const stored = settings.value?.androidSubtitleFont
  if (!SUPPORTS.isAndroid || !stored || typeof MPV.listSubtitleFonts !== 'function') return
  const family = fontSettingByFamily(stored, (await MPV.listSubtitleFonts())?.fonts)
  if (family !== stored && settings.value?.androidSubtitleFont === stored) settings.update((s) => ({ ...s, androidSubtitleFont: family }))
}

export function initTvCastReceiver () {
  if (initialized) return
  initialized = true
  repairAndroidFontSetting().catch((err) => debug('subtitle font setting not checked:', err))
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
  if (!isAsGoodAsOver(currentTime, duration)) await publishPlaybackHandoff({
    mediaId: snap.media.id,
    episode: snap.episode ?? 1,
    ...(snap.remoteEpisodeId ? { remoteEpisodeId: snap.remoteEpisodeId } : {}),
    title,
    currentTime,
    duration,
    paused: true,
    isAsked: true
  }).catch(() => {})
  const res = await castToTv('playEpisode', {
    anilistId: snap.media.id,
    episode: snap.episode ?? 1,
    ...(snap.remoteEpisodeId ? { remoteEpisodeId: snap.remoteEpisodeId } : {}),
    title,
    startTime: currentTime,
    duration
  }, targetDeviceId)
  if (res?.ok) {
    // It arrived there; whether it plays, the TV says on its own screen.
    toast.success(`Sent to ${getTargetTvName(targetDeviceId)}`, { description: `${title}${snap.episode != null ? ` · Ep ${snap.episode}` : ''}` })
  }
  return res
}

/**
 * Reverse 1-tap Live Handoff: pull active playback reported by TV/PC onto this device at exact timestamp.
 */
export async function resumeFromRemoteHandoff (handoff = null) {
  const h = handoff || remoteHandoffState.value
  if (!h?.mediaId) return { ok: false }
  const rawEp = Number(h.episode)
  const ep = Number.isFinite(rawEp) && rawEp >= 0 && h.episode !== '' && h.episode != null ? Math.floor(rawEp) : 1
  let media = null
  try {
    const { anilistClient } = await import('@/modules/providers/anilist/anilist.js')
    const res = await anilistClient.searchIDSingle({ id: Number(h.mediaId) })
    media = res?.data?.Media || null
  } catch {}
  const { startSec, duration } = placeFrom({ media, episode: ep, startSec: Math.max(0, Number(h.currentTime) || 0), duration: h.duration })
  const lookupHandoffEp = () => (h.remoteEpisodeId
    ? (remoteLibraryEpisodes.value || []).find((e) => e.id === h.remoteEpisodeId)
    : null) || findRemoteEpisode(remoteLibraryEpisodes.value, Number(h.mediaId), ep)
  let remoteEp = lookupHandoffEp()
  if (!remoteEp && remoteServerEnabled.value) {
    await refreshRemoteLibrary({ quiet: true, force: true }).catch(() => {})
    remoteEp = lookupHandoffEp()
  }
  if (remoteEp) {
    const res = await playRemoteEpisode(remoteEp, { media, episode: ep, startSec }).catch((err) => {
      debug('handoff could not be played:', err)
      toast.error('Could not continue this episode', { description: 'Try again in a moment.' })
      return { ok: false }
    })
    if (res?.ok) remoteHandoffState.set(null) // one that did not start stays there to be tried again
    return res
  }
  if (media) {
    const { playAnime } = await import('@/modals/torrent/TorrentModal.svelte')
    if (typeof playAnime === 'function') {
      if (startSec > 0) {
        const existing = getAnimeProgress({ mediaId: media.id, episode: ep })
        const handoffAt = Number(h.updatedAt) || 0
        const existingAt = Number(existing?.updatedAt) || 0
        if (!existing || !existingAt || (handoffAt > 0 && handoffAt >= existingAt)) {
          setAnimeProgress({
            name: `${media.title?.userPreferred || media.title?.romaji || `Anime ${media.id}`} - ${ep}`,
            mediaId: media.id,
            episode: ep,
            currentTime: startSec,
            safeduration: duration
          })
        }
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
  toast.error('Could not continue this episode', { description: NOT_FOUND })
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
      toast.success(`Sent to ${tvName}`, {
        description: `${title}${epNum != null ? ` · Ep ${epNum}` : ''}`,
        action: { label: 'Remote', onClick: () => tvRemoteOpen.set(true) }
      })
    }
    return res
  }

  const targetList = onlineTvDevices.value || []
  const targetDev = (tvId ? targetList.find((d) => d.deviceId === tvId) : null) || targetList[0] || null
  if (targetDev?.streamOnly) {
    toast.info(`Download on PC first to play on ${tvName}`, {
      description: `${tvName} only streams episodes saved on your PC.`
    })
    return { ok: false, error: 'TV streams saved PC episodes only' }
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
  const fromDeviceName = settings.value?.remoteServer?.deviceName || 'Shiro Remote'
  const resolvedId = targetDeviceId || tvCastTargetId.value || ''
  const res = await sendCastCommand({
    command,
    payload,
    fromDeviceName,
    ...(resolvedId ? { targetDeviceId: resolvedId } : { targetKind: 'tv' })
  })
  if (!res?.ok) {
    toast.error('Could not reach TV', { description: res?.error || 'Make sure Shiro is open on your TV.' })
  }
  return res
}
