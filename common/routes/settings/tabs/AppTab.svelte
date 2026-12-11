<script context='module'>
  import { click } from '@/modules/lib/click.js'
  import { cache, caches } from '@/modules/cache.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { defaults as defaultSettings } from '@/modules/util.js'
  import { COMMON, ELECTRON, TORRENT } from '@/modules/bridge.js'
  import { hideSecrets, withoutSecrets, keepLocalSecrets, collectExtensionSecretKeys } from '@/modules/settingsSecrets.js'
  import { VALID_PRESET_THEMES } from '@/modules/themes.js'
  import { toast } from 'svelte-sonner'

  const VALID_CHINESE_ANIME = new Set(['all', 'popular', 'hide'])
  const DEVICE_LOCAL_SETTINGS_KEYS = ['playerPath', 'enableExternal', 'torrentPathNew', 'libraryFolders', 'screenshotFolder', 'remoteServer', 'doHURL', 'enableDoH', 'customCSS']
  const isTupleList = (v) => Array.isArray(v) && v.every((entry) => Array.isArray(entry) && typeof entry[0] === 'string')
  const isStringList = (v) => Array.isArray(v) && v.every((entry) => typeof entry === 'string')
  const getExtSecrets = () => collectExtensionSecretKeys(cache.getEntry(caches.EXTENSIONS, 'extensionSources'))

  async function applyImportedSettingsObj (imported) {
    if (!imported || typeof imported !== 'object' || Array.isArray(imported)) throw new Error('Invalid settings backup')
    const localSettings = cache.getEntry(caches.GENERAL, 'settings') || {}
    const sanitized = { ...imported }
    if ('rssFeedsNew' in sanitized && !isTupleList(sanitized.rssFeedsNew)) delete sanitized.rssFeedsNew
    if ('customSections' in sanitized && !isTupleList(sanitized.customSections)) delete sanitized.customSections
    if ('homeSections' in sanitized && !isTupleList(sanitized.homeSections)) delete sanitized.homeSections
    if ('trackers' in sanitized && !isStringList(sanitized.trackers)) delete sanitized.trackers
    if ('spoilerStatus' in sanitized && !isStringList(sanitized.spoilerStatus)) delete sanitized.spoilerStatus
    if ('presetTheme' in sanitized && !VALID_PRESET_THEMES.has(sanitized.presetTheme)) delete sanitized.presetTheme
    if ('chineseAnime' in sanitized && !VALID_CHINESE_ANIME.has(sanitized.chineseAnime)) delete sanitized.chineseAnime
    for (const [key, defVal] of Object.entries(defaultSettings)) {
      if (!(key in sanitized) || sanitized[key] === undefined) continue
      if (typeof defVal === 'boolean' && typeof sanitized[key] !== 'boolean') delete sanitized[key]
      else if (typeof defVal === 'number' && (typeof sanitized[key] !== 'number' || !Number.isFinite(sanitized[key]))) delete sanitized[key]
      else if (typeof defVal === 'string' && typeof sanitized[key] !== 'string') delete sanitized[key]
      else if (Array.isArray(defVal) && !Array.isArray(sanitized[key])) delete sanitized[key]
    }
    if (sanitized.font && typeof sanitized.font === 'object' && typeof sanitized.font.name === 'string') {
      sanitized.font = { ...sanitized.font, name: sanitized.font.name.replace(/['"\\{};\r\n<>]/g, '').slice(0, 128) }
    }
    // Never let an imported backup overwrite machine-local executables, filesystem paths, DNS resolvers, extension sources, or custom CSS.
    for (const localKey of DEVICE_LOCAL_SETTINGS_KEYS) {
      if (localKey in localSettings) sanitized[localKey] = localSettings[localKey]
      else delete sanitized[localKey]
    }
    // A backup carries no passwords or keys: the ones on this device stay.
    await cache.write(caches.GENERAL, 'settings', keepLocalSecrets(sanitized, localSettings, getExtSecrets()))
    location.reload()
  }

  async function importSettings() {
    try {
      const imported = JSON.parse(await navigator.clipboard.readText())
      await applyImportedSettingsObj(imported)
    } catch (error) {
      toast.error('Import failed', {
        raw: error,
        description: 'The clipboard does not hold copied settings.',
        duration: 5_000
      })
    }
  }

  async function exportSettingsFile (extSecrets) {
    try {
      const data = JSON.stringify(withoutSecrets(cache.getEntry(caches.GENERAL, 'settings'), extSecrets), null, 2) + '\n'
      const filename = `shiru-settings-${new Date().toISOString().slice(0, 10)}.json`
      if (SUPPORTS.isAndroid) {
        const fsMod = await import('@capacitor/filesystem')
        const { Filesystem, Directory, Encoding } = fsMod
        let savedLocation = ''
        try {
          await Filesystem.writeFile({ path: filename, data, directory: Directory.Documents, encoding: Encoding.UTF8, recursive: true })
          savedLocation = `Documents/${filename}`
        } catch {
          await Filesystem.writeFile({ path: filename, data, directory: Directory.Data, encoding: Encoding.UTF8, recursive: true })
          savedLocation = filename
        }
        toast.success('Settings exported to file', { description: `Saved as ${savedLocation}. Passwords and keys were omitted for safety.` })
        return
      }
      const blob = new Blob([data], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 4_000)
      toast.success('Settings exported to file', { description: 'Passwords and keys were omitted for safety.' })
    } catch (error) {
      toast.error('Export failed', { raw: error })
    }
  }

  async function importSettingsFile (event) {
    const file = event?.currentTarget?.files?.[0]
    if (!file) return
    try {
      const imported = JSON.parse(await file.text())
      await applyImportedSettingsObj(imported)
    } catch (error) {
      toast.error('Import failed', {
        raw: error,
        description: 'Choose a valid Shiru settings .json backup file.',
        duration: 5_000
      })
    } finally {
      if (event?.currentTarget) event.currentTarget.value = ''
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
          description: 'The log was saved.',
          duration: 5_000
        })
      }
    })
  }
  function resetLog() {
    COMMON.resetLog().then(({ success }) => {
      if (success) {
        toast.success('Log cleared', {
          description: 'The log is empty again.',
          duration: 5_000
        })
      } else {
        toast.error('Log not cleared', {
          description: 'The log could not be cleared.',
          duration: 10_000
        })
      }
    })
  }
</script>
<script>
  import { capitalize, defaults } from '@/modules/util.js'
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
  <div class='d-inline-flex flex-column' style='gap: 0.45rem;'>
    <button type='button' use:click={() => launchSetupWizard()} class='btn btn-primary d-flex align-items-center justify-content-center'>
      <span class='text-truncate'>Launch Setup</span>
    </button>
    <button type='button' use:click={() => launchSetupWizard({ advanced: true, step: 'advanced_gate' })} class='btn btn-secondary d-flex align-items-center justify-content-center'>
      <span class='text-truncate'>Media Server Setup</span>
    </button>
  </div>
</SettingCard>

{#if !SUPPORTS.isTV}
<SettingCard title='About this app' description='Not sure what a setting does? Leave it as default. Some settings require the app to be restarted to take effect.' class='d-lg-none'>
  <div class='d-flex flex-column'>
    <span class='text-nowrap'>{version ? `v${version} ${semver.prerelease(version) ? `(Nightly)` : ``}` : ``} {platformMap[COMMON.getPlatformInfo().platform] || ''} {COMMON.getPlatformInfo().arch || ''} {capitalize(COMMON.getPlatformInfo().session) || ''}</span>
    <button type='button' use:click={() => { toast('The update will be ready shortly.') }} class='btn btn-primary mt-5 d-none align-items-center justify-content-center' style='background-color: var(--tertiary-color-light);' class:d-flex={$updateState === 'downloading'}><span class='text-truncate'>Update Downloading...</span></button>
    <button type='button' use:click={() => { if ($updateState !== 'ready') updateState.set('ready'); else modal.open(modal.UPDATE_PROMPT) }} class='btn btn-primary mt-5 d-none align-items-center justify-content-center bg-success-light' class:d-flex={$updateState === 'ready' || $updateState === 'ignored' || $updateState === 'aborted'}><span class='text-truncate'>Update Available!</span></button>
  </div>
</SettingCard>
{/if}

<SettingCard title='Update channel' description="Nightly gets early builds that may have bugs. You can't go back to an older stable version.">
  <SelectMenu variant='control' class='bg-dark mw-150 w-150' label='Update channel' options={UPDATE_CHANNEL_OPTIONS} bind:value={settings.updateChannel} />
</SettingCard>

{#if !SUPPORTS.isAndroid}
  {#if loginItem.supported}
    <SettingCard title='Launch on system startup' description='Automatically start Shiru when you sign in to your PC so your TV and phone can always stream from it.'>
      <div class='d-flex flex-column' style='gap: 0.65rem;'>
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
        {#if loginItem.openAtLogin}
          <div class='custom-switch fit-content'>
            <input
              type='checkbox'
              id='start-minimized-tray'
              checked={loginItem.startMinimized}
              disabled={loginItemBusy}
              on:change={(e) => updateLoginItem(true, e.currentTarget.checked)}
            />
            <label for='start-minimized-tray' class='font-size-12 text-muted'>Start minimized to system tray</label>
          </div>
        {/if}
      </div>
    </SettingCard>
  {/if}
  <SettingCard title='Exit action' description='What the close button does.'>
    <SelectMenu variant='control' class='bg-dark mw-150 w-150' label='Exit action' options={CLOSE_ACTION_OPTIONS} bind:value={settings.closeAction} />
  </SettingCard>
{/if}

<SettingCard title='Offline sync' description='Sync list changes made offline once you reconnect.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='offline-sync' bind:checked={settings.offlineSync} />
    <label for='offline-sync'>{settings.offlineSync ? 'On' : 'Off'}</label>
  </div>
</SettingCard>

<LocalListCard />

{#if !simple}
<SettingCard title='Pop-up messages' description='Which pop-up messages the app shows.'>
  <SelectMenu variant='control' class='bg-dark mw-220 w-220' label='Pop-up messages' options={TOASTS_OPTIONS} bind:value={settings.toasts} />
</SettingCard>

<SettingCard title='Show details' description='Full loads more about each show at once: pages load slower, but the app asks AniList less often later.'>
  <SelectMenu variant='control' class='bg-dark mw-180 w-180' label='Show details' options={QUERY_COMPLEXITY_OPTIONS} bind:value={settings.queryComplexity} />
</SettingCard>
{/if}

<ForkCard />

<h4 class='mb-10 font-weight-bold'>Reset</h4>

<SettingCard title='Settings backup' description='Export or import settings as a .json file or via clipboard, or reset them to defaults. Passwords and keys are left out of backups, importing keeps the ones on this device, and resetting to defaults keeps your downloads, offline sync queue, and paired media server connection.'>
  <div class='d-inline-flex flex-column' style='gap: 0.45rem;'>
    <input type='file' accept='.json,application/json' class='d-none' bind:this={settingsFileInput} on:change={importSettingsFile} />
    <div class='backup-btn-row'>
      <button use:click={() => exportSettingsFile(getExtSecrets())} class='btn btn-primary d-flex align-items-center justify-content-center' type='button'><span class='text-truncate'>Export to File (.json)</span></button>
      <button on:click={() => settingsFileInput?.click()} class='btn btn-primary d-flex align-items-center justify-content-center' type='button'><span class='text-truncate'>Import from File</span></button>
    </div>
    <div class='backup-btn-row'>
      <button use:click={() => copyToClipboard(JSON.stringify(withoutSecrets(cache.getEntry(caches.GENERAL, 'settings'), getExtSecrets())), 'settings')} class='btn btn-secondary d-flex align-items-center justify-content-center' type='button'><span class='text-truncate'>Copy to Clipboard</span></button>
      <button use:click={importSettings} class='btn btn-secondary d-flex align-items-center justify-content-center' type='button'><span class='text-truncate'>Paste from Clipboard</span></button>
    </div>
    <ConfirmButton click={() => resetSettings()} class='btn btn-danger d-flex align-items-center justify-content-center' confirmText='Confirm Reset' confirmClass='btn-danger-dim long-button' cancelClass='btn-secondary long-button' actionClass='d-inline-flex d-md-block'>
      <span class='text-truncate'>Reset to Defaults</span>
    </ConfirmButton>
  </div>
</SettingCard>

{#if !simple}
<SettingCard title='Reset notifications' description='Clears all notifications. Older ones may show again.'>
  <div class='d-inline-flex flex-column'>
    <ConfirmButton click={() => { resetNotifications(); toast.success('Notifications reset') }} class='btn btn-primary d-flex align-items-center justify-content-center' confirmText='Confirm Reset' confirmClass='btn-danger-dim long-button' cancelClass='btn-secondary long-button' actionClass='d-inline-flex d-md-block'>
      <span class='text-truncate'>Reset Notifications</span>
    </ConfirmButton>
  </div>
</SettingCard>

<SettingCard title='Reset history' description='Clears episode progress, subtitle choices, volume boost and remembered downloads.'>
  <div class='d-inline-flex flex-column'>
    <ConfirmButton click={() => cache.resetHistory().then(() => toast.success('History reset'))} class='btn btn-primary d-flex align-items-center justify-content-center' primaryClass='px-30' confirmText='Confirm Reset' confirmClass='btn-danger-dim long-button' cancelClass='btn-secondary long-button' actionClass='d-inline-flex d-md-block'>
      <span class='text-truncate'>Reset History</span>
    </ConfirmButton>
  </div>
</SettingCard>

<SettingCard title='Reset extensions' description='Reload fetches extension code again and restarts the app. Remove All deletes every extension you added.'>
  <div class='d-inline-flex flex-column mb-5'>
    <ConfirmButton click={() => cache.resetExtensions()} class='btn btn-primary d-flex align-items-center justify-content-center mt-5' primaryClass='px-30' confirmText='Confirm Reload' confirmClass='btn-danger-dim long-button' cancelClass='btn-secondary long-button' actionClass='d-inline-flex d-md-block'>
      <span class='text-truncate'>Reload Extensions</span>
    </ConfirmButton>
    <ConfirmButton click={() => cache.resetExtensions(false).then(() => extensionManager.reloadExtensions().then(() => toast.success('Extensions removed', { description: 'Every extension you added is gone.', duration: 5_000 })))} class='btn btn-danger d-flex align-items-center justify-content-center mt-5' primaryClass='px-30' confirmText='Confirm Remove All' confirmClass='btn-danger-dim long-button' cancelClass='btn-secondary long-button' actionClass='d-inline-flex d-md-block'>
      <span class='text-truncate'>Remove All Extensions</span>
    </ConfirmButton>
  </div>
</SettingCard>

<SettingCard title='Reset show data' description='Clears saved show and list data, not settings or extensions. Restarts the app.'>
  <div class='d-inline-flex flex-column'>
    <ConfirmButton click={() => cache.resetCaches()} class='btn btn-primary d-flex align-items-center justify-content-center' primaryClass='px-30' confirmText='Confirm Reset' confirmClass='btn-danger-dim long-button' cancelClass='btn-secondary long-button' actionClass='d-inline-flex d-md-block'>
      <span class='text-truncate'>Reset Show Data</span>
    </ConfirmButton>
  </div>
</SettingCard>

<h4 class='mb-10 font-weight-bold'>Troubleshooting</h4>

<SettingCard title='App and device info' description='Copy app and device info for bug reports.'>
  <button type='button' use:click={writeAppInfo} class='btn btn-primary d-flex align-items-center justify-content-center'><span class='text-truncate'>Copy to Clipboard</span></button>
</SettingCard>

<SettingCard title='Show error details' description="Adds the full error text under the app's error messages, with a button to copy it. Useful when reporting a problem.">
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='show-error-details' bind:checked={settings.showErrorDetails} />
    <label for='show-error-details'>{settings.showErrorDetails ? 'On' : 'Off'}</label>
  </div>
</SettingCard>
<SettingCard title='Log output' description='Save the log to a file, or clear it.'>
  <div class='d-inline-flex flex-column'>
    <button type='button' use:click={exportLog} class='btn btn-primary d-flex align-items-center justify-content-center'><span class='text-truncate'>Save Log</span></button>
    <ConfirmButton click={resetLog} class='btn btn-danger mt-5 d-flex align-items-center justify-content-center' confirmText='Confirm Clear' confirmClass='btn-danger-dim long-button' cancelClass='btn-secondary long-button' actionClass='d-inline-flex d-md-block'>
      <span class='text-truncate'>Clear Log</span>
    </ConfirmButton>
  </div>
</SettingCard>

<SettingCard title='Logging levels' description='Choose which parts of the app write to the log.'>
  <SelectMenu variant='control' class='bg-dark mw-150 w-150' label='Logging levels' options={DEBUG_OPTIONS} bind:value={$debugStore} />
</SettingCard>

{#if !SUPPORTS.isAndroid}
  <SettingCard title='Developer tools' description='For finding bugs. Never paste code someone sends you into them.'>
    <div class='d-inline-flex flex-column'>
      <button type='button' use:click={() => ELECTRON.openDevTools()} class='btn btn-primary d-flex align-items-center justify-content-center'><span class='text-truncate'>Open for Interface</span></button>
      <button type='button' use:click={() => ELECTRON.openTorrentDevTools()} class='btn btn-primary mt-5 d-flex align-items-center justify-content-center'><span class='text-truncate'>Open for Downloads</span></button>
    </div>
  </SettingCard>
{/if}

{#if !SUPPORTS.isTV}
  <ChangelogTab {version} class='d-lg-none' />
{/if}
{/if}

<style>
  .backup-btn-row {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }
</style>
