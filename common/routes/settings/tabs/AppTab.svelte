<script context='module'>
  import { click } from '@/modules/lib/click.js'
  import { cache, caches } from '@/modules/cache.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { COMMON, ELECTRON, TORRENT } from '@/modules/bridge.js'
  import { hideSecrets, makeBackup } from '@/modules/settingsSecrets.js'
  import { applyImportedSettingsBackup, getExtensionSecretKeys } from '@/modules/settingsImport.js'
  import { localIndexStatus } from '@/modules/extensions/localIndex.js'
  import { openTvDropModal } from '@/modules/remoteServer/tvCast.js'
  import { exportFile } from '@/modules/exportFile.js'
  import { toast } from 'svelte-sonner'

  const getExtSecrets = () => getExtensionSecretKeys()
  /** The index's settings when it is this account that uses it: another one's private server is no business of this backup. */
  const ownIndexConfig = () => { const config = localIndexStatus.value?.config; return !config?.account || config.account === cache.cacheID ? config : undefined }
  const backupNow = () => makeBackup(cache.getEntry(caches.GENERAL, 'settings'), getExtSecrets(), ownIndexConfig())

  async function applyImportedSettingsObj (imported) {
    return applyImportedSettingsBackup(imported, { reload: true })
  }

  /** @param {string} text @param {string} notOne what is said when it is no backup */
  async function importSettingsText (text, notOne) {
    try {
      await applyImportedSettingsObj(JSON.parse(text))
      return true
    } catch (error) {
      toast.error('Import failed', { raw: error, description: `${notOne} Your settings were not changed.`, duration: 8_000 })
      return false
    }
  }

  async function exportSettingsFile () {
    try {
      const text = JSON.stringify(backupNow(), null, 2) + '\n'
      const { isSaved, location } = await exportFile({ filename: exportFileName('shiro-settings', 'json'), text, mime: 'application/json' })
      if (!isSaved) return
      toast.success('Settings exported', { description: `${location ? `Saved as ${location}. ` : ''}Passwords and keys were left out for safety.` })
    } catch (error) {
      toast.error('Settings not exported', { raw: error, description: 'The file could not be saved there. Try again and choose another place.' })
    }
  }

  async function importSettingsFile (event) {
    const input = event.currentTarget // gone from the event after the first wait
    const file = input.files?.[0]
    if (!file) return
    try {
      await importSettingsText(await file.text(), 'This file is not a Shiro settings backup, or it is damaged.')
    } catch (error) {
      toast.error('Import failed', { raw: error, description: 'The file could not be read.', duration: 8_000 })
    } finally {
      input.value = '' // so the same file can be chosen again
    }
  }

  function exportLog() {
    COMMON.exportLog().then(({ error, cancelled = false }) => {
      if (error) {
        toast.error('Log Not Saved', {
          raw: error,
          description: 'The log could not be saved there.',
          duration: 10_000
        })
      } else if (cancelled) {
        toast.warning('Log Not Saved', {
          description: 'No folder was chosen.',
          duration: 5_000
        })
      } else {
        toast.success('Log Saved', {
          duration: 5_000
        })
      }
    })
  }
  function resetLog() {
    COMMON.resetLog().catch(() => null).then((answer) => {
      if (answer?.success) {
        toast.success('Log cleared', {
          duration: 5_000
        })
      } else {
        toast.error('Log not cleared', {
          duration: 10_000
        })
      }
    })
  }
</script>
<script>
  import { capitalize, defaults, exportFileName } from '@/modules/util.js'
  import { onDestroy, onMount } from 'svelte'
  import { updateState } from '@/modals/UpdateModal.svelte'
  import { platformMap } from '@/routes/settings/SettingsPage.svelte'
  import SettingCard from '@/routes/settings/components/SettingCard.svelte'
  import ForkCard from '@/routes/settings/components/ForkCard.svelte'
  import SelectMenu from '@/components/SelectMenu.svelte'

  const UPDATE_CHANNEL_OPTIONS = [
    { value: 'stable', label: 'Stable' },
    { value: 'nightly', label: 'Nightly (Beta)' }
  ]
  const CLOSE_ACTION_OPTIONS = [
    { value: 'Prompt', label: 'Ask each time' },
    { value: 'Minimize', label: 'Minimize' },
    { value: 'Close', label: 'Exit' }
  ]
  const TOASTS_OPTIONS = [
    { value: 'All', label: 'All' },
    { value: 'Warnings / Successes', label: 'Warnings and successes' },
    { value: 'Errors', label: 'Errors only' },
    { value: 'None', label: 'None' }
  ]
  const QUERY_COMPLEXITY_OPTIONS = [
    { value: 'Complex', label: 'Full (slower)' },
    { value: 'Simple', label: 'Basic (faster)' }
  ]
  const DEBUG_OPTIONS = [
    { value: '', label: 'None' },
    { value: '*', label: 'All' },
    { value: 'ui:*', label: 'Interface' },
    { value: 'net:*', label: 'Network' },
    { value: 'torrent:*', label: 'Downloads' },
    { value: 'webtorrent:*,simple-peer,bittorrent-protocol,bittorrent-dht,bittorrent-lsd,torrent-discovery,bittorrent-tracker:*,ut_metadata,nat-pmp,nat-api', label: 'Downloads (detailed)' },
    { value: 'ui:*,torrent:*,net:*', label: 'Interface, downloads and network' }
  ]
  import { resetNotifications } from '@/modules/notification/manager.js'
  import ChangelogTab from '@/routes/settings/tabs/ChangelogTab.svelte'
  import ConfirmButton from '@/components/inputs/ConfirmButton.svelte'
  import LocalListCard from '@/components/localList/LocalListCard.svelte' // R344: the list kept on this PC
  import { extensionManager } from '@/modules/extensions/manager.js'
  import { modal } from '@/modules/navigation.js'
  import { launchSetupWizard } from '@/modules/firstLaunchSetupTrigger.js'
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import semver from 'semver'
  import Debug from 'debug'

  export let debugStore

  const debug = Debug('ui:app-settings')
  let debugPrev = null

  export let version = ''
  export let settings
  export let simple = false

  let loginItem = { supported: false, openAtLogin: false, startMinimized: false }
  let loginItemBusy = false
  let settingsFileInput = null
  let pasteOpen = false
  let pastedText = ''

  /** Android and some browsers do not let an app read what was copied: the viewer then pastes it into a field. */
  async function pasteSettings () {
    let text
    try {
      text = await navigator.clipboard.readText()
    } catch {
      pasteOpen = true
      return
    }
    await importSettingsText(text, 'What you copied is not a Shiro settings backup, or it is damaged.')
  }

  async function loadPasted () {
    if (await importSettingsText(pastedText, 'This is not a Shiro settings backup, or part of it is missing.')) closePaste()
  }

  function closePaste () {
    pasteOpen = false
    pastedText = ''
  }

  onMount(async () => {
    if (!SUPPORTS.isAndroid && typeof ELECTRON.getLoginItem === 'function') {
      try {
        const st = await ELECTRON.getLoginItem()
        if (st) loginItem = st
      } catch {}
    }
  })

  async function updateLoginItem (openAtLogin, startMinimized) {
    if (loginItemBusy) return
    loginItemBusy = true
    try {
      const res = await ELECTRON.setLoginItem({ openAtLogin, startMinimized })
      if (res?.ok) {
        loginItem = { ...loginItem, openAtLogin: res.openAtLogin, startMinimized: res.startMinimized }
      } else {
        toast.error('Could not update startup setting', { description: res?.error || '' })
      }
    } finally {
      loginItemBusy = false
    }
  }

  function resetSettings () {
    ELECTRON.setAngle(defaults.angle)
    cache.resetSettings()
  }

  function updateDebug (debug) {
    Debug.disable()
    if (debug) Debug.enable(debug)
    TORRENT.debug(debug)
  }

  $: updateDebug($debugStore)

  let unsubscribeDebug
  unsubscribeDebug = debugStore.subscribe(value => {
    if (value && debugPrev === '') setTimeout(() => debug('Current Settings: ', JSON.stringify(hideSecrets(settings, getExtSecrets()))))
    debugPrev = value
  })

  onDestroy(() => unsubscribeDebug())

  function writeAppInfo() {
    COMMON.getDeviceInfo().then(info => {
      const deviceInfo = info
      deviceInfo.appInfo = {
        version,
        platform: COMMON.getPlatformInfo().platform,
        userAgent: navigator.userAgent,
        support: SUPPORTS,
        settings: hideSecrets(settings, getExtSecrets())
      }
      copyToClipboard(JSON.stringify(deviceInfo, null, 2), 'device info')
    })
  }
</script>
{#if !simple}
  <h4 class='mb-10 font-weight-bold'>App</h4>
{/if}

<SettingCard title='Setup wizard' description='Re-launch the guided setup to configure viewing preferences, downloads, home media server, device pairing, and paired settings sync.'>
  <div class='d-inline-flex flex-column' style='gap: 0.5rem;'>
    <button type='button' use:click={() => launchSetupWizard()} class='ui-btn ui-btn-primary'>
      <span class='text-truncate'>Launch Setup</span>
    </button>
    <button type='button' use:click={() => launchSetupWizard({ advanced: true, step: 'advanced_gate' })} class='ui-btn ui-btn-quiet'>
      <span class='text-truncate'>Media Server Setup</span>
    </button>
  </div>
</SettingCard>

{#if !SUPPORTS.isTV}
<SettingCard title='About this app' class='d-lg-none'>
  <div class='d-flex flex-column' style='gap: 0.5rem;'>
    <span class='text-wrap'>{version ? `v${version} ${semver.prerelease(version) ? `(Nightly)` : ``}` : ``} {platformMap[COMMON.getPlatformInfo().platform] || ''} {COMMON.getPlatformInfo().arch || ''} {capitalize(COMMON.getPlatformInfo().session) || ''}</span>
    {#if $updateState === 'downloading'}
      <button type='button' use:click={() => { toast.message('The update will be ready shortly.') }} class='ui-btn ui-btn-primary'><span class='text-truncate'>Update Downloading...</span></button>
    {/if}
    {#if $updateState === 'ready' || $updateState === 'ignored' || $updateState === 'aborted'}
      <button type='button' use:click={() => { if ($updateState !== 'ready') updateState.set('ready'); else modal.open(modal.UPDATE_PROMPT) }} class='ui-btn ui-btn-primary'><span class='text-truncate'>Update Available!</span></button>
    {/if}
  </div>
</SettingCard>
{/if}

{#if !simple && !SUPPORTS.isWebOS}
<SettingCard title='Update channel' description="Nightly gets early builds that may have bugs. You can't go back to an older stable version.">
  <SelectMenu variant='control' class='bg-dark mw-150 w-150' label='Update channel' options={UPDATE_CHANNEL_OPTIONS} bind:value={settings.updateChannel} />
</SettingCard>
{/if}

{#if !SUPPORTS.isAndroid && !SUPPORTS.isWebOS}
  {#if loginItem.supported}
    <SettingCard title='Launch on system startup' description='Automatically start Shiro when you sign in to your PC so your TV and phone can always stream from it.'>
      <div class='custom-switch fit-content'>
        <input
          type='checkbox'
          id='launch-on-login'
          checked={loginItem.openAtLogin}
          disabled={loginItemBusy}
          on:change={(e) => updateLoginItem(e.currentTarget.checked, loginItem.startMinimized || e.currentTarget.checked)}
        />
        <label for='launch-on-login'>{loginItem.openAtLogin ? 'On' : 'Off'}</label>
      </div>
    </SettingCard>
    {#if loginItem.openAtLogin}
      <SettingCard title='Start minimized to system tray' description='Keep Shiro running quietly in the background when your PC starts.'>
        <div class='custom-switch fit-content'>
          <input
            type='checkbox'
            id='start-minimized-tray'
            checked={loginItem.startMinimized}
            disabled={loginItemBusy}
            on:change={(e) => updateLoginItem(true, e.currentTarget.checked)}
          />
          <label for='start-minimized-tray'>{loginItem.startMinimized ? 'On' : 'Off'}</label>
        </div>
      </SettingCard>
    {/if}
  {/if}
  <SettingCard title='Exit action' description='What the close button does.'>
    <SelectMenu variant='control' class='bg-dark mw-150 w-150' label='Exit action' options={CLOSE_ACTION_OPTIONS} bind:value={settings.closeAction} />
  </SettingCard>
{/if}

<LocalListCard />

{#if !simple}
<SettingCard title='Sync AniList/MAL edits made offline' description='Upload list changes made while offline once your connection returns.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='offline-sync' bind:checked={settings.offlineSync} />
    <label for='offline-sync'>{settings.offlineSync ? 'On' : 'Off'}</label>
  </div>
</SettingCard>

<SettingCard title='Pop-up messages' description='Which messages Shiro shows by itself. Questions, and why something you pressed did not work, are always shown.'>
  <SelectMenu variant='control' class='bg-dark mw-220 w-220' label='Pop-up messages' options={TOASTS_OPTIONS} bind:value={settings.toasts} />
</SettingCard>

<SettingCard title='Show details' description='Full loads more about each show at once: pages load slower, but the app asks AniList less often later.'>
  <SelectMenu variant='control' class='bg-dark mw-180 w-180' label='Show details' options={QUERY_COMPLEXITY_OPTIONS} bind:value={settings.queryComplexity} />
</SettingCard>
{/if}

<ForkCard />

<h4 class='mb-10 font-weight-bold'>Reset</h4>

<SettingCard title='Settings backup' description='Passwords, keys and private addresses are left out of backups, importing keeps the ones on this device, and resetting to defaults keeps your downloads, offline sync queue, and paired media server connection.'>
  <div class='d-inline-flex flex-column' style='gap: 0.5rem;'>
    {#if !SUPPORTS.isTV}
      <input type='file' accept='.json,application/json' class='d-none' bind:this={settingsFileInput} on:change={importSettingsFile} />
      <div class='backup-btn-row'>
        <button use:click={() => exportSettingsFile()} class='ui-btn ui-btn-primary' type='button'><span class='text-truncate'>Export .json</span></button>
        <button on:click={() => settingsFileInput?.click()} class='ui-btn ui-btn-primary' type='button'><span class='text-truncate'>Import .json</span></button>
      </div>
      <div class='backup-btn-row'>
        <button use:click={() => copyToClipboard(JSON.stringify(backupNow()), 'settings')} class='ui-btn ui-btn-quiet' type='button'><span class='text-truncate'>Copy backup</span></button>
        <button use:click={pasteSettings} class='ui-btn ui-btn-quiet' type='button'><span class='text-truncate'>Paste backup</span></button>
      </div>
      {#if pasteOpen}
        <label class='mb-0' for='pasted-settings'>Shiro cannot read what you copied on this device. Paste it here.</label>
        <textarea id='pasted-settings' class='form-control bg-dark w-full' rows='3' autocomplete='off' spellcheck='false' bind:value={pastedText}></textarea>
        <div class='backup-btn-row'>
          <button use:click={loadPasted} disabled={!pastedText.trim()} class='ui-btn ui-btn-primary' type='button'><span class='text-truncate'>Load backup</span></button>
          <button use:click={closePaste} class='ui-btn ui-btn-quiet' type='button'><span class='text-truncate'>Cancel</span></button>
        </div>
      {/if}
    {:else}
      <div class='backup-btn-row'>
        {#if !SUPPORTS.isWebOS}
          <button use:click={() => exportSettingsFile()} class='ui-btn ui-btn-primary' type='button'><span class='text-truncate'>Export .json</span></button>
        {/if}
        <button use:click={() => openTvDropModal({ mode: 'all' })} class='ui-btn ui-btn-primary' type='button'><span class='text-truncate'>Send from Phone / PC</span></button>
      </div>
    {/if}
    <ConfirmButton click={() => resetSettings()} class='ui-btn ui-btn-danger' confirmText='Confirm Reset' confirmClass='ui-btn-danger-quiet long-button' cancelClass='ui-btn-quiet long-button' actionClass='d-inline-flex d-md-block'>
      <span class='text-truncate'>Reset to Defaults</span>
    </ConfirmButton>
  </div>
</SettingCard>

{#if !simple}
<SettingCard title='Reset notifications' description='Clears all notifications. Older ones may show again.'>
  <div class='d-inline-flex flex-column'>
    <ConfirmButton click={() => { resetNotifications(); toast.success('Notifications reset') }} class='ui-btn ui-btn-primary' confirmText='Confirm Reset' confirmClass='ui-btn-danger-quiet long-button' cancelClass='ui-btn-quiet long-button' actionClass='d-inline-flex d-md-block'>
      <span class='text-truncate'>Reset Notifications</span>
    </ConfirmButton>
  </div>
</SettingCard>

<SettingCard title='Reset history' description='Clears episode progress, subtitle choices, volume boost and remembered downloads.'>
  <div class='d-inline-flex flex-column'>
    <ConfirmButton click={() => cache.resetHistory().then(() => toast.success('History reset'))} class='ui-btn ui-btn-primary' primaryClass='px-30' confirmText='Confirm Reset' confirmClass='ui-btn-danger-quiet long-button' cancelClass='ui-btn-quiet long-button' actionClass='d-inline-flex d-md-block'>
      <span class='text-truncate'>Reset History</span>
    </ConfirmButton>
  </div>
</SettingCard>

<SettingCard title='Reset extensions' description='Reload fetches extension code again and restarts the app. Remove All deletes every extension you added.'>
  <div class='d-inline-flex flex-column' style='gap: 0.5rem;'>
    <ConfirmButton click={() => cache.resetExtensions()} class='ui-btn ui-btn-primary' primaryClass='px-30' confirmText='Confirm Reload' confirmClass='ui-btn-danger-quiet long-button' cancelClass='ui-btn-quiet long-button' actionClass='d-inline-flex d-md-block'>
      <span class='text-truncate'>Reload Extensions</span>
    </ConfirmButton>
    <ConfirmButton click={() => cache.resetExtensions(false).then(() => extensionManager.reloadExtensions().then(() => toast.success('Extensions removed', { duration: 5_000 })))} class='ui-btn ui-btn-danger' primaryClass='px-30' confirmText='Confirm Remove All' confirmClass='ui-btn-danger-quiet long-button' cancelClass='ui-btn-quiet long-button' actionClass='d-inline-flex d-md-block'>
      <span class='text-truncate'>Remove All Extensions</span>
    </ConfirmButton>
  </div>
</SettingCard>

<SettingCard title='Reset show data' description='Clears saved show and list data, not settings or extensions. Restarts the app.'>
  <div class='d-inline-flex flex-column'>
    <ConfirmButton click={() => cache.resetCaches()} class='ui-btn ui-btn-primary' primaryClass='px-30' confirmText='Confirm Reset' confirmClass='ui-btn-danger-quiet long-button' cancelClass='ui-btn-quiet long-button' actionClass='d-inline-flex d-md-block'>
      <span class='text-truncate'>Reset Show Data</span>
    </ConfirmButton>
  </div>
</SettingCard>

<h4 class='mb-10 font-weight-bold'>Troubleshooting</h4>

<SettingCard title='App and device info' description='For bug reports.'>
  <button type='button' use:click={writeAppInfo} class='ui-btn ui-btn-primary'><span class='text-truncate'>Copy to Clipboard</span></button>
</SettingCard>

<SettingCard title='Show error details' description="Adds the full error text under the app's error messages, with a button to copy it. Useful when reporting a problem.">
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='show-error-details' bind:checked={settings.showErrorDetails} />
    <label for='show-error-details'>{settings.showErrorDetails ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
{#if !SUPPORTS.isWebOS}
<SettingCard title='Log output'>
  <div class='d-inline-flex flex-column' style='gap: 0.5rem;'>
    {#if !SUPPORTS.isTV}
      <button type='button' use:click={exportLog} class='ui-btn ui-btn-primary'><span class='text-truncate'>Save Log</span></button>
    {/if}
    <ConfirmButton click={resetLog} class='ui-btn ui-btn-danger' confirmText='Confirm Clear' confirmClass='ui-btn-danger-quiet long-button' cancelClass='ui-btn-quiet long-button' actionClass='d-inline-flex d-md-block'>
      <span class='text-truncate'>Clear Log</span>
    </ConfirmButton>
  </div>
</SettingCard>
{/if}

<SettingCard title='Logging levels' description='Choose which parts of the app write to the log.'>
  <SelectMenu variant='control' class='bg-dark mw-150 w-150' label='Logging levels' options={DEBUG_OPTIONS} bind:value={$debugStore} />
</SettingCard>

{#if !SUPPORTS.isAndroid && !SUPPORTS.isWebOS}
  <SettingCard title='Developer tools' description='For finding bugs. Never paste code someone sends you into them.'>
    <div class='d-inline-flex flex-column' style='gap: 0.5rem;'>
      <button type='button' use:click={() => ELECTRON.openDevTools()} class='ui-btn ui-btn-primary'><span class='text-truncate'>Open for Interface</span></button>
      <button type='button' use:click={() => ELECTRON.openTorrentDevTools()} class='ui-btn ui-btn-primary'><span class='text-truncate'>Open for Downloads</span></button>
    </div>
  </SettingCard>
{/if}

{#if !SUPPORTS.isTV}
  <ChangelogTab {version} class='d-lg-none' />
{/if}
{/if}

<style>
  .backup-btn-row {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.5rem;
    width: 100%;
  }
  .backup-btn-row > .ui-btn {
    width: 100%;
    min-width: 0;
  }
</style>
