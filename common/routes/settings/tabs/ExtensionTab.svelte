<script>
  import { onDestroy } from 'svelte'
  import { click } from '@/modules/lib/click.js'
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import SettingCard from '@/routes/settings/components/SettingCard.svelte'
  import ExtensionQuestions from '@/routes/settings/components/ExtensionQuestions.svelte'
  import ExtensionCodeNote from '@/routes/settings/components/ExtensionCodeNote.svelte'
  import ConfirmButton from '@/components/inputs/ConfirmButton.svelte'
  import Spinner from '@/components/Spinner.svelte'
  import SelectMenu from '@/components/SelectMenu.svelte'
  import { canEnableSource } from '@/modules/extensions/sourceConflict.js'
  import { toast } from 'svelte-sonner'

  const CLICK_ACTION_OPTIONS = [
    { value: 'download', label: 'Download' },
    { value: 'play', label: 'Play now' }
  ]
  const AUDIO_LANGUAGE_OPTIONS = [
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
  import { stringToHex, capitalize, debounce } from '@/modules/util.js'
  import { getKey, normalizeUrl, VALID_SCHEMES, extensionManager } from '@/modules/extensions/manager.js'
  import { cache, caches } from '@/modules/cache.js'
  import { status } from '@/modules/networking.js'
  import { smoothSlide as slide } from '@/modules/motion.js'
  import { marked } from 'marked'
  import DOMPurify from 'dompurify'
  import { TriangleAlert, CircleAlert, Github, Folder, FileQuestion, Trash2, CircleX, ChevronDown, ChevronUp, SquarePlus, Adult, Settings, RefreshCw, Copy, Check, Zap, SlidersHorizontal } from 'lucide-svelte'
  import { getExtensionSetupSpec } from '@/modules/extensions/extensionSetup.js'
  import { ANIME_INDEX_EXTENSION_REPO, hasExtensionFromSource } from '@/modules/extensions/defaultSources.js'
  import { openExtensionPrompt } from '@/modules/extensions/extensionPrompt.js'
  import { shiruSourceEnabled } from '@/modules/extensions/shiruSource.js'
  import { isAuthorized } from '@/modules/settings.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { localIndexStatus, localIndexProgress, openExtensionSetup, stopLocalIndexAndUnwire } from '@/modules/extensions/localIndex.js'
  export let settings
  export let simple = false

  const activeWorkers = extensionManager.activeWorkers
  const inactiveWorkers = extensionManager.inactiveWorkers
  let checkingUpdates = false
  async function checkForExtensionUpdates() {
    if (checkingUpdates) return
    checkingUpdates = true
    try {
      await extensionManager.checkForUpdates({ manual: true })
      updateAvailable()
    } finally {
      checkingUpdates = false
    }
  }
  const updateExtensionSettings = debounce((key) => extensionManager.updateExtensionSettings(key), 500)
  const npmIcon = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABwAAAAcBAMAAACAI8KnAAAALVBMVEXLAADKAADMERHVSkrURkb////eeXnghITfgIDstrbFAADJAADhiorPJCTVSUliGH6+AAAAUklEQVR4AWMgETAKQoEAmKvsAgVGYEnTUCgIFmBgYmAQgOtiAHERACdXSNkBmevi/AGZyxrwAU3v4OJ+gLACGP7DA8dZgOGeixEi6ECUAIlhDgBoOA7wXH0RDQAAAABJRU5ErkJggg=='

  $: mainTab = true
  $: viewSources = false
  $: viewSettings = {}
  $: pendingSource = false
  $: failedSource = null
  $: availableSources = (settings.extensionsNew && cache.getEntry(caches.EXTENSIONS, 'repositorySources')) || {}
  $: availableExtensions = (settings.extensionsNew && cache.getEntry(caches.EXTENSIONS, 'extensionSources')) || {}

  let sourceUrl = ''
  async function addSource(source) {
    if (!source?.length && !sourceUrl?.length || pendingSource) return
    const candidate = String(source || sourceUrl).trim()
    if (!source && /^(?:[A-Za-z]:[\\/]|\/|extension:\/\/)/i.test(candidate) && typeof window !== 'undefined' && typeof window.common?.pickExtensionFolder === 'function') {
      failedSource = 'Use the "Local Folder" button to choose a local extension folder.'
      return
    }
    pendingSource = true
    try {
      failedSource = await extensionManager.addSource(source || sourceUrl)
      sourceUrl = ''
      updateAvailable()
    } finally {
      pendingSource = false
    }
  }

  async function pickLocalExtensionFolder() {
    if (pendingSource || typeof window === 'undefined' || typeof window.common?.pickExtensionFolder !== 'function') return
    const res = await window.common.pickExtensionFolder('Choose an extension folder')
    if (res?.cancelled || !res?.path) return
    await addSource(res.path)
  }

  async function removeSource(sourceUrl, extensionSource = false) {
    if (pendingSource) return
    pendingSource = true
    try {
      if (!extensionSource) await extensionManager.removeSource(sourceUrl)
      else {
        const repositorySources = { ...(availableSources) }
        delete repositorySources[sourceUrl]
        cache.setEntry(caches.EXTENSIONS, 'repositorySources', repositorySources)
      }
      updateAvailable()
    } finally {
      pendingSource = false
    }
  }

  function updateAvailable() {
    availableSources = (settings.extensionsNew && cache.getEntry(caches.EXTENSIONS, 'repositorySources')) || {}
    availableExtensions = (settings.extensionsNew && cache.getEntry(caches.EXTENSIONS, 'extensionSources')) || {}
  }

  function parseSafeMarkdown(text) {
    if (!text) return text
    marked.setOptions({
      pedantic: false,
      breaks: true,
      gfm: true
    })
    return DOMPurify.sanitize(marked.parseInline(text), {
      ALLOWED_TAGS: [ 'strong', 'b', 'em', 'i', 'code', 's', 'del', 'u', 'ins', 'mark', 'sub', 'sup', 'small', 'br', 'kbd', 'abbr', 'cite', 'q', 'var', 'samp' ],
      ALLOWED_ATTR: []
    })
  }

  async function validateExtension(key) {
    if (pendingSource) return
    pendingSource = true
    try {
      await extensionManager.validateExtension(key)
    } finally {
      pendingSource = false
    }
  }

  function getSettingValue(key, settingKey, defaultValue) {
    return settings.extensionsNew[key]?.settings?.[settingKey] ?? defaultValue ?? ''
  }

  function setSettingValue(key, setKey, value) {
    if (!settings.extensionsNew[key]) return
    if (!settings.extensionsNew[key].settings) settings.extensionsNew[key].settings = {}
    settings.extensionsNew[key].settings[setKey] = value
    updateExtensionSettings(key)
  }

  function toggleSettings(key) {
    const visible = viewSettings[key]
    viewSettings = {}
    if (!visible) viewSettings[key] = true
  }

  let copiedSource = ''
  let copiedTimer = null
  function sourceCopyValue(source) {
    if (!source) return ''
    if (source.startsWith('extension://')) {
      const rest = source.slice('extension://'.length)
      return /^[A-Za-z]:/.test(rest) ? rest : `/${rest}`
    }
    return source
  }
  function copySourcePath(source) {
    const value = sourceCopyValue(source)
    if (!value) return
    copyToClipboard(value, 'source address')
    copiedSource = source
    clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => { copiedSource = '' }, 1500)
  }
  onDestroy(() => clearTimeout(copiedTimer))
</script>

<h4 class='mb-10 font-weight-bold'>Choosing and playing</h4>
<SettingCard title='Play the best one without asking' description='Starts the best download 5 seconds after the list opens, unless you choose another one or switch Autoplay off there.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='rss-autoplay' bind:checked={settings.rssAutoplay} />
    <label for='rss-autoplay'>{settings.rssAutoplay ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
{#if !simple}
<SettingCard title='Auto-select files' description='Play a file you already have without asking, when it matches the episode.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='rss-autofile' bind:checked={settings.rssAutofile} />
    <label for='rss-autofile'>{settings.rssAutofile ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
<SettingCard title='Live peer counts' description='Check how many peers are sharing each source when the list opens. Slower, but the numbers are current.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='rss-autoscrape' bind:checked={settings.torrentAutoScrape} />
    <label for='rss-autoscrape'>{settings.torrentAutoScrape ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
{/if}
<!-- An Android TV only plays (owner rule R528, review of 4 Dec): there is no choice to make. -->
{#if !SUPPORTS.isTV}
  <SettingCard title='What a click does' description="What happens when you click an entry in an episode's list: download it, or play it right away.">
    <SelectMenu variant='control' class='bg-dark mw-220 w-220' label='What a click does' options={CLICK_ACTION_OPTIONS} bind:value={settings.torrentClickAction} />
  </SettingCard>
{/if}
<SettingCard title='Preferred audio' description='Audio language preferred in results and picked when a video loads.'>
  <SelectMenu variant='control' class='bg-dark mw-220 w-220' label='Preferred audio' options={AUDIO_LANGUAGE_OPTIONS} bind:value={settings.audioLanguage} />
</SettingCard>
{#if !simple}
<SettingCard title='Preferred source tags' description='Releases tagged with these streaming services (for example Crunchyroll) are preferred when Shiru chooses the best match.'>
  <div class='d-flex flex-column' style='gap: 0.5rem;'>
    {#each settings.torrentProvider as _, i}
      <div class='input-group flex-nowrap mw-full'>
        <input id='torrent-provider-{i}' type='text' class='form-control mw-0 bg-dark text-truncate' placeholder={'Crunchyroll'} autocomplete='off' bind:value={settings.torrentProvider[i]} />
        <div class='input-group-append'>
          <button type='button' aria-label='Remove service' use:click={() => { settings.torrentProvider.splice(i, 1); settings.torrentProvider = settings.torrentProvider }} class='btn btn-danger px-10 d-flex align-items-center text-nowrap'><Trash2 size='1.8rem' /><span class='ml-5'>Remove</span></button>
        </div>
      </div>
    {/each}
    <button type='button' use:click={() => { settings.torrentProvider[settings.torrentProvider.length] = '' }} class='btn btn-primary d-flex align-items-center justify-content-center'><span>Add Service</span></button>
  </div>
</SettingCard>
{/if}

<h4 class='mb-10 font-weight-bold'>Extensions</h4>
<div class='d-flex flex-wrap align-items-stretch gap-10 mb-20'>
  <div class='ext-tabs d-flex bg-dark-light p-4'>
    <button type='button' class='ext-tab btn shadow-none border-0 overflow-hidden text-truncate font-scale-16 d-flex align-items-center justify-content-center' class:active={mainTab} use:click={()=> { mainTab = true }}>Installed</button>
    <button type='button' class='ext-tab btn shadow-none border-0 overflow-hidden text-truncate font-scale-16 d-flex align-items-center justify-content-center' class:active={!mainTab} use:click={()=> { mainTab = false; viewSettings = {} }}>Sources</button>
  </div>
  {#if Object.keys(availableExtensions || {}).length}
    <button type='button' class='ext-updates-btn btn bg-dark-light shadow-none border-0 d-inline-flex align-items-center justify-content-center font-scale-16' disabled={checkingUpdates || $status === 'offline'} use:click={checkForExtensionUpdates}>
      <RefreshCw size='1.6rem' class={checkingUpdates ? 'ext-spin' : ''} />
      <span>{checkingUpdates ? 'Checking…' : 'Check for updates'}</span>
    </button>
  {/if}
</div>
{#if mainTab}
  <div class='wm-1200 w-full'>
    <div class='w-full d-flex flex-column mb-10'>
      <ExtensionQuestions />
      {#if Object.values(availableExtensions)?.length}
        {#each Object.values(availableExtensions).sort((a, b) => (settings.extensionsNew[getKey(b)]?.enabled ? 1 : 0) - (settings.extensionsNew[getKey(a)]?.enabled ? 1 : 0)) as extension (getKey(extension))}
          {#if !extension?.nsfw || (settings.adult !== 'none')}
            {@const key = getKey(extension)}
            {@const enabled = settings.extensionsNew[key]?.enabled}
            {@const isActive = $activeWorkers[key]}
            {@const isInactive = $status !== 'offline' && $inactiveWorkers[key]}
            {@const extensionName = `${(extension?.name || extension?.id).slice(0, 25)}${extension?.name?.length > 25 ? '...' : ''}`}
            <div class='card m-0 p-15 mb-10 bg-dark-light border position-relative' style='border-color: {stringToHex(extension?.locale || [extension?.update].flat()[0])} !important' class:extension-disabled={!settings.extensionsNew[key]?.enabled} class:extension-error={enabled && isInactive}>
              {#if enabled && isInactive}
                <button class='btn position-absolute d-flex align-items-center justify-content-center border-0 p-0 z-10 bg-transparent icon-container' disabled={pendingSource} class:cursor-wait={pendingSource} title='Failed to load. Click to retry.' use:click={() => validateExtension(key)}>
                  <div class='d-flex align-items-center justify-content-center error-indicator' style='color: var(--danger-ink)'><TriangleAlert size='3.6rem' fill='var(--dark-color-light)'/></div>
                </button>
              {:else if enabled && !isActive}
                <div class='position-absolute d-flex align-items-center justify-content-center border-0 p-0 z-10 rounded-circle bg-transparent icon-container' class:cursor-wait={pendingSource}>
                  <div class='d-flex align-items-center justify-content-center loadingIcon'><Spinner size='30px' /></div>
                </div>
              {/if}
              <div class='d-flex'>
                {#if typeof extension?.icon === 'string' && extension.icon}
                  <img class='w-43 h-43' src={(!extension.icon.startsWith('http') && !extension.icon.startsWith('data:image') ? 'data:image/png;base64,' : '') + extension.icon} alt={extensionName} title={extension?.name?.length > 25 ? extension.name : undefined}>
                {:else}
                  <FileQuestion size='4.3rem' />
                {/if}
                <div class='ml-10 mb-5 mb-md-0 w-full mw-0'>
                  <div class='d-flex align-items-center'>
                    <div class='font-size-18 font-weight-bold d-flex align-items-center text-break-word mw-0 flex-1' title={extension?.name?.length > 25 ? extension.name : undefined}>
                      {extensionName}
                    </div>
                    <div class='d-flex ml-auto pl-10 align-items-center gap-10 ext-card-actions'>
                      {#if getExtensionSetupSpec(extension)}
                        <button type='button' class='btn ext-icon-btn d-flex align-items-center justify-content-center bg-transparent shadow-none border-0 p-0 h-20' title='Run setup' aria-label='Run setup' use:click={() => openExtensionSetup(key, extension, { manual: true })}><SlidersHorizontal size='1.9rem'/></button>
                      {/if}
                      {#if extension?.settings?.length}
                        <button type='button' class='btn ext-icon-btn d-flex align-items-center justify-content-center bg-transparent shadow-none border-0 p-0 h-20' class:text-white={viewSettings[key]} title='Settings' aria-label='Extension settings' use:click={() => toggleSettings(key)}><Settings size='2rem'/></button>
                      {/if}
                      {#if extension?.deprecated}
                        <div class='d-flex align-items-center' title='No longer maintained' style='color: var(--warning-color)'><CircleAlert size='2rem'/></div>
                      {/if}
                      {#if settings.extensionsNew[key]}
                        <div class='custom-switch fit-content'>
                          <input type='checkbox' id={`extension-${key}`} checked={Boolean(settings.extensionsNew[key].enabled)}
                            on:change={(event) => {
                              viewSettings = {}
                              if (event.target.checked) {
                                const check = canEnableSource(key, settings)
                                if (!check.ok) {
                                  settings.extensionsNew[key].enabled = false
                                  event.target.checked = false
                                  toast.warning('Source conflict', { description: check.message || 'Disable the custom release index source before enabling another extension.' })
                                  return
                                }
                                settings.extensionsNew[key].enabled = true
                                settings = settings
                                extensionManager.enableExtension(key)
                              } else {
                                settings.extensionsNew[key].enabled = false
                                settings = settings
                                extensionManager.disableExtension(key)
                              }
                            }}
                          />
                          <label for={`extension-${key}`}><br/></label>
                        </div>
                      {/if}
                    </div>
                  </div>
                  <ExtensionCodeNote {key} />
                  {#if typeof extension?.description === 'string' && extension.description}
                    <div class='text-muted pre-wrap text-break-word'>
                      {@html parseSafeMarkdown(extension.description.slice(0, 500) + (extension.description.length > 500 ? '...' : ''))}
                    </div>
                  {/if}
                </div>
              </div>
              <div class='d-flex flex-wrap align-items-end'>
                <span class='badge border-0 bg-light pl-10 pr-10 mr-10 mt-10 font-scale-16'>{extension?.version}</span>
                {#if extension?.type}<span class='badge border-0 bg-light pl-10 pr-10 mr-10 mt-10 font-scale-16'>{capitalize(extension?.type)}</span>{/if}
                {#if extension?.speed}<span class='badge border-0 bg-light pl-10 pr-10 mr-10 mt-10 font-scale-16' title='Speed'>{capitalize(extension?.speed)}</span>{/if}
                {#if extension?.accuracy}<span class='badge border-0 bg-light pl-10 pr-10 mr-10 mt-10 font-scale-16'>{capitalize(extension?.accuracy)} Accuracy</span>{/if}
                {#if extension?.nsfw} <div class='d-flex align-items-center' title='Its results include adult content'><Adult class='mt-10' size='2.2rem' /></div>{/if}
              </div>
              {#if getExtensionSetupSpec(extension)?.localIndex && $localIndexStatus?.supported && enabled}
                {@const li = $localIndexStatus}
                {@const liForExt = !li.config?.extensionKey || li.config.extensionKey === key}
                {#if liForExt}
                  <div class='local-index-bar mt-10'>
                    <div class='local-index-main'>
                      <Zap size='1.45rem' class={li.running ? 'local-index-icon-on' : 'text-muted'} />
                      <span class='local-index-text'>
                        {#if li.seedImporting}
                          {$localIndexProgress?.message || 'Downloading local index…'}
                        {:else if li.running && li.seedReady}
                          Local index running · {Number(li.seedEpisodes || 0).toLocaleString()} episodes
                        {:else if li.running}
                          Local server running at {li.localUrl}
                        {:else if li.portInUse}
                          Port {li.port} is already in use
                        {:else}
                          Local index off (searching live ~10s)
                        {/if}
                      </span>
                      {#if li.running && li.tailscaleAttached && li.tailscaleUrl}
                        <button type='button' class='local-index-chip' title='Copy Tailscale URL' use:click={() => copySourcePath(li.tailscaleUrl)}>
                          <span>Tailscale: {li.tailscaleUrl}</span>
                          {#if copiedSource === li.tailscaleUrl}
                            <Check size='1.25rem' />
                          {:else}
                            <Copy size='1.25rem' />
                          {/if}
                        </button>
                      {/if}
                    </div>
                    <div class='local-index-actions'>
                      <button type='button' class='local-index-btn' use:click={() => openExtensionSetup(key, extension, { manual: true })}>
                        {li.running ? 'Configure' : 'Set up local index'}
                      </button>
                      {#if li.running}
                        <button type='button' class='local-index-btn local-index-btn-muted' use:click={() => stopLocalIndexAndUnwire()}>Stop</button>
                      {/if}
                    </div>
                  </div>
                {/if}
              {/if}
              {#if extension?.settings?.length && viewSettings[key]}
                <div transition:slide={{ duration: 250, axis: 'y' }}>
                  <div class='pt-15'>
                    <div class='bt-10 pt-15 mx-5'>
                      {#each extension.settings as field, index}
                        {@const fieldKey = field.key.slice(0, 100)}
                        {@const fieldDefault = Array.isArray(field.default) ? field.default.map(value => typeof value === 'string' ? value.slice(0, 100) : value) : typeof field.default === 'string' ? field.default.slice(0, 100) : field.default}
                        <div class='d-flex flex-column flex-md-row align-items-md-center justify-content-between' class:mb-15={index < extension.settings.length - 1}>
                          <div class='mr-md-80 mb-5 mb-md-0'>
                            <label class='font-weight-semi-bold font-scale-16 mb-0' for='ext-setting-{key}-{fieldKey}'>
                              {@html parseSafeMarkdown(field.label.slice(0, 35) + (field.label.length > 35 ? '...' : ''))}
                              {#if field.required}<span class='text-danger ml-5'>*</span>{/if}
                            </label>
                            {#if typeof field.description === 'string' && field.description}
                              <div class='text-muted font-scale-14'>
                                {@html parseSafeMarkdown(field.description.slice(0, 300) + (field.description.length > 300 ? '...' : ''))}
                              </div>
                            {/if}
                          </div>
                          {#if field.type === 'text'}
                            <input
                                id='ext-setting-{key}-{fieldKey}'
                                type={field.secret ? 'password' : 'text'}
                                class='form-control bg-dark mw-0 wm-350'
                                placeholder={typeof field.placeholder === 'string' && field.placeholder ? field.placeholder.slice(0, 120) + (field.placeholder.length > 120 ? '...' : '') : ''}
                                value={getSettingValue(key, fieldKey, fieldDefault)}
                                required={field.required && !getSettingValue(key, fieldKey, fieldDefault)}
                                on:input={event => setSettingValue(key, fieldKey, event.target.value)}
                            />
                          {:else if field.type === 'toggle'}
                            <div class='custom-switch fit-content'>
                              <input
                                  type='checkbox'
                                  id='ext-setting-{key}-{fieldKey}'
                                  checked={getSettingValue(key, fieldKey, fieldDefault ?? false)}
                                  on:change={event => setSettingValue(key, fieldKey, event.target.checked)}
                              />
                              <label for='ext-setting-{key}-{fieldKey}'>{getSettingValue(key, fieldKey, fieldDefault ?? false) ? 'On' : 'Off'}</label>
                            </div>
                          {:else if field.type === 'dropdown'}
                            <SelectMenu
                                variant='control'
                                id='ext-setting-{key}-{fieldKey}'
                                class='bg-dark w-auto wm-300 align-self-start'
                                label={field.label.slice(0, 35)}
                                options={(field.options ?? []).map(option => ({ value: option.value.slice(0, 100), label: option.label.slice(0, 50) }))}
                                value={getSettingValue(key, fieldKey, fieldDefault)}
                                on:change={event => setSettingValue(key, fieldKey, event.detail)}
                            />
                          {:else if field.type === 'multiselect'}
                            {@const currentValues = (getSettingValue(key, fieldKey, fieldDefault ?? []) ?? [])}
                            <div class='d-flex flex-column align-self-start'>
                              {#each currentValues as selected, i}
                                <div class='input-group mb-10'>
                                  <SelectMenu
                                      variant='control'
                                      id='ext-setting-{key}-{fieldKey}-{i}'
                                      class='bg-dark w-auto wm-300 align-self-start'
                                      label={field.label.slice(0, 35)}
                                      options={(field.options ?? []).filter(option => { const value = option.value.slice(0, 100); return !currentValues.some((_v, _i) => _i !== i && _v === value) }).map(option => ({ value: option.value.slice(0, 100), label: option.label.slice(0, 50) }))}
                                      value={selected}
                                      on:change={event => {
                                        const current = [...currentValues]
                                        current[i] = event.detail
                                        setSettingValue(key, fieldKey, current)
                                      }}
                                  />
                                  <div class='input-group-append'>
                                    <button
                                        type='button'
                                        aria-label='Remove option'
                                        class='btn btn-danger input-group-append px-10 d-flex align-items-center text-nowrap'
                                        on:click={() => {
                                          const current = [...currentValues]
                                          current.splice(i, 1)
                                          setSettingValue(key, fieldKey, current)
                                        }}>
                                      <Trash2 size='1.8rem' /><span class='ml-5'>Remove</span>
                                    </button>
                                  </div>
                                </div>
                              {/each}
                              <button
                                  type='button'
                                  disabled={(field.options ?? []).every(option => currentValues.includes(option.value.slice(0, 100)))}
                                  class='btn btn-primary mb-10 d-flex align-items-center justify-content-center'
                                  on:click={() => {
                                    const first = (field.options ?? []).find(option => !currentValues.includes(option.value.slice(0, 100)))
                                    if (first) setSettingValue(key, fieldKey, [...currentValues, first.value.slice(0, 100)])
                                  }}>
                                <span>Add Option</span>
                              </button>
                            </div>
                          {/if}
                        </div>
                      {/each}
                    </div>
                  </div>
                </div>
              {/if}
            </div>
          {/if}
        {/each}
      {:else}
        <div class='card m-0 p-20 mb-10 bg-dark-light border-0'>
          <div class='font-size-18 font-weight-bold mb-5'>No extensions installed</div>
          <div class='text-muted font-size-14 mb-15'>
            {#if isAuthorized() && !shiruSourceEnabled(settings) && !hasExtensionFromSource(availableExtensions, ANIME_INDEX_EXTENSION_REPO)}
              Add your own media source in the Sources tab, or enable the optional anime source extension.
            {:else}
              Plug in your own media source in the Sources tab to search for episodes.
            {/if}
          </div>
          <div class='d-flex flex-wrap align-items-center gap-10'>
            {#if isAuthorized() && !shiruSourceEnabled(settings) && !hasExtensionFromSource(availableExtensions, ANIME_INDEX_EXTENSION_REPO)}
              <button type='button' class='btn btn-secondary text-dark font-weight-bold border-0' use:click={openExtensionPrompt}>Enable extension</button>
              <button type='button' class='btn border-0' use:click={() => { mainTab = false; viewSettings = {} }}>Open Sources</button>
            {:else}
              <button type='button' class='btn btn-secondary text-dark font-weight-bold border-0' use:click={() => { mainTab = false; viewSettings = {} }}>Open Sources</button>
            {/if}
          </div>
        </div>
      {/if}
    </div>
  </div>
{:else}
  <div class='alert bg-dark-light border-0 text-muted wm-1200 p-10 pl-15 mb-10 d-flex align-items-center'>
    <TriangleAlert size='1.8rem' class='flex-shrink-0' style='color: var(--warning-color)' />
    <span class='ml-10'>Only add extensions from people you trust.</span>
  </div>
  {#if failedSource}
    <div class='alert bg-error border-error-light wm-1200 p-10 pl-15 mb-5 d-flex'>
      <CircleX size='1.8rem' />
      <span class='ml-10'>{failedSource}</span>
    </div>
  {/if}
  <div class='input-group ext-source-group wm-1200 mb-20'>
    <input placeholder='Address of an extension source' type='url' class='form-control bg-dark-light mw-full rounded-2 h-43 border text-truncate long-input' disabled={pendingSource} class:cursor-wait={pendingSource} bind:value={sourceUrl} />
    {#if typeof window !== 'undefined' && typeof window.common?.pickExtensionFolder === 'function'}
      <button class='ml-10 btn btn-primary d-flex align-items-center justify-content-center rounded-2 h-43 px-15 font-scale-16 text-nowrap ext-source-btn' disabled={pendingSource} class:cursor-wait={pendingSource} type='button' title='Choose a local extension folder' use:click={pickLocalExtensionFolder}><Folder class='mr-5' size='1.8rem' /><span>Local Folder</span></button>
    {/if}
    <button class='ml-10 btn btn-primary d-flex align-items-center justify-content-center rounded-2 w-200 h-43 font-scale-16 ext-source-btn ext-add-btn' disabled={pendingSource || !sourceUrl?.length} class:cursor-wait={pendingSource} type='button' use:click={() => addSource()}><SquarePlus class='mr-10' size='1.8rem' /><span>Add Source</span></button>
  </div>
  <div class='wm-1200'>
    {#if Object.values(availableExtensions)?.length}
      {#each Object.entries(Object.values(availableExtensions).reduce((a, { update, locale }) => { if (!a[[update].flat()[0]]) a[[update].flat()[0]] = { count: 0, locale }; a[[update].flat()[0]].count += 1; return a }, {})).map(([host, { count, locale }]) => ({ host, count, locale })) as extension}
        {@const sourcePath = extension.locale || extension.host}
        <div class='d-flex align-items-center bg-dark-light border rounded-2 p-10 mb-10' style='border-color: {stringToHex(sourcePath)} !important'>
          <div class='d-flex align-items-center ml-10'>
            {#if extension.locale}
              <Folder size='2.2rem' />
            {:else if extension.host?.startsWith('gh:')}
              <Github size='2.2rem' />
            {:else if extension.host?.startsWith('npm:')}
              <img class='rounded sourceIcon' src={npmIcon} alt='NPM' title='NPM'/>
            {:else}
              <FileQuestion size='2.2rem' />
            {/if}
          </div>
          <button
            type='button'
            class='source-path-btn font-weight-semi-bold ml-5 mr-5 font-scale-18'
            title={`Copy ${sourceCopyValue(sourcePath)}`}
            use:click={() => copySourcePath(sourcePath)}
          >
            <span class='overflow-hidden text-truncate'>{sourcePath.replace(VALID_SCHEMES, '').replace(/^\/+/, '')}</span>
            <span class='source-copy-icon flex-shrink-0' class:copied={copiedSource === sourcePath} aria-hidden='true'>
              {#if copiedSource === sourcePath}
                <Check size='1.6rem' />
              {:else}
                <Copy size='1.5rem' />
              {/if}
            </span>
          </button>
          <span class='font-weight-semi-bold ml-auto text-muted text-nowrap text-truncate'>{extension.count} Extensions</span>
          <ConfirmButton click={() => removeSource(extension.host)} title='Remove Source' class='btn btn-square d-flex align-items-center justify-content-center bg-transparent shadow-none border-0 {pendingSource ? `cursor-wait` : ``} text-danger' disabled={pendingSource} primaryClass='ml-10' confirmText='' cancelText='' confirmClass='btn-square text-success w-auto' cancelClass='ml-10 text-muted w-auto' actionClass='d-inline-flex flex-row-reverse'>
            <Trash2 size='1.8rem' />
          </ConfirmButton>
        </div>
      {/each}
    {/if}
  </div>
  {#if availableSources && Object.keys(availableSources)?.length}
    {@const addedSources = Object.keys(availableSources)}
    <div class='wm-1200'>
      {#each addedSources as sourceUrl, i}
        <div class='d-flex align-items-center bg-dark-light border rounded-2 p-10 mb-10'>
          <div class='d-flex align-items-center ml-10'>
            {#if sourceUrl.startsWith('extension:')}
              <Folder size='2.2rem' />
            {:else if sourceUrl.startsWith('gh:')}
              <Github size='2.2rem' />
            {:else if sourceUrl.startsWith('npm:')}
              <img class='rounded sourceIcon' src={npmIcon} alt='NPM' title='NPM'/>
            {:else}
              <FileQuestion size='2.2rem' />
            {/if}
          </div>
          <button
            type='button'
            class='source-path-btn font-weight-semi-bold ml-5 mr-5 font-scale-18'
            title={`Copy ${sourceCopyValue(sourceUrl)}`}
            use:click={() => copySourcePath(sourceUrl)}
          >
            <span class='overflow-hidden text-truncate'>{sourceUrl.replace(VALID_SCHEMES, '').replace(/^\/+/, '')}</span>
            <span class='source-copy-icon flex-shrink-0' class:copied={copiedSource === sourceUrl} aria-hidden='true'>
              {#if copiedSource === sourceUrl}
                <Check size='1.6rem' />
              {:else}
                <Copy size='1.5rem' />
              {/if}
            </span>
          </button>
          <span class='font-weight-semi-bold ml-auto text-muted text-nowrap text-truncate'>{availableSources[sourceUrl].length} Sources</span>
          <ConfirmButton click={() => removeSource(sourceUrl, true)} title='Remove Repository' class='btn btn-square d-flex align-items-center justify-content-center bg-transparent shadow-none border-0 {pendingSource ? `cursor-wait` : ``} text-danger' disabled={pendingSource} primaryClass='ml-10' confirmText='' cancelText='' confirmClass='btn-square text-success w-auto' cancelClass='ml-10 text-muted w-auto' actionClass='d-inline-flex flex-row-reverse'>
            <Trash2 size='1.8rem' />
          </ConfirmButton>
        </div>
      {/each}
    </div>
  {/if}
  {#if availableSources && Object.keys(availableSources)?.length}
    {@const missingSources = Object.values(availableSources).flat().filter(entry => !Object.values(availableExtensions).some(existing => [entry.main].flat().map(m => normalizeUrl(m)).includes(normalizeUrl([existing.update].flat()[0])))).map(entry => [entry.main].flat()[0])}
    {#if missingSources.length}
      <div class='wm-1200'>
        <button type='button' class='btn w-full h-full p-5 rounded-2 d-flex align-items-center long-button' class:bg-dark-light={!viewSources} class:bg-dark-very-light={viewSources} class:text-white={viewSources} use:click={() => { viewSources = !viewSources }}>
          <span class='ml-10 text-truncate'>{missingSources.length} Available Source{missingSources.length > 1 ? 's' : ''}</span>
          <svelte:component this={ viewSources ? ChevronUp : ChevronDown } class='ml-auto mr-10' size='2.2rem' />
        </button>
      </div>
      {#if viewSources}
        <div class='wm-1200 mt-5'>
          {#each missingSources as source, i}
            <div class='d-flex align-items-center bg-dark-light border rounded-2 p-10 mb-10'>
              <div class='d-flex align-items-center ml-10'>
                {#if source.startsWith('extension:')}
                  <Folder size='2.2rem' />
                {:else if source.startsWith('gh:')}
                  <Github size='2.2rem' />
                {:else if source.startsWith('npm:')}
                  <img class='rounded sourceIcon' src={npmIcon} alt='NPM' title='NPM'/>
                {:else}
                  <FileQuestion size='2.2rem' />
                {/if}
              </div>
              <button
                type='button'
                class='source-path-btn font-weight-semi-bold ml-5 mr-5 font-scale-18'
                title={`Copy ${sourceCopyValue(source)}`}
                use:click={() => copySourcePath(source)}
              >
                <span class='overflow-hidden text-truncate'>{source.replace(VALID_SCHEMES, '').replace(/^\/+/, '')}</span>
                <span class='source-copy-icon flex-shrink-0' class:copied={copiedSource === source} aria-hidden='true'>
                  {#if copiedSource === source}
                    <Check size='1.6rem' />
                  {:else}
                    <Copy size='1.5rem' />
                  {/if}
                </span>
              </button>
              <button type='button' use:click={() => { addSource(source); if (missingSources.length <= 1) viewSources = !viewSources }} class='btn btn-square d-flex align-items-center justify-content-center ml-10 bg-transparent shadow-none border-0 ml-auto text-success' title='Add Source' disabled={pendingSource} class:cursor-wait={pendingSource}><SquarePlus size='1.8rem' /></button>
            </div>
          {/each}
        </div>
      {/if}
    {/if}
  {/if}
{/if}

<style>
  .w-43 {
    width: 4.3rem;
  }
  .h-43 {
    height: 4.3rem;
  }
  .ext-tabs {
    width: 31.2rem;
    max-width: 100%;
    height: 4rem;
    gap: 0.4rem;
    border-radius: var(--base-border-radius, 0.4rem);
  }
  .ext-tab {
    flex: 1 1 0;
    min-width: 0;
    height: 3.2rem;
    line-height: 1;
    border-radius: var(--base-border-radius, 0.4rem);
    background: transparent;
    color: var(--dm-muted-text-color);
    scale: 1 !important;
    transition: background-color 0.15s ease, color 0.15s ease;
  }
  .ext-tab.active {
    background: var(--gray-color-light);
    color: var(--white-color);
  }
  .ext-tab:hover {
    background: hsla(var(--white-color-hsl), 0.08);
    color: var(--white-color) !important;
  }
  .ext-tab.active:hover {
    background: var(--gray-color-light);
  }
  /* A touch screen: Installed and Sources are as tall as the app's other buttons, so a finger hits them (review of 3 Dec). */
  @media (pointer: coarse) {
    .ext-tabs {
      height: calc(var(--button-height) + .8rem);
    }
    .ext-tab {
      height: var(--button-height);
    }
  }
  :global(:root.phone:not(.tv)) .ext-tab {
    min-height: var(--phone-touch-min, 36px);
    height: 36px;
  }
  :global(:root.phone:not(.tv)) .ext-tabs {
    height: auto;
  }
  :global(:root.phone:not(.tv)) .ext-icon-btn {
    min-width: 36px;
    min-height: 36px;
    height: 36px !important;
  }
  @media (max-width: 575px) {
    .ext-source-group {
      flex-wrap: wrap;
      gap: 0.6rem;
    }
    .ext-source-group > input {
      flex: 1 0 100%;
    }
    .ext-source-btn {
      margin-left: 0 !important;
      flex: 1 1 auto;
      width: auto !important;
    }
  }
  .ext-updates-btn {
    height: 4rem;
    line-height: 1;
    padding: 0 1.6rem;
    gap: 0.75rem;
    border-radius: var(--base-border-radius, 0.4rem);
    color: var(--dm-muted-text-color);
    scale: 1 !important;
    transition: background-color 0.15s ease, color 0.15s ease;
  }
  .ext-updates-btn:not(:disabled):hover {
    background: var(--gray-color-light);
    color: var(--white-color);
  }
  .ext-updates-btn :global(.ext-spin) {
    animation: ext-spin 1s linear infinite;
  }
  @keyframes ext-spin {
    from { transform: rotate(0deg); }
    to { transform: rotate(360deg); }
  }
  .source-path-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.7rem;
    min-width: 0;
    max-width: 100%;
    padding: 0.35rem 0.7rem;
    border: 0;
    border-radius: 0.5rem;
    background: transparent;
    color: inherit;
    text-align: left;
    cursor: pointer;
    scale: 1 !important;
    transition: background-color 0.15s ease, color 0.15s ease;
  }
  :global(:root.phone:not(.tv)) .source-path-btn {
    min-height: var(--phone-touch-min, 36px);
  }
  .source-path-btn:hover {
    background-color: hsla(var(--white-color-hsl), 0.08);
    color: var(--white-color);
  }
  .source-copy-icon {
    display: inline-flex;
    align-items: center;
    color: var(--dm-muted-text-color);
    opacity: 0.45;
    transition: opacity 0.15s ease, color 0.15s ease;
  }
  .source-path-btn:hover .source-copy-icon,
  .source-path-btn:focus-visible .source-copy-icon {
    opacity: 1;
    color: var(--white-color);
  }
  .source-copy-icon.copied {
    opacity: 1;
    color: var(--completed-color);
  }
  .sourceIcon {
    width: 2.2rem;
    height: 2.2rem;
  }
  .loadingIcon {
    width: 25px;
    height: 25px;
    color: var(--white-color);
    background: var(--dark-color-light) !important;
    border-radius: 50%;
  }
  .extension-disabled {
    opacity: .4;
  }
  .extension-error {
    opacity: .7;
    background: hsla(var(--danger-fill-hsl), 0.16) !important;
  }
  .icon-container {
    top: -1.2rem;
    left: -1.2rem;
  }
  .error-indicator {
    animation: wiggle 4s ease-in-out infinite;
    transition: filter 0.2s ease;
  }
  .error-indicator:hover {
    animation: attention 0.8s ease-in-out infinite;
  }
  .error-indicator:active {
    transform: scale(0.85) rotate(0deg);
  }
  .local-index-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 0.8rem;
    padding: 0.85rem 1.1rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color);
    border: 0;
  }
  .local-index-main {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.65rem;
    font-size: 1.25rem;
    font-weight: 600;
  }
  :global(.local-index-icon-on) {
    color: var(--completed-color);
  }
  .local-index-text {
    color: var(--dm-base-text-color);
  }
  .local-index-chip {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    padding: 0.25rem 0.7rem;
    border-radius: var(--base-border-radius, 0.4rem);
    border: 0;
    background: hsla(var(--completed-hsl), 0.14);
    color: var(--completed-color);
    font-size: 1.18rem;
    font-weight: 700;
    cursor: pointer;
    scale: 1 !important;
  }
  .local-index-chip:hover {
    background: hsla(var(--completed-hsl), 0.24);
  }
  .local-index-actions {
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }
  .local-index-btn {
    padding: 0.45rem 0.95rem;
    border-radius: var(--base-border-radius, 0.4rem);
    border: 0;
    background: hsla(var(--white-color-hsl), 0.08);
    color: hsl(var(--white-color-hsl));
    font-size: 1.2rem;
    font-weight: 700;
    cursor: pointer;
    scale: 1 !important;
  }
  .local-index-btn:hover {
    background: hsla(var(--white-color-hsl), 0.16);
  }
  .local-index-btn-muted {
    background: transparent;
    color: var(--dm-muted-text-color);
  }
  .local-index-btn-muted:hover {
    background: hsla(var(--white-color-hsl), 0.08);
    color: hsl(var(--white-color-hsl));
  }
  @keyframes wiggle {
    0% { transform: rotate(0deg); }
    2% { transform: rotate(-15deg); }
    4% { transform: rotate(15deg); }
    6% { transform: rotate(-12deg); }
    8% { transform: rotate(12deg); }
    10% { transform: rotate(-8deg); }
    12% { transform: rotate(8deg); }
    14% { transform: rotate(0deg); }
    100% { transform: rotate(0deg); }
  }
  @keyframes attention {
    0%, 100% { transform: rotate(-18deg) scale(1.1); }
    25% { transform: rotate(18deg) scale(1.15); }
    50% { transform: rotate(-18deg) scale(1.1); }
    75% { transform: rotate(18deg) scale(1.15); }
  }
</style>