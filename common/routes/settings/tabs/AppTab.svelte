<script context='module'>
  import { click } from '@/modules/lib/click.js'
  import { cache, caches } from '@/modules/cache.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { COMMON, ELECTRON, TORRENT } from '@/modules/bridge.js'
  import { hideSecrets, withoutSecrets, keepLocalSecrets } from '@/modules/settingsSecrets.js'
  import { toast } from 'svelte-sonner'

  async function importSettings() {
    try {
      const imported = JSON.parse(await navigator.clipboard.readText())
      if (!imported || typeof imported !== 'object' || Array.isArray(imported)) throw new Error('The clipboard holds no settings')
      // A backup carries no passwords or keys: the ones on this device stay.
      await cache.write(caches.GENERAL, 'settings', keepLocalSecrets(imported, cache.getEntry(caches.GENERAL, 'settings')))
      location.reload()
    } catch (error) {
      toast.error('Import failed', {
        description: 'The clipboard does not hold copied settings.',
        duration: 5_000
      })
    }
  }

  function exportLog() {
    COMMON.exportLog().then(({ error, cancelled = false }) => {
      if (error) {
        toast.error('Log Not Saved', {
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
  import { onDestroy } from 'svelte'
  import { updateState } from '@/modals/UpdateModal.svelte'
  import { platformMap } from '@/routes/settings/SettingsPage.svelte'
  import SettingCard from '@/routes/settings/components/SettingCard.svelte'
  import { resetNotifications } from '@/modules/notification/manager.js'
  import ChangelogTab from '@/routes/settings/tabs/ChangelogTab.svelte'
  import ConfirmButton from '@/components/inputs/ConfirmButton.svelte'
  import { extensionManager } from '@/modules/extensions/manager.js'
  import { modal } from '@/modules/navigation.js'
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import semver from 'semver'
  import Debug from 'debug'

  export let debugStore

  const debug = Debug('ui:app-settings')
  // The release-picker bench is a developer tool: only a development build carries it.
  const openPickerBench = process.env.NODE_ENV === 'development' ? () => import('@/modules/debug/pickerBench.js').then(m => m.openBench()) : null
  let debugPrev = null

  export let version = ''
  export let settings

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
    if (value && debugPrev === '') setTimeout(() => debug('Current Settings: ', JSON.stringify(hideSecrets(settings))))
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
        settings: hideSecrets(settings)
      }
      copyToClipboard(JSON.stringify(deviceInfo, null, 2), 'device info')
    })
  }
</script>
<h4 class='mb-10 font-weight-bold'>App</h4>

<SettingCard title='About This App' description='Not sure what a setting does? Leave it as default. Some settings require the app to be restarted to take effect.' class='d-lg-none'>
  <div class='d-flex flex-column'>
    <span class='text-nowrap'>{version ? `v${version} ${semver.prerelease(version) ? `(Nightly)` : ``}` : ``} {platformMap[COMMON.getPlatformInfo().platform] || ''} {COMMON.getPlatformInfo().arch || ''} {capitalize(COMMON.getPlatformInfo().session) || ''}</span>
    <button type='button' use:click={() => { toast('The update will be ready shortly.') }} class='btn btn-primary mt-5 d-none align-items-center justify-content-center' style='background-color: var(--tertiary-color-light);' class:d-flex={$updateState === 'downloading'}><span class='text-truncate'>Update Downloading...</span></button>
    <button type='button' use:click={() => { if ($updateState !== 'ready') updateState.set('ready'); else modal.open(modal.UPDATE_PROMPT) }} class='btn btn-primary mt-5 d-none align-items-center justify-content-center bg-success-light' class:d-flex={$updateState === 'ready' || $updateState === 'ignored' || $updateState === 'aborted'}><span class='text-truncate'>Update Available!</span></button>
  </div>
</SettingCard>

<SettingCard title='Update Channel' description="Nightly gets early builds that may have bugs. You can't go back to an older stable version.">
  <div>
    <select class='form-control bg-dark mw-150 w-150 text-truncate' bind:value={settings.updateChannel}>
      <option value='stable'>Stable</option>
      <option value='nightly'>Nightly (Beta)</option>
    </select>
  </div>
</SettingCard>

{#if !SUPPORTS.isAndroid}
  <SettingCard title='Exit Action' description='What the close button does.'>
    <div>
      <select class='form-control bg-dark mw-150 w-150 text-truncate' bind:value={settings.closeAction}>
        <option value='Prompt'>Ask each time</option>
        <option value='Minimize'>Minimize</option>
        <option value='Close'>Exit</option>
      </select>
    </div>
  </SettingCard>
{/if}

<SettingCard title='Offline Sync' description='Sync list changes made offline once you reconnect.'>
  <div class='custom-switch fit-content'>
    <input type='checkbox' id='offline-sync' bind:checked={settings.offlineSync} />
    <label for='offline-sync'>{settings.offlineSync ? 'On' : 'Off'}</label>
  </div>
</SettingCard>

<SettingCard title='Pop-up Messages' description='Which pop-up messages the app shows.'>
  <select class='form-control bg-dark mw-220 w-220 text-truncate' bind:value={settings.toasts}>
    <option value='All' selected>All</option>
    <option value='Warnings / Successes'>Warnings and successes</option>
    <option value='Errors'>Errors only</option>
    <option value='None'>None</option>
  </select>
</SettingCard>

<SettingCard title='Show Details' description='Full loads more about each show at once: pages load slower, but the app asks AniList less often later.'>
  <div>
    <select class='form-control bg-dark mw-180 w-180 text-truncate' bind:value={settings.queryComplexity}>
      <option value='Complex'>Full (slower)</option>
      <option value='Simple'>Basic (faster)</option>
    </select>
  </div>
</SettingCard>

<h4 class='mb-10 font-weight-bold'>Reset</h4>

<SettingCard title='Settings Backup' description='Copy your settings to the clipboard, load them from it, or reset them to the defaults. Passwords and keys are left out of the copy, and loading settings keeps the ones on this device.'>
  <div class='d-inline-flex flex-column'>
    <button use:click={() => copyToClipboard(JSON.stringify(withoutSecrets(cache.getEntry(caches.GENERAL, 'settings'))), 'settings')} class='btn btn-primary d-flex align-items-center justify-content-center' type='button'><span class='text-truncate'>Export to Clipboard</span></button>
    <button use:click={importSettings} class='btn btn-primary mt-5 d-flex align-items-center justify-content-center' type='button'><span class='text-truncate'>Import from Clipboard</span></button>
    <ConfirmButton click={() => resetSettings()} class='btn btn-danger mt-5 d-flex align-items-center justify-content-center' confirmText='Confirm Reset' confirmClass='btn-danger-dim long-button' cancelClass='btn-secondary long-button' actionClass='d-inline-flex d-md-block'>
      <span class='text-truncate'>Reset to Defaults</span>
    </ConfirmButton>
  </div>
</SettingCard>

<SettingCard title='Reset Notifications' description='Clears all notifications. Older ones may show again.'>
  <div class='d-inline-flex flex-column'>
    <ConfirmButton click={() => { resetNotifications(); toast.success('Notifications reset') }} class='btn btn-primary d-flex align-items-center justify-content-center' confirmText='Confirm Reset' confirmClass='btn-danger-dim long-button' cancelClass='btn-secondary long-button' actionClass='d-inline-flex d-md-block'>
      <span class='text-truncate'>Reset Notifications</span>
    </ConfirmButton>
  </div>
</SettingCard>

<SettingCard title='Reset History' description='Clears episode progress, subtitle choices, volume boost and remembered releases.'>
  <div class='d-inline-flex flex-column'>
    <ConfirmButton click={() => cache.resetHistory().then(() => toast.success('History reset'))} class='btn btn-primary d-flex align-items-center justify-content-center' primaryClass='px-30' confirmText='Confirm Reset' confirmClass='btn-danger-dim long-button' cancelClass='btn-secondary long-button' actionClass='d-inline-flex d-md-block'>
      <span class='text-truncate'>Reset History</span>
    </ConfirmButton>
  </div>
</SettingCard>

<SettingCard title='Reset Extensions' description='Reload fetches extension code again and restarts the app. Remove All deletes every extension you added.'>
  <div class='d-inline-flex flex-column mb-5'>
    <ConfirmButton click={() => cache.resetExtensions()} class='btn btn-primary d-flex align-items-center justify-content-center mt-5' primaryClass='px-30' confirmText='Confirm Reload' confirmClass='btn-danger-dim long-button' cancelClass='btn-secondary long-button' actionClass='d-inline-flex d-md-block'>
      <span class='text-truncate'>Reload Extensions</span>
    </ConfirmButton>
    <ConfirmButton click={() => cache.resetExtensions(false).then(() => extensionManager.reloadExtensions().then(() => toast.success('Extensions removed', { description: 'Every extension you added is gone.', duration: 5_000 })))} class='btn btn-danger d-flex align-items-center justify-content-center mt-5' primaryClass='px-30' confirmText='Confirm Remove All' confirmClass='btn-danger-dim long-button' cancelClass='btn-secondary long-button' actionClass='d-inline-flex d-md-block'>
      <span class='text-truncate'>Remove All Extensions</span>
    </ConfirmButton>
  </div>
</SettingCard>

<SettingCard title='Reset Show Data' description='Clears saved show and list data, not settings or extensions. Restarts the app.'>
  <div class='d-inline-flex flex-column'>
    <ConfirmButton click={() => cache.resetCaches()} class='btn btn-primary d-flex align-items-center justify-content-center' primaryClass='px-30' confirmText='Confirm Reset' confirmClass='btn-danger-dim long-button' cancelClass='btn-secondary long-button' actionClass='d-inline-flex d-md-block'>
      <span class='text-truncate'>Reset Show Data</span>
    </ConfirmButton>
  </div>
</SettingCard>

<h4 class='mb-10 font-weight-bold'>Troubleshooting</h4>

<SettingCard title='App and Device Info' description='Copy app and device info for bug reports.'>
  <button type='button' use:click={writeAppInfo} class='btn btn-primary d-flex align-items-center justify-content-center'><span class='text-truncate'>Copy to Clipboard</span></button>
</SettingCard>

<SettingCard title='Log Output' description='Save the log to a file, or clear it.'>
  <div class='d-inline-flex flex-column'>
    <button type='button' use:click={exportLog} class='btn btn-primary d-flex align-items-center justify-content-center px-40'><span class='text-truncate'>Save Log</span></button>
    <ConfirmButton click={resetLog} class='btn btn-danger mt-5 d-flex align-items-center justify-content-center' confirmText='Confirm Clear' confirmClass='btn-danger-dim long-button' cancelClass='btn-secondary long-button' actionClass='d-inline-flex d-md-block'>
      <span class='text-truncate'>Clear Log</span>
    </ConfirmButton>
  </div>
</SettingCard>

<SettingCard title='Logging Levels' description='Choose which parts of the app write to the log.'>
  <select class='form-control bg-dark mw-150 w-150 text-truncate' bind:value={$debugStore}>
    <option value='' selected>None</option>
    <option value='*'>All</option>
    <option value='ui:*'>Interface</option>
    <option value='net:*'>Network</option>
    <option value='torrent:*'>Torrent</option>
    <option value='webtorrent:*,simple-peer,bittorrent-protocol,bittorrent-dht,bittorrent-lsd,torrent-discovery,bittorrent-tracker:*,ut_metadata,nat-pmp,nat-api'>WebTorrent</option>
    <option value='ui:*,torrent:*,net:*'>Full Stack</option>
  </select>
</SettingCard>

{#if COMMON.getPlatformInfo().development}
  <SettingCard title='Release Picker Bench' description='Opens the search modal for twenty test shows, one at a time; Alt+← / Alt+→ switch between them and the bar shows the expected pick (some should come back empty).'>
    <div class='d-flex align-items-center justify-content-end' style='gap: 10px'>
      <div class='custom-switch fit-content'>
        <input type='checkbox' id='debug-picker-bench' bind:checked={settings.debugPickerBench} />
        <label for='debug-picker-bench'>{settings.debugPickerBench ? 'On' : 'Off'}</label>
      </div>
      {#if settings.debugPickerBench}
        <button type='button' class='btn btn-secondary' on:click={() => openPickerBench?.()}>Open bench</button>
      {/if}
    </div>
  </SettingCard>
{/if}

{#if !SUPPORTS.isAndroid}
  <SettingCard title='Developer Tools' description='For finding bugs. Never paste code someone sends you into them.'>
    <div class='d-inline-flex flex-column'>
      <button type='button' use:click={() => ELECTRON.openDevTools()} class='btn btn-primary d-flex align-items-center justify-content-center'><span class='text-truncate'>Open for Interface</span></button>
      <button type='button' use:click={() => ELECTRON.openTorrentDevTools()} class='btn btn-primary mt-5 d-flex align-items-center justify-content-center'><span class='text-truncate'>Open for Downloads</span></button>
    </div>
  </SettingCard>
{/if}

<ChangelogTab {version} class='d-lg-none' />
