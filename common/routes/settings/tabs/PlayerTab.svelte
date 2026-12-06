<script>
  import ClampedNumber from '@/components/inputs/ClampedNumber.svelte'
  import SelectMenu from '@/components/SelectMenu.svelte'
  import SettingCard from '@/routes/settings/components/SettingCard.svelte'
  import { playPage } from '@/modules/navigation.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { click } from '@/modules/lib/click.js'
  import { COMMON, MPV } from '@/modules/bridge.js'
  import { SHADER_PRESETS, ANIME4K_RELEASE, getShaderPreset } from '@/modules/player/shaders.js'
  import { writable } from 'simple-store-svelte'
  import { Eraser, Download, FolderOpen, Upload, Trash2, ArrowUp, ArrowDown, Sparkles, CheckCircle2 } from 'lucide-svelte'
  import { toast } from 'svelte-sonner'
  import { onMount } from 'svelte'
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
    { value: 'off', label: 'Original (Off)' },
    { value: 'balanced', label: 'Balanced (Gentle)' },
    { value: 'night', label: 'Night Mode (Strong)' }
  ]

  const VIDEO_ASPECT_OPTIONS = [
    { value: 'auto', label: 'Auto (Original)' },
    { value: '16:9', label: '16:9 Widescreen' },
    { value: '4:3', label: '4:3 Classic' },
    { value: '21:9', label: '21:9 Ultrawide' },
    { value: 'fill', label: 'Fill / Zoom to Screen' }
  ]

  let shaderInventory = {
    supported: false,
    anime4kInstalled: false,
    anime4kCount: 0,
    anime4kVersion: ANIME4K_RELEASE.version,
    customShaders: []
  }
  let shaderBusy = false
  let glslFileInput = null

  $: SHADER_PRESET_OPTIONS = SHADER_PRESETS.map((p) => ({
    value: p.id,
    label: p.requiresAnime4K && !shaderInventory.anime4kInstalled ? `${p.label} (needs Anime4K)` : p.label,
    group: p.group
  }))
  $: activeShaderPreset = getShaderPreset(settings.playerShaderPreset)
  $: activeCustomList = Array.isArray(settings.playerCustomShaders) ? settings.playerCustomShaders : []

  async function refreshShaderInventory () {
    try {
      const res = await MPV.listShaders()
      if (res && typeof res === 'object') {
        shaderInventory = {
          supported: !!res.supported,
          anime4kInstalled: !!res.anime4kInstalled,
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
        if (!settings.playerShaderPreset || settings.playerShaderPreset === 'off' || settings.playerShaderPreset === 'anime4k-fast') {
          settings.playerShaderPreset = 'a4k-a-fast'
        }
        toast.success(`Anime4K v${res.anime4kVersion || ANIME4K_RELEASE.version} installed`, {
          description: `${res.anime4kCount || 37} official GLSL shaders ready. Pick any Anime4K preset above.`,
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

  function gpuBadgeClass (load) {
    if (load === 'Heavy') return 'badge-danger'
    if (load === 'Medium') return 'badge-warning'
    if (load === 'Light') return 'badge-success'
    return 'badge-secondary'
  }

  export let settings

  const supportsLocalFonts = 'queryLocalFonts' in self
  const fontFamilies = writable({})
  let foundFonts = null
  let fontsLoaded = false
  let selectedFont = settings.font?.name ?? ''

  $: fontMenuOptions = [
    { value: '', label: 'Roboto Medium', group: 'Default', style: 'font-family: Roboto' },
    ...(settings.font?.name && !Object.keys($fontFamilies).length
      ? [{ value: settings.font.name, label: settings.font.name, group: settings.font.family ?? 'Current', style: `font-family: 'lfa-${settings.font.name}'` }]
      : []),
    ...Object.entries($fontFamilies).flatMap(([familyName, variants]) =>
      variants.map(({ fullName }) => ({
        value: fullName,
        label: fullName,
        group: familyName,
        style: `font-family: 'lfa-${fullName}'`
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
      for (const font of grouped[family]) rules.push(`@font-face { font-family: 'lfa-${font.fullName}'; src: local('${font.fullName}'); }`)
    }
    const style = document.createElement('style')
    style.textContent = rules.join('\n')
    document.head.appendChild(style)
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

  onMount(() => {
    refreshShaderInventory()
    if (!settings.missingFont || !supportsLocalFonts) removeFont()
    else if (settings.font?.name) {
      const style = document.createElement('style')
      style.textContent = `@font-face { font-family: 'lfa-${settings.font.name}'; src: local('${settings.font.name}'); }`
      document.head.appendChild(style)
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
  <SettingCard title='Auto-hide miniplayer' description='Tuck the miniplayer away while paused. It comes back on hover or when playback resumes.'>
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
        style={settings.font?.name ? `font-family: 'lfa-${settings.font.name}'` : 'font-family: Roboto'}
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
<SettingCard title='Jimaku API key (optional)' description='Optional key from jimaku.cc for searching Japanese anime subtitles directly inside the player (great for Dual Subtitles). AnimeTosho search works without a key.'>
  <input
    type='password'
    class='form-control bg-dark w-260 mw-full'
    placeholder='Optional Jimaku API key'
    autocomplete='off'
    bind:value={settings.jimakuApiKey}
  />
</SettingCard>

<h4 class='mb-10 font-weight-bold'>Playback</h4>
<SettingCard title='Night Mode / Audio normalization' description='Off plays original audio. Balanced gently evens dialogue vs action; Night Mode keeps explosions and OPs quiet for late-night viewing.'>
  <SelectMenu
    variant='control'
    class='bg-dark mw-220 w-220'
    label='Night Mode / Audio normalization'
    options={AUDIO_NORM_OPTIONS}
    bind:value={settings.audioNormMode}
  />
</SettingCard>
<SettingCard title='Video aspect ratio' description='Override aspect ratio or crop/zoom to fill ultrawide or 4:3 displays (also switchable live in the player menu).'>
  <SelectMenu
    variant='control'
    class='bg-dark mw-220 w-220'
    label='Video aspect ratio'
    options={VIDEO_ASPECT_OPTIONS}
    bind:value={settings.playerVideoAspect}
  />
</SettingCard>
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
<SettingCard title='Video enhancement' description='Real-time libmpv sharpening, Anime4K neural upscaling, and custom .glsl shaders. Also switchable live from the player menu.'>
  <div class='d-flex flex-column gap-10 mw-full w-450'>
    <SelectMenu
      variant='control'
      class='bg-dark mw-full w-full'
      label='Video enhancement'
      options={SHADER_PRESET_OPTIONS}
      bind:value={settings.playerShaderPreset}
    />
    <div class='shader-guide rounded p-10 bg-dark-light border border-secondary'>
      <div class='d-flex align-items-center justify-content-between gap-10 mb-5'>
        <strong class='font-size-14'>{activeShaderPreset.label}</strong>
        <span class='badge {gpuBadgeClass(activeShaderPreset.gpuLoad)} text-nowrap'>GPU load: {activeShaderPreset.gpuLoad}</span>
      </div>
      <div class='font-size-12 text-muted'>{activeShaderPreset.summary}</div>
      <div class='font-size-12 mt-5'><span class='font-weight-semi-bold'>Best for:</span> <span class='text-muted'>{activeShaderPreset.bestFor}</span></div>
      {#if activeShaderPreset.requiresAnime4K && !shaderInventory.anime4kInstalled && shaderInventory.supported}
        <div class='mt-10 pt-10 border-top border-secondary d-flex flex-wrap align-items-center justify-content-between gap-10'>
          <span class='font-size-12 text-warning'>Anime4K v{ANIME4K_RELEASE.version} is not installed yet — using Shiru's built-in clarity shader until you install it.</span>
          <button type='button' class='btn btn-primary btn-sm d-flex align-items-center gap-5' disabled={shaderBusy} on:click={installAnime4KPack}>
            <Download size='1.4rem' /><span>{shaderBusy ? 'Installing…' : `Install Anime4K v${ANIME4K_RELEASE.version} (${ANIME4K_RELEASE.sizeLabel})`}</span>
          </button>
        </div>
      {/if}
    </div>
  </div>
</SettingCard>
{#if shaderInventory.supported}
  <SettingCard title='Anime4K & custom GLSL shaders' description='One-click install for official Anime4K v4.0.1 shaders (SHA-256 verified) or import any mpv .glsl shader like FSRCNNX or KrigBilateral.'>
    <div class='d-flex flex-column gap-10 mw-full w-450'>
      <div class='d-flex flex-wrap align-items-center gap-10'>
        {#if shaderInventory.anime4kInstalled}
          <span class='badge badge-success d-inline-flex align-items-center gap-5 py-5 px-10'>
            <CheckCircle2 size='1.4rem' />
            <span>Anime4K v{shaderInventory.anime4kVersion} installed ({shaderInventory.anime4kCount} shaders)</span>
          </span>
          <button type='button' class='btn btn-danger btn-sm' disabled={shaderBusy} on:click={removeAnime4KPack}>Uninstall Anime4K</button>
        {:else}
          <button type='button' class='btn btn-primary d-flex align-items-center gap-5' disabled={shaderBusy} on:click={installAnime4KPack}>
            <Sparkles size='1.6rem' />
            <span>{shaderBusy ? 'Installing Anime4K…' : `Install Anime4K v${ANIME4K_RELEASE.version} (${ANIME4K_RELEASE.sizeLabel})`}</span>
          </button>
        {/if}
      </div>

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
          <div class='font-size-12 text-muted'>Custom GLSL chain (checked shaders run top-to-bottom when "Custom GLSL Shader Chain" is selected):</div>
          {#each shaderInventory.customShaders as sh (sh.name)}
            {@const enabled = activeCustomList.includes(sh.name)}
            {@const orderIdx = activeCustomList.indexOf(sh.name)}
            <div class='d-flex align-items-center justify-content-between gap-10 p-5 px-10 rounded bg-dark-light border border-secondary'>
              <label class='d-flex align-items-center gap-10 mb-0 mw-0 flex-grow-1 pointer'>
                <input type='checkbox' checked={enabled} on:change={(e) => toggleCustomShader(sh.name, e.currentTarget.checked)} />
                <div class='mw-0 text-truncate'>
                  <div class='font-size-12 font-weight-semi-bold text-truncate'>
                    {#if enabled}<span class='text-primary mr-5'>#{orderIdx + 1}</span>{/if}{sh.name}
                  </div>
                  {#if sh.desc}
                    <div class='font-size-11 text-muted text-truncate'>{sh.desc}</div>
                  {/if}
                </div>
              </label>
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
</style>