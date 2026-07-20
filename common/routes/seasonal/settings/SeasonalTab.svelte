<script>
  import { Eraser } from 'lucide-svelte'
  import { click } from '@/modules/lib/click.js'
  import { toast } from 'svelte-sonner'
  import SettingCard from '@/routes/settings/components/SettingCard.svelte'
  import PerShowOverridesPanel from '@/routes/seasonal/components/PerShowOverridesPanel.svelte'
  import { settings as settingsStore } from '@/modules/settings.js'
  import { DEFAULT_SEASONAL } from '@/modules/seasonal/defaults.js'
  import { COMMON, SEASONAL } from '@/modules/bridge.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { checkNow } from '@/modules/seasonal/grab/client.js'
  import { exportGrabRules, parseGrabRulesImport } from '@/modules/seasonal/grab/notify.js'
  import { copyToClipboard } from '@/modules/lib/clipboard.js'

  /** @type {typeof import('@/modules/util.js').defaults & { seasonal?: import('@/modules/seasonal/types.js').SeasonalSettings }} */
  export let settings
  export let requestFileAccess = () => {}

  $: if (!settings.seasonal) settings.seasonal = { ...DEFAULT_SEASONAL }
  $: quiet = settings.seasonal.quietHours || { start: '01:00', end: '08:00' }
  $: quietEnabled = !!settings.seasonal.quietHours

  let checking = false

  /** Reassign so simple-store subscribers (feature flags, cache) see the change. */
  function persist () {
    settingsStore.value = {
      ...settingsStore.value,
      seasonal: { ...settings.seasonal, perShow: { ...(settings.seasonal.perShow || {}) } }
    }
    try {
      SEASONAL.settingsUpdated(settings.seasonal)
    } catch (_) {}
  }

  async function runCheckNow () {
    checking = true
    try {
      await checkNow({ manual: true })
    } finally {
      checking = false
    }
  }

  function setDownloadPath () {
    COMMON.pickFolder('Select AutoGrab download location').then(({ path, cancelled = false }) => {
      if (cancelled) {
        toast.warning('No Path Selected', {
          description: 'AutoGrab download location was not changed',
          duration: 5_000
        })
        return
      }
      const apply = () => {
        settings.seasonal.downloadPath = path
        persist()
      }
      if (SUPPORTS.isAndroid) requestFileAccess(path, apply)
      else apply()
    })
  }

  function clearDownloadPath () {
    settings.seasonal.downloadPath = ''
    persist()
  }

  function exportRules () {
    copyToClipboard(JSON.stringify(exportGrabRules(settings.seasonal), null, 2), 'grab rules')
  }

  async function importRules () {
    try {
      const text = await navigator.clipboard.readText()
      const parsed = parseGrabRulesImport(text)
      if (!parsed.ok) {
        toast.error('Import failed', {
          description: parsed.reason === 'wrong_kind'
            ? 'Clipboard JSON is not Shiru grab rules.'
            : 'Clipboard does not contain valid grab-rules JSON.',
          duration: 5_000
        })
        return
      }
      settings.seasonal = {
        ...settings.seasonal,
        ...parsed.patch,
        perShow: parsed.patch.perShow != null
          ? { ...(settings.seasonal.perShow || {}), ...parsed.patch.perShow }
          : settings.seasonal.perShow
      }
      persist()
      toast.success('Grab rules imported')
    } catch (e) {
      toast.error('Import failed', {
        description: e?.message || 'Could not read clipboard JSON.',
        duration: 5_000
      })
    }
  }
</script>

<h4 class="mb-10 font-weight-bold">Seasonal</h4>
<p class="text-muted mb-20">
  Seasonal mode turns the home page into a catch-up wall for shows on your list.
  AutoGrab searches Nyaa for your next unwatched episode and stages matches into Shiru’s torrent queue.
</p>

<SettingCard title="Enable Seasonal Mode" description="When on, Home uses the seasonal Airing wall instead of the default discovery home. Turn off anytime to restore stock Shiru.">
  <div class="custom-switch fit-content">
    <input
      type="checkbox"
      id="seasonal-enabled"
      checked={settings.seasonal.enabled}
      on:change={(e) => {
        settings.seasonal.enabled = e.currentTarget.checked
        persist()
      }}
    />
    <label for="seasonal-enabled">{settings.seasonal.enabled ? 'On' : 'Off'}</label>
  </div>
</SettingCard>

{#if settings.seasonal.enabled}
  <SettingCard title="Home Mode" description="Seasonal shows the missed-episodes poster wall. Stock keeps the normal home sections.">
    <select
      class="form-control bg-dark w-160 mw-full text-truncate"
      value={settings.seasonal.homeMode}
      on:change={(e) => {
        settings.seasonal.homeMode = /** @type {'seasonal' | 'stock'} */ (e.currentTarget.value)
        persist()
      }}
    >
      <option value="seasonal">Seasonal</option>
      <option value="stock">Stock</option>
    </select>
  </SettingCard>

  <SettingCard title="Schedule View" description="Week shows a Livechart-style Mon–Sun timetable of episodes from your list. Stock keeps Shiru’s default schedule list.">
    <select
      class="form-control bg-dark w-160 mw-full text-truncate"
      value={settings.seasonal.scheduleView}
      on:change={(e) => {
        settings.seasonal.scheduleView = /** @type {'week' | 'stock'} */ (e.currentTarget.value)
        persist()
      }}
    >
      <option value="stock">Stock</option>
      <option value="week">Week</option>
    </select>
  </SettingCard>

  <SettingCard title="List Statuses" description="Which list statuses feed the Airing / missed wall.">
    <div class="d-flex flex-column gap-2">
      {#each [['CURRENT', 'Watching'], ['REPEATING', 'Rewatching'], ['PLANNING', 'Planning']] as [value, label]}
        <div class="custom-checkbox">
          <input
            type="checkbox"
            id="seasonal-status-{value}"
            checked={settings.seasonal.listStatuses.includes(value)}
            on:change={(e) => {
              const checked = e.currentTarget.checked
              const set = new Set(settings.seasonal.listStatuses)
              if (checked) set.add(value)
              else set.delete(value)
              settings.seasonal.listStatuses = [...set]
              persist()
            }}
          />
          <label for="seasonal-status-{value}">{label}</label>
        </div>
      {/each}
    </div>
  </SettingCard>

  <h5 class="mt-30 mb-10 font-weight-bold">AutoGrab</h5>
  <p class="text-muted mb-15 font-size-13">
    Searches Nyaa for <code>progress+1</code> on your list and stages matches into Shiru’s torrent queue.
  </p>

  <SettingCard title="Enable AutoGrab" description="Periodically search Nyaa for the next episode you need. Manual Check now always works when Seasonal is on.">
    <div class="custom-switch fit-content">
      <input
        type="checkbox"
        id="seasonal-autograb"
        checked={settings.seasonal.autoGrab}
        on:change={(e) => {
          settings.seasonal.autoGrab = e.currentTarget.checked
          persist()
        }}
      />
      <label for="seasonal-autograb">{settings.seasonal.autoGrab ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>

  <SettingCard title="Grab Notifications" description="Notify when an AutoGrab download becomes ready. Skipped during quiet hours. Air reminders still use Interface → Release notifications.">
    <div class="custom-switch fit-content">
      <input
        type="checkbox"
        id="seasonal-grab-notify"
        checked={settings.seasonal.grabNotify !== false}
        on:change={(e) => {
          settings.seasonal.grabNotify = e.currentTarget.checked
          persist()
        }}
      />
      <label for="seasonal-grab-notify">{settings.seasonal.grabNotify !== false ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>

  <SettingCard title="Poll Interval" description="Seconds between automatic sweeps (minimum 60). Quiet hours skip auto polls.">
    <input
      class="form-control bg-dark w-120"
      type="number"
      min="60"
      step="30"
      value={settings.seasonal.pollIntervalSec}
      on:change={(e) => {
        const n = Number(e.currentTarget.value)
        settings.seasonal.pollIntervalSec = Number.isFinite(n) ? Math.max(60, Math.floor(n)) : 300
        persist()
      }}
    />
  </SettingCard>

  <SettingCard title="Quiet Hours" description="Skip automatic polls in this local time window. Manual Check now still runs.">
    <div class="d-flex flex-column gap-2">
      <div class="custom-switch fit-content mb-5">
        <input
          type="checkbox"
          id="seasonal-quiet-enabled"
          checked={quietEnabled}
          on:change={(e) => {
            if (e.currentTarget.checked) {
              settings.seasonal.quietHours = { start: quiet.start || '01:00', end: quiet.end || '08:00' }
            } else {
              settings.seasonal.quietHours = null
            }
            persist()
          }}
        />
        <label for="seasonal-quiet-enabled">{quietEnabled ? 'On' : 'Off'}</label>
      </div>
      {#if quietEnabled}
        <div class="d-flex align-items-center gap-2 flex-wrap">
          <label class="text-muted font-size-12 mb-0" for="seasonal-quiet-start">From</label>
          <input
            id="seasonal-quiet-start"
            class="form-control bg-dark w-120"
            type="time"
            value={quiet.start}
            on:change={(e) => {
              settings.seasonal.quietHours = { ...quiet, start: e.currentTarget.value }
              persist()
            }}
          />
          <label class="text-muted font-size-12 mb-0" for="seasonal-quiet-end">To</label>
          <input
            id="seasonal-quiet-end"
            class="form-control bg-dark w-120"
            type="time"
            value={quiet.end}
            on:change={(e) => {
              settings.seasonal.quietHours = { ...quiet, end: e.currentTarget.value }
              persist()
            }}
          />
        </div>
      {/if}
    </div>
  </SettingCard>

  <SettingCard title="Check Now" description="Run one work-queue sweep immediately (bypasses quiet hours). Matches are staged into Shiru torrents.">
    <button
      type="button"
      class="btn btn-primary"
      disabled={checking}
      on:click={runCheckNow}
    >
      {checking ? 'Checking…' : 'Check now'}
    </button>
  </SettingCard>

  <SettingCard title="Backfill Per Sweep" description="How many missing aired episodes to queue per show (1 = only progress+1). Higher values use more Nyaa searches.">
    <input
      class="form-control bg-dark w-120"
      type="number"
      min="1"
      max="10"
      step="1"
      value={settings.seasonal.backfillMax ?? 1}
      on:change={(e) => {
        const n = Number(e.currentTarget.value)
        settings.seasonal.backfillMax = Number.isFinite(n) ? Math.min(10, Math.max(1, Math.floor(n))) : 1
        persist()
      }}
    />
  </SettingCard>

  <SettingCard title="Skim Global Nyaa RSS" description="After per-target search, also skim the global anime RSS once per poll for exact next-episode hits.">
    <div class="custom-switch fit-content">
      <input
        type="checkbox"
        id="seasonal-skim"
        checked={settings.seasonal.skimRss !== false}
        on:change={(e) => {
          settings.seasonal.skimRss = e.currentTarget.checked
          persist()
        }}
      />
      <label for="seasonal-skim">{settings.seasonal.skimRss !== false ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>

  <SettingCard title="Preferred Groups" description="Comma-separated fansub groups in priority order — first listed wins (e.g. SubsPlease, Erai-raws). AutoGrab tries each group top-to-bottom before falling through resolutions.">
    <input
      class="form-control bg-dark w-md-400 w-full"
      type="text"
      value={settings.seasonal.groups.join(', ')}
      on:change={(e) => {
        settings.seasonal.groups = e.currentTarget.value
          .split(',')
          .map((g) => g.trim())
          .filter(Boolean)
        persist()
      }}
    />
  </SettingCard>

  <SettingCard title="Blacklist Groups" description="Comma-separated fansub groups AutoGrab never accepts. A per-show preferred group still overrides the blacklist for that show.">
    <input
      class="form-control bg-dark w-md-400 w-full"
      type="text"
      value={(settings.seasonal.blacklistGroups || []).join(', ')}
      placeholder="e.g. HorribleSubs, FFF"
      on:change={(e) => {
        settings.seasonal.blacklistGroups = e.currentTarget.value
          .split(',')
          .map((g) => g.trim())
          .filter(Boolean)
        persist()
      }}
    />
  </SettingCard>

  <SettingCard title="Trusted Only" description="Require Nyaa trusted uploads.">
    <div class="custom-switch fit-content">
      <input
        type="checkbox"
        id="seasonal-trusted"
        checked={settings.seasonal.trustedOnly}
        on:change={(e) => {
          settings.seasonal.trustedOnly = e.currentTarget.checked
          persist()
        }}
      />
      <label for="seasonal-trusted">{settings.seasonal.trustedOnly ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>

  <SettingCard title="Allow Remakes" description="Accept Nyaa remake-flagged torrents.">
    <div class="custom-switch fit-content">
      <input
        type="checkbox"
        id="seasonal-remake"
        checked={settings.seasonal.allowRemake}
        on:change={(e) => {
          settings.seasonal.allowRemake = e.currentTarget.checked
          persist()
        }}
      />
      <label for="seasonal-remake">{settings.seasonal.allowRemake ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>

  <SettingCard title="Preferred Resolution" description="Preferred release resolution for AutoGrab.">
    <select
      class="form-control bg-dark w-120 mw-full text-truncate"
      value={settings.seasonal.resolution}
      on:change={(e) => {
        settings.seasonal.resolution = /** @type {any} */ (e.currentTarget.value)
        persist()
      }}
    >
      <option value="2160">2160p</option>
      <option value="1080">1080p</option>
      <option value="720">720p</option>
      <option value="">Any</option>
    </select>
  </SettingCard>

  <SettingCard title="AutoGrab Download Location" description="Where AutoGrab stages files. Leave empty to use the global Client → Download Location. Persist Files is enabled automatically when AutoGrab enqueues.">
    <div class="input-group mw-100 w-400 mw-full">
      <div class="input-group-prepend">
        <button type="button" use:click={setDownloadPath} class="btn btn-primary input-group-append d-flex align-items-center justify-content-center" title="Select AutoGrab download folder">
          <span>Select Folder</span>
        </button>
      </div>
      {#if !SUPPORTS.isAndroid}
        <input type="url" class="form-control bg-dark mw-100 text-truncate" readonly value={settings.seasonal.downloadPath || ''} placeholder="Same as Client download location" />
      {:else}
        <input type="text" class="form-control bg-dark mw-100 text-truncate" value={settings.seasonal.downloadPath || ''} disabled={true} placeholder="Same as Client download location" />
      {/if}
      <div class="input-group-prepend">
        <button type="button" use:click={clearDownloadPath} disabled={!settings.seasonal.downloadPath} class="btn btn-danger btn-square input-group-append px-5 d-flex align-items-center" title="Use global download location">
          <Eraser size="1.8rem" />
        </button>
      </div>
    </div>
  </SettingCard>

  <h5 class="mt-30 mb-10 font-weight-bold">Continue Watching</h5>
  <p class="text-muted mb-15 font-size-13">
    Default sorting for the Continue Watching wall on Seasonal home. You can also change this from the section header.
  </p>

  <SettingCard title="Continue Watching Sort" description="On disk · recent (default) pins downloaded next episodes, then sorts by last watch / list update. Other modes: most behind, A–Z, or episodes watched.">
    <select
      class="form-control bg-dark w-200 mw-full text-truncate"
      value={settings.seasonal.catchUpSort || 'recent'}
      on:change={(e) => {
        settings.seasonal.catchUpSort = /** @type {'recent' | 'behind' | 'title' | 'watched'} */ (e.currentTarget.value)
        persist()
      }}
    >
      <option value="recent">On disk · recent</option>
      <option value="behind">Most behind</option>
      <option value="title">A–Z</option>
      <option value="watched">Episodes watched</option>
    </select>
  </SettingCard>

  <SettingCard title="Import / Export Grab Rules" description="Clipboard JSON of preferred groups, trusted/remake/resolution, and per-show search fixes. Does not include ledger or download history.">
    <div class="d-flex flex-column">
      <button type="button" use:click={exportRules} class="btn btn-primary d-flex align-items-center justify-content-center">
        <span class="text-truncate">Export to Clipboard</span>
      </button>
      <button type="button" use:click={importRules} class="btn btn-primary mt-5 d-flex align-items-center justify-content-center">
        <span class="text-truncate">Import from Clipboard</span>
      </button>
    </div>
  </SettingCard>

  <h5 class="mt-30 mb-10 font-weight-bold">Fix the search</h5>
  <p class="text-muted mb-15 font-size-13">
    Teach AutoGrab per-show Nyaa titles, preferred groups, and episode numbering — or use Find on Nyaa to infer them.
  </p>
  <PerShowOverridesPanel mode="embedded" forceOpen={true} />
{/if}
