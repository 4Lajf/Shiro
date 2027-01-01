<script>
  import { click } from '@/modules/lib/click.js'
  import { WORDS, plainTorboxError } from '@/modules/plainWords.js'
  import { debounce, defaults, fastPrettyBytes } from '@/modules/util.js'
  import { COMMON, REMOTE_HOST, TORRENT } from '@/modules/bridge.js'
  import { toast } from 'svelte-sonner'
  import { Eraser, Eye, EyeOff, Server, Trash2, Zap } from 'lucide-svelte'
  import { DEFAULT_RELAY_SERVER_SETTINGS, isFullRelayInviteLink, parseRelayServerInput, plainRelayError } from '@/modules/relayServerConfig.js'
  import { requestedSettingsTab } from '@/modules/navigation.js'
  import ConfirmButton from '@/components/inputs/ConfirmButton.svelte'
  import ClampedNumber from '@/components/inputs/ClampedNumber.svelte'
  import SelectMenu from '@/components/SelectMenu.svelte'
  import SettingCard from '@/routes/settings/components/SettingCard.svelte'
  import LibraryFoldersSetting from '@/routes/settings/components/LibraryFoldersSetting.svelte'
  import RemoteServerSettings from '@/routes/settings/components/RemoteServerSettings.svelte'
  import { runSmartStorageCleanup, nothingToCleanUpLine } from '@/modules/storageCleanup.js'
  import { askConfirm } from '@/modules/confirmDialog.js'
  import { loadedTorrent, completedTorrents, seedingTorrents, stagingTorrents, ensureTorrentEngineStarted } from '@/modules/torrent.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { temporaryFolder } from '@/modules/downloadFolder.js'
  import { windowsDate } from '@/modules/humanDate.js'
  import { encryptedLookup } from '@/routes/settings/settingsView.js'
  export let settings
  export let requestFileAccess = () => {}
  export let simple = false

  let cleanupBusy = false
  let showTorboxKey = false
  let torboxTesting = false
  let torboxStatus = null

  let showRelayToken = false
  let relayTesting = false
  let relayStatus = null

  $: if (!settings.relayServer || typeof settings.relayServer !== 'object') {
    settings.relayServer = { ...DEFAULT_RELAY_SERVER_SETTINGS }
  }

  function deriveDownloadMethod (s) {
    const relayOn = Boolean(s?.relayServer?.enabled && (s?.relayServer?.url?.trim() || s?.relayServer?.token?.trim()))
    const torboxOn = Boolean(s?.torboxEnabled !== false && s?.torboxApiKey?.trim())
    if (relayOn && torboxOn) return 'both'
    if (relayOn) return 'relay'
    if (torboxOn) return 'torbox'
    return 'direct'
  }

  let selectedMethod = deriveDownloadMethod(settings)
  let userPickedMethod = false
  let syncedSettingsRef = settings

  $: if (settings !== syncedSettingsRef) {
    syncedSettingsRef = settings
    userPickedMethod = false
    selectedMethod = deriveDownloadMethod(settings)
  } else if (!userPickedMethod) {
    selectedMethod = deriveDownloadMethod(settings)
  }

  $: downloadMethodOptions = [
    { value: 'direct', label: SUPPORTS.isTV ? 'Direct streaming (default)' : 'Direct downloads (default)' },
    { value: 'relay', label: 'Download server' },
    { value: 'torbox', label: 'TorBox' },
    ...(!simple || selectedMethod === 'both' ? [{ value: 'both', label: 'TorBox + Download server' }] : [])
  ]

  $: downloadMethodDescription = (() => {
    if (selectedMethod === 'relay') {
      return SUPPORTS.isTV
        ? 'Stream new episodes through your personal download server instead of direct connections.'
        : 'Fetch and stream new episodes through your personal download server instead of regular downloads.'
    }
    if (selectedMethod === 'torbox') {
      return 'Stream ready episodes straight from TorBox and download ready files at full speed. Other releases fall back automatically.'
    }
    if (selectedMethod === 'both') {
      return 'Checks TorBox first, then your personal download server, then regular downloads if allowed.'
    }
    return SUPPORTS.isTV
      ? 'Stream new episodes directly. Switch to a personal download server or TorBox if you use one.'
      : 'Fetch and stream new episodes directly. Switch to a personal download server or TorBox if you use one.'
  })()

  function handleDownloadMethodChange (event) {
    const next = event?.detail || 'direct'
    userPickedMethod = true
    selectedMethod = next
    if (next === 'direct') {
      settings.relayServer.enabled = false
      settings.torboxEnabled = false
    } else if (next === 'relay') {
      settings.relayServer.enabled = true
      settings.torboxEnabled = false
    } else if (next === 'torbox') {
      settings.torboxEnabled = true
      settings.relayServer.enabled = false
    } else if (next === 'both') {
      settings.torboxEnabled = true
      settings.relayServer.enabled = true
    }
  }

  function handleRelayPaste (fromField, event) {
    const pasted = String(event?.clipboardData?.getData?.('text') || '').trim()
    if (!isFullRelayInviteLink(pasted)) return
    event.preventDefault()
    relayStatus = null
    const parsed = parseRelayServerInput(
      fromField === 'url' ? pasted : settings.relayServer?.url,
      fromField === 'token' ? pasted : settings.relayServer?.token,
      { sourceField: fromField }
    )
    if (parsed.url) settings.relayServer.url = parsed.url
    if (parsed.token) settings.relayServer.token = parsed.token
  }

  function normalizeRelayFields (sourceField) {
    const parsed = parseRelayServerInput(settings.relayServer?.url, settings.relayServer?.token, { sourceField })
    if (parsed.url) settings.relayServer.url = parsed.url
    if (parsed.token) settings.relayServer.token = parsed.token
  }

  async function handleTestRelayServer () {
    normalizeRelayFields()
    const parsed = parseRelayServerInput(settings.relayServer?.url, settings.relayServer?.token)
    if (!parsed.url) {
      relayStatus = { ok: false, text: 'Enter a server address first.' }
      return
    }
    if (!parsed.token) {
      relayStatus = { ok: false, text: 'Enter a valid pass code or invite link.' }
      return
    }
    if (relayTesting) return
    relayTesting = true
    relayStatus = null
    try {
      await ensureTorrentEngineStarted()
      const res = await TORRENT.relayTest({ url: parsed.url, token: parsed.token })
      if (res?.ok) {
        const parts = [res.label || 'Connected']
        if (res.maxJobs > 0) parts.push(`${res.jobsRemaining}/${res.maxJobs} left`)
        if (res.maxSizeGb > 0) parts.push(`up to ${res.maxSizeGb} GB`)
        if (res.expiresAt > 0) {
          const exp = new Date(res.expiresAt * 1000)
          if (Number.isFinite(exp.getTime())) parts.push(`until ${windowsDate(exp, { long: false }) || exp.toLocaleDateString()}`)
        }
        relayStatus = { ok: true, text: parts.join(' · ') }
        toast.success(`Download server connected (${res.label || 'OK'})`)
      } else {
        relayStatus = { ok: false, text: plainRelayError(res?.error || 'Could not reach download server.') }
        toast.error('Download server check failed', { description: relayStatus.text })
      }
    } catch (err) {
      relayStatus = { ok: false, text: plainRelayError(err) }
    } finally {
      relayTesting = false
    }
  }

  async function handleTestTorboxKey () {
    const key = String(settings.torboxApiKey || '').trim()
    if (!key) {
      torboxStatus = { ok: false, text: 'Enter your TorBox API key first.' }
      return
    }
    if (torboxTesting) return
    torboxTesting = true
    torboxStatus = null
    try {
      await ensureTorrentEngineStarted()
      const res = await TORRENT.torboxTestKey(key)
      if (res?.ok) {
        const exp = res.premiumExpiresAt ? new Date(res.premiumExpiresAt) : null
        const expStr = exp && Number.isFinite(exp.getTime())
          ? ` · active until ${windowsDate(exp, { long: false }) || exp.toLocaleDateString()}`
          : ''
        torboxStatus = { ok: true, text: `${res.planLabel || 'Connected'}${expStr}` }
        toast.success(`TorBox connected (${res.planLabel || 'OK'})`)
      } else {
        torboxStatus = { ok: false, text: plainTorboxError(res?.error) }
        toast.error('TorBox check failed', { description: torboxStatus.text })
      }
    } catch (err) {
      torboxStatus = { ok: false, text: plainTorboxError(err) }
    } finally {
      torboxTesting = false
    }
  }
  async function handleStorageCleanup (dryRun) {
    if (cleanupBusy) return
    cleanupBusy = true
    try {
      const preview = await runSmartStorageCleanup({ dryRun: true })
      if (!preview?.ok) throw new Error('no answer')
      const count = preview?.deleted?.length || 0
      const freed = fastPrettyBytes(preview?.freedBytes || 0)
      if (!count) {
        toast.info('Nothing to clean up', { description: nothingToCleanUpLine(preview, settings.storageMaxGb, fastPrettyBytes), duration: 8_000 })
        return
      }
      if (dryRun) {
        toast.info(`Cleanup preview: ${count} episode${count === 1 ? '' : 's'} (${freed})`)
        return
      }
      const ok = await askConfirm({
        title: `Delete ${count} episode${count === 1 ? '' : 's'}?`,
        message: `This will permanently remove ${count} episode${count === 1 ? '' : 's'} (${freed}) matching your storage cleanup rules.`,
        confirmLabel: 'Delete now',
        cancelLabel: 'Cancel',
        danger: true
      })
      if (!ok) return
      const res = await runSmartStorageCleanup({ dryRun: false })
      const removed = res?.deleted?.length || 0
      const failed = Number(res?.failed) || 0
      if (!removed) {
        toast.error('No episodes were deleted', { description: failed ? 'The files may be open in another program. Close it and try again.' : 'The files changed in the meantime. Run the preview again.' })
        return
      }
      toast.success(`Freed ${fastPrettyBytes(res?.freedBytes || 0)}`, {
        description: `Removed ${removed} episode${removed === 1 ? '' : 's'}.${failed ? ` ${failed} could not be deleted.` : ''}`
      })
    } catch {
      toast.error('Could not run storage cleanup', { description: 'Please try again in a moment.' })
    } finally {
      cleanupBusy = false
    }
  }

  let trackers = settings.trackers.join('\n') || ''
  const updateTrackers = debounce((event) => {
    const newTrackers = [...new Set(event.target.value.split('\n').map(line => line.trim()).filter(Boolean))]
    if (JSON.stringify(settings.trackers) !== JSON.stringify(newTrackers)) {
      settings.trackers = newTrackers
    }
  }, 800)
  function configTrackers() {
    if (settings.configTrackers) return true
    else if (Object.entries(settings.extensionsNew).length || [...completedTorrents.value, ...seedingTorrents.value, ...stagingTorrents.value, loadedTorrent.value].some(Boolean)) {
      settings.configTrackers = true
      return true
    }
  }
  function setTorrentPath() {
    COMMON.pickFolder('Select download location').then(({ path, cancelled = false }) => {
      if (cancelled) {
        toast.warning('Nothing chosen', {
          description: 'The download folder was not changed.',
          duration: 5_000
        })
      }
      else if (SUPPORTS.isAndroid) requestFileAccess(path, () => settings.torrentPathNew = path)
      else {
        settings.torrentPathNew = path
        // Chosen here: the "where should downloads go" question is answered.
        settings.downloadFolderAsked = true
      }
    })
  }
</script>
<!-- An Android TV streams episodes and keeps none (owner rule R528, review of 4 Dec): where they are saved, whether they
     are kept, and resuming the last download change nothing there, so the Downloads section is not shown. -->
{#if !SUPPORTS.isTV}
  <h4 class='mb-10 font-weight-bold'>Downloads</h4>
  <SettingCard title='Download location' description={settings.torrentPathNew ? '' : `No folder is chosen: downloads go to a temporary folder${$temporaryFolder ? ` (${$temporaryFolder})` : ''}, where your system or a clean-up tool can delete them. Choose your own folder to keep them.`}>
    <div class='path-picker'>
      <div class='path-box' class:unset={!settings.torrentPathNew}>
        {settings.torrentPathNew || 'Temporary folder'}
      </div>
      <button type='button' use:click={setTorrentPath} class='ui-btn ui-btn-primary'>
        <span>Select Folder</span>
      </button>
      <button type='button' use:click={() => { settings.torrentPathNew = undefined; if (SUPPORTS.isAndroid) toast.dismiss() }} disabled={!settings.torrentPathNew} class='ui-btn ui-btn-danger text-nowrap'><Eraser size='1.6rem' /><span>Use the default folder</span></button>
    </div>
  </SettingCard>
  <SettingCard title='Persist files' description='Keep episodes you only played. When off, they are deleted once you share more downloads than your Seeding limit, or as soon as you play something else when that limit is 0 or 1. Downloads you queued are always kept.'>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='torrent-persist' bind:checked={settings.torrentPersist} />
      <label for='torrent-persist'>{settings.torrentPersist ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>
  {#if !simple}
    <SettingCard title='Streamed download' description="From a download that holds many episodes, download only the episode you're watching.">
      <div class='custom-switch fit-content'>
        <input type='checkbox' id='torrent-streamed-download' bind:checked={settings.torrentStreamedDownload} />
        <label for='torrent-streamed-download'>{settings.torrentStreamedDownload ? 'On' : 'Off'}</label>
      </div>
    </SettingCard>
    <SettingCard title='Resume downloads at start' description='Go on with unfinished downloads and keep sharing finished ones when Shiro starts. When off, unfinished ones wait in the Library until you resume them.'>
      <div class='custom-switch fit-content'>
        <input type='checkbox' id='disable-torrent-autoload' checked={!settings.disableStartupTorrent} on:change={(e) => { settings.disableStartupTorrent = !e.currentTarget.checked }} />
        <label for='disable-torrent-autoload'>{settings.disableStartupTorrent ? 'Off' : 'On'}</label>
      </div>
    </SettingCard>
  {/if}
{/if}

<!-- Extra library folders are read on the desktop only (review of 4 Dec), so phones and TVs do not show them. -->
{#if !SUPPORTS.isAndroid && !SUPPORTS.isWebOS}
  <LibraryFoldersSetting bind:settings />
  {#if !simple && REMOTE_HOST.supported}
    <h4 class='mb-10 font-weight-bold'>Smart storage cleanup</h4>
    <SettingCard title='Automatic library cleanup' description='Periodically remove old watched episodes or enforce a disk space cap so AutoGrab never fills your drive.'>
      <div class='custom-switch fit-content'>
        <input type='checkbox' id='storage-cleanup-enabled' bind:checked={settings.storageCleanupEnabled} />
        <label for='storage-cleanup-enabled'>{settings.storageCleanupEnabled ? 'On' : 'Off'}</label>
      </div>
    </SettingCard>
    {#if settings.storageCleanupEnabled}
      <SettingCard title='Maximum library size' description='Keep total saved episodes under this size (0 = no cap). Oldest watched episodes are removed first.'>
        <div class='input-group w-150 mw-full num-field'>
          <ClampedNumber bind:bindTo={settings.storageMaxGb} min={0} max={20000} step={5} class='form-control text-right bg-dark' />
          <div class='input-group-append'><span class='input-group-text bg-dark'>GB</span></div>
        </div>
      </SettingCard>
      <SettingCard title='Delete watched episodes after' description='Remove episodes watched past 85% after this many days (0 = keep indefinitely unless over size cap).'>
        <div class='input-group w-150 mw-full num-field'>
          <ClampedNumber bind:bindTo={settings.storageDeleteWatchedDays} min={0} max={365} step={1} class='form-control text-right bg-dark' />
          <div class='input-group-append'><span class='input-group-text bg-dark'>days</span></div>
        </div>
      </SettingCard>
      <SettingCard title='Protect favourite shows' description='Never auto-delete episodes belonging to shows marked as favourites.'>
        <div class='custom-switch fit-content'>
          <input type='checkbox' id='storage-keep-favs' bind:checked={settings.storageKeepFavorites} />
          <label for='storage-keep-favs'>{settings.storageKeepFavorites ? 'On' : 'Off'}</label>
        </div>
      </SettingCard>
      <SettingCard title='Run cleanup' description='Check how much space would be freed or run storage cleanup now.'>
        <div class='cleanup-btn-row'>
          <button type='button' class='ui-btn ui-btn-quiet' disabled={cleanupBusy} on:click={() => handleStorageCleanup(true)}>Preview</button>
          <button type='button' class='ui-btn ui-btn-danger' disabled={cleanupBusy} on:click={() => handleStorageCleanup(false)}>
            <Trash2 size='1.5rem' /><span>Clean up now</span>
          </button>
        </div>
      </SettingCard>
    {/if}
  {/if}
{/if}

{#if !SUPPORTS.isWebOS}
<h4 class='mb-10 font-weight-bold'>{SUPPORTS.isTV ? 'Streaming method' : 'Download & streaming method'}</h4>
<SettingCard
  title={SUPPORTS.isTV ? 'How new episodes stream' : 'How new episodes download & stream'}
  description={downloadMethodDescription}
  showBelow={selectedMethod === 'both' || (!simple && !SUPPORTS.isAndroid && !SUPPORTS.isWebOS)}
>
  <SelectMenu
    variant='control'
    class='bg-dark mw-full w-300'
    label={SUPPORTS.isTV ? 'Streaming method' : 'Download and streaming method'}
    options={downloadMethodOptions}
    value={selectedMethod}
    on:change={handleDownloadMethodChange}
  />
  <div slot='below' class='method-notes'>
    {#if selectedMethod === 'both'}
      <div class='method-note font-size-12 text-muted'>
        Order: TorBox cached first, then Download server, then regular downloads (if allowed below).
      </div>
    {/if}
    {#if !simple && !SUPPORTS.isAndroid && !SUPPORTS.isWebOS}
      <div class='method-note method-usenet-row font-size-12 text-muted'>
        <span>Looking for Usenet (SABnzbd or NZBGet)? Configure it in Seasonal → Usenet.</span>
        <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm flex-shrink-0' on:click={() => requestedSettingsTab.set('Seasonal:advanced')}>
          <span>Open Usenet</span>
        </button>
      </div>
    {/if}
  </div>
</SettingCard>

{#if SUPPORTS.isAndroid && !SUPPORTS.isTV}
  <SettingCard title='Warn on mobile data' description='Ask before starting a video stream while on a cellular connection.'>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='warn-on-cellular' bind:checked={settings.warnOnCellular} />
      <label for='warn-on-cellular'>{settings.warnOnCellular ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>
{/if}

{#if selectedMethod === 'relay' || selectedMethod === 'both'}
  <SettingCard title='Download server' description='Enter your server address and access pass, or paste a full invite link into either field.'>
    <div class='torbox-key-col'>
      <input
        type='url'
        class='form-control bg-dark w-full text-truncate'
        aria-label='Download server address'
        autocomplete='off'
        spellcheck='false'
        placeholder='https://downloads.example.com'
        bind:value={settings.relayServer.url}
        on:input={() => { userPickedMethod = true; relayStatus = null }}
        on:paste={(e) => handleRelayPaste('url', e)}
        on:blur={() => normalizeRelayFields('url')}
      />
      <div class='torbox-key-row'>
        <div class='input-group flex-grow-1 mw-full'>
          {#if showRelayToken}
            <input type='text' class='form-control bg-dark' aria-label='Access pass' autocomplete='off' spellcheck='false' placeholder='Access pass' bind:value={settings.relayServer.token} on:input={() => { userPickedMethod = true; relayStatus = null }} on:paste={(e) => handleRelayPaste('token', e)} on:blur={() => normalizeRelayFields('token')} />
          {:else}
            <input type='password' class='form-control bg-dark' aria-label='Access pass' autocomplete='off' spellcheck='false' placeholder='Access pass' bind:value={settings.relayServer.token} on:input={() => { userPickedMethod = true; relayStatus = null }} on:paste={(e) => handleRelayPaste('token', e)} on:blur={() => normalizeRelayFields('token')} />
          {/if}
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-icon' aria-label={showRelayToken ? 'Hide pass' : 'Show pass'} on:click={() => { showRelayToken = !showRelayToken }}>
            <svelte:component this={showRelayToken ? EyeOff : Eye} size='1.5rem' />
          </button>
        </div>
        <button type='button' class='ui-btn ui-btn-primary text-nowrap' disabled={relayTesting || !settings.relayServer?.url?.trim() || !settings.relayServer?.token?.trim()} on:click={handleTestRelayServer}>
          <Server size='1.45rem' />
          <span>{relayTesting ? 'Testing…' : 'Test'}</span>
        </button>
      </div>
      {#if relayStatus}
        <div class='torbox-status font-size-12' class:ok={relayStatus.ok} class:err={!relayStatus.ok}>
          {relayStatus.text}
        </div>
      {/if}
    </div>
  </SettingCard>
  <SettingCard title='Allow regular downloads on error' description='When off, downloads stay on the server only. Turn on to fall back to regular downloads if the server cannot handle a release or is unreachable.'>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='relay-server-fallback-p2p' bind:checked={settings.relayServer.fallbackP2p} />
      <label for='relay-server-fallback-p2p'>{settings.relayServer.fallbackP2p ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>
{/if}

{#if selectedMethod === 'torbox' || selectedMethod === 'both'}
  <SettingCard title='TorBox API key' description='Play ready releases instantly and download at full speed via TorBox. Other releases fall back automatically.'>
    <div class='torbox-key-col'>
      <div class='torbox-key-row'>
        <div class='input-group flex-grow-1 mw-full'>
          {#if showTorboxKey}
            <input type='text' class='form-control bg-dark' autocomplete='off' spellcheck='false' placeholder='Paste your TorBox API key' bind:value={settings.torboxApiKey} on:input={() => { userPickedMethod = true; torboxStatus = null }} />
          {:else}
            <input type='password' class='form-control bg-dark' autocomplete='off' spellcheck='false' placeholder='Paste your TorBox API key' bind:value={settings.torboxApiKey} on:input={() => { userPickedMethod = true; torboxStatus = null }} />
          {/if}
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-icon' aria-label={showTorboxKey ? 'Hide API key' : 'Show API key'} on:click={() => { showTorboxKey = !showTorboxKey }}>
            <svelte:component this={showTorboxKey ? EyeOff : Eye} size='1.5rem' />
          </button>
        </div>
        <button type='button' class='ui-btn ui-btn-primary text-nowrap' disabled={torboxTesting || !settings.torboxApiKey?.trim()} on:click={handleTestTorboxKey}>
          <Zap size='1.45rem' />
          <span>{torboxTesting ? 'Testing…' : 'Test key'}</span>
        </button>
      </div>
      {#if torboxStatus}
        <div class='torbox-status font-size-12' class:ok={torboxStatus.ok} class:err={!torboxStatus.ok}>
          {torboxStatus.text}
        </div>
      {/if}
    </div>
  </SettingCard>
  {#if !SUPPORTS.isAndroid && !SUPPORTS.isWebOS && !simple && settings.torboxApiKey?.trim()}
    <SettingCard title='TorBox Pro Usenet fallback' description='When a queued anime download is not cached on TorBox, try fetching it via TorBox cloud Usenet before falling back. Separate from local Usenet in Seasonal → Usenet.'>
      <div class='custom-switch fit-content'>
        <input type='checkbox' id='torbox-use-usenet' bind:checked={settings.torboxUseUsenet} />
        <label for='torbox-use-usenet'>{settings.torboxUseUsenet ? 'On' : 'Off'}</label>
      </div>
    </SettingCard>
  {/if}
{/if}
{/if}

<RemoteServerSettings bind:settings {simple} />

{#if !SUPPORTS.isWebOS && !simple}
<h4 class='mb-10 font-weight-bold'>Direct network</h4>
<SettingCard title='Transfer speed limit' description='Highest download and upload speed for direct downloads. 0 is no limit.'>
  <div class='input-group w-150 mw-full num-field'>
    <ClampedNumber bind:bindTo={settings.torrentSpeed} min={0} max={500} step={1} class='form-control text-right bg-dark'/>
    <div class='input-group-append'>
      <span class='input-group-text bg-dark'>{settings.torrentSpeed ? 'MB/s' : 'Unlimited'}</span>
    </div>
  </div>
</SettingCard>
<SettingCard title='Max connections' description={SUPPORTS.isTV ? "How many other people's computers to connect to per download (capped at 20 on TV to protect memory and Wi-Fi stability). Takes effect after restarting the app." : "How many other people's computers to connect to per download. More is faster but can overload your router. Takes effect after restarting the app."}>
  <div class='num-field'>
    <ClampedNumber bind:bindTo={settings.maxConns} min={1} max={SUPPORTS.isTV ? 20 : 512} class='form-control text-right bg-dark mw-100 w-100 mw-full'/>
  </div>
</SettingCard>
<!-- A TV keeps no finished downloads to share (owner rule R528, review of 4 Dec). -->
{#if !SUPPORTS.isTV}
  <SettingCard title={WORDS.seedingLimit} description='Share at most this many finished downloads. The ones the fewest other people share keep sharing; the rest stop uploading but stay on your disk, except episodes you only played while Persist files is off. 0 is no limit.'>
    <div class='num-field'>
      <ClampedNumber bind:bindTo={settings.seedingLimit} min={0} max={SUPPORTS.maxSeeding} class='form-control text-right bg-dark mw-100 w-100 mw-full'/>
    </div>
  </SettingCard>
{/if}
<SettingCard title='Transfer port' description='Network port for downloads. 0 picks one by itself. Takes effect after restarting the app.'>
  <div class='num-field'>
    <ClampedNumber bind:bindTo={settings.torrentPort} min={0} max={65535} class='form-control text-right bg-dark mw-100 w-100 mw-full'/>
  </div>
</SettingCard>
<SettingCard title='Peer discovery port' description='Network port for finding people who have a file without a tracker (a server that lists them). 0 picks one by itself. Takes effect after restarting the app.'>
  <div class='num-field'>
    <ClampedNumber bind:bindTo={settings.dhtPort} min={0} max={65535} class='form-control text-right bg-dark mw-100 w-100 mw-full'/>
  </div>
</SettingCard>
<SettingCard title='Find peers without a tracker' description='Look for people who have a file without a tracker. Turn off for private trackers; off finds far fewer people. Takes effect after restarting the app.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='torrent-dht' checked={!settings.torrentDHT} on:change={(e) => { settings.torrentDHT = !e.currentTarget.checked }} />
    <label for='torrent-dht'>{settings.torrentDHT ? 'Off' : 'On'}</label>
  </div>
</SettingCard>
<SettingCard title='Share peer lists' description="Let other people's computers tell yours about more people. Turn off for private trackers; off finds far fewer people. Takes effect after restarting the app.">
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='torrent-pex' checked={!settings.torrentPeX} on:change={(e) => { settings.torrentPeX = !e.currentTarget.checked }} />
    <label for='torrent-pex'>{settings.torrentPeX ? 'Off' : 'On'}</label>
  </div>
</SettingCard>
<SettingCard title='Alternative transfer mode' description='Use an alternative network transfer mode. Turning it off can help on some networks, but finds fewer people. Takes effect after restarting the app.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='torrent-utp' checked={!settings.torrentUTP} on:change={(e) => { settings.torrentUTP = !e.currentTarget.checked }} />
    <label for='torrent-utp'>{settings.torrentUTP ? 'Off' : 'On'}</label>
  </div>
</SettingCard>
{#if configTrackers()}
  <SettingCard title='Custom trackers' description={`Trackers are servers that help a download find people who have the file. Tracker addresses, one per line (${settings.trackers.length} now). Downloads already running pick up changes after a restart.`} stacked={true}>
    <div class='d-flex flex-column align-items-start'>
      <textarea class='form-control w-md-500 w-full bg-dark hm-20' placeholder={defaults.trackers.join('\n') || ''} bind:value={trackers} on:input={(event) => { trackers = event.target.value; updateTrackers(event) }} />
      <ConfirmButton click={() => { settings.trackers = defaults.trackers; trackers = defaults.trackers.join('\n') || '' }} class='ui-btn ui-btn-danger mt-10' confirmText='Confirm Reset' confirmClass='ui-btn-danger-quiet long-button' cancelClass='ui-btn-quiet long-button' actionClass='d-inline-flex'>
        <span class='text-truncate'>Reset to Defaults</span>
      </ConfirmButton>
    </div>
  </SettingCard>
{/if}

{#if SUPPORTS.doh}
  <h4 class='mb-10 font-weight-bold'>Encrypted lookups</h4>
  <SettingCard title='Use encrypted site lookups' description='Look up sites through an encrypted service. Helps when your internet provider blocks sites.'>
    <div class='custom-switch fit-content'>
      <input type='checkbox' id='rss-dohtoggle' bind:checked={settings.enableDoH} />
      <label for='rss-dohtoggle'>{settings.enableDoH ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>
  {#if settings.enableDoH}
    <SettingCard title='Encrypted lookup address' description={encryptedLookup(settings.doHURL, defaults.doHURL).isUsable ? 'The lookup service to use.' : `This address cannot be used. It has to start with https://. Until it is corrected, ${new URL(defaults.doHURL).host} is used.`}>
      <input type='url' class='form-control bg-dark w-300 mw-full text-truncate' bind:value={settings.doHURL} placeholder={defaults.doHURL} />
    </SettingCard>
  {/if}
{/if}
{/if}

<style>
  .num-field :global(input) {
    font-variant-numeric: tabular-nums;
  }
  .path-picker {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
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
  .cleanup-btn-row {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.5rem;
    width: 100%;
  }
  .cleanup-btn-row > .ui-btn {
    width: 100%;
    min-width: 0;
  }
  .torbox-key-col {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
    width: 100%;
    min-width: 0;
  }
  .torbox-key-row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
    min-width: 0;
  }
  .torbox-key-row > .input-group {
    flex: 1 1 0;
    width: 0;
    min-width: 0;
  }
  .torbox-key-row > .ui-btn:not(.ui-btn-icon) {
    width: auto !important;
    flex-shrink: 0;
  }
  .torbox-status {
    line-height: 1.3;
  }
  .torbox-status.ok {
    color: var(--completed-color);
  }
  .torbox-status.err {
    color: var(--danger-ink);
  }
  .method-notes {
    display: flex;
    flex-direction: column;
    gap: 0.7rem;
    padding: 0.9rem 1.15rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color);
  }
  .method-note {
    line-height: 1.4;
  }
  .method-usenet-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 0.6rem 1rem;
  }
</style>

