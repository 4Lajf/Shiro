<script>
  import ClampedNumber from '@/components/inputs/ClampedNumber.svelte'
  import SettingCard from '@/routes/settings/components/SettingCard.svelte'
  import { playPage } from '@/modules/navigation.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { click } from '@/modules/lib/click.js'
  import { COMMON } from '@/modules/bridge.js'
  import { writable } from 'simple-store-svelte'
  import { Eraser } from 'lucide-svelte'
  import { toast } from 'svelte-sonner'
  import { onMount } from 'svelte'
  import Debug from 'debug'
  const debug = Debug('ui:playerTab')

  export let settings

  const supportsLocalFonts = 'queryLocalFonts' in self
  const fontFamilies = writable({})
  let foundFonts = null
  let fontsLoaded = false
  let selectedFont = settings.font?.name ?? ''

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
    const selectedFullName = event.target.value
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
  <select class='form-control bg-dark mw-220 w-220 text-truncate' bind:value={settings.subtitleLanguage}>
    <option value=''>None</option>
    <option value='eng' selected>English</option>
    <option value='jpn'>Japanese</option>
    <option value='chi'>Chinese</option>
    <option value='por'>Portuguese</option>
    <option value='spa'>Spanish (Spain)</option>
    <option value='lat'>Spanish (Latin America)</option>
    <option value='ger'>German</option>
    <option value='pol'>Polish</option>
    <option value='cze'>Czech</option>
    <option value='dan'>Danish</option>
    <option value='gre'>Greek</option>
    <option value='fin'>Finnish</option>
    <option value='fre'>French</option>
    <option value='hun'>Hungarian</option>
    <option value='ita'>Italian</option>
    <option value='kor'>Korean</option>
    <option value='dut'>Dutch</option>
    <option value='nor'>Norwegian</option>
    <option value='rum'>Romanian</option>
    <option value='rus'>Russian</option>
    <option value='slo'>Slovak</option>
    <option value='swe'>Swedish</option>
    <option value='ara'>Arabic</option>
    <option value='idn'>Indonesian</option>
  </select>
</SettingCard>
{#if supportsLocalFonts}
  <SettingCard title='Default subtitle font' description="Font for subtitles that don't set their own. Uses the fonts installed on this computer.">
    <div class='input-group font-picker w-400 mw-full'>
      <select class='form-control bg-dark mw-0' style={settings.font?.name ? `font-family: 'lfa-${settings.font.name}'` : `font-family: Roboto`} bind:value={selectedFont} on:click|once={loadFonts} on:change={changeFont}>
        <!-- Placeholder shown when no font is selected -->
        <optgroup label='Default' style='font-family: Roboto'>
          <option value='' style='font-family: Roboto'>Roboto Medium</option>
        </optgroup>
        <!-- Placeholder shown when a font is selected but fonts have not been loaded -->
        {#if settings.font?.name && !Object.keys($fontFamilies).length}
          <optgroup label={settings.font.family ?? 'Current'}>
            <option value={settings.font.name} style="font-family: 'lfa-{settings.font.name}'">{settings.font.name}</option>
          </optgroup>
        {/if}
        {#each Object.entries($fontFamilies) as [familyName, variants]}
          <optgroup label={familyName} style="font-family: 'lfa-{familyName}'">
            {#each variants as { fullName }}
              <option value={fullName} style="font-family: 'lfa-{fullName}'">
                {fullName}
              </option>
            {/each}
          </optgroup>
        {/each}
      </select>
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
<SettingCard title='Subtitle resolution limit' description='Highest resolution subtitles are drawn at. Lower is faster on slow devices.'>
  <select class='form-control bg-dark mw-150 w-150 text-truncate' bind:value={settings.subtitleRenderHeight}>
    <option value='0' selected>None</option>
    <option value='1440'>1440p</option>
    <option value='1080'>1080p</option>
    <option value='720'>720p</option>
    <option value='480'>480p</option>
  </select>
</SettingCard>

<h4 class='mb-10 font-weight-bold'>Playback</h4>
<SettingCard title='Autoplay next episode' description='Play the next episode when one ends.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='player-autoplay' bind:checked={settings.playerAutoplay} />
    <label for='player-autoplay'>{settings.playerAutoplay ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
{#if !SUPPORTS.isAndroid}
  <SettingCard title='Pause on lost focus' description='Pause when you switch to another window, and resume when you come back.'>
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
<SettingCard title='Seek duration' description='How far the skip buttons and arrow keys jump. Long jumps can make the video buffer.'>
  <div class='input-group w-100 mw-full'>
    <ClampedNumber bind:bindTo={settings.playerSeek} min={0.2} max={360} step={0.1} class='form-control text-right bg-dark'/>
    <div class='input-group-append'>
      <span class='input-group-text bg-dark'>sec</span>
    </div>
  </div>
</SettingCard>
<SettingCard title='Chapter source' description='Where intro and outro chapters come from. When it has none, the other one is used.'>
  <select class='form-control bg-dark mw-150 w-150 text-truncate' bind:value={settings.playerChapterSkip}>
    <option value='embedded' selected>Video file</option>
    <option value='aniskip'>AniSkip</option>
  </select>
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
  .font-picker > select,
  .external-player-group > input {
    flex: 1 1 12rem;
    min-width: 0;
  }
</style>