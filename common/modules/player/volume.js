import { cache, caches } from '@/modules/cache.js'
import { settings } from '@/modules/settings.js'
import { writable } from 'simple-store-svelte'

// The volume is stored as text (String(volume) below) and read back as a number: read as text, the first wheel turn past 100 %
// made '1' + 0.05 = '10.05', capped at 300 % (p5-5-65-volume-wheel-jump). Nothing stored: full volume; a stored '0' stays muted.
export function storedVolume (stored) {
  const value = Number(stored)
  return stored != null && stored !== '' && Number.isFinite(value) ? value : 1
}

const pendingVolumeFlushers = new Set()

/** Immediately flushes any pending debounced volume persistence before app close. */
export function flushVolumeSettings () {
  for (const flush of [...pendingVolumeFlushers]) flush()
}

/**
 * Player volume + 300% boost controller backed by native `libmpv` `volume` (0..300) and `mute`.
 * Replaces the previous WebAudio `AudioContext` / `GainNode` boost hack.
 */
export default class Volume {
  #store
  #volumeTimeout
  #settingsSyncTimer = null
  #boostResetTimer = null

  constructor () {
    this.level = storedVolume(settings.value.volume)
    this.muted = false
    this.gain = 0
    this.boosted = false
    this.text = ''
    this.visible = false
    this.wheelAccumulator = 0
    this.boostCount = 0
    this.#store = writable(this.#snapshot())
    settings.value.volume = String(this.level || 0)
  }

  /** Effective volume percentage in `0..300` for `libmpv`'s `volume` property (`volume-max=300`). */
  get effectivePercent () {
    const raw = this.boosted ? this.gain : this.level
    return Math.max(0, Math.min(300, Math.round((Number(raw) || 0) * 100)))
  }

  #snapshot () {
    return {
      level: this.level,
      muted: this.muted,
      gain: this.gain,
      boosted: this.boosted,
      effectivePercent: this.effectivePercent,
      text: this.text,
      visible: this.visible,
      boostCount: this.boostCount
    }
  }

  #update () {
    this.#store.set(this.#snapshot())
  }

  #flushPendingSettings = () => {
    if (!this.#settingsSyncTimer) return
    clearTimeout(this.#settingsSyncTimer)
    this.#settingsSyncTimer = null
    pendingVolumeFlushers.delete(this.#flushPendingSettings)
    settings.set(settings.value)
  }

  #syncSettings () {
    settings.value.volume = String(this.level || 0)
    // Debounce global settings store notification so volume drags/wheel ticks do not wake all $settings subscribers every step.
    clearTimeout(this.#settingsSyncTimer)
    pendingVolumeFlushers.add(this.#flushPendingSettings)
    this.#settingsSyncTimer = setTimeout(this.#flushPendingSettings, 300)
    this.#settingsSyncTimer.unref?.()
  }

  #historyKey (media) {
    return media?.media?.id || media?.title || media?.parseObject?.title || media?.parseObject?.file_name
  }

  setGain (event, media) {
    const value = Math.max(0, Math.min(3, parseFloat(event.target.value) || 0))
    const previous = this.level
    if (value <= 1) {
      this.level = value
    } else {
      this.level = 1
    }
    this.gain = value
    this.muted = value === 0
    if (this.level !== previous) this.#syncSettings()
    cache.setEntry(caches.HISTORY, 'lastBoosted', { ...(cache.getEntry(caches.HISTORY, 'lastBoosted') || {}), [this.#historyKey(media)]: { boosted: this.boosted, gain: this.gain } })
    this.#update()
  }

  toggleGain (_target, media) {
    if (this.boosted) {
      const previous = this.level
      this.level = this.gain <= 1 ? this.gain : 1
      this.gain = 1
      if (this.level !== previous) this.#syncSettings()
    } else {
      this.gain = Math.max(0, Math.min(3, this.level))
      this.boostCount = 0
      clearTimeout(this.#boostResetTimer)
    }
    this.boosted = !this.boosted
    cache.setEntry(caches.HISTORY, 'lastBoosted', { ...(cache.getEntry(caches.HISTORY, 'lastBoosted') || {}), [this.#historyKey(media)]: { boosted: this.boosted, gain: this.gain } })
    this.#update()
    return true
  }

  /** Set explicit volume boost percentage (100 = Off, 150/200/250/300 = boosted). */
  setBoostPercent (percent, media) {
    const pct = Math.max(100, Math.min(300, Math.round(Number(percent) || 100)))
    const previous = this.level
    if (pct <= 100) {
      this.boosted = false
      this.gain = 1
      this.level = 1
    } else {
      this.boosted = true
      this.level = 1
      this.gain = pct / 100
      this.muted = false
    }
    this.boostCount = 0
    clearTimeout(this.#boostResetTimer)
    if (this.level !== previous) this.#syncSettings()
    cache.setEntry(caches.HISTORY, 'lastBoosted', { ...(cache.getEntry(caches.HISTORY, 'lastBoosted') || {}), [this.#historyKey(media)]: { boosted: this.boosted, gain: this.gain } })
    this.showTemporarily()
    return this.effectivePercent
  }

  /** Cycle volume boost across 100% -> 150% -> 200% -> 250% -> 300% -> 100%. */
  cycleBoost (media) {
    const steps = [100, 150, 200, 250, 300]
    const cur = this.boosted && this.gain > 1 ? Math.round(this.gain * 100) : 100
    const next = steps.find((s) => s > cur + 5) || 100
    return this.setBoostPercent(next, media)
  }

  toggleMute () {
    this.muted = !this.muted
    this.#update()
    return this.muted
  }

  adjust (delta, media) {
    if (this.boosted) this.setGain({ target: { value: delta > 0 ? Math.min(3, this.gain + delta) : Math.max(0, this.gain + delta) } }, media)
    else {
      const previous = this.level
      this.level = delta > 0 ? Math.min(1, this.level + delta) : Math.max(0, this.level + delta)
      if (this.level !== previous) this.#syncSettings()
    }
    this.muted = (this.boosted ? this.gain : this.level) === 0
    this.#update()
    this.showTemporarily()
  }

  handleWheel (event, _target, media) {
    // make trackpad type device scroll more gradual
    this.wheelAccumulator += event.deltaY
    if (Math.abs(this.wheelAccumulator) < 100) return

    const direction = this.wheelAccumulator < 0 ? 'up' : 'down'
    const delta = direction === 'up' ? 0.05 : -0.05
    this.wheelAccumulator = 0

    const wasVolumeBoosted = this.boosted
    const combined = (this.boosted && this.gain > 1) ? this.gain : this.level
    let next = Math.max(0, Math.min(3, combined + delta))
    // If crossing 100% on the way up, snap to exactly 100% and stop
    if (direction === 'up' && combined < 1 && next > 1) next = 1
    // limit guard at 100%
    if (!this.boosted && combined >= 1 && next > 1 && direction === 'up' && this.boostCount < 5) {
      this.boostCount++
      const superscripts = ['⁵', '⁴', '³', '²', '¹']
      this.text = `${(combined * 100).toFixed(0)}%${superscripts[this.boostCount - 1]}`
      this.showTemporarily(false)
      // Reset boostScrollCount after 2s of inactivity
      clearTimeout(this.#boostResetTimer)
      this.#boostResetTimer = setTimeout(() => { this.boostCount = 0; this.#update() }, 2_000)
      this.#boostResetTimer.unref?.()
      return
    }
    // Reset guard if we go back down
    if (next <= 1) {
      this.boostCount = 0
      clearTimeout(this.#boostResetTimer)
    }
    // --- STATE APPLICATION ---
    const previous = this.level
    if (next <= 1) {
      this.level = next
      this.gain = 1
      this.boosted = false
      this.muted = this.level === 0
    } else {
      this.level = 1
      this.gain = next
      this.boosted = true
      this.muted = false
    }

    if (this.level !== previous) this.#syncSettings()
    if (this.boosted || wasVolumeBoosted) cache.setEntry(caches.HISTORY, 'lastBoosted', { ...(cache.getEntry(caches.HISTORY, 'lastBoosted') || {}), [this.#historyKey(media)]: { boosted: this.boosted, gain: this.gain } })
    this.showTemporarily()
  }

  showTemporarily (updateText = true) {
    if (updateText) this.text = this.effectivePercent === 0 || this.muted ? 'Muted' : `${this.effectivePercent}%`
    this.visible = true
    this.#update()
    clearTimeout(this.#volumeTimeout)
    this.#volumeTimeout = setTimeout(() => { this.visible = false; this.#update() }, 600)
    this.#volumeTimeout.unref?.()
  }

  restore (_target, media) {
    const entry = cache.getEntry(caches.HISTORY, 'lastBoosted')?.[`${this.#historyKey(media)}`]
    this.boosted = entry?.boosted || false
    if (this.boosted) {
      this.gain = Number(entry?.gain) || this.level || 1
    } else {
      this.gain = 0
      this.boostCount = 0
      clearTimeout(this.#boostResetTimer)
    }
    this.#update()
  }

  set (next) {
    const previous = this.level
    if (next.level !== undefined) this.level = next.level
    if (next.muted !== undefined) this.muted = next.muted
    if (next.gain !== undefined) this.gain = next.gain
    if (this.level !== previous) {
      // The slider hands back what it was shown, muted too: moved off zero there is sound again, as with the keys and the wheel.
      this.muted = Number(this.level) === 0
      this.#syncSettings()
    }
    this.#update()
  }

  subscribe (run) {
    return this.#store.subscribe(run)
  }
}
