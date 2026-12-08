<script>
  import ClampedNumber from '@/components/inputs/ClampedNumber.svelte'
  import SelectMenu from '@/components/SelectMenu.svelte'
  import SettingCard from '@/routes/settings/components/SettingCard.svelte'
  import { playPage } from '@/modules/navigation.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { click } from '@/modules/lib/click.js'
  import { COMMON, MPV } from '@/modules/bridge.js'
  import {
    ANIME4K_RELEASE,
    SHADER_PERFORMANCE_OPTIONS,
    getShaderPreset,
    getVisibleShaderPresets,
    isAdvancedShaderPreset,
    normalizeShaderPresetId
  } from '@/modules/player/shaders.js'
  import { writable } from 'simple-store-svelte'
  import { Eraser, Download, FolderOpen, Upload, Trash2, ArrowUp, ArrowDown, Sparkles, CheckCircle2, Keyboard, RotateCcw, Film, Search } from 'lucide-svelte'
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
  const debug = Debug('ui:playerTab')

  const SUBTITLE_LANGUAGE_OPTIONS = [
    { value: '', label: 'None' },
    { value: 'eng', label: 'English' },
    { value: 'jpn', label: 'Japanese' },
    { value: 'chi', label: 'Chinese' },
    { value: 'por', label: 'Portuguese' },
    { value: 'spa', label: 'Spanish (Spain)' },
    { value: 'lat', label: 'Spanish (Latin America)' },
    { value: 'ger', label: 'German' },
    { value: 'pol', label: 'Polish' },
    { value: 'cze', label: 'Czech' },
    { value: 'dan', label: 'Danish' },
    { value: 'gre', label: 'Greek' },
    { value: 'fin', label: 'Finnish' },
    { value: 'fre', label: 'French' },
    { value: 'hun', label: 'Hungarian' },
    { value: 'ita', label: 'Italian' },
    { value: 'kor', label: 'Korean' },
    { value: 'dut', label: 'Dutch' },
    { value: 'nor', label: 'Norwegian' },
    { value: 'rum', label: 'Romanian' },
    { value: 'rus', label: 'Russian' },
    { value: 'slo', label: 'Slovak' },
    { value: 'swe', label: 'Swedish' },
    { value: 'ara', label: 'Arabic' },
    { value: 'idn', label: 'Indonesian' }
  ]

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
    { value: 'auto', label: 'Auto (mpv default)' },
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
    { value: '', label: 'Default (Embedded MKV + System)' },
    ...androidFonts.map((f) => ({ value: f.family, label: `${f.family} (${f.name})` }))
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
    const files = Array.from(event?.currentTarget?.files || [])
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
      if (event?.currentTarget) event.currentTarget.value = ''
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
    anime4kInstalled: false,
    anime4kBundled: false,
    anime4kCount: 0,
    anime4kVersion: ANIME4K_RELEASE.version,
    customShaders: []
  }
  let shaderBusy = false
  let glslFileInput = null

  $: showAdvancedShaders = Boolean(settings.playerShaderAdvanced || isAdvancedShaderPreset(settings.playerShaderPreset))
  $: visiblePresets = getVisibleShaderPresets({
    showAdvanced: showAdvancedShaders,
    hasCustomShaders: shaderInventory.customShaders.length > 0
  })
  $: SHADER_PRESET_OPTIONS = visiblePresets.map((p) => ({
    value: p.id,
    label: p.requiresAnime4K && !shaderInventory.anime4kInstalled ? `${p.label} (needs download)` : p.label,
    group: showAdvancedShaders ? p.group : undefined
  }))
  $: activeShaderPreset = getShaderPreset(settings.playerShaderPreset)
  $: activeCustomList = Array.isArray(settings.playerCustomShaders) ? settings.playerCustomShaders : []
  $: previewSubFontSize = `${Math.max(11, Math.min(26, Math.round(15 * (Number(settings.subtitleScale) || 1))))}px`
  $: previewSubBg = `rgba(0, 0, 0, ${Math.max(0, Math.min(1, Number(settings.subtitleBgOpacity) || 0))})`
  $: previewSubPos = Math.max(0, Math.min(100, Math.round(Number(settings.subtitlePos ?? 100))))
  $: previewSubBottomPct = Math.max(4, Math.min(82, (100 - previewSubPos) * 0.78 + 6))

  async function refreshShaderInventory () {
    try {
      const res = await MPV.listShaders()
      if (res && typeof res === 'object') {
        shaderInventory = {
          supported: !!res.supported,
          anime4kInstalled: !!res.anime4kInstalled,
          anime4kBundled: !!res.anime4kBundled,
          anime4kCount: Number(res.anime4kCount) || 0,
          anime4kVersion: res.anime4kVersion || ANIME4K_RELEASE.version,
          customShaders: Array.isArray(res.customShaders) ? res.customShaders : []
        }
      }
    } catch {}
  }

  async function installAnime4KPack () {
    if (shaderBusy) return
    shaderBusy = true
    try {
      const res = await MPV.installAnime4K()
      if (res?.ok && res?.anime4kInstalled) {
        await refreshShaderInventory()
        const norm = normalizeShaderPresetId(settings.playerShaderPreset)
        if (!norm || norm === 'off' || norm === 'light-sharpen') {
          settings.playerShaderPreset = 'a4k-auto'
        }
        toast.success(`Anime4K v${res.anime4kVersion || ANIME4K_RELEASE.version} installed`, {
          description: `${res.anime4kCount || 37} official shaders ready. Anime4K: Auto is ready to use.`,
          duration: 6_000
        })
      } else {
        toast.error('Could not install Anime4K', {
          description: res?.error || 'Check your internet connection and try again.',
          duration: 8_000
        })
      }
    } finally {
      shaderBusy = false
    }
  }

  async function removeAnime4KPack () {
    if (shaderBusy) return
    shaderBusy = true
    try {
      await MPV.removeAnime4K()
      await refreshShaderInventory()
      if (getShaderPreset(settings.playerShaderPreset).requiresAnime4K) {
        settings.playerShaderPreset = 'off'
      }
      toast.success('Anime4K shaders removed', { duration: 4_000 })
    } finally {
      shaderBusy = false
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
    const files = Array.from(event?.currentTarget?.files || [])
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
      if (event?.currentTarget) event.currentTarget.value = ''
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

  function gpuToneClass (load) {
    if (load === 'Heavy') return 'gpu-tag-heavy'
    if (load === 'Medium') return 'gpu-tag-medium'
    if (load === 'Light') return 'gpu-tag-light'
    return 'gpu-tag-none'
  }

  function gpuToneLabel (load) {
    if (load === 'Heavy') return 'Heavy GPU use'
    if (load === 'Medium') return 'Moderate GPU use'
    if (load === 'Light') return 'Light GPU use'
    return 'No GPU impact'
  }

  export let settings

  const supportsLocalFonts = 'queryLocalFonts' in self
  const fontFamilies = writable({})
  let foundFonts = null
  let fontsLoaded = false
  const sanitizeCssFontName = (name) => String(name || '').replace(/['"\\{};\r\n<>]/g, '').slice(0, 128)
  let selectedFont = settings.font?.name ?? ''

  $: fontMenuOptions = [
    { value: '', label: 'Roboto Medium', group: 'Default', style: 'font-family: Roboto' },
    ...(settings.font?.name && !Object.keys($fontFamilies).length
      ? [{ value: settings.font.name, label: settings.font.name, group: settings.font.family ?? 'Current', style: `font-family: 'lfa-${sanitizeCssFontName(settings.font.name)}'` }]
      : []),
    ...Object.entries($fontFamilies).flatMap(([familyName, variants]) =>
      variants.map(({ fullName }) => ({
        value: fullName,
        label: fullName,
        group: familyName,
        style: `font-family: 'lfa-${sanitizeCssFontName(fullName)}'`
      }))
    )
  ]

  async function loadFonts() {
    if (!supportsLocalFonts || fontsLoaded) return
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
    for (const font of foundFonts) (grouped[font.family] ??= []).push(font)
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
    let style = document.getElementById('shiru-local-fonts-all')
    if (!style) {
      style = document.createElement('style')
      style.id = 'shiru-local-fonts-all'
      document.head.appendChild(style)
    }
    style.textContent = rules.join('\n')
    fontFamilies.set(grouped)
  }
  async function changeFont(event) {
    const selectedFullName = event.detail
    if (!selectedFullName) removeFont()
    if (!selectedFullName || !foundFonts) return
    const font = foundFonts.find(_font => _font.fullName === selectedFullName)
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
    selectedFont = ''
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
    settings.clipRecorderEnabled = Boolean(enabled)
    clipEngineBusy = true
    try {
      if (enabled) {
        clipEngineProgress = { state: 'downloading', percent: 0, error: '' }
        const res = await MPV.installClipEngine()
        await refreshClipEngineStatus()
        if (res?.ok) {
          toast.success('Clip Maker ready', { description: 'Press R while watching to record MP4 clips or GIFs.' })
        } else if (!res?.cancelled) {
          settings.clipRecorderEnabled = false
          toast.error('Could not download Clip Maker add-on', { description: res?.error || 'Check your connection and try again.' })
        }
      } else {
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
  let keybindItems = getEffectiveKeybinds()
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
    keybindItems = getEffectiveKeybinds()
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
        toast.message(`Bound ${formatKeyCode(event.code)} to ${targetMeta?.desc || 'action'}`, {
          description: `Swapped previous key with ${res.swappedWith.desc}.`
        })
      } else {
        toast.success(`Bound ${formatKeyCode(event.code)} to ${targetMeta?.desc || 'action'}`)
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
          clipEngineProgress = { state: p.state || '', percent: Number(p.percent) || 0, error: p.error || '' }
          if (p.state === 'ready' || p.state === 'removed' || p.state === 'error') {
            refreshClipEngineStatus()
          }
        }
      })
    }
    window.addEventListener('keydown', handleKeybindCapture, true)
    if (!settings.missingFont || !supportsLocalFonts) removeFont()
    else if (settings.font?.name) {
      let style = document.getElementById('shiru-local-fonts-selected')
      if (!style) {
        style = document.createElement('style')
        style.id = 'shiru-local-fonts-selected'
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

<h4 class='mb-10 font-weight-bold'>Player</h4>
<SettingCard title='Use the miniplayer' description='Off opens the full player instead of the miniplayer.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='miniplayer-disabled' checked={!$playPage} on:change={(e) => { $playPage = !e.currentTarget.checked }} />
    <label for='miniplayer-disabled'>{$playPage ? 'Off' : 'On'}</label>
  </div>
</SettingCard>
{#if !$playPage}
  <SettingCard title='Auto-hide miniplayer' description={SUPPORTS.isAndroid ? 'Tuck the miniplayer away while paused. It comes back when playback resumes.' : 'Tuck the miniplayer away while paused. It comes back on hover or when playback resumes.'}>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='autohide-miniplayer' bind:checked={settings.autoHideMiniplayer} />
      <label for='autohide-miniplayer'>{settings.autoHideMiniplayer ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>
{/if}
<h4 class='mb-10 font-weight-bold'>Subtitles</h4>
<SettingCard title='Preferred subtitle language' description='Subtitle language picked when a video has it.'>
  <SelectMenu
    variant='control'
    class='bg-dark mw-220 w-220'
    label='Preferred subtitle language'
    options={SUBTITLE_LANGUAGE_OPTIONS}
    bind:value={settings.subtitleLanguage}
  />
</SettingCard>
{#if supportsLocalFonts}
  <SettingCard title='Default subtitle font' description="Font for subtitles that don't set their own. Uses the fonts installed on this computer.">
    <div class='input-group font-picker w-400 mw-full'>
      <SelectMenu
        variant='control'
        class='bg-dark mw-0 radius-right-0'
        style={settings.font?.name ? `font-family: 'lfa-${sanitizeCssFontName(settings.font.name)}'` : 'font-family: Roboto'}
        label='Default subtitle font'
        options={fontMenuOptions}
        bind:value={selectedFont}
        on:open={loadFonts}
        on:change={changeFont}
      />
      <div class='input-group-append'>
        <button type='button' use:click={removeFont} class='btn btn-danger input-group-append px-10 d-flex align-items-center text-nowrap' disabled={!settings.font}>
          <Eraser size='1.8rem' /><span class='ml-5'>Reset to default font</span>
        </button>
      </div>
    </div>
  </SettingCard>
  <SettingCard title='Find missing subtitle fonts' description="Load fonts a video's subtitles need but don't include.">
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='player-missingFont' bind:checked={settings.missingFont} on:change={() => { if (!settings.missingFont) removeFont() }} />
      <label for='player-missingFont'>{settings.missingFont ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>
{/if}
{#if SUPPORTS.isAndroid}
  <SettingCard title='Subtitle fonts (Android)' description='Fonts embedded inside MKV files are loaded automatically by the player. Import custom .ttf, .otf, or .ttc fonts as a fallback for plain subtitles.'>
    <div class='d-flex flex-column gap-10 mw-full w-400'>
      <div class='font-size-12 text-muted'>
        MKV embedded fonts: <strong class='text-success'>Automatic</strong> (preserved even during server transcoding)
      </div>
      {#if !SUPPORTS.isTV}
        <div class='d-flex flex-wrap align-items-center gap-10'>
          <input type='file' accept='.ttf,.otf,.ttc' multiple class='d-none' bind:this={androidFontInput} on:change={handleAndroidFontFiles} />
          <button type='button' class='btn btn-secondary d-flex align-items-center gap-5' disabled={androidFontBusy} on:click={() => androidFontInput?.click()}>
            <Upload size='1.4rem' /><span>{androidFontBusy ? 'Importing...' : 'Import .ttf / .otf font'}</span>
          </button>
        </div>
      {/if}
      {#if androidFonts.length}
        <SelectMenu
          variant='control'
          class='bg-dark mw-full w-full'
          label='Fallback subtitle font'
          options={androidFontOptions}
          bind:value={settings.androidSubtitleFont}
        />
        <div class='d-flex flex-column gap-5'>
          {#each androidFonts as f (f.name)}
            <div class='d-flex align-items-center justify-content-between gap-10 p-5 px-10 rounded bg-dark-light border border-secondary'>
              <div class='mw-0 text-truncate font-size-12'>
                <span class='font-weight-semi-bold'>{f.family}</span>
                <span class='text-muted ml-5'>({f.name})</span>
              </div>
              <button type='button' class='btn btn-square btn-sm btn-danger flex-shrink-0' title='Delete font' on:click={() => deleteAndroidFontFile(f)}>
                <Trash2 size='1.3rem' />
              </button>
            </div>
          {/each}
        </div>
      {/if}
    </div>
  </SettingCard>
{/if}
<SettingCard title='Fast subtitle rendering' description='Skip subtitle blur to reduce lag. Edges look sharper.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='player-sub-blur' bind:checked={settings.disableSubtitleBlur} />
    <label for='player-sub-blur'>{settings.disableSubtitleBlur ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
<SettingCard title='Subtitle size' description='Default subtitle scale factor (also adjustable live in the player Subtitles menu).'>
  <SelectMenu
    variant='control'
    class='bg-dark mw-220 w-220'
    label='Subtitle size'
    options={SUBTITLE_SCALE_OPTIONS}
    bind:value={settings.subtitleScale}
  />
</SettingCard>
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
    class='bg-dark mw-260 w-260'
    label='ASS subtitle styling'
    options={SUBTITLE_ASS_OVERRIDE_OPTIONS}
    bind:value={settings.subtitleAssOverride}
  />
</SettingCard>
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
      class='btn btn-sm btn-secondary sub-pos-reset flex-shrink-0'
      style={previewSubPos === 100 ? 'visibility: hidden; pointer-events: none;' : ''}
      tabindex={previewSubPos === 100 ? -1 : 0}
      aria-hidden={previewSubPos === 100 ? 'true' : undefined}
      on:click={() => { settings.subtitlePos = 100 }}
    >Reset</button>
  </div>
</SettingCard>
<SettingCard title='Subtitle preview' description='Live preview of how subtitles look with your current size, position, box, and styling settings.'>
  <div class='sub-preview-frame'>
    <div
      class='sub-preview-text'
      class:sub-preview-plain={settings.subtitleAssOverride === 'force'}
      style='font-size: {previewSubFontSize}; background: {previewSubBg}; bottom: {previewSubBottomPct}%;'
    >
      "We will meet again at the end of the journey."
    </div>
  </div>
</SettingCard>
<SettingCard title='Jimaku API key (optional)' description='Optional key from jimaku.cc for searching Japanese anime subtitles directly inside the player (great for Dual Subtitles). AnimeTosho search works without a key.'>
  <input
    type='password'
    class='form-control bg-dark w-260 mw-full'
    placeholder='Optional Jimaku API key'
    autocomplete='off'
    bind:value={settings.jimakuApiKey}
  />
</SettingCard>
<SettingCard title='Dual subtitle position' description='Where the secondary subtitle track appears when Dual Subtitles are enabled.'>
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
    class='bg-dark mw-260 w-260'
    label='Dual subtitle styling'
    options={SUBTITLE_ASS_OVERRIDE_OPTIONS}
    bind:value={settings.secondarySubAssOverride}
  />
</SettingCard>

<h4 class='mb-10 font-weight-bold'>Playback</h4>
<SettingCard title='Night Mode (volume leveling)' description='Makes quiet dialogue clearer and loud explosions or OPs softer, so you do not keep reaching for the remote.'>
  <SelectMenu
    variant='control'
    class='bg-dark mw-260 w-260'
    label='Night Mode (volume leveling)'
    options={AUDIO_NORM_OPTIONS}
    bind:value={settings.audioNormMode}
  />
</SettingCard>
<SettingCard title='Dialogue boost' description='Boosts vocal clarity for 5.1 surround tracks played through TV or phone speakers.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='player-dialogue-boost' bind:checked={settings.audioDialogueBoost} />
    <label for='player-dialogue-boost'>{settings.audioDialogueBoost ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
<SettingCard title='Audio channel mix' description='Downmix 5.1 surround to Stereo (2.0) or Mono (great when using one earbud).'>
  <SelectMenu
    variant='control'
    class='bg-dark mw-260 w-260'
    label='Audio channel mix'
    options={AUDIO_CHANNELS_OPTIONS}
    bind:value={settings.playerAudioChannels}
  />
</SettingCard>
<SettingCard title='Audio equalizer preset' description='Quick tone presets for vocals, bass, or softer late-night listening.'>
  <SelectMenu
    variant='control'
    class='bg-dark mw-260 w-260'
    label='Audio equalizer preset'
    options={AUDIO_EQ_OPTIONS}
    bind:value={settings.playerAudioEq}
  />
</SettingCard>
<SettingCard title='Include subtitles in screenshots' description='When off, screenshots capture a clean frame without subtitles (you can also pick Clean Screenshot in the player menu).'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='player-screenshot-subs' bind:checked={settings.screenshotIncludeSubs} />
    <label for='player-screenshot-subs'>{settings.screenshotIncludeSubs ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
{#if !SUPPORTS.isAndroid}
  <SettingCard title='Save screenshots to folder' description='Automatically save PNG screenshots to disk (also receives screenshots taken from your paired TV or phone).'>
    <div class='d-flex flex-column gap-10 mw-full w-400'>
      <div class='custom-switch fit-content'>
        <input type='checkbox' id='player-screenshot-disk' bind:checked={settings.screenshotSaveToDisk} />
        <label for='player-screenshot-disk'>{settings.screenshotSaveToDisk ? 'On' : 'Off'}</label>
      </div>
      {#if settings.screenshotSaveToDisk}
        <div class='input-group external-player-group'>
          <div class='input-group-prepend'>
            <button type='button' use:click={pickScreenshotFolder} class='btn btn-secondary d-flex align-items-center gap-5'>
              <FolderOpen size='1.5rem' /><span>Folder</span>
            </button>
          </div>
          <input type='text' class='form-control bg-dark text-truncate mw-0' readonly value={settings.screenshotFolder || ''} placeholder='Default (Pictures/Shiru)' />
          {#if settings.screenshotFolder}
            <div class='input-group-append'>
              <button type='button' use:click={() => { settings.screenshotFolder = '' }} class='btn btn-danger px-10'>Reset</button>
            </div>
          {/if}
        </div>
      {/if}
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
<SettingCard title='Hardware decoding' description='Auto uses your GPU or TV video decoder. Switch to Software if a video shows green frames or glitches.'>
  <SelectMenu
    variant='control'
    class='bg-dark mw-260 w-260'
    label='Hardware decoding'
    options={HWDEC_OPTIONS}
    bind:value={settings.playerHwdecMode}
  />
</SettingCard>
<SettingCard title='HDR tone-mapping' description='Controls how HDR anime is mapped onto SDR monitors and TVs (also switchable live in the player Picture & HDR menu).'>
  <SelectMenu
    variant='control'
    class='bg-dark mw-260 w-260'
    label='HDR tone-mapping'
    options={TONE_MAPPING_OPTIONS}
    bind:value={settings.playerToneMapping}
  />
</SettingCard>
{#if !SUPPORTS.isAndroid}
  <SettingCard title='Smooth motion (PC)' description='Reduces 23.976 fps judder on 60 Hz and 144 Hz monitors using mpv frame interpolation.'>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='player-smooth-motion' bind:checked={settings.playerSmoothMotion} />
      <label for='player-smooth-motion'>{settings.playerSmoothMotion ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>
{/if}
<SettingCard title='Autoplay next episode' description='Play the next episode when one ends.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='player-autoplay' bind:checked={settings.playerAutoplay} />
    <label for='player-autoplay'>{settings.playerAutoplay ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
{#if !SUPPORTS.isAndroid}
  <SettingCard title='Pause when minimized' description='Pause when you minimize or hide the window, and resume when you bring it back. Switching to another window does not pause playback.'>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='player-pause' bind:checked={settings.playerPause} />
      <label for='player-pause'>{settings.playerPause ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>
  <SettingCard title='Keep playing in a small window' description='When you switch to another window, the episode keeps playing in a small window on top. It closes when you come back.'>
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
<SettingCard title='Deband video' description='Smooths colour bands in dark or heavily compressed video. Uses a lot of power; good-quality video does not need it.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='player-deband' bind:checked={settings.playerDeband} />
    <label for='player-deband'>{settings.playerDeband ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
<SettingCard title='Picture enhancement' description='Make anime look sharper. Anime4K uses your graphics card; on TVs and phones, stick to Off or Light Sharpen. Saved per device.'>
  <div class='d-flex flex-column gap-10 mw-full w-450'>
    <SelectMenu
      variant='control'
      class='bg-dark mw-full w-full'
      label='Picture enhancement'
      options={SHADER_PRESET_OPTIONS}
      value={normalizeShaderPresetId(settings.playerShaderPreset)}
      on:change={(e) => { settings.playerShaderPreset = e.detail }}
    />
    {#if activeShaderPreset.requiresAnime4K && !SUPPORTS.isTV}
      <div class='d-flex align-items-center justify-content-between gap-10'>
        <span class='font-size-12 text-muted'>Performance tier</span>
        <SelectMenu
          variant='control'
          class='bg-dark mw-240 w-240'
          label='Performance tier'
          options={SHADER_PERFORMANCE_OPTIONS.map((o) => ({ value: o.id, label: o.label }))}
          bind:value={settings.playerShaderQuality}
        />
      </div>
    {/if}
    <div class='shader-guide'>
      <div class='d-flex align-items-center justify-content-between gap-10 mb-5'>
        <strong class='font-size-14'>{activeShaderPreset.label}</strong>
        <span class='shader-gpu-tag {gpuToneClass(activeShaderPreset.gpuLoad)} text-nowrap'>{gpuToneLabel(activeShaderPreset.gpuLoad)}</span>
      </div>
      <div class='font-size-12 text-muted'>{activeShaderPreset.summary}</div>
      <div class='font-size-12 mt-5'><span class='font-weight-semi-bold'>Best for:</span> <span class='text-muted'>{activeShaderPreset.bestFor}</span></div>
      {#if SUPPORTS.isTV && activeShaderPreset.requiresAnime4K}
        <div class='font-size-12 text-warning mt-5'>Not recommended on most TV chips. Shiru will fall back to Light Sharpen if frames drop.</div>
      {/if}
      {#if shaderInventory.supported}
        <div class='shader-pack-foot d-flex flex-wrap align-items-center justify-content-between gap-10'>
          {#if shaderInventory.anime4kInstalled}
            <span class='shader-gpu-tag gpu-tag-light d-inline-flex align-items-center gap-5'>
              <CheckCircle2 size='1.35rem' />
              <span>Anime4K v{shaderInventory.anime4kVersion} {shaderInventory.anime4kBundled ? 'included' : 'ready'} ({shaderInventory.anime4kCount} shaders)</span>
            </span>
            {#if !shaderInventory.anime4kBundled}
              <button type='button' class='btn btn-danger btn-sm' disabled={shaderBusy} on:click={removeAnime4KPack}>Remove Anime4K</button>
            {/if}
          {:else}
            <span class='font-size-12 {activeShaderPreset.requiresAnime4K ? "text-warning" : "text-muted"}'>
              {activeShaderPreset.requiresAnime4K
                ? `Download Anime4K (${ANIME4K_RELEASE.sizeLabel}) to activate this mode (currently using Light Sharpen).`
                : `Optional: download official Anime4K v${ANIME4K_RELEASE.version} (${ANIME4K_RELEASE.sizeLabel}, verified).`}
            </span>
            <button type='button' class='btn btn-primary btn-sm d-flex align-items-center justify-content-center gap-5 shader-dl-btn' disabled={shaderBusy} on:click={installAnime4KPack}>
              <Download size='1.4rem' /><span>{shaderBusy ? 'Downloading...' : `Download Anime4K (${ANIME4K_RELEASE.sizeLabel})`}</span>
            </button>
          {/if}
        </div>
      {/if}
    </div>
    <div class='custom-switch fit-content shader-adv-switch'>
      <input type='checkbox' id='player-shader-advanced' bind:checked={settings.playerShaderAdvanced} />
      <label for='player-shader-advanced' class='font-size-12 text-muted'>Show individual Anime4K modes &amp; custom shaders</label>
    </div>
  </div>
</SettingCard>
{#if shaderInventory.supported && showAdvancedShaders && !SUPPORTS.isTV}
  <SettingCard title='Custom .glsl shaders' description='Import any mpv .glsl shader file (like FSRCNNX or KrigBilateral) and arrange your shader order.'>
    <div class='d-flex flex-column gap-10 mw-full w-450'>
      <div class='d-flex flex-wrap align-items-center gap-10'>
        {#if SUPPORTS.isAndroid}
          <input type='file' accept='.glsl,.hook,text/plain' multiple class='d-none' bind:this={glslFileInput} on:change={handleAndroidGlslFiles} />
          <button type='button' class='btn btn-secondary btn-sm d-flex align-items-center gap-5' disabled={shaderBusy} on:click={() => glslFileInput?.click()}>
            <Upload size='1.4rem' /><span>Import .glsl shader(s)</span>
          </button>
        {:else}
          <button type='button' class='btn btn-secondary btn-sm d-flex align-items-center gap-5' disabled={shaderBusy} on:click={importCustomShadersDesktop}>
            <Upload size='1.4rem' /><span>Import .glsl shader(s)</span>
          </button>
          <button type='button' class='btn btn-secondary btn-sm d-flex align-items-center gap-5' on:click={() => MPV.openShadersFolder()}>
            <FolderOpen size='1.4rem' /><span>Open shaders folder</span>
          </button>
        {/if}
      </div>

      {#if shaderInventory.customShaders.length}
        <div class='d-flex flex-column gap-5 mt-5'>
          <div class='font-size-12 text-muted'>Checked shaders run top-to-bottom when "Custom Shaders" is selected:</div>
          {#each shaderInventory.customShaders as sh (sh.name)}
            {@const enabled = activeCustomList.includes(sh.name)}
            {@const orderIdx = activeCustomList.indexOf(sh.name)}
            <div class='custom-shader-row d-flex align-items-center justify-content-between gap-10 p-5 px-10'>
              <div class='custom-checkbox mw-0 flex-grow-1 d-flex align-items-center'>
                <input type='checkbox' id='custom-shader-{sh.name}' checked={enabled} on:change={(e) => toggleCustomShader(sh.name, e.currentTarget.checked)} />
                <label for='custom-shader-{sh.name}' class='mb-0 mw-0 flex-grow-1 pointer'>
                  <span class='font-size-12 font-weight-semi-bold text-truncate d-block'>
                    {#if enabled}<span class='text-primary mr-5'>#{orderIdx + 1}</span>{/if}{sh.name}
                  </span>
                  {#if sh.desc}
                    <span class='font-size-11 text-muted text-truncate d-block'>{sh.desc}</span>
                  {/if}
                </label>
              </div>
              <div class='d-flex align-items-center gap-5 flex-shrink-0'>
                {#if enabled}
                  <button type='button' class='btn btn-square btn-sm btn-secondary' title='Move up' disabled={orderIdx <= 0} on:click={() => moveCustomShader(sh.name, -1)}>
                    <ArrowUp size='1.3rem' />
                  </button>
                  <button type='button' class='btn btn-square btn-sm btn-secondary' title='Move down' disabled={orderIdx >= activeCustomList.length - 1} on:click={() => moveCustomShader(sh.name, 1)}>
                    <ArrowDown size='1.3rem' />
                  </button>
                {/if}
                <button type='button' class='btn btn-square btn-sm btn-danger' title='Delete shader' on:click={() => deleteCustomShaderFile(sh.name)}>
                  <Trash2 size='1.3rem' />
                </button>
              </div>
            </div>
          {/each}
        </div>
      {/if}
    </div>
  </SettingCard>
{/if}
{#if SUPPORTS.isAndroid}
  <SettingCard title='Match TV refresh rate' description='Switches compatible Android 11+ TV displays seamlessly to 23.976 / 24 fps to eliminate playback judder.'>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='player-match-fps' bind:checked={settings.playerMatchFrameRate} />
      <label for='player-match-fps'>{settings.playerMatchFrameRate ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>
{/if}
<SettingCard title='Seek duration' description='How far the skip buttons, arrow keys, and double-tap gestures jump (default 5 sec). Long jumps can make the video buffer.'>
  <div class='input-group w-100 mw-full'>
    <ClampedNumber bind:bindTo={settings.playerSeek} min={0.2} max={360} step={0.1} class='form-control text-right bg-dark'/>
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
<SettingCard title='Auto-skip intro/outro' description='Skip intros and outros by themselves. Sometimes skips the wrong part, since some chapter data is made by fans.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='player-skip' bind:checked={settings.playerSkip} />
    <label for='player-skip'>{settings.playerSkip ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
<SettingCard title='Title position' description='Where the show title sits in the player.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='player-title-position' bind:checked={settings.playerTitleTop} />
    <label for='player-title-position'>{settings.playerTitleTop ? 'Top Left' : 'Bottom Left'}</label>
  </div>
</SettingCard>

<h4 class='mb-10 font-weight-bold'>External player</h4>
<SettingCard title='Enable external player' description='Play videos in another player app instead of the built-in one.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='player-external-enabled' bind:checked={settings.enableExternal} />
    <label for='player-external-enabled'>{settings.enableExternal ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
{#if SUPPORTS.externalPlayer && settings.enableExternal}
  <SettingCard title='External video player' description='The player app to open videos in, such as mpv or VLC. It must be able to play a stream from a link.'>
    <div class='input-group external-player-group w-400 mw-full'>
      <div class='input-group-prepend'>
        <button type='button' use:click={setPlayerPath} class='btn btn-primary input-group-append d-flex align-items-center justify-content-center'><span>Select Player</span></button>
      </div>
      <input type='url' class='form-control bg-dark text-truncate mw-0' readonly value={settings.playerPath} placeholder='No player chosen' />
      <div class='input-group-prepend'>
        <button type='button' use:click={() => settings.playerPath = ''} disabled={!settings.playerPath} class='btn btn-danger input-group-append px-10 d-flex align-items-center text-nowrap'><Eraser size='1.8rem' /><span class='ml-5'>Clear</span></button>
      </div>
    </div>
  </SettingCard>
{/if}

{#if !SUPPORTS.isAndroid}
  <h4 class='mb-10 mt-20 font-weight-bold d-flex align-items-center' style='gap: 0.6rem;'>
    <Film size='1.9rem' />
    <span>Clip &amp; GIF Recorder</span>
  </h4>
  <SettingCard
    title='Record anime clips & GIFs'
    description='Save MP4 clips, WebM videos, and GIFs straight from the player (press R). Downloads the Clip Maker add-on (~45 MB) automatically and keeps it updated. Turning this off deletes the add-on to free disk space.'
  >
    <div class='d-flex flex-column align-items-end' style='gap: 0.55rem;'>
      <div class='d-flex align-items-center flex-wrap' style='gap: 0.7rem;'>
        {#if clipEngineBusy || clipEngineStatus.installing || clipEngineProgress.state === 'downloading' || clipEngineProgress.state === 'installing'}
          <span class='badge badge-primary font-size-12'>
            {clipEngineProgress.state === 'installing' ? 'Verifying...' : `Downloading ${clipEngineProgress.percent || 0}%`}
          </span>
        {:else if settings.clipRecorderEnabled && clipEngineStatus.installed}
          <span class='badge badge-success font-size-12'>Clip Maker Ready</span>
        {:else if settings.clipRecorderEnabled}
          <span class='badge badge-warning font-size-12'>Not downloaded</span>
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
      {#if clipEngineBusy || clipEngineStatus.installing}
        <div class='clip-dl-bar w-200'>
          <div class='clip-dl-bar-fill' style='width: {Math.max(6, clipEngineProgress.percent || 0)}%;'></div>
        </div>
      {/if}
      {#if settings.clipRecorderEnabled}
        <div class='d-flex align-items-center' style='gap: 0.5rem;'>
          {#if !clipEngineStatus.installed && !clipEngineBusy}
            <button type='button' class='btn btn-primary btn-sm d-inline-flex align-items-center' style='gap: 0.4rem;' on:click={() => toggleClipRecorderSetting(true)}>
              <Download size='1.4rem' />
              <span>Download Clip Maker</span>
            </button>
          {/if}
          <button type='button' class='btn btn-secondary btn-sm d-inline-flex align-items-center' style='gap: 0.4rem;' on:click={() => MPV.openClipsFolder().catch(() => {})}>
            <FolderOpen size='1.4rem' />
            <span>Open Clips Folder</span>
          </button>
        </div>
      {/if}
    </div>
  </SettingCard>
  {#if settings.clipRecorderEnabled}
    <SettingCard title='Default clip format' description='Format selected by default when opening the Clip & GIF Recorder. MP4 works everywhere (Discord, phones, browsers).'>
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

{#if SUPPORTS.keybinds}
  <h4 class='mb-10 mt-20 font-weight-bold d-flex align-items-center' style='gap: 0.6rem;'>
    <Keyboard size='1.9rem' />
    <span>Keyboard Shortcuts</span>
  </h4>
  <div class='keybinds-settings-card bg-dark-light rounded p-15 mb-20'>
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
          class='btn btn-secondary btn-sm d-inline-flex align-items-center'
          style='gap: 0.4rem;'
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
                        class='btn btn-sm btn-link text-muted p-0 font-size-11'
                        title='Reset to default ({item.defaultLabel})'
                        on:click={() => handleResetSingleKeybind(item.id)}
                      >Reset</button>
                    {/if}
                    <button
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

<style>
  .font-picker,
  .external-player-group {
    flex-wrap: wrap;
    row-gap: 0.5rem;
  }
  /* The select's own classes are named too, so this always wins over its built-in sizes whatever order the styles load in (review of
     4 Dec). */
  .font-picker > :global(.menu-main.menu-control),
  .external-player-group > input {
    flex: 1 1 12rem;
    min-width: 0;
  }
  .sub-preview-frame {
    position: relative;
    width: min(36rem, 100%);
    aspect-ratio: 16 / 9;
    border-radius: 0.6rem;
    overflow: hidden;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    padding: 0.9rem 1.2rem;
    background: linear-gradient(180deg, #3c6ea8 0%, #7da7d9 48%, #2e3b4e 72%, #181c24 100%);
    border: 1px solid rgba(255, 255, 255, 0.14);
    box-shadow: inset 0 -24px 36px rgba(0, 0, 0, 0.35);
  }
  .sub-preview-text {
    position: absolute;
    left: 1rem;
    right: 1rem;
    margin: 0 auto;
    width: fit-content;
    max-width: calc(100% - 2rem);
    color: #fff;
    font-weight: 700;
    text-align: center;
    line-height: 1.3;
    padding: 0.25rem 0.65rem;
    border-radius: 0.35rem;
    text-shadow: 0 1px 3px rgba(0, 0, 0, 0.95), 0 0 6px rgba(0, 0, 0, 0.85);
    transition: bottom 120ms ease;
  }
  .sub-preview-text.sub-preview-plain {
    font-family: system-ui, -apple-system, sans-serif;
    letter-spacing: 0.01em;
  }
  .clip-dl-bar {
    height: 0.55rem;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.12);
    overflow: hidden;
  }
  .clip-dl-bar-fill {
    height: 100%;
    border-radius: 999px;
    background: var(--tertiary-color, #4e84eb);
    transition: width 160ms ease;
  }
  .keybinds-settings-card {
    border: 1px solid rgba(255, 255, 255, 0.08);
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
    background: rgba(15, 18, 25, 0.55);
    border: 1px solid rgba(255, 255, 255, 0.07);
    border-radius: 0.55rem;
    padding: 0.55rem 0.85rem;
  }
  .kb-key-btn {
    min-width: 5.4rem;
    padding: 0.3rem 0.75rem;
    border-radius: 0.45rem;
    border: 1px solid rgba(255, 255, 255, 0.22);
    background: rgba(255, 255, 255, 0.08);
    color: #fff;
    font-size: 1.2rem;
    font-weight: 700;
    cursor: pointer;
    text-align: center;
  }
  .kb-key-btn:hover, .kb-key-btn:focus-visible {
    border-color: rgba(120, 175, 255, 0.9);
    background: rgba(78, 132, 235, 0.28);
    outline: none;
  }
  .kb-key-btn.kb-custom {
    border-color: rgba(120, 175, 255, 0.65);
    color: #a9cbff;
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
    min-width: 5.2rem;
    padding-inline: 1rem;
  }
  .shader-guide {
    background: var(--dark-color);
    border: 0;
    border-radius: 0.4rem;
    padding: 12px;
  }
  .shader-pack-foot {
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid hsla(var(--white-color-hsl), 0.08);
  }
  .shader-dl-btn {
    width: 100%;
  }
  .shader-gpu-tag {
    display: inline-flex;
    align-items: center;
    padding: 3px 8px;
    border-radius: 0.4rem;
    font-size: 11.5px;
    font-weight: 600;
    line-height: 1.25;
  }
  .gpu-tag-none {
    background: hsla(var(--white-color-hsl), 0.07);
    color: hsla(var(--white-color-hsl), 0.72);
  }
  .gpu-tag-light {
    background: rgba(93, 198, 72, 0.14);
    color: #9ce68b;
  }
  .gpu-tag-medium {
    background: rgba(245, 185, 66, 0.14);
    color: #f7cf78;
  }
  .gpu-tag-heavy {
    background: rgba(232, 92, 92, 0.16);
    color: #f59b9b;
  }
  .shader-adv-switch :global(label) {
    font-size: 12px !important;
    line-height: 18px !important;
    padding-left: 44px !important;
  }
  .custom-shader-row {
    border-radius: 0.4rem;
    background: var(--dark-color);
  }
  .kb-key-btn.kb-listening {
    border-color: #f5b942;
    background: rgba(245, 185, 66, 0.22);
    color: #ffd166;
  }
</style>