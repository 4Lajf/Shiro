<script>
  import { usableIndexUrl } from '@/modules/homeNames.js'
  import { onDestroy } from 'svelte'
  import { click } from '@/modules/lib/click.js'
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import { hoverTip } from '@/modules/lib/hoverTip.js'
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
  import { capitalize, debounce } from '@/modules/util.js'
  import { getKey, normalizeUrl, VALID_SCHEMES, extensionManager } from '@/modules/extensions/manager.js'
  import { cache, caches } from '@/modules/cache.js'
  import { status } from '@/modules/networking.js'
  import { smoothSlide as slide } from '@/modules/motion.js'
  import { marked } from 'marked'
  import DOMPurify from 'dompurify'
  import { TriangleAlert, CircleAlert, Github, Folder, FileQuestion, Trash2, CircleX, ChevronDown, ChevronUp, SquarePlus, Adult, Settings, RefreshCw, Copy, Check, QrCode } from 'lucide-svelte'
  import { openTvDropModal } from '@/modules/remoteServer/tvCast.js'
  import { getExtensionSetupSpec, extensionSettingValue, getExtensionIndexSettingKey, isOwnLocalIndexUrl, isExplicitExternalIndexUrl, isManagedRemoteIndexUrl } from '@/modules/extensions/extensionSetup.js'
  import { remoteServerLabel, remoteHostIndexUrl } from '@/modules/remoteServer/client.js'
  import { ANIME_INDEX_EXTENSION_REPO, hasExtensionFromSource } from '@/modules/extensions/defaultSources.js'
  import { openExtensionPrompt } from '@/modules/extensions/extensionPrompt.js'
  import { shiroSourceEnabled } from '@/modules/extensions/shiroSource.js'
  import { isAuthorized } from '@/modules/settings.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { addressHost, hasKeyInAddress, shownApart, shownHost } from '@/modules/urlSecrets.js'
  import { privateField } from '@/modules/privateField.js'
  import { localIndexStatus, localIndexProgress, openExtensionSetup, retryLocalIndexDownload, usesPairedIndex } from '@/modules/extensions/localIndex.js'
  import { updatingExtensionCount } from '@/modules/extensions/extensionQuestions.js'
  import { cutText } from '@/modules/lib/cutText.js'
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
  $: availableSources = (settings.extensionsNew && ($activeWorkers || $inactiveWorkers || $updatingExtensionCount >= 0) && cache.getEntry(caches.EXTENSIONS, 'repositorySources')) || {}
  $: availableExtensions = (settings.extensionsNew && ($activeWorkers || $inactiveWorkers || $updatingExtensionCount >= 0) && cache.getEntry(caches.EXTENSIONS, 'extensionSources')) || {}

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
      if (!failedSource) sourceUrl = ''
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

  function getSettingValue(key, field, defaultValue) {
    return extensionSettingValue(field, settings.extensionsNew[key]?.settings?.[field.key.slice(0, 100)], defaultValue ?? '')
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
  $: installedSources = Object.values(availableExtensions || {}).map(({ update, locale }) => locale || [update].flat()[0]).filter(Boolean)

  function sourceCopyValue(source) {
    if (!source) return ''
    if (source.startsWith('extension://')) {
      const rest = source.slice('extension://'.length)
      return /^[A-Za-z]:/.test(rest) ? rest : `/${rest}`
    }
    return source
  }
  async function copySourcePath(source) {
    const value = sourceCopyValue(source)
    if (!value) return
    if (!await copyToClipboard(value, 'source address')) return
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
<SettingCard title='Live peer counts' description='When a list opens, count the peers where the number is missing, and again for the first entries of a list older than a day. Click a number to count it again.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='rss-autoscrape' bind:checked={settings.torrentAutoScrape} />
    <label for='rss-autoscrape'>{settings.torrentAutoScrape ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
{/if}
<!-- Android (Phone & TV) and LG webOS always play on tap; desktop chooses between download and play right away. -->
{#if !SUPPORTS.isAndroid && !SUPPORTS.isWebOS}
  <SettingCard title='What a click does' description="What happens when you click an entry in an episode's list: download it, or play it right away.">
    <SelectMenu variant='control' class='bg-dark mw-220 w-220' label='What a click does' options={CLICK_ACTION_OPTIONS} bind:value={settings.torrentClickAction} />
  </SettingCard>
{/if}
<SettingCard title='Preferred audio' description='Audio language preferred in results and picked when a video loads.'>
  <SelectMenu variant='control' class='bg-dark mw-220 w-220' label='Preferred audio' options={AUDIO_LANGUAGE_OPTIONS} bind:value={settings.audioLanguage} />
</SettingCard>
{#if !simple}
<SettingCard title='Preferred source tags' description='Releases tagged with these streaming services (for example Crunchyroll) are preferred when Shiro chooses the best match.'>
  <div class='d-flex flex-column' style='gap: 0.5rem;'>
    {#each settings.torrentProvider as _, i}
      <div class='input-group flex-nowrap mw-full'>
        <input id='torrent-provider-{i}' type='text' class='form-control mw-0 bg-dark text-truncate' placeholder={'Crunchyroll'} autocomplete='off' bind:value={settings.torrentProvider[i]} />
        <div class='input-group-append'>
          <button type='button' aria-label='Remove service' use:click={() => { settings.torrentProvider.splice(i, 1); settings.torrentProvider = settings.torrentProvider }} class='ui-btn ui-btn-danger text-nowrap'><Trash2 size='1.8rem' /><span>Remove</span></button>
        </div>
      </div>
    {/each}
    <button type='button' use:click={() => { settings.torrentProvider[settings.torrentProvider.length] = '' }} class='ui-btn ui-btn-primary'><span>Add Service</span></button>
  </div>
</SettingCard>
{/if}

<h4 class='mb-10 font-weight-bold'>Extensions</h4>
<div class='ext-toolbar d-flex flex-wrap align-items-stretch gap-10 mb-20 wm-1200 w-full'>
  <div class='ui-seg ext-tabs'>
    <button type='button' class='ui-seg-btn ext-tab overflow-hidden text-truncate' class:active={mainTab} aria-pressed={mainTab} use:click={()=> { mainTab = true }}>Installed</button>
    <button type='button' class='ui-seg-btn ext-tab overflow-hidden text-truncate' class:active={!mainTab} aria-pressed={!mainTab} use:click={()=> { mainTab = false; viewSettings = {} }}>Sources</button>
  </div>
  {#if Object.keys(availableExtensions || {}).length}
    {@const updatingExts = $updatingExtensionCount > 0}
    <button type='button' class='ui-btn ui-btn-quiet ext-updates-btn' style='--ui-btn-font-size: 1.4rem;' disabled={checkingUpdates || updatingExts || $status === 'offline'} use:click={checkForExtensionUpdates}>
      <RefreshCw size='1.6rem' class={checkingUpdates || updatingExts ? 'ext-spin' : ''} />
      <span>{updatingExts ? 'Updating…' : checkingUpdates ? 'Checking…' : 'Check for updates'}</span>
    </button>
  {/if}
  {#if SUPPORTS.isTV}
    <button type='button' class='ui-btn ui-btn-quiet ext-updates-btn' style='--ui-btn-font-size: 1.4rem;' on:click={() => openTvDropModal({ mode: 'all' })}>
      <QrCode size='1.6rem' />
      <span>Send from Phone / PC</span>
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
            <div class='card m-0 p-15 mb-10 bg-dark-light border-0 position-relative' class:extension-disabled={!settings.extensionsNew[key]?.enabled} class:extension-error={enabled && isInactive}>
              <div class='d-flex'>
                {#if typeof extension?.icon === 'string' && extension.icon}
                  <img class='w-43 h-43' src={(!extension.icon.startsWith('http') && !extension.icon.startsWith('data:image') ? 'data:image/png;base64,' : '') + extension.icon} alt={extension?.name || extensionName}>
                {:else}
                  <FileQuestion size='4.3rem' />
                {/if}
                <div class='ml-10 mb-5 mb-md-0 w-full mw-0'>
                  <div class='d-flex align-items-center'>
                    <div class='font-size-18 font-weight-bold d-flex align-items-center text-break-word mw-0 flex-1' use:hoverTip={extension?.name?.length > 25 ? extension.name : ''}>
                      {extensionName}
                    </div>
                    <div class='d-flex ml-auto pl-10 align-items-center ext-card-actions'>
                      {#if enabled && isInactive}
                        <button type='button' class='ui-btn ui-btn-danger-quiet ui-btn-icon ext-icon-btn' disabled={pendingSource} class:cursor-wait={pendingSource} use:hoverTip={'Failed to load. Click to retry.'} aria-label='Failed to load. Click to retry.' use:click={() => validateExtension(key)}>
                          <TriangleAlert size='1.9rem' />
                        </button>
                      {:else if enabled && !isActive}
                        <span class='ext-loading-slot d-inline-flex align-items-center justify-content-center' class:cursor-wait={pendingSource} role='status' aria-label='Loading extension'>
                          <Spinner size='1.8rem' />
                        </span>
                      {/if}
                      {#if getExtensionSetupSpec(extension) || extension?.settings?.length}
                        {@const hasSetupModal = Boolean(getExtensionSetupSpec(extension))}
                        <button
                          type='button'
                          class='ui-btn ui-btn-ghost ui-btn-icon ext-icon-btn'
                          aria-expanded={!hasSetupModal ? Boolean(viewSettings[key]) : undefined}
                          use:hoverTip={'Extension settings'}
                          aria-label='Extension settings'
                          use:click={() => hasSetupModal ? openExtensionSetup(key, extension, { manual: true }) : toggleSettings(key)}
                        ><Settings size='2rem'/></button>
                      {/if}
                      {#if extension?.deprecated}
                        <span class='ui-chip ui-chip-tinted ext-status-chip' style='--chip-hue: var(--warning-color);'><CircleAlert size='1.35rem' /><span>Deprecated</span></span>
                      {/if}
                      {#if settings.extensionsNew[key]}
                        <div class='custom-switch fit-content ext-card-switch'>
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
                          <label for={`extension-${key}`} class='blank ext-switch-label' aria-label={`Enable ${extensionName}`}></label>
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
              <div class='d-flex flex-wrap align-items-center ext-meta-badges mt-10'>
                <span class='ui-chip ext-meta-badge'>{extension?.version}</span>
                {#if extension?.type}<span class='ui-chip ext-meta-badge'>{capitalize(extension?.type)}</span>{/if}
                {#if extension?.speed}<span class='ui-chip ext-meta-badge'>{capitalize(extension?.speed)} Speed</span>{/if}
                {#if extension?.accuracy}<span class='ui-chip ext-meta-badge'>{capitalize(extension?.accuracy)} Accuracy</span>{/if}
                {#if extension?.nsfw}<span class='ui-chip ui-chip-tinted ext-status-chip' style='--chip-hue: var(--danger-fill);'><Adult size='1.4rem' /><span>Adult</span></span>{/if}
              </div>
              {#if getExtensionSetupSpec(extension)?.localIndex && $localIndexStatus?.supported && enabled}
                {@const li = $localIndexStatus}
                {@const liSpec = getExtensionSetupSpec(extension).localIndex}
                {@const liForExt = !li.config?.extensionKey || li.config.extensionKey === key || !settings.extensionsNew[li.config.extensionKey]}
                {@const configuredIdxUrl = String(settings.extensionsNew?.[key]?.settings?.[liSpec.indexSetting] || '').trim()}
                {@const usingPairedPc = usesPairedIndex(settings, li)}
                {@const isStandingIn = !li.running && li.portInUse && Boolean(usableIndexUrl(li.config?.remoteIndexUrl)) && usableIndexUrl(configuredIdxUrl) === usableIndexUrl(li.config?.remoteIndexUrl)}
                {@const usingCustomServer = !isStandingIn && Boolean(configuredIdxUrl && (isExplicitExternalIndexUrl(configuredIdxUrl, li.config?.remoteIndexUrl) || (!isOwnLocalIndexUrl(configuredIdxUrl, li.port || li.config?.port || liSpec.defaultPort || 8787) && !isManagedRemoteIndexUrl(configuredIdxUrl))))}
                {@const liRefused = li.running && !li.seedImporting && li.upstream?.status === 'refused' && !usingCustomServer && (!usingPairedPc || isOwnLocalIndexUrl(configuredIdxUrl, li.port || li.config?.port || liSpec.defaultPort || 8787))}
                {@const liBehind = li.running && !li.seedImporting && !liRefused && li.upstream?.isBehind === true && !usingCustomServer && !usingPairedPc}
                {#if liForExt || usingPairedPc}
                  {@const liPct = Math.max(0, Math.min(100, Math.round(Number($localIndexProgress?.percent) || 0)))}
                  {@const liHasErr = liRefused || liBehind || (!usingCustomServer && !usingPairedPc && (li.portInUse || Boolean(!li.seedReady && !li.seedImporting && li.lastError)))}
                  <div class='local-index-bar'>
                    <div class='local-index-main'>
                      {#if liHasErr}
                        <TriangleAlert size='1.5rem' class='local-index-err-icon flex-shrink-0' aria-hidden='true' />
                      {/if}
                      <span class='local-index-text'>
                        {#if usingCustomServer}
                          <span class='local-index-primary'>Search index</span> · external{addressHost(configuredIdxUrl) ? ` (${shownHost(addressHost(configuredIdxUrl))})` : ''}
                        {:else if liRefused}
                          <span class='local-index-primary'>Search index</span> · {li.upstream.host} does not accept this address
                        {:else if liBehind}
                          <span class='local-index-primary'>Search index</span> · no new episodes from {li.upstream.host}
                        {:else if usingPairedPc}
                          <span class='local-index-primary'>Search index</span> · {$remoteHostIndexUrl ? ($remoteServerLabel || 'Shiro PC') : `${$remoteServerLabel || 'Shiro PC'} offline`}
                        {:else if li.seedImporting}
                          <span class='local-index-primary'>{$localIndexProgress?.message || 'Downloading search index'}</span>{#if liPct > 0} · {liPct}%{/if}
                        {:else if li.running && li.seedReady}
                          <span class='local-index-primary'>Search index</span> · {Number(li.seedEpisodes || 0).toLocaleString()} episodes
                        {:else if li.running}
                          <span class='local-index-primary'>Search index</span> · ready
                        {:else if li.portInUse}
                          Port {li.port} is already in use
                        {:else if li.lastError}
                          Search index unavailable
                        {:else}
                          Starting search index…
                        {/if}
                      </span>
                      {#if !usingCustomServer && !usingPairedPc && li.running && li.tailscaleAttached && li.tailscaleUrl}
                        <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm local-index-btn' use:hoverTip={'Copy Tailscale address'} aria-label='Copy Tailscale address' use:click={() => copySourcePath(li.tailscaleUrl)}>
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
                      {#if liHasErr && !liRefused && !liBehind && !li.seedImporting}
                        <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm local-index-btn' use:click={() => retryLocalIndexDownload()}>
                          <span>Retry</span>
                        </button>
                      {/if}
                      <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm local-index-btn' use:click={() => openExtensionSetup(key, extension, { manual: true })}>
                        <span>Configure</span>
                      </button>
                    </div>
                    {#if !usingCustomServer && !usingPairedPc && li.seedImporting}
                      <div class='local-index-progress' aria-hidden='true'>
                        <div class='local-index-progress-fill' style='width: {Math.max(4, liPct)}%'></div>
                      </div>
                    {/if}
                  </div>
                {/if}
              {:else if getExtensionIndexSettingKey(extension) && !$localIndexStatus?.supported && enabled}
                {@const idxSettingKey = getExtensionIndexSettingKey(extension)}
                {@const configuredIdxUrl = String(settings.extensionsNew?.[key]?.settings?.[idxSettingKey] || '').trim()}
                {#if isManagedRemoteIndexUrl(configuredIdxUrl) || (configuredIdxUrl && configuredIdxUrl === $remoteHostIndexUrl)}
                  <div class='local-index-bar'>
                    <div class='local-index-main'>
                      <span class='local-index-text'><span class='local-index-primary'>Search index</span> · {$remoteServerLabel || 'Shiro PC'}</span>
                    </div>
                  </div>
                {/if}
              {/if}
              {#if !getExtensionSetupSpec(extension) && extension?.settings?.length && viewSettings[key]}
                {@const visibleInlineFields = (SUPPORTS.isAndroid || SUPPORTS.isWebOS) ? extension.settings.filter((f) => f && !/usenet|nzb/i.test(String(f.key || ''))) : extension.settings}
                {#if visibleInlineFields.length}
                <div transition:slide={{ duration: 250, axis: 'y' }}>
                  <div class='pt-15'>
                    <div class='bt-10 pt-15 mx-5'>
                      {#each visibleInlineFields as field, index}
                        {@const fieldKey = field.key.slice(0, 100)}
                        {@const fieldDefault = Array.isArray(field.default) ? field.default.map(value => typeof value === 'string' ? value.slice(0, 100) : value) : typeof field.default === 'string' ? field.default.slice(0, 100) : field.default}
                        <div class='d-flex flex-column flex-md-row align-items-md-center justify-content-between' class:mb-15={index < visibleInlineFields.length - 1}>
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
                                use:privateField={!!field.secret || hasKeyInAddress(fieldKey, getSettingValue(key, field, fieldDefault))}
                                class='form-control bg-dark mw-0 wm-350'
                                placeholder={typeof field.placeholder === 'string' && field.placeholder ? field.placeholder.slice(0, 120) + (field.placeholder.length > 120 ? '...' : '') : ''}
                                value={getSettingValue(key, field, fieldDefault)}
                                required={field.required && !getSettingValue(key, field, fieldDefault)}
                                on:input={event => setSettingValue(key, fieldKey, event.target.value)}
                            />
                          {:else if field.type === 'toggle'}
                            <div class='custom-switch fit-content'>
                              <input
                                  type='checkbox'
                                  id='ext-setting-{key}-{fieldKey}'
                                  checked={getSettingValue(key, field, fieldDefault ?? false)}
                                  on:change={event => setSettingValue(key, fieldKey, event.target.checked)}
                              />
                              <label for='ext-setting-{key}-{fieldKey}'>{getSettingValue(key, field, fieldDefault ?? false) ? 'On' : 'Off'}</label>
                            </div>
                          {:else if field.type === 'dropdown'}
                            <SelectMenu
                                variant='control'
                                id='ext-setting-{key}-{fieldKey}'
                                class='bg-dark w-auto wm-300 align-self-start'
                                label={field.label.slice(0, 35)}
                                options={(field.options ?? []).map(option => ({ value: option.value.slice(0, 100), label: option.label.slice(0, 50) }))}
                                value={getSettingValue(key, field, fieldDefault)}
                                on:change={event => setSettingValue(key, fieldKey, event.detail)}
                            />
                          {:else if field.type === 'multiselect'}
                            {@const currentValues = (getSettingValue(key, field, fieldDefault ?? []) ?? [])}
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
                                        class='ui-btn ui-btn-danger text-nowrap'
                                        on:click={() => {
                                          const current = [...currentValues]
                                          current.splice(i, 1)
                                          setSettingValue(key, fieldKey, current)
                                        }}>
                                      <Trash2 size='1.8rem' /><span>Remove</span>
                                    </button>
                                  </div>
                                </div>
                              {/each}
                              <button
                                  type='button'
                                  disabled={(field.options ?? []).every(option => currentValues.includes(option.value.slice(0, 100)))}
                                  class='ui-btn ui-btn-primary mb-10'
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
              {/if}
            </div>
          {/if}
        {/each}
      {:else}
        <div class='card m-0 p-20 mb-10 bg-dark-light border-0'>
          <div class='font-size-18 font-weight-bold mb-5'>No extensions installed</div>
          <div class='text-muted font-size-14 mb-15'>
            {#if isAuthorized() && !shiroSourceEnabled(settings) && !hasExtensionFromSource(availableExtensions, ANIME_INDEX_EXTENSION_REPO)}
              Add your own media source in the Sources tab, or enable the optional anime source extension.
            {:else}
              Plug in your own media source in the Sources tab to search for episodes.
            {/if}
          </div>
          <div class='d-flex flex-wrap align-items-center gap-10'>
            {#if isAuthorized() && !shiroSourceEnabled(settings) && !hasExtensionFromSource(availableExtensions, ANIME_INDEX_EXTENSION_REPO)}
              <button type='button' class='ui-btn ui-btn-primary' use:click={openExtensionPrompt}>Enable extension</button>
              <button type='button' class='ui-btn ui-btn-quiet' use:click={() => { mainTab = false; viewSettings = {} }}>Open Sources</button>
            {:else}
              <button type='button' class='ui-btn ui-btn-primary' use:click={() => { mainTab = false; viewSettings = {} }}>Open Sources</button>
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
    <div class='alert bg-danger-dim border-0 wm-1200 p-10 pl-15 mb-5 d-flex align-items-center'>
      <CircleX size='1.8rem' />
      <span class='ml-10'>{failedSource}</span>
    </div>
  {/if}
  <div class='input-group ext-source-group wm-1200 mb-20'>
    <input placeholder='Address of an extension source' type='url' class='ui-input ext-source-input mw-0 flex-1 text-truncate' disabled={pendingSource} class:cursor-wait={pendingSource} bind:value={sourceUrl} />
    {#if typeof window !== 'undefined' && typeof window.common?.pickExtensionFolder === 'function'}
      <button class='ml-10 ui-btn ui-btn-primary ext-source-btn' disabled={pendingSource} class:cursor-wait={pendingSource} type='button' use:hoverTip={'Choose a local extension folder'} use:click={pickLocalExtensionFolder}><Folder size='1.8rem' /><span>Local Folder</span></button>
    {/if}
    <button class='ml-10 ui-btn ui-btn-primary w-200 ext-source-btn ext-add-btn' disabled={pendingSource || !sourceUrl?.length} class:cursor-wait={pendingSource} type='button' use:click={() => addSource()}><SquarePlus size='1.8rem' /><span>Add Source</span></button>
  </div>
  <div class='wm-1200'>
    {#if Object.values(availableExtensions)?.length}
      {#each Object.entries(Object.values(availableExtensions).reduce((a, { update, locale }) => { const groupKey = locale || [update].flat()[0]; if (!a[groupKey]) a[groupKey] = { count: 0, locale, host: [update].flat()[0] }; a[groupKey].count += 1; return a }, {})).map(([groupKey, { count, locale, host }]) => ({ groupKey, host, count, locale })) as extension}
        {@const sourcePath = extension.locale || extension.host}
        <div class='d-flex align-items-center bg-dark-light border-0 rounded-2 p-10 mb-10'>
          <div class='d-flex align-items-center ml-10'>
            {#if extension.locale}
              <Folder size='2.2rem' />
            {:else if extension.host?.startsWith('gh:')}
              <Github size='2.2rem' />
            {:else if extension.host?.startsWith('npm:')}
              <img class='rounded sourceIcon' src={npmIcon} alt='NPM' />
            {:else}
              <FileQuestion size='2.2rem' />
            {/if}
          </div>
          <button
            type='button'
            data-focus-tier='row'
            class='source-path-btn font-weight-semi-bold ml-5 mr-5 font-scale-18'
            use:hoverTip={`Copy ${shownApart(sourceCopyValue(sourcePath), installedSources.map(sourceCopyValue))}`}
            aria-label={`Copy ${shownApart(sourceCopyValue(sourcePath), installedSources.map(sourceCopyValue))}`}
            use:click={() => copySourcePath(sourcePath)}
          >
            <span class='overflow-hidden text-truncate' use:cutText>{shownApart(sourcePath, installedSources).replace(VALID_SCHEMES, '').replace(/^\/+/, '')}</span>
            <span class='source-copy-icon flex-shrink-0' class:copied={copiedSource === sourcePath} aria-hidden='true'>
              {#if copiedSource === sourcePath}
                <Check size='1.6rem' />
              {:else}
                <Copy size='1.5rem' />
              {/if}
            </span>
          </button>
          <span class='ext-count font-weight-semi-bold ml-auto text-muted text-nowrap text-truncate'>{extension.count} {extension.count === 1 ? 'Extension' : 'Extensions'}</span>
          <ConfirmButton click={() => removeSource(sourcePath)} title='Remove Source' class='ui-btn ui-btn-danger-quiet ui-btn-icon {pendingSource ? `cursor-wait` : ``}' disabled={pendingSource} primaryClass='ml-10' confirmText='' cancelText='' confirmClass='ui-btn-danger w-auto' cancelClass='ui-btn-quiet ml-10 w-auto' actionClass='d-inline-flex flex-row-reverse'>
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
        <div class='d-flex align-items-center bg-dark-light border-0 rounded-2 p-10 mb-10'>
          <div class='d-flex align-items-center ml-10'>
            {#if sourceUrl.startsWith('extension:')}
              <Folder size='2.2rem' />
            {:else if sourceUrl.startsWith('gh:')}
              <Github size='2.2rem' />
            {:else if sourceUrl.startsWith('npm:')}
              <img class='rounded sourceIcon' src={npmIcon} alt='NPM' />
            {:else}
              <FileQuestion size='2.2rem' />
            {/if}
          </div>
          <button
            type='button'
            data-focus-tier='row'
            class='source-path-btn font-weight-semi-bold ml-5 mr-5 font-scale-18'
            use:hoverTip={`Copy ${shownApart(sourceCopyValue(sourceUrl), addedSources.map(sourceCopyValue))}`}
            aria-label={`Copy ${shownApart(sourceCopyValue(sourceUrl), addedSources.map(sourceCopyValue))}`}
            use:click={() => copySourcePath(sourceUrl)}
          >
            <span class='overflow-hidden text-truncate' use:cutText>{shownApart(sourceUrl, addedSources).replace(VALID_SCHEMES, '').replace(/^\/+/, '')}</span>
            <span class='source-copy-icon flex-shrink-0' class:copied={copiedSource === sourceUrl} aria-hidden='true'>
              {#if copiedSource === sourceUrl}
                <Check size='1.6rem' />
              {:else}
                <Copy size='1.5rem' />
              {/if}
            </span>
          </button>
          <span class='ext-count font-weight-semi-bold ml-auto text-muted text-nowrap text-truncate'>{availableSources[sourceUrl].length} {availableSources[sourceUrl].length === 1 ? 'Source' : 'Sources'}</span>
          <ConfirmButton click={() => removeSource(sourceUrl, true)} title='Remove Repository' class='ui-btn ui-btn-danger-quiet ui-btn-icon {pendingSource ? `cursor-wait` : ``}' disabled={pendingSource} primaryClass='ml-10' confirmText='' cancelText='' confirmClass='ui-btn-danger w-auto' cancelClass='ui-btn-quiet ml-10 w-auto' actionClass='d-inline-flex flex-row-reverse'>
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
        <button type='button' class='ui-btn ui-btn-quiet w-full justify-content-start ext-available-toggle' aria-expanded={viewSources} use:click={() => { viewSources = !viewSources }}>
          <span class='ext-count text-truncate'>{missingSources.length} Available Source{missingSources.length > 1 ? 's' : ''}</span>
          <svelte:component this={ viewSources ? ChevronUp : ChevronDown } class='ml-auto' size='2.2rem' />
        </button>
      </div>
      {#if viewSources}
        <div class='wm-1200 mt-5'>
          {#each missingSources as source, i}
            <div class='d-flex align-items-center bg-dark-light border-0 rounded-2 p-10 mb-10'>
              <div class='d-flex align-items-center ml-10'>
                {#if source.startsWith('extension:')}
                  <Folder size='2.2rem' />
                {:else if source.startsWith('gh:')}
                  <Github size='2.2rem' />
                {:else if source.startsWith('npm:')}
                  <img class='rounded sourceIcon' src={npmIcon} alt='NPM' />
                {:else}
                  <FileQuestion size='2.2rem' />
                {/if}
              </div>
              <button
                type='button'
                data-focus-tier='row'
                class='source-path-btn font-weight-semi-bold ml-5 mr-5 font-scale-18'
                use:hoverTip={`Copy ${shownApart(sourceCopyValue(source), missingSources.map(sourceCopyValue))}`}
                aria-label={`Copy ${shownApart(sourceCopyValue(source), missingSources.map(sourceCopyValue))}`}
                use:click={() => copySourcePath(source)}
              >
                <span class='overflow-hidden text-truncate' use:cutText>{shownApart(source, missingSources).replace(VALID_SCHEMES, '').replace(/^\/+/, '')}</span>
                <span class='source-copy-icon flex-shrink-0' class:copied={copiedSource === source} aria-hidden='true'>
                  {#if copiedSource === source}
                    <Check size='1.6rem' />
                  {:else}
                    <Copy size='1.5rem' />
                  {/if}
                </span>
              </button>
              <button type='button' use:click={() => { addSource(source); if (missingSources.length <= 1) viewSources = !viewSources }} class='ui-btn ui-btn-quiet ui-btn-icon ml-auto' use:hoverTip={'Add Source'} aria-label='Add Source' disabled={pendingSource} class:cursor-wait={pendingSource}><SquarePlus size='1.8rem' /></button>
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
    padding: 0.4rem;
    gap: 0.4rem;
    background: var(--dark-color-light);
    --ui-seg-height: 3.2rem;
  }
  .ext-tab {
    flex: 1 1 0;
    min-width: 0;
  }
  /* A touch screen: Installed and Sources are as tall as the app's other buttons, so a finger hits them (review of 3 Dec). */
  @media (pointer: coarse) {
    .ext-tabs {
      height: calc(var(--button-height) + .8rem);
      --ui-seg-height: var(--button-height);
    }
  }
  .ext-card-actions {
    gap: 0.6rem;
    flex-shrink: 0;
  }
  .ext-icon-btn {
    --ui-btn-height: 3rem;
  }
  .ext-card-switch {
    display: inline-flex;
    align-items: center;
    margin: 0;
  }
  .ext-switch-label {
    margin: 0;
    min-height: 2.4rem;
  }
  :global(:root.phone:not(.tv)) .ext-toolbar {
    gap: 8px;
    margin-bottom: 12px !important;
  }
  :global(:root.phone:not(.tv)) .ext-tabs {
    flex: 1 1 160px;
    width: auto;
    height: auto;
    padding: 3px;
    gap: 3px;
    --ui-seg-height: 36px;
  }
  :global(:root.phone:not(.tv)) .ext-tab {
    min-height: var(--phone-touch-min, 36px);
    padding: 0 10px;
    font-size: 13px !important;
  }
  :global(:root.phone:not(.tv)) .ext-updates-btn {
    flex: 0 0 auto;
    --ui-btn-height: 42px;
    --ui-btn-px: 12px;
    --ui-btn-gap: 6px;
    min-height: 42px;
    font-size: 13px !important;
  }
  :global(:root.phone:not(.tv)) .ext-updates-btn :global(svg) {
    width: 15px;
    height: 15px;
  }
  :global(:root.phone:not(.tv)) .ext-card-actions {
    gap: 6px;
  }
  :global(:root.phone:not(.tv)) .ext-icon-btn {
    --ui-btn-height: 36px;
  }
  :global(:root.phone:not(.tv)) .ext-card-switch {
    min-height: 36px;
  }
  :global(:root.phone:not(.tv)) .ext-switch-label {
    padding-left: 36px !important;
    min-height: 36px;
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
    --ui-btn-height: 4rem;
    --ui-btn-px: 1.6rem;
    --ui-btn-gap: 0.75rem;
  }
  .ext-source-input {
    --ui-input-height: 4.3rem;
  }
  .ext-source-btn {
    --ui-btn-height: 4.3rem;
    --ui-btn-font-size: 1.6rem;
  }
  .ext-available-toggle {
    --ui-btn-px: 1.4rem;
  }
  .ext-count {
    font-variant-numeric: tabular-nums;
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
    border-radius: var(--base-border-radius, 0.4rem);
    background: transparent;
    color: inherit;
    text-align: left;
    cursor: pointer;
    transition: background-color 0.15s ease, color 0.15s ease;
  }
  :global(:root.phone:not(.tv)) .source-path-btn {
    min-height: var(--phone-touch-min, 36px);
  }
  @media (hover: hover) {
    .source-path-btn:hover {
      background-color: hsla(var(--white-color-hsl), 0.08);
      color: var(--white-color);
    }
    .source-path-btn:hover .source-copy-icon {
      opacity: 1;
      color: var(--white-color);
    }
  }
  .source-copy-icon {
    display: inline-flex;
    align-items: center;
    color: var(--dm-muted-text-color);
    opacity: 0.45;
    transition: opacity 0.15s ease, color 0.15s ease;
  }
  :global(:root:not(.tv):not(.gamepad-nav)) .source-path-btn:focus-visible .source-copy-icon {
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
  .ext-loading-slot {
    width: 3rem;
    height: 3rem;
    color: var(--dm-muted-text-color);
  }
  .ext-status-chip {
    font-size: 1.15rem;
    padding: 0.25rem 0.7rem;
  }
  .ext-meta-badges {
    gap: 0.65rem;
  }
  .ext-meta-badge {
    padding: 0.25rem 0.75rem;
    font-size: 1.2rem;
    line-height: 1.3;
    font-variant-numeric: tabular-nums;
  }
  .extension-disabled {
    opacity: .4;
  }
  .extension-error {
    opacity: .85;
    background: hsla(var(--danger-fill-hsl), 0.16) !important;
  }
  .local-index-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 0.8rem 1.2rem;
    margin-top: 1.2rem;
    padding-top: 1rem;
    border-top: 1px solid hsla(var(--white-color-hsl), 0.08);
  }
  .local-index-main {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.6rem;
    font-size: 1.35rem;
    font-weight: 500;
    line-height: 1.35;
    font-variant-numeric: tabular-nums;
  }
  .local-index-primary {
    color: var(--ink-body, hsla(var(--white-color-hsl), 0.85));
    font-weight: 600;
  }
  :global(.local-index-err-icon) {
    color: var(--danger-ink);
  }
  .local-index-text {
    color: var(--dm-muted-text-color);
  }
  .local-index-progress {
    flex: 1 0 100%;
    height: 0.3rem;
    border-radius: 999px;
    background: hsla(var(--white-color-hsl), 0.12);
    overflow: hidden;
  }
  .local-index-progress-fill {
    height: 100%;
    border-radius: 999px;
    background: hsl(var(--white-color-hsl));
    transition: width 0.2s ease;
  }
  .local-index-actions {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    margin-left: auto;
  }
  .local-index-btn {
    --ui-btn-height: 3rem;
    --ui-btn-px: 1.1rem;
    --ui-btn-font-size: 1.3rem;
    --ui-btn-font-weight: 600;
  }
  :global(:root.phone:not(.tv)) .ext-loading-slot {
    width: 36px;
    height: 36px;
  }
  :global(:root.phone:not(.tv)) .ext-meta-badge {
    font-size: 12px;
    padding: 3px 8px;
  }
  :global(:root.phone:not(.tv)) .local-index-main {
    font-size: 13.5px;
  }
  :global(:root.phone:not(.tv)) .local-index-btn {
    --ui-btn-height: 36px;
    --ui-btn-px: 12px;
    --ui-btn-font-size: 13px;
  }
</style>