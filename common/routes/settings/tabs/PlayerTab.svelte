<script>
  import ClampedNumber from '@/components/inputs/ClampedNumber.svelte'
  import SelectMenu from '@/components/SelectMenu.svelte'
  import SettingCard from '@/routes/settings/components/SettingCard.svelte'
  import { playPage } from '@/modules/navigation.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { click } from '@/modules/lib/click.js'
  import { hoverTip } from '@/modules/lib/hoverTip.js'
  import { COMMON, MPV } from '@/modules/bridge.js'
  import {
    SHADER_PERFORMANCE_OPTIONS,
    getShaderPreset,
    getVisibleShaderPresets,
    isAdvancedShaderPreset,
    normalizeShaderPresetId
  } from '@/modules/player/shaders.js'
  import { askForFilters } from '@/modules/player/pictureFilters.js'
  import { writable } from 'simple-store-svelte'
  import { Eraser, Download, FolderOpen, Upload, Trash2, ArrowUp, ArrowDown, RotateCcw, Search, QrCode } from 'lucide-svelte'
  import { openTvDropModal } from '@/modules/remoteServer/tvCast.js'
  import { toast } from 'svelte-sonner'
  import { onMount, onDestroy } from 'svelte'
  import {
    KEYBIND_CATEGORIES,
    getEffectiveKeybinds,
    remapPlayerKeybind,
    resetPlayerKeybind,
    resetAllPlayerKeybinds,
    isRemappableKeyCode,
    formatKeyCode
  } from '@/modules/player/keybindRegistry.js'
  import Debug from 'debug'
  import { SUBTITLE_LANGUAGE_OPTIONS } from '@/modules/settingsOptions.js'
  import {
    BUNDLED_SUBTITLE_FONTS,
    DEFAULT_SUBTITLE_FONT_ID,
    bundledFontMenuValue,
    createBundledDesktopFontSetting,
    ensureBundledSubtitleFontStyles,
    findBundledSubtitleFont,
    isBundledSubtitleFont,
    resolvePreviewFontFamily
  } from '@/modules/player/subtitleFonts.js'
  import { cutText } from '@/modules/lib/cutText.js'

  const debug = Debug('ui:playerTab')

  const CHAPTER_SKIP_OPTIONS = [
    { value: 'embedded', label: 'Video file' },
    { value: 'aniskip', label: 'AniSkip' }
  ]

  const SUBTITLE_SCALE_OPTIONS = [
    { value: 0.8, label: 'Small (80%)' },
    { value: 1, label: 'Normal (100%)' },
    { value: 1.15, label: 'Large (115%)' },
    { value: 1.3, label: 'TV Large (130%)' },
    { value: 1.5, label: 'Extra Large (150%)' }
  ]

  const SUBTITLE_BG_OPTIONS = [
    { value: 0, label: 'None' },
    { value: 0.35, label: 'Light box (35%)' },
    { value: 0.65, label: 'Dark box (65%)' },
    { value: 0.85, label: 'Solid box (85%)' }
  ]

  const SUBTITLE_ASS_OVERRIDE_OPTIONS = [
    { value: 'no', label: 'Keep original styling' },
    { value: 'scale', label: 'Scale with subtitle size' },
    { value: 'force', label: 'Override with plain readable style' }
  ]

  const AUDIO_NORM_OPTIONS = [
    { value: 'off', label: 'Off (original mix)' },
    { value: 'balanced', label: 'Balanced (even dialogue & action)' },
    { value: 'night', label: 'Night (quiet rooms)' },
    { value: 'auto-night', label: 'Auto (10 PM to 7 AM)' }
  ]

  const VIDEO_ASPECT_OPTIONS = [
    { value: 'auto', label: 'Fit (original)' },
    { value: 'fill', label: 'Fill screen (crop edges)' },
    { value: '16:9', label: 'Stretch to 16:9' },
    { value: '4:3', label: 'Stretch to 4:3' }
  ]

  const HWDEC_OPTIONS = [
    { value: 'auto', label: 'Auto (hardware)' },
    { value: 'software', label: 'Software (fix green frames / artifacts)' }
  ]

  const TONE_MAPPING_OPTIONS = [
    { value: 'auto', label: 'Auto' },
    { value: 'bt.2446a', label: 'BT.2446a (accurate HDR to SDR)' },
    { value: 'spline', label: 'Spline (balanced highlights)' },
    { value: 'reinhard', label: 'Reinhard (brighter midtones)' },
    { value: 'clip', label: 'Clip (no tone mapping)' }
  ]

  const AUDIO_CHANNELS_OPTIONS = [
    { value: 'auto', label: 'Auto (keep source channels)' },
    { value: 'stereo', label: 'Stereo (2.0 downmix)' },
    { value: 'mono', label: 'Mono (single earbud / speaker)' }
  ]

  const AUDIO_EQ_OPTIONS = [
    { value: 'flat', label: 'Flat (Off)' },
    { value: 'vocal', label: 'Vocal Clarity' },
    { value: 'bass', label: 'Bass Boost' },
    { value: 'cinema', label: 'Cinema (punchy)' },
    { value: 'soft', label: 'Soft (reduced highs & bass)' }
  ]

  const SECONDARY_SUB_POS_OPTIONS = [
    { value: 5, label: 'Top (5%)' },
    { value: 12, label: 'Upper (12%)' },
    { value: 85, label: 'Above Primary (85%)' }
  ]

  async function pickScreenshotFolder () {
    const res = await COMMON.pickFolder('Choose folder for screenshots')
    if (!res?.cancelled && res?.path) {
      settings.screenshotFolder = String(res.path).trim()
    }
  }

  let androidFonts = []
  let androidFontBusy = false
  let androidFontInput = null

  $: androidFontOptions = [
    ...BUNDLED_SUBTITLE_FONTS.map((f) => ({
      value: f.id === DEFAULT_SUBTITLE_FONT_ID ? '' : f.mpvFont,
      label: f.label,
      group: 'Built-in',
      style: `font-family: '${f.cssFamily}', sans-serif`
    })),
    ...androidFonts.map((f) => ({
      value: f.family,
      label: f.family,
      group: 'Imported'
    }))
  ]

  async function refreshAndroidFonts () {
    if (!SUPPORTS.isAndroid) return
    try {
      const res = await MPV.listSubtitleFonts()
      if (res?.ok && Array.isArray(res.fonts)) {
        androidFonts = res.fonts
      }
    } catch {}
  }

  function readFileAsBase64 (file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => {
        const str = typeof reader.result === 'string' ? reader.result : ''
        const idx = str.indexOf(',')
        resolve(idx >= 0 ? str.slice(idx + 1) : str)
      }
      reader.onerror = () => reject(reader.error || new Error('Could not read file'))
      reader.readAsDataURL(file)
    })
  }

  async function handleAndroidFontFiles (event) {
    const input = event.currentTarget // gone from the event after the first wait
    const files = Array.from(input.files || [])
    if (!files.length) return
    androidFontBusy = true
    const imported = []
    const rejected = []
    try {
      for (const file of files) {
        const base64 = await readFileAsBase64(file)
        const res = await MPV.importSubtitleFont({ name: file.name, base64 })
        if (res?.ok && res?.importedName) {
          imported.push(res.family || res.importedName)
          if (Array.isArray(res.fonts)) androidFonts = res.fonts
        } else {
          rejected.push(`${file.name}: ${res?.error || 'Could not import font'}`)
        }
      }
      await refreshAndroidFonts()
      if (imported.length) {
        if (!settings.androidSubtitleFont) settings.androidSubtitleFont = imported[0]
        toast.success(`Imported ${imported.length} subtitle font${imported.length === 1 ? '' : 's'}`, {
          description: 'Available for plain subtitles alongside embedded MKV fonts.',
          duration: 5_000
        })
      }
      if (rejected.length) {
        toast.warning('Some font files were skipped', { description: rejected.join(' · '), duration: 7_000 })
      }
    } finally {
      androidFontBusy = false
      input.value = '' // so the same file can be chosen again
    }
  }

  async function deleteAndroidFontFile (font) {
    if (!font?.name) return
    const res = await MPV.deleteSubtitleFont(font.name)
    if (Array.isArray(res?.fonts)) androidFonts = res.fonts
    else await refreshAndroidFonts()
    if (settings.androidSubtitleFont === font.family) settings.androidSubtitleFont = ''
  }

  let shaderInventory = {
    supported: false,
    customShaders: []
  }
  let hasSmallWindow = true // the player says no on Android 7
  let pictureFiltersSupported = !SUPPORTS.isTV // on a TV not offered before the player has answered
  let shaderBusy = false
  let glslFileInput = null

  $: showAdvancedShaders = Boolean(settings.playerShaderAdvanced || isAdvancedShaderPreset(settings.playerShaderPreset))
  $: visiblePresets = getVisibleShaderPresets({
    showAdvanced: showAdvancedShaders,
    hasCustomShaders: shaderInventory.customShaders.length > 0
  })
  $: SHADER_PRESET_OPTIONS = visiblePresets.map((p) => ({
    value: p.id,
    label: p.label,
    group: showAdvancedShaders ? p.group : undefined
  }))
  $: activeShaderPreset = getShaderPreset(settings.playerShaderPreset)
  $: activeCustomList = Array.isArray(settings.playerCustomShaders) ? settings.playerCustomShaders : []
  $: previewSubFontSize = `${Math.max(11, Math.min(26, Math.round(15 * (Number(settings.subtitleScale) || 1))))}px`
  $: previewSubFontFamily = resolvePreviewFontFamily({
    isAndroid: SUPPORTS.isAndroid,
    androidSubtitleFont: settings.androidSubtitleFont,
    font: settings.font,
    sanitizeCssName: sanitizeCssFontName
  })
  $: previewSubBg = `hsla(var(--black-color-hsl), ${Math.max(0, Math.min(1, Number(settings.subtitleBgOpacity) || 0))})`
  $: previewSubPos = Math.max(0, Math.min(100, Math.round(Number(settings.subtitlePos ?? 100))))
  $: previewSubBottomPct = Math.max(4, Math.min(82, (100 - previewSubPos) * 0.78 + 6))

  /** @type {AbortController | null} */
  let filtersAsked = null
  onDestroy(() => filtersAsked?.abort())
  async function refreshShaderInventory () {
    filtersAsked?.abort()
    filtersAsked = new AbortController()
    const res = await askForFilters(MPV.listShaders, { signal: filtersAsked.signal })
    if (!res || typeof res !== 'object') return
    pictureFiltersSupported = res.supported === true
    hasSmallWindow = res.autoPip !== false
    shaderInventory = {
      supported: !!res.supported,
      customShaders: Array.isArray(res.customShaders) ? res.customShaders : []
    }
  }

  async function importCustomShadersDesktop () {
    if (shaderBusy) return
    shaderBusy = true
    try {
      const res = await MPV.importShaders()
      if (res?.cancelled) return
      await refreshShaderInventory()
      const imported = Array.isArray(res?.imported) ? res.imported : []
      const rejected = Array.isArray(res?.rejected) ? res.rejected : []
      if (imported.length) {
        const next = [...activeCustomList]
        for (const name of imported) {
          if (!next.includes(name)) next.push(name)
        }
        settings.playerCustomShaders = next
        settings.playerShaderPreset = 'custom'
        toast.success(`Imported ${imported.length} GLSL shader${imported.length === 1 ? '' : 's'}`, {
          description: 'Switched Video enhancement to Custom GLSL Shader Chain.',
          duration: 6_000
        })
      }
      if (rejected.length) {
        toast.warning(`Skipped ${rejected.length} file${rejected.length === 1 ? '' : 's'}`, {
          description: rejected.map((r) => `${r.file}: ${r.reason}`).join(' · '),
          duration: 8_000
        })
      }
    } finally {
      shaderBusy = false
    }
  }

  async function handleAndroidGlslFiles (event) {
    const input = event.currentTarget // gone from the event after the first wait
    const files = Array.from(input.files || [])
    if (!files.length) return
    shaderBusy = true
    const imported = []
    const rejected = []
    try {
      for (const file of files) {
        const content = await file.text()
        const res = await MPV.importShaderContent({ name: file.name, content })
        if (res?.ok && res?.importedName) imported.push(res.importedName)
        else rejected.push(`${file.name}: ${res?.error || 'Invalid GLSL shader'}`)
      }
      await refreshShaderInventory()
      if (imported.length) {
        const next = [...activeCustomList]
        for (const name of imported) {
          if (!next.includes(name)) next.push(name)
        }
        settings.playerCustomShaders = next
        settings.playerShaderPreset = 'custom'
        toast.success(`Imported ${imported.length} GLSL shader${imported.length === 1 ? '' : 's'}`, { duration: 5_000 })
      }
      if (rejected.length) {
        toast.warning('Some files were skipped', { description: rejected.join(' · '), duration: 8_000 })
      }
    } finally {
      shaderBusy = false
      input.value = '' // so the same file can be chosen again
    }
  }

  function toggleCustomShader (name, enabled) {
    const current = [...activeCustomList]
    const idx = current.indexOf(name)
    if (enabled && idx < 0) current.push(name)
    else if (!enabled && idx >= 0) current.splice(idx, 1)
    settings.playerCustomShaders = current
  }

  function moveCustomShader (name, delta) {
    const current = [...activeCustomList]
    const idx = current.indexOf(name)
    const nextIdx = idx + delta
    if (idx < 0 || nextIdx < 0 || nextIdx >= current.length) return
    const [item] = current.splice(idx, 1)
    current.splice(nextIdx, 0, item)
    settings.playerCustomShaders = current
  }

  async function deleteCustomShaderFile (name) {
    await MPV.deleteCustomShader(name)
    settings.playerCustomShaders = activeCustomList.filter((n) => n !== name)
    await refreshShaderInventory()
  }

  function gpuToneStyle (load) {
    if (load === 'Heavy') return '--chip-hue: var(--danger-fill);'
    if (load === 'Medium') return '--chip-hue: var(--warning-color);'
    if (load === 'Light') return '--chip-hue: var(--completed-color);'
    return ''
  }

  function isTintedGpuLoad (load) {
    return load === 'Heavy' || load === 'Medium' || load === 'Light'
  }

  function gpuToneLabel (load) {
    if (load === 'Heavy') return 'Heavy GPU use'
    if (load === 'Medium') return 'Moderate GPU use'
    if (load === 'Light') return 'Light GPU use'
    return 'No GPU impact'
  }

  export let settings
  export let simple = false

  const supportsLocalFonts = 'queryLocalFonts' in self && !SUPPORTS.isWebOS
  const showDesktopFontPicker = !SUPPORTS.isAndroid && !SUPPORTS.isWebOS
  const fontFamilies = writable({})
  let foundFonts = null
  let fontsLoaded = false
  const sanitizeCssFontName = (name) => String(name || '').replace(/['"\\{};\r\n<>]/g, '').slice(0, 128)
  function desktopFontMenuValue (font) {
    if (!font) return bundledFontMenuValue(DEFAULT_SUBTITLE_FONT_ID)
    if (font.bundledId) {
      const entry = findBundledSubtitleFont(font.bundledId)
      return bundledFontMenuValue(entry ? entry.id : DEFAULT_SUBTITLE_FONT_ID)
    }
    return font.name || bundledFontMenuValue(DEFAULT_SUBTITLE_FONT_ID)
  }
  let selectedFont = desktopFontMenuValue(settings.font)
  $: selectedFont = desktopFontMenuValue(settings.font)

  $: fontMenuOptions = [
    ...BUNDLED_SUBTITLE_FONTS.map((f) => ({
      value: bundledFontMenuValue(f.id),
      label: f.label,
      group: 'Built-in',
      style: `font-family: '${f.cssFamily}', sans-serif`
    })),
    ...(settings.font?.name && !isBundledSubtitleFont(settings.font) && !Object.keys($fontFamilies).length
      ? [{ value: settings.font.name, label: settings.font.name, group: 'Installed on this PC', style: `font-family: 'lfa-${sanitizeCssFontName(settings.font.name)}'` }]
      : []),
    ...(settings.missingFont !== false
      ? Object.entries($fontFamilies).flatMap(([, variants]) =>
          variants.map(({ fullName }) => ({
            value: fullName,
            label: fullName,
            group: 'Installed on this PC',
            style: `font-family: 'lfa-${sanitizeCssFontName(fullName)}'`
          }))
        )
      : [])
  ]

  async function loadFonts() {
    if (!supportsLocalFonts || settings.missingFont === false || fontsLoaded) return
    fontsLoaded = true
    try {
      foundFonts = await queryLocalFonts()
    } catch (error) {
      debug('Local Font Access denied:', error.message)
      fontsLoaded = false
      return
    }
    const grouped = {}
    const rules = []
    for (const font of foundFonts) {
      if (!grouped[font.family]) grouped[font.family] = []
      grouped[font.family].push(font)
    }
    for (const [family, variants] of Object.entries(grouped)) {
      grouped[family] = variants
        .map(font => {
          font.variationName = (font.fullName.replace(family, '').replace(/-/g, '').trim()) || 'Regular'
          return font
        }).sort((a, b) => {
          if (a.variationName === 'Regular') return -1
          if (b.variationName === 'Regular') return 1
          return a.variationName.localeCompare(b.variationName)
        })
      for (const font of grouped[family]) {
        const safeName = sanitizeCssFontName(font.fullName)
        if (safeName) rules.push(`@font-face { font-family: 'lfa-${safeName}'; src: local('${safeName}'); }`)
      }
    }
    let style = document.getElementById('shiro-local-fonts-all')
    if (!style) {
      style = document.createElement('style')
      style.id = 'shiro-local-fonts-all'
      document.head.appendChild(style)
    }
    style.textContent = rules.join('\n')
    fontFamilies.set(grouped)
  }
  async function changeFont(event) {
    const selectedValue = event.detail
    if (!selectedValue) {
      removeFont()
      return
    }
    const bundled = findBundledSubtitleFont(selectedValue)
    if (bundled && String(selectedValue).startsWith('builtin:')) {
      settings.font = createBundledDesktopFontSetting(bundled)
      selectedFont = bundledFontMenuValue(bundled.id)
      return
    }
    if (!foundFonts) return
    const font = foundFonts.find(_font => _font.fullName === selectedValue)
    if (!font) return
    try {
      const blob = await font.blob()
      await blob.arrayBuffer()
      settings.font = { name: font.fullName, family: font.family, value: font.postscriptName }
      selectedFont = font.fullName
      settings.missingFont = true
    } catch (error) {
      removeFont()
      debug('File Error:', error.message)
      toast.error('That font could not be used', {
        raw: error,
        description: 'Try a different font file.',
        duration: 8_000
      })
    }
  }
  function removeFont() {
    settings.font = null
    selectedFont = bundledFontMenuValue(DEFAULT_SUBTITLE_FONT_ID)
  }

  function setPlayerPath() {
    COMMON.pickFile('Select video player executable').then(({ path, cancelled = false }) => {
      if (cancelled) {
        toast.warning('Nothing chosen', {
          description: 'The player app was not changed.',
          duration: 5_000
        })
      } else settings.playerPath = path
    })
  }

  const CLIP_FORMAT_OPTIONS = [
    { value: 'mp4', label: 'MP4 Clip (recommended)' },
    { value: 'webm', label: 'WebM Clip' },
    { value: 'gif', label: 'Animated GIF' }
  ]

  let clipEngineStatus = {
    supported: false,
    installed: false,
    installing: false,
    sizeBytes: 0
  }
  let clipEngineProgress = { state: '', percent: 0, error: '' }
  let clipEngineBusy = false
  let unsubClipProgress = null

  async function refreshClipEngineStatus () {
    if (SUPPORTS.isAndroid) return
    try {
      const st = await MPV.getRecorderStatus()
      if (st && typeof st === 'object') {
        clipEngineStatus = {
          supported: Boolean(st.supported),
          installed: Boolean(st.installed),
          installing: Boolean(st.installing),
          sizeBytes: Number(st.sizeBytes) || 0
        }
      }
    } catch {}
  }

  async function toggleClipRecorderSetting (enabled) {
    if (SUPPORTS.isAndroid || clipEngineBusy) return
    const nextEnabled = Boolean(enabled)
    settings.clipRecorderEnabled = nextEnabled
    clipEngineBusy = true
    try {
      if (nextEnabled) {
        clipEngineProgress = { state: 'downloading', percent: 0, error: '' }
        const res = await MPV.installClipEngine()
        await refreshClipEngineStatus()
        if (res?.ok) {
          clipEngineProgress = { state: 'ready', percent: 100, error: '' }
          toast.success('Clip Maker ready', { description: 'Press R while watching to record MP4 clips or GIFs.' })
        } else if (!res?.cancelled) {
          settings.clipRecorderEnabled = false
          clipEngineProgress = { state: 'error', percent: 0, error: res?.error || '' }
          toast.error('Could not download Clip Maker add-on', { description: res?.error || 'Check your connection and try again.' })
        }
      } else {
        clipEngineProgress = { state: 'removing', percent: 0, error: '' }
        await MPV.removeClipEngine()
        await refreshClipEngineStatus()
        clipEngineProgress = { state: 'removed', percent: 0, error: '' }
        toast.message('Clip & GIF Recorder turned off', { description: 'Clip Maker add-on files were removed to free disk space.' })
      }
    } finally {
      clipEngineBusy = false
    }
  }

  // Global desktop Keybinds configurator (synced live with PlayerPage & svelte-keybinds)
  /** How far Rewind and Fast Forward go: their names say it, so the list is made again when it changes. */
  $: seekSeconds = Number(settings.playerSeek) || 5
  let keybindItems = []
  $: keybindItems = getEffectiveKeybinds({ seekSeconds })
  let keybindSearch = ''
  let listeningKeybindId = null

  $: filteredKeybinds = (() => {
    const q = keybindSearch.trim().toLowerCase()
    if (!q) return keybindItems
    return keybindItems.filter((item) =>
      item.desc.toLowerCase().includes(q) ||
      item.category.toLowerCase().includes(q) ||
      item.label.toLowerCase().includes(q) ||
      item.code.toLowerCase().includes(q)
    )
  })()

  $: groupedKeybinds = KEYBIND_CATEGORIES
    .map((category) => ({
      category,
      items: filteredKeybinds.filter((item) => item.category === category)
    }))
    .filter((group) => group.items.length > 0)

  $: hasCustomKeybinds = keybindItems.some((item) => item.isCustom)

  function refreshKeybindItems () {
    keybindItems = getEffectiveKeybinds({ seekSeconds })
  }

  function startRemapKeybind (id) {
    listeningKeybindId = listeningKeybindId === id ? null : id
  }

  function handleKeybindCapture (event) {
    if (!listeningKeybindId) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (event.code === 'Escape') {
      listeningKeybindId = null
      return
    }
    if (!isRemappableKeyCode(event.code)) {
      toast.message('Choose a regular key (modifier-only keys cannot be bound alone).')
      return
    }
    const targetId = listeningKeybindId
    listeningKeybindId = null
    const res = remapPlayerKeybind(targetId, event.code)
    refreshKeybindItems()
    if (res?.ok) {
      const targetMeta = keybindItems.find((k) => k.id === targetId)
      if (res.swappedWith) {
        toast.message(`Bound ${formatKeyCode(res.code)} to ${targetMeta?.desc || 'action'}`, {
          description: `Swapped previous key with ${res.swappedWith.desc}.`
        })
      } else {
        toast.success(`Bound ${formatKeyCode(res.code)} to ${targetMeta?.desc || 'action'}`)
      }
    }
  }

  function handleResetSingleKeybind (id) {
    listeningKeybindId = null
    resetPlayerKeybind(id)
    refreshKeybindItems()
  }

  function handleResetAllKeybinds () {
    listeningKeybindId = null
    resetAllPlayerKeybinds()
    refreshKeybindItems()
    toast.success('All keyboard shortcuts reset to defaults')
  }

  onMount(() => {
    refreshShaderInventory()
    refreshAndroidFonts()
    refreshClipEngineStatus()
    refreshKeybindItems()
    if (!SUPPORTS.isAndroid) {
      unsubClipProgress = MPV.onClipEngineProgress((p) => {
        if (p && typeof p === 'object') {
          if (!settings.clipRecorderEnabled && (p.state === 'downloading' || p.state === 'installing')) return
          clipEngineProgress = { state: p.state || '', percent: Number(p.percent) || 0, error: p.error || '' }
          if (p.state === 'ready' || p.state === 'removed' || p.state === 'error') {
            refreshClipEngineStatus()
          }
        }
      })
    }
    ensureBundledSubtitleFontStyles()
    window.addEventListener('keydown', handleKeybindCapture, true)
    if (settings.font && !isBundledSubtitleFont(settings.font) && (!settings.missingFont || !supportsLocalFonts)) removeFont()
    else if (settings.font?.name && !isBundledSubtitleFont(settings.font)) {
      let style = document.getElementById('shiro-local-fonts-selected')
      if (!style) {
        style = document.createElement('style')
        style.id = 'shiro-local-fonts-selected'
        document.head.appendChild(style)
      }
      const safeName = sanitizeCssFontName(settings.font.name)
      style.textContent = safeName ? `@font-face { font-family: 'lfa-${safeName}'; src: local('${safeName}'); }` : ''
    }
  })

  onDestroy(() => {
    unsubClipProgress?.()
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', handleKeybindCapture, true)
    }
  })
</script>

{#if !SUPPORTS.isTV}
  {#if !simple}
    <h4 class='mb-10 font-weight-bold'>Player</h4>
  {/if}
  <SettingCard title='Use the miniplayer' description='Keep video playing in a corner window while browsing.'>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='miniplayer-disabled' checked={!$playPage} on:change={(e) => { $playPage = !e.currentTarget.checked }} />
      <label for='miniplayer-disabled'>{$playPage ? 'Off' : 'On'}</label>
    </div>
  </SettingCard>
  {#if !simple && !$playPage && !$phoneLayout}
    <SettingCard title='Auto-hide miniplayer' description={SUPPORTS.isAndroid ? 'Tuck the miniplayer away while paused. It comes back when playback resumes.' : 'Tuck the miniplayer away while paused. It comes back on hover or when playback resumes.'}>
      <div class='custom-switch fit-content'>
        <input type='checkbox' id='autohide-miniplayer' bind:checked={settings.autoHideMiniplayer} />
        <label for='autohide-miniplayer'>{settings.autoHideMiniplayer ? 'On' : 'Off'}</label>
      </div>
    </SettingCard>
  {/if}
{/if}
<h4 class='mb-10 font-weight-bold'>Subtitles</h4>
<SettingCard title='Preferred subtitle language'>
  <SelectMenu
    variant='control'
    class='bg-dark mw-220 w-220'
    label='Preferred subtitle language'
    options={SUBTITLE_LANGUAGE_OPTIONS}
    bind:value={settings.subtitleLanguage}
  />
</SettingCard>
{#if !simple}
{#if showDesktopFontPicker}
  <SettingCard title='Default subtitle font' description="Font for subtitles that don't set their own. Includes built-in fonts plus any installed on this computer.">
    <div class='control-stack'>
      <SelectMenu
        variant='control'
        class='bg-dark w-full'
        style={`font-family: ${previewSubFontFamily}`}
        label='Default subtitle font'
        searchable={supportsLocalFonts && settings.missingFont !== false}
        searchPlaceholder='Filter fonts...'
        options={fontMenuOptions}
        bind:value={selectedFont}
        on:open={loadFonts}
        on:change={changeFont}
      />
      <button type='button' use:click={removeFont} class='ui-btn ui-btn-danger text-nowrap' disabled={!settings.font}>
        <Eraser size='1.6rem' /><span>Reset to default font</span>
      </button>
    </div>
  </SettingCard>
{/if}
{#if supportsLocalFonts}
  <SettingCard title='Find missing subtitle fonts' description="Look up fonts already installed on this computer when subtitles ask for a font not embedded in the video. Does not download fonts from the internet.">
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='player-missingFont' bind:checked={settings.missingFont} on:change={() => { if (!settings.missingFont && !isBundledSubtitleFont(settings.font)) removeFont() }} />
      <label for='player-missingFont'>{settings.missingFont ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>
{/if}
{#if SUPPORTS.isAndroid}
  <SettingCard title='Default subtitle font' description="Font for subtitles that don't set their own. Embedded MKV fonts always load automatically.">
    <div class='d-flex flex-column gap-10 mw-full w-400'>
      <SelectMenu
        variant='control'
        class='bg-dark mw-full w-full'
        style={`font-family: ${previewSubFontFamily}`}
        label='Default subtitle font'
        options={androidFontOptions}
        bind:value={settings.androidSubtitleFont}
      />
      {#if !SUPPORTS.isTV}
        <input type='file' accept='.ttf,.otf,.ttc' multiple class='d-none' bind:this={androidFontInput} on:change={handleAndroidFontFiles} />
        <button type='button' class='ui-btn ui-btn-quiet' disabled={androidFontBusy} on:click={() => androidFontInput?.click()}>
          <Upload size='1.4rem' /><span>{androidFontBusy ? 'Importing...' : 'Import .ttf / .otf font'}</span>
        </button>
      {:else}
        <button type='button' class='ui-btn ui-btn-quiet' on:click={() => openTvDropModal({ mode: 'all' })}>
          <QrCode size='1.4rem' /><span>Send font from Phone / PC</span>
        </button>
      {/if}
      {#if androidFonts.length}
        <div class='d-flex flex-column gap-5'>
          {#each androidFonts as f (f.name)}
            <div class='settings-subrow d-flex align-items-center justify-content-between gap-10 p-5 px-10'>
              <div class='mw-0 text-truncate font-size-12' use:cutText>
                <span class='font-weight-semi-bold'>{f.family}</span>
                <span class='text-muted ml-5'>({f.name})</span>
              </div>
              <button type='button' class='ui-btn ui-btn-danger ui-btn-sm ui-btn-icon flex-shrink-0' use:hoverTip={'Delete font'} aria-label={`Delete font ${f.family}`} on:click={() => deleteAndroidFontFile(f)}>
                <Trash2 size='1.3rem' />
              </button>
            </div>
          {/each}
        </div>
      {/if}
    </div>
  </SettingCard>
{/if}
{#if !SUPPORTS.html5Player}
<SettingCard title='Fast subtitle rendering' description='Skip subtitle blur to reduce lag. Edges look sharper.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='player-sub-blur' bind:checked={settings.disableSubtitleBlur} />
    <label for='player-sub-blur'>{settings.disableSubtitleBlur ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
{/if}
{/if}
<SettingCard title='Subtitle size' description='Default subtitle scale factor (also adjustable live in the player Subtitles menu).'>
  <SelectMenu
    variant='control'
    class='bg-dark mw-220 w-220'
    label='Subtitle size'
    options={SUBTITLE_SCALE_OPTIONS}
    bind:value={settings.subtitleScale}
  />
</SettingCard>
{#if !SUPPORTS.html5Player}
<SettingCard title='Subtitle background box' description='Adds a dark backdrop behind subtitles for easier reading over bright scenes on TVs.'>
  <SelectMenu
    variant='control'
    class='bg-dark mw-220 w-220'
    label='Subtitle background box'
    options={SUBTITLE_BG_OPTIONS}
    bind:value={settings.subtitleBgOpacity}
  />
</SettingCard>
<SettingCard title='ASS subtitle styling' description='Keep fansub fonts/colors, scale them with your subtitle size, or force plain high-contrast subtitles.'>
  <SelectMenu
    variant='control'
    class='bg-dark mw-full w-250'
    label='ASS subtitle styling'
    options={SUBTITLE_ASS_OVERRIDE_OPTIONS}
    bind:value={settings.subtitleAssOverride}
  />
</SettingCard>
{/if}
{#if !simple}
<SettingCard title='Subtitle vertical position' description='Move subtitles up or down on screen (100% is default bottom, lower values lift subtitles higher).'>
  <div class='sub-pos-row d-flex align-items-center mw-full w-300'>
    <input
      type='range'
      min='0'
      max='100'
      step='1'
      aria-label='Subtitle vertical position'
      class='sub-pos-slider'
      style='--range-pct: {previewSubPos}%;'
      value={previewSubPos}
      on:input={(e) => { settings.subtitlePos = Number(e.currentTarget.value) }}
    />
    <span class='sub-pos-val font-size-12 text-nowrap flex-shrink-0'>{previewSubPos}%</span>
    <button
      type='button'
      class='ui-btn ui-btn-quiet ui-btn-sm sub-pos-reset flex-shrink-0'
      disabled={previewSubPos === 100}
      on:click={() => { settings.subtitlePos = 100 }}
    >Reset</button>
  </div>
</SettingCard>
<SettingCard title='Subtitle preview'>
  <div class='sub-preview-frame'>
    <div
      class='sub-preview-text'
      class:sub-preview-plain={settings.subtitleAssOverride === 'force'}
      style='font-family: {previewSubFontFamily}; font-size: {previewSubFontSize}; background: {previewSubBg}; bottom: {previewSubBottomPct}%;'
    >
      "We will meet again at the end of the journey."
    </div>
  </div>
</SettingCard>
<SettingCard title='Jimaku API key (optional)' description='Key from jimaku.cc for searching Japanese anime subtitles inside the player. AnimeTosho and OpenSubtitles work without a key.'>
  <div class='d-flex flex-column gap-10 mw-full w-250'>
    <input
      type='password'
      class='form-control bg-dark w-250 mw-full'
      placeholder='API key'
      autocomplete='off'
      bind:value={settings.jimakuApiKey}
    />
    {#if SUPPORTS.isTV}
      <button type='button' class='ui-btn ui-btn-quiet' on:click={() => openTvDropModal({ mode: 'all' })}>
        <QrCode size='1.4rem' /><span>Send keys from Phone / PC</span>
      </button>
    {/if}
  </div>
</SettingCard>
<SettingCard title='SubDL API key (optional)' description='Free key from subdl.com for extra multi-language anime subtitles. OpenSubtitles and AnimeTosho work without a key.'>
  <input
    type='password'
    class='form-control bg-dark w-250 mw-full'
    placeholder='API key'
    autocomplete='off'
    bind:value={settings.subdlApiKey}
  />
</SettingCard>
{#if !SUPPORTS.html5Player}
<SettingCard title='Dual subtitle position'>
  <SelectMenu
    variant='control'
    class='bg-dark mw-220 w-220'
    label='Dual subtitle position'
    options={SECONDARY_SUB_POS_OPTIONS}
    bind:value={settings.secondarySubPos}
  />
</SettingCard>
<SettingCard title='Dual subtitle styling' description='How the secondary subtitle track handles ASS fonts and styles.'>
  <SelectMenu
    variant='control'
    class='bg-dark mw-full w-250'
    label='Dual subtitle styling'
    options={SUBTITLE_ASS_OVERRIDE_OPTIONS}
    bind:value={settings.secondarySubAssOverride}
  />
</SettingCard>
{/if}
{/if}

<h4 class='mb-10 font-weight-bold'>Playback</h4>
{#if !SUPPORTS.html5Player}
<SettingCard title='Night mode (volume leveling)' description='Makes quiet dialogue clearer and loud explosions or OPs softer, so you do not keep reaching for the remote.'>
  <SelectMenu
    variant='control'
    class='bg-dark mw-full w-250'
    label='Night Mode (volume leveling)'
    options={AUDIO_NORM_OPTIONS}
    bind:value={settings.audioNormMode}
  />
</SettingCard>
<SettingCard title='Dialogue boost' description='Boosts vocal clarity on 5.1 surround audio tracks for TV or phone speakers. Stereo tracks are left untouched.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='player-dialogue-boost' bind:checked={settings.audioDialogueBoost} />
    <label for='player-dialogue-boost'>{settings.audioDialogueBoost ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
{#if !simple}
<SettingCard title='Audio channel mix' description='Downmix 5.1 surround to Stereo (2.0) or Mono (great when using one earbud).'>
  <SelectMenu
    variant='control'
    class='bg-dark mw-full w-250'
    label='Audio channel mix'
    options={AUDIO_CHANNELS_OPTIONS}
    bind:value={settings.playerAudioChannels}
  />
</SettingCard>
<SettingCard title='Audio equalizer preset' description='Quick tone presets for vocals, bass, or softer late-night listening.'>
  <SelectMenu
    variant='control'
    class='bg-dark mw-full w-250'
    label='Audio equalizer preset'
    options={AUDIO_EQ_OPTIONS}
    bind:value={settings.playerAudioEq}
  />
</SettingCard>
{/if}
{/if}
{#if !simple}
<SettingCard title='Include subtitles in screenshots' description='When off, screenshots capture a clean frame without subtitles (you can also pick Clean Screenshot in the player menu).'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='player-screenshot-subs' bind:checked={settings.screenshotIncludeSubs} />
    <label for='player-screenshot-subs'>{settings.screenshotIncludeSubs ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
{#if !SUPPORTS.isAndroid && !SUPPORTS.isWebOS}
  <SettingCard
    title='Save screenshots to folder'
    description='Automatically save PNG screenshots to disk (also receives screenshots taken from your paired TV or phone).'
    showBelow={Boolean(settings.screenshotSaveToDisk)}
  >
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='player-screenshot-disk' bind:checked={settings.screenshotSaveToDisk} />
      <label for='player-screenshot-disk'>{settings.screenshotSaveToDisk ? 'On' : 'Off'}</label>
    </div>
    <div slot='below' class='below-path-bar'>
      <div class='path-box flex-1' class:unset={!settings.screenshotFolder}>
        {settings.screenshotFolder || 'Default (Pictures/Shiro)'}
      </div>
      <div class='below-path-actions'>
        <button type='button' use:click={pickScreenshotFolder} class='ui-btn ui-btn-quiet'>
          <FolderOpen size='1.5rem' /><span>Choose folder</span>
        </button>
        <button type='button' use:click={() => { settings.screenshotFolder = '' }} disabled={!settings.screenshotFolder} class='ui-btn ui-btn-danger'>
          <Eraser size='1.5rem' /><span>Reset</span>
        </button>
      </div>
    </div>
  </SettingCard>
{/if}
<SettingCard title='Zoom & aspect ratio' description='Fit to screen, crop edges to fill ultrawide displays, or stretch to a fixed ratio (also switchable live in the player).'>
  <SelectMenu
    variant='control'
    class='bg-dark mw-220 w-220'
    label='Zoom & aspect ratio'
    options={VIDEO_ASPECT_OPTIONS}
    bind:value={settings.playerVideoAspect}
  />
</SettingCard>
{#if !SUPPORTS.html5Player}
{#if pictureFiltersSupported}
<SettingCard title='Hardware decoding' description='Auto uses your GPU or TV video decoder. Switch to Software if a video shows green frames or glitches.'>
  <SelectMenu
    variant='control'
    class='bg-dark mw-full w-250'
    label='Hardware decoding'
    options={HWDEC_OPTIONS}
    bind:value={settings.playerHwdecMode}
  />
</SettingCard>
<SettingCard title='HDR tone-mapping' description='Controls how HDR anime is mapped onto SDR monitors and TVs (also switchable live in the player Picture & HDR menu).'>
  <SelectMenu
    variant='control'
    class='bg-dark mw-full w-250'
    label='HDR tone-mapping'
    options={TONE_MAPPING_OPTIONS}
    bind:value={settings.playerToneMapping}
  />
</SettingCard>
{/if}
{#if !SUPPORTS.isAndroid}
  <SettingCard title='Smooth motion' description='Reduces 23.976 fps judder on 60 Hz and 144 Hz monitors using smooth frame interpolation.'>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='player-smooth-motion' bind:checked={settings.playerSmoothMotion} />
      <label for='player-smooth-motion'>{settings.playerSmoothMotion ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>
{/if}
{/if}
{/if}
<SettingCard title='Autoplay next episode'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='player-autoplay' bind:checked={settings.playerAutoplay} />
    <label for='player-autoplay'>{settings.playerAutoplay ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
{#if !SUPPORTS.isAndroid && !SUPPORTS.isWebOS}
  <SettingCard title='Pause when minimized' description='Pause when you minimize or hide the window, and resume when you bring it back. Switching to another window does not pause playback.'>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='player-pause' bind:checked={settings.playerPause} />
      <label for='player-pause'>{settings.playerPause ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>
{/if}
{#if !SUPPORTS.isTV && hasSmallWindow}
  <SettingCard title='Keep playing in a small window' description='When you switch to another app or window, the episode keeps playing in a small window on top. It closes when you come back.'>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='player-auto-pip' bind:checked={settings.playerAutoPiP} />
      <label for='player-auto-pip'>{settings.playerAutoPiP ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>
{/if}
<SettingCard title='Auto-complete episodes' description='Mark episodes watched on AniList or MyAnimeList when you finish them. Needs you to be logged in.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='player-autocomplete' bind:checked={settings.playerAutocomplete} />
    <label for='player-autocomplete'>{settings.playerAutocomplete ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
{#if !simple}
{#if settings.playerAutocomplete}
  <SettingCard title='Auto-complete threshold' description='How much of an episode you must watch before it is marked watched.'>
    <div class='input-group w-100 mw-full'>
      <ClampedNumber bind:bindTo={settings.playerAutocompleteThreshold} min={1} max={100} class='form-control text-right bg-dark'/>
      <div class='input-group-append'>
        <span class='input-group-text bg-dark'>%</span>
      </div>
    </div>
  </SettingCard>
{/if}
{#if !SUPPORTS.html5Player && pictureFiltersSupported}
<SettingCard title='Deband video' description='Smooths colour bands in dark or heavily compressed video. Uses a lot of power; good-quality video does not need it.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='player-deband' bind:checked={settings.playerDeband} />
    <label for='player-deband'>{settings.playerDeband ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
{/if}
{/if}
{#if !SUPPORTS.html5Player && pictureFiltersSupported}
<SettingCard title='Picture enhancement' description='Make anime look sharper. Anime4K uses your graphics card; on TVs and phones, stick to Off or Light Sharpen. Saved per device.'>
  <SelectMenu
    variant='control'
    class='bg-dark w-full'
    label='Picture enhancement'
    options={SHADER_PRESET_OPTIONS}
    value={normalizeShaderPresetId(settings.playerShaderPreset)}
    on:change={(e) => { settings.playerShaderPreset = e.detail }}
  />
  <div slot='below' class='shader-strip'>
    <div class='shader-strip-body'>
      <div class='shader-meta-row'>
        <span class='ui-chip shader-gpu-tag text-nowrap' class:ui-chip-tinted={isTintedGpuLoad(activeShaderPreset.gpuLoad)} style={gpuToneStyle(activeShaderPreset.gpuLoad)}>{gpuToneLabel(activeShaderPreset.gpuLoad)}</span>
      </div>
      <p class='shader-summary'>{activeShaderPreset.summary}</p>
      <p class='shader-best'><span class='shader-best-label'>Best for:</span> {activeShaderPreset.bestFor}</p>
    </div>
    {#if SUPPORTS.isTV && activeShaderPreset.requiresAnime4K}
      <div class='font-size-12 text-warning mt-5'>Not recommended on most TV chips. Shiro will fall back to Light Sharpen if frames drop.</div>
    {/if}
    {#if (activeShaderPreset.requiresAnime4K && !SUPPORTS.isTV) || !simple}
      <div class='shader-strip-controls'>
        {#if !simple}
          <div class='custom-switch fit-content shader-adv-switch'>
            <input type='checkbox' id='player-shader-advanced' bind:checked={settings.playerShaderAdvanced} />
            <label for='player-shader-advanced' class='font-size-12 text-muted'>Show individual Anime4K modes &amp; custom shaders</label>
          </div>
        {/if}
        {#if activeShaderPreset.requiresAnime4K && !SUPPORTS.isTV}
          <div class='shader-tier-wrap'>
            <span class='font-size-12 text-muted text-nowrap'>Performance tier</span>
            <div class='ui-seg shader-tier-group' role='group' aria-label='Performance tier'>
              {#each SHADER_PERFORMANCE_OPTIONS as tier (tier.id)}
                {@const isOn = (settings.playerShaderQuality || 'fast') === tier.id}
                <button
                  type='button'
                  class='ui-seg-btn shader-tier-btn'
                  class:active={isOn}
                  aria-pressed={isOn}
                  on:click={() => { settings.playerShaderQuality = tier.id }}
                >{$phoneLayout ? tier.shortLabel : tier.label}</button>
              {/each}
            </div>
          </div>
        {/if}
      </div>
    {/if}
  </div>
</SettingCard>
{/if}
{#if !simple && shaderInventory.supported && showAdvancedShaders && !SUPPORTS.isTV && !SUPPORTS.html5Player}
  <SettingCard
    title='Custom .glsl shaders'
    description='Import any mpv .glsl shader file (like FSRCNNX or KrigBilateral) and arrange your shader order.'
    showBelow={shaderInventory.customShaders.length > 0}
  >
    {#if SUPPORTS.isAndroid}
      <div class='control-stack'>
        <input type='file' accept='.glsl,.hook,text/plain' multiple class='d-none' bind:this={glslFileInput} on:change={handleAndroidGlslFiles} />
        <button type='button' class='ui-btn ui-btn-quiet' disabled={shaderBusy} on:click={() => glslFileInput?.click()}>
          <Upload size='1.5rem' /><span>{shaderBusy ? 'Importing...' : 'Import .glsl shader(s)'}</span>
        </button>
      </div>
    {:else}
      <div class='btn-pair'>
        <button type='button' class='ui-btn ui-btn-quiet' disabled={shaderBusy} on:click={importCustomShadersDesktop}>
          <Upload size='1.4rem' /><span>Import .glsl</span>
        </button>
        <button type='button' class='ui-btn ui-btn-quiet' on:click={() => MPV.openShadersFolder()}>
          <FolderOpen size='1.4rem' /><span>Open folder</span>
        </button>
      </div>
    {/if}
    <div slot='below' class='d-flex flex-column gap-5'>
      <div class='font-size-13 text-muted'>Checked shaders run top-to-bottom when "Custom Shaders" is selected:</div>
      {#each shaderInventory.customShaders as sh (sh.name)}
        {@const enabled = activeCustomList.includes(sh.name)}
        {@const orderIdx = activeCustomList.indexOf(sh.name)}
        <div class='custom-shader-row d-flex align-items-center justify-content-between gap-10 p-5 px-10'>
          <div class='custom-checkbox mw-0 flex-grow-1 d-flex align-items-center'>
            <input type='checkbox' id='custom-shader-{sh.name}' checked={enabled} on:change={(e) => toggleCustomShader(sh.name, e.currentTarget.checked)} />
            <label for='custom-shader-{sh.name}' class='mb-0 mw-0 flex-grow-1 pointer'>
              <span class='font-size-13 font-weight-semi-bold text-truncate d-block' use:cutText>
                {#if enabled}<span class='text-muted mr-5 shader-order'>#{orderIdx + 1}</span>{/if}{sh.name}
              </span>
              {#if sh.desc}
                <span class='font-size-12 text-muted text-truncate d-block' use:cutText>{sh.desc}</span>
              {/if}
            </label>
          </div>
          <div class='d-flex align-items-center gap-5 flex-shrink-0'>
            {#if enabled}
              <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm ui-btn-icon' use:hoverTip={'Move up'} aria-label={`Move ${sh.name} up`} disabled={orderIdx <= 0} on:click={() => moveCustomShader(sh.name, -1)}>
                <ArrowUp size='1.3rem' />
              </button>
              <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm ui-btn-icon' use:hoverTip={'Move down'} aria-label={`Move ${sh.name} down`} disabled={orderIdx >= activeCustomList.length - 1} on:click={() => moveCustomShader(sh.name, 1)}>
                <ArrowDown size='1.3rem' />
              </button>
            {/if}
            <button type='button' class='ui-btn ui-btn-danger ui-btn-sm ui-btn-icon' use:hoverTip={'Delete shader'} aria-label={`Delete shader ${sh.name}`} on:click={() => deleteCustomShaderFile(sh.name)}>
              <Trash2 size='1.3rem' />
            </button>
          </div>
        </div>
      {/each}
    </div>
  </SettingCard>
{/if}
{#if SUPPORTS.isAndroid}
  <SettingCard title='Match display refresh rate' description='Switches compatible Android 12+ TV and Android 11+ phone displays seamlessly to 23.976 / 24 fps to reduce playback judder.'>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='player-match-fps' bind:checked={settings.playerMatchFrameRate} />
      <label for='player-match-fps'>{settings.playerMatchFrameRate ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>
{/if}
{#if !simple}
<SettingCard title='Seek duration' description='How far the skip buttons, arrow keys, and double-tap gestures jump (default 5 sec). Long jumps can make the video buffer.'>
  <div class='input-group w-100 mw-full'>
    <ClampedNumber bind:bindTo={settings.playerSeek} min={SUPPORTS.isTV ? 5 : 0.2} max={360} step={0.1} class='form-control text-right bg-dark'/>
    <div class='input-group-append'>
      <span class='input-group-text bg-dark'>sec</span>
    </div>
  </div>
</SettingCard>
<SettingCard title='Chapter source' description='Where intro and outro chapters come from. When it has none, the other one is used.'>
  <SelectMenu
    variant='control'
    class='bg-dark mw-150 w-150'
    label='Chapter source'
    options={CHAPTER_SKIP_OPTIONS}
    bind:value={settings.playerChapterSkip}
  />
</SettingCard>
{/if}
<SettingCard title='Auto-skip intro/outro' description='Skip intros and outros by themselves. Sometimes skips the wrong part, since some chapter data is made by fans.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='player-skip' bind:checked={settings.playerSkip} />
    <label for='player-skip'>{settings.playerSkip ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
{#if !simple}
<SettingCard title='Title position'>
  <SelectMenu
    variant='control'
    class='bg-dark w-180 mw-full'
    label='Title position'
    options={[
      { value: 'top', label: 'Top Left' },
      { value: 'bottom', label: 'Bottom Left' }
    ]}
    value={settings.playerTitleTop ? 'top' : 'bottom'}
    on:change={(e) => { settings.playerTitleTop = e.detail === 'top' }}
  />
</SettingCard>

{#if !SUPPORTS.isWebOS}
<h4 class='mb-10 font-weight-bold'>External player</h4>
<SettingCard title='Enable external player'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='player-external-enabled' bind:checked={settings.enableExternal} />
    <label for='player-external-enabled'>{settings.enableExternal ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
{#if SUPPORTS.externalPlayer && settings.enableExternal}
  <SettingCard title='External video player' description='The player app to open videos in, such as mpv or VLC. It must be able to play a stream from a link.'>
    <div class='path-picker'>
      <div class='path-box' class:unset={!settings.playerPath}>
        {settings.playerPath || 'No player chosen'}
      </div>
      <div class='btn-pair'>
        <button type='button' use:click={setPlayerPath} class='ui-btn ui-btn-primary'>
          <span>Select Player</span>
        </button>
        <button type='button' use:click={() => { settings.playerPath = '' }} disabled={!settings.playerPath} class='ui-btn ui-btn-danger text-nowrap'><Eraser size='1.5rem' /><span>Clear</span></button>
      </div>
    </div>
  </SettingCard>
{/if}
{/if}
{/if}

{#if !SUPPORTS.isAndroid && !SUPPORTS.isWebOS}
  <h4 class='mb-10 font-weight-bold'>Clip &amp; GIF recorder</h4>
  {@const clipRemoving = clipEngineProgress.state === 'removing'}
  {@const clipInstalling = !clipRemoving && settings.clipRecorderEnabled && (clipEngineBusy || clipEngineStatus.installing || clipEngineProgress.state === 'downloading' || clipEngineProgress.state === 'installing')}
  <SettingCard
    title='Record anime clips & GIFs'
    description='Press R in the player to open. Downloads the Clip Maker add-on (~45 MB); turning this off deletes it.'
  >
    <div class='d-flex flex-column align-items-end' style='gap: 0.55rem;'>
      <div class='d-flex align-items-center justify-content-end flex-wrap' style='gap: 0.7rem;'>
        {#if clipRemoving}
          <span class='ui-chip clip-status-chip'>Removing...</span>
        {:else if clipInstalling}
          <span class='ui-chip clip-status-chip'>
            {clipEngineProgress.state === 'installing' ? 'Verifying...' : `Downloading ${clipEngineProgress.percent || 0}%`}
          </span>
        {:else if settings.clipRecorderEnabled && clipEngineStatus.installed}
          <span class='ui-chip ui-chip-tinted clip-status-chip' style='--chip-hue: var(--completed-color);'>Clip Maker Ready</span>
        {:else if settings.clipRecorderEnabled}
          <span class='ui-chip ui-chip-tinted clip-status-chip' style='--chip-hue: var(--warning-color);'>Not downloaded</span>
        {/if}
        <div class='custom-switch fit-content'>
          <input
            type='checkbox'
            id='player-clip-recorder'
            disabled={clipEngineBusy}
            checked={Boolean(settings.clipRecorderEnabled)}
            on:change={(e) => toggleClipRecorderSetting(e.currentTarget.checked)}
          />
          <label for='player-clip-recorder'>{settings.clipRecorderEnabled ? 'On' : 'Off'}</label>
        </div>
      </div>
      {#if clipInstalling}
        <div class='clip-dl-bar w-200'>
          <div class='clip-dl-bar-fill' style='width: {Math.max(6, clipEngineProgress.percent || 0)}%;'></div>
        </div>
      {/if}
      {#if settings.clipRecorderEnabled && !clipRemoving}
        <div class='d-flex align-items-center justify-content-end flex-wrap' style='gap: 0.5rem;'>
          {#if !clipEngineStatus.installed && !clipEngineBusy}
            <button type='button' class='ui-btn ui-btn-primary ui-btn-sm' style='--ui-btn-gap: 0.4rem;' on:click={() => toggleClipRecorderSetting(true)}>
              <Download size='1.4rem' />
              <span>Download Clip Maker</span>
            </button>
          {/if}
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' style='--ui-btn-gap: 0.4rem;' on:click={() => MPV.openClipsFolder().catch(() => {})}>
            <FolderOpen size='1.4rem' />
            <span>Open Clips Folder</span>
          </button>
        </div>
      {/if}
    </div>
  </SettingCard>
  {#if settings.clipRecorderEnabled}
    <SettingCard title='Default clip format' description='MP4 works everywhere (Discord, phones, browsers).'>
      <SelectMenu
        variant='control'
        class='bg-dark mw-200 w-200'
        label='Default clip format'
        options={CLIP_FORMAT_OPTIONS}
        bind:value={settings.clipDefaultFormat}
      />
    </SettingCard>
    <SettingCard title='Burn in subtitles by default' description='Include the active subtitle track directly in recorded clips and GIFs. You can still toggle this per clip.'>
      <div class='custom-switch fit-content'>
        <input type='checkbox' id='player-clip-subs' bind:checked={settings.clipIncludeSubs} />
        <label for='player-clip-subs'>{settings.clipIncludeSubs !== false ? 'On' : 'Off'}</label>
      </div>
    </SettingCard>
  {/if}
{/if}

{#if !simple}
{#if SUPPORTS.keybinds && !SUPPORTS.isTV}
  <h4 class='mb-10 font-weight-bold'>Keyboard shortcuts</h4>
  <div class='keybinds-settings-card bg-dark-light rounded p-15 mb-20 wm-1200 w-full'>
    <div class='d-flex flex-wrap align-items-center justify-content-between mb-15' style='gap: 0.75rem;'>
      <div class='input-group keybinds-search-wrap'>
        <Search size='1.6rem' class='position-absolute z-10 text-muted' style='left: 0.85rem; top: 50%; transform: translateY(-50%); pointer-events: none;' />
        <input
          type='search'
          class='form-control bg-dark pl-30'
          placeholder='Filter shortcuts by action or key...'
          bind:value={keybindSearch}
        />
      </div>
      <div class='d-flex align-items-center' style='gap: 0.6rem;'>
        <span class='font-size-12 text-muted'>Click any key to remap (Esc cancels)</span>
        <button
          type='button'
          class='ui-btn ui-btn-quiet ui-btn-sm'
          disabled={!hasCustomKeybinds}
          on:click={handleResetAllKeybinds}
        >
          <RotateCcw size='1.35rem' />
          <span>Reset All</span>
        </button>
      </div>
    </div>
    {#if groupedKeybinds.length === 0}
      <div class='text-muted text-center py-20 font-size-13'>No shortcuts match "{keybindSearch}".</div>
    {:else}
      <div class='d-flex flex-column' style='gap: 1.25rem;'>
        {#each groupedKeybinds as group (group.category)}
          <div>
            <div class='font-size-12 font-weight-bold text-uppercase text-muted mb-8'>{group.category}</div>
            <div class='keybinds-grid'>
              {#each group.items as item (item.id)}
                <div class='kb-row d-flex align-items-center justify-content-between'>
                  <span class='font-size-13 text-white pr-10'>{item.desc}</span>
                  <div class='d-flex align-items-center flex-shrink-0' style='gap: 0.4rem;'>
                    {#if item.isCustom}
                      <button
                        type='button'
                        class='ui-btn ui-btn-ghost ui-btn-sm'
                        style='--ui-btn-height: 2.2rem; --ui-btn-px: 0.5rem; --ui-btn-font-size: 1.1rem;'
                        use:hoverTip={`Reset to default (${item.defaultLabel})`}
                        aria-label={`Reset ${item.desc} to ${item.defaultLabel}`}
                        on:click={() => handleResetSingleKeybind(item.id)}
                      >Reset</button>
                    {/if}
                    <button data-focus-tier='none'
                      type='button'
                      class='kb-key-btn'
                      class:kb-listening={listeningKeybindId === item.id}
                      class:kb-custom={item.isCustom}
                      on:click={() => startRemapKeybind(item.id)}
                    >
                      {listeningKeybindId === item.id ? 'Press key...' : item.label}
                    </button>
                  </div>
                </div>
              {/each}
            </div>
          </div>
        {/each}
      </div>
    {/if}
  </div>
{/if}
{/if}

<style>
  .control-stack,
  .path-picker {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    width: 100%;
    min-width: 0;
  }
  .btn-pair {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.5rem;
    width: 100%;
  }
  .btn-pair > .ui-btn {
    width: 100%;
    min-width: 0;
  }
  .path-box {
    display: flex;
    align-items: center;
    min-height: var(--input-height, 3.2rem);
    padding: 0.5rem 0.9rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background-color: var(--dark-color);
    color: var(--dm-input-text-color, hsl(var(--white-color-hsl)));
    font-size: 1.4rem;
    line-height: 1.3;
    overflow-wrap: anywhere;
    user-select: text;
    min-width: 0;
  }
  .path-box.unset {
    color: var(--ink-muted);
  }
  .below-path-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.8rem;
    width: 100%;
  }
  .below-path-actions {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-shrink: 0;
  }
  .sub-preview-frame {
    position: relative;
    width: min(36rem, 100%);
    aspect-ratio: 16 / 9;
    border-radius: var(--media-radius, 0px);
    overflow: hidden;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    padding: 0.9rem 1.2rem;
    background: linear-gradient(180deg, hsl(212, 47%, 45%) 0%, hsl(212, 55%, 67%) 48%, hsl(216, 26%, 24%) 72%, hsl(220, 20%, 12%) 100%);
    border: 1px solid hsla(var(--white-color-hsl), 0.14);
    box-shadow: inset 0 -24px 36px hsla(var(--black-color-hsl), 0.35);
  }
  @supports not (aspect-ratio: 1) {
    .sub-preview-frame {
      height: 18rem;
    }
  }
  .sub-preview-text {
    position: absolute;
    left: 1rem;
    right: 1rem;
    margin: 0 auto;
    width: fit-content;
    max-width: calc(100% - 2rem);
    color: hsl(var(--white-color-hsl));
    font-weight: 500;
    text-align: center;
    line-height: 1.3;
    padding: 0.25rem 0.65rem;
    border-radius: 0.35rem;
    text-shadow: 0 1px 3px hsla(var(--black-color-hsl), 0.95), 0 0 6px hsla(var(--black-color-hsl), 0.85);
    transition: bottom 120ms ease;
  }
  .sub-preview-text.sub-preview-plain {
    letter-spacing: 0.01em;
  }
  .clip-status-chip {
    padding: 0.25rem 0.7rem;
    font-size: 1.2rem;
    font-variant-numeric: tabular-nums;
  }
  .clip-dl-bar {
    height: 0.55rem;
    border-radius: 999px;
    background: hsla(var(--white-color-hsl), 0.12);
    overflow: hidden;
  }
  .clip-dl-bar-fill {
    height: 100%;
    border-radius: 999px;
    background: hsl(var(--white-color-hsl));
    transition: width 160ms ease;
  }
  .settings-subrow {
    background: var(--dark-color);
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
  }
  .shader-strip {
    background: var(--dark-color);
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    padding: 1.05rem 1.25rem;
  }
  .shader-strip-body {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.5rem;
  }
  .shader-meta-row {
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }
  .shader-summary {
    margin: 0;
    font-size: 1.3rem;
    line-height: 1.45;
    color: var(--dm-base-text-color);
  }
  .shader-best {
    margin: 0;
    font-size: 1.25rem;
    line-height: 1.4;
    color: var(--dm-muted-text-color);
  }
  .shader-best-label {
    white-space: nowrap;
    font-weight: 600;
    color: hsl(var(--white-color-hsl));
  }
  .shader-strip-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem 1.6rem;
    margin-top: 0.9rem;
    padding-top: 0.9rem;
    border-top: 1px solid hsla(var(--white-color-hsl), 0.07);
  }
  .shader-tier-wrap {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.7rem;
    margin-left: auto;
  }
  .shader-tier-group {
    background: var(--dark-color-light);
    --ui-seg-height: 2.6rem;
  }
  .shader-tier-btn {
    padding: 0 0.9rem;
    font-size: 1.2rem;
  }
  :global(:root.phone:not(.tv)) .shader-tier-wrap {
    margin-left: 0;
    width: 100%;
    justify-content: space-between;
  }
  :global(:root.phone:not(.tv)) .shader-tier-group {
    --ui-seg-height: var(--phone-touch-min, 36px);
  }
  :global(:root.phone:not(.tv)) .shader-tier-btn {
    padding: 0 12px;
    font-size: 13px;
  }
  @media (pointer: coarse) {
    .sub-pos-slider {
      height: 4.2rem;
    }
  }
  .keybinds-settings-card {
    border: 0;
  }
  .keybinds-search-wrap {
    width: min(32rem, 100%);
    position: relative;
  }
  .keybinds-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(30rem, 1fr));
    gap: 0.55rem 1.2rem;
  }
  .kb-row {
    background: var(--dark-color);
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    padding: 0.55rem 0.85rem;
  }
  .kb-key-btn {
    min-width: 5.4rem;
    padding: 0.3rem 0.75rem;
    border-radius: var(--base-border-radius, 0.4rem);
    border: 0;
    background: var(--dark-color-very-light);
    color: hsl(var(--white-color-hsl));
    font-size: 1.2rem;
    font-weight: 700;
    cursor: pointer;
    text-align: center;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  @media (hover: hover) {
    .kb-key-btn:hover {
      background: var(--gray-color-light);
      color: hsl(var(--white-color-hsl));
    }
  }
  :global(:root:not(.tv):not(.gamepad-nav)) .kb-key-btn:focus-visible {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
    box-shadow: inset 0 0 0 2px var(--white-color);
  }
  .kb-key-btn.kb-custom {
    background: hsla(var(--white-color-hsl), 0.14);
    color: hsl(var(--white-color-hsl));
  }
  .sub-pos-row {
    gap: 10px;
    width: 100%;
    min-width: 0;
  }
  .sub-pos-slider {
    flex: 1 1 auto;
    min-width: 110px;
    width: auto !important;
  }
  .sub-pos-val {
    width: 3.6rem;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .sub-pos-reset {
    width: auto !important;
    --ui-btn-min-width: 5.2rem;
    --ui-btn-px: 1rem;
  }
  .shader-gpu-tag {
    padding: 3px 8px;
    font-size: 11.5px;
    line-height: 1.25;
  }
  .shader-order {
    font-variant-numeric: tabular-nums;
  }
  .shader-adv-switch :global(label) {
    font-size: 1.3rem !important;
    line-height: 1.4 !important;
    padding-left: 4.4rem !important;
  }
  .custom-shader-row {
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color);
  }
  .kb-key-btn.kb-listening {
    background: hsla(var(--warning-color-hsl), 0.22);
    color: var(--warning-color);
  }
  /* Native Android TV Tier 2 keybind button focus (replaces desktop blue border/fill per R6). */
  :global(:root.tv) .kb-key-btn {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .kb-key-btn:focus,
  :global(:root.gamepad-nav) .kb-key-btn:focus {
    outline: none !important;
    border-color: transparent !important;
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.04));
  }
  :global(:root.tv) .kb-key-btn.kb-listening:focus,
  :global(:root.gamepad-nav) .kb-key-btn.kb-listening:focus {
    background: hsla(var(--warning-color-hsl), 0.28) !important;
    color: var(--warning-color) !important;
    border-color: transparent !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
</style>