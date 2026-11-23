import { ELECTRON } from '@/modules/bridge.js'
import { capitalize } from '@/modules/util.js'
import { toast } from 'svelte-sonner'

const languageNames = (() => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' })
  } catch {
    return null
  }
})()

// a language code (eng, ja, pt-BR) as its English name; free text (from a file name) as written; unknown codes as ''
export function languageName (language) {
  const value = String(language ?? '').trim()
  if (!value || /^(und|unk)$/i.test(value)) return ''
  if (!/^[a-z]{2,3}([-_][a-z0-9]{2,8})*$/i.test(value)) return value
  try {
    return languageNames?.of(value.replace(/_/g, '-')) || ''
  } catch {
    return ''
  }
}

// the name a track shows: its language, else its own label, else its place in the list
export function trackLabel (language, name, position) {
  const lang = languageName(language)
  const own = name ? capitalize(String(name)) : ''
  if (lang) return own && own.toLowerCase() !== lang.toLowerCase() ? `${lang} (${own})` : lang
  return own || `Track ${position}`
}

// menu items are keyed by label, so two tracks that would read the same also get their place in the list
export function trackLabelAt (tracks, index, languageKey, nameKey) {
  const labelOf = (track, i) => trackLabel(track?.[languageKey], track?.[nameKey], i + 1)
  const label = labelOf(tracks[index], index)
  return tracks.some((track, i) => i !== index && labelOf(track, i) === label) ? `${label} (Track ${index + 1})` : label
}

export async function screenshot (video, subs) {
  if ('clipboard' in navigator && video.readyState) {
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    const renderer = subs?.renderer
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    context.drawImage(video, 0, 0)
    if (renderer) {
      const subtitleCanvas = renderer._canvas
      let overlay = null
      if (subtitleCanvas?.parentElement && subtitleCanvas.width && subtitleCanvas.height) {
        overlay = document.createElement('canvas')
        overlay.width = subtitleCanvas.width
        overlay.height = subtitleCanvas.height
        try { overlay.getContext('2d').drawImage(subtitleCanvas, 0, 0) } catch {}
        overlay.className = subtitleCanvas.className
        overlay.style.cssText = subtitleCanvas.style.cssText
        subtitleCanvas.parentElement.append(overlay)
      }
      try {
        if (renderer.ready) await renderer.ready
        await renderer.resize(true, video.videoWidth, video.videoHeight)
        const captured = await renderer.renderer?._drawCapture?.(video.currentTime + (renderer.timeOffset || 0))
        if (captured?.data && captured.width && captured.height) {
          const subFrame = document.createElement('canvas')
          subFrame.width = captured.width
          subFrame.height = captured.height
          const subCtx = subFrame.getContext('2d')
          subCtx.putImageData(new ImageData(new Uint8ClampedArray(captured.data), captured.width, captured.height), 0, 0)
          context.drawImage(subFrame, 0, 0, canvas.width, canvas.height)
          subFrame.remove()
        } else if (subtitleCanvas) {
          await new Promise(resolve => setTimeout(resolve, 200))
          context.drawImage(subtitleCanvas, 0, 0, canvas.width, canvas.height)
        }
      } finally {
        await renderer.resize?.()
        await new Promise(resolve => setTimeout(resolve, 200))
        overlay?.remove()
      }
    }
    const blob = await new Promise(resolve => canvas.toBlob(resolve))
    try {
      if (!blob) throw new Error('empty frame')
      await navigator.clipboard.write([
        new ClipboardItem({
          [blob.type]: blob
        })
      ])
    } catch (error) {
      console.debug('Screenshot failed', error)
      canvas.remove()
      toast.error('Screenshot failed')
      return
    }
    canvas.remove()
    toast.success('Screenshot', {
      description: 'Saved screenshot to clipboard.'
    })
  } else {
    toast.error('Screenshot failed')
  }
}

export function updateDiscordRPC (np, browsing, { hidden, safeduration, targetTime, paused, syncplay }) {
  if ((!np || Object.keys(np).length === 0) && !browsing) return
  if (hidden) {
    ELECTRON.clearPresence()
    return
  }
  let activity
  if (!browsing) {
    const sp = syncplay?.connected ? syncplay : null
    const details = np.title || undefined
    const timeLeft = safeduration - targetTime
    const timestamps = !paused ? {
      start: Date.now() - (targetTime > 0 ? targetTime * 1_000 : 0),
      end: Date.now() + timeLeft * 1_000
    } : undefined
    activity = {
      details,
      state: (details && (np.media?.format === 'MOVIE' && (np.media?.episodes ?? 0) <= 1 ? 'The Movie' : (np.episode ? 'Episode: ' + np.episode + (np.media?.episodes ? ' of ' + np.media.episodes : '') : 'Watching'))),
      timestamps,
      party: {
        size: (np.episode && np.media?.episodes && [np.episode, np.media.episodes]) || undefined
      },
      assets: {
        large_text: np.title,
        large_image: np.thumbnail,
        small_image: !paused ? 'playing' : 'paused',
        small_text: !paused ? 'Playing' : 'Paused'
      },
      instance: true,
      type: 3
    }
    // cannot have buttons and secrets at once
    if (sp?.room) {
      const roomKey = String(sp.room).slice(0, 128)
      activity.secrets = {
        join: roomKey,
        match: roomKey + 'm'
      }
      activity.party.id = roomKey + 'p'
      activity.state = (activity.state ? activity.state + ' · ' : '') + `Syncplay: ${sp.room}`
    } else {
      activity.buttons = [
        {
          label: 'Watch on Shiru',
          url: `shiru://anime/${np.media?.id}`
        },
        {
          label: 'Download Shiru',
          url: 'https://github.com/4Lajf/Shiru/releases/latest'
        }
      ]
    }
  } else {
    activity = {
      timestamps: { start: Date.now() },
      details: 'Watching anime',
      state: 'Browsing',
      assets: {
        large_image: 'icon',
        large_text: 'https://github.com/4Lajf/Shiru',
        small_image: 'searching',
        small_text: 'Browsing anime on Shiru',
      },
      buttons: [
        {
          label: 'Download Shiru',
          url: 'https://github.com/4Lajf/Shiru/releases/latest'
        }
      ],
      instance: true,
      type: 3
    }
  }
  ELECTRON.setPresence({ activity })
}
