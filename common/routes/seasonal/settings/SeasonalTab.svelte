<script>
  import { Eraser, ChevronUp, ChevronDown } from 'lucide-svelte'
  import { click } from '@/modules/lib/click.js'
  import { toast } from 'svelte-sonner'
  import SettingCard from '@/routes/settings/components/SettingCard.svelte'
  import PerShowOverridesPanel from '@/routes/seasonal/components/PerShowOverridesPanel.svelte'
  import { settings as settingsStore } from '@/modules/settings.js'
  import { DEFAULT_SEASONAL } from '@/modules/seasonal/defaults.js'
  import { COMMON, SEASONAL } from '@/modules/bridge.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { exportGrabRules, parseGrabRulesImport } from '@/modules/seasonal/grab/grabRules.js'
  import { copyToClipboard } from '@/modules/lib/clipboard.js'

  /** @type {typeof import('@/modules/util.js').defaults & { seasonal?: import('@/modules/seasonal/types.js').SeasonalSettings }} */
  export let settings
  export let requestFileAccess = () => {}

  $: if (!settings.seasonal) settings.seasonal = { ...DEFAULT_SEASONAL }
  $: if (!settings.seasonal.usenet) settings.seasonal.usenet = { ...DEFAULT_SEASONAL.usenet }
  $: quiet = settings.seasonal.quietHours || { start: '01:00', end: '08:00' }
  $: quietEnabled = !!settings.seasonal.quietHours

  let usenetSetupOpen = false
  /** The built-in downloader's news-server account (`usenet.provider`). @param {Record<string, any>} patch */
  function setProvider (patch) {
    settings.seasonal.usenet = { ...settings.seasonal.usenet, provider: { ...DEFAULT_SEASONAL.usenet.provider, ...(settings.seasonal.usenet.provider || {}), ...patch } }
    persist()
  }
  /** The Trusted Releases list. A group is trusted by the name in the release alone (owner 2026-11-04 asked whether adding one warns
   * that anyone can upload under it): each change that adds a name says so once. @param {string} text */
  function setTrustedGroups (text) {
    const before = new Set((settings.seasonal.trustedGroups || []).map((g) => g.toLowerCase()))
    const list = text.split(',').map((g) => g.trim()).filter(Boolean)
    const added = list.filter((g) => !before.has(g.toLowerCase()))
    settings.seasonal.trustedGroups = list
    persist()
    if (added.length) {
      toast(added.length === 1 ? `${added[0]} is trusted by name` : `${added.length} groups are trusted by name`, {
        description: 'Anyone can upload under that name. Safety checks still run.',
        duration: 5_000
      })
    }
  }
  /** Reassign so simple-store subscribers (feature flags, cache) see the change. */
  function persist () {
    settingsStore.value = {
      ...settingsStore.value,
      seasonal: {
        ...settings.seasonal,
        perShow: { ...(settings.seasonal.perShow || {}) },
        usenet: { ...(settings.seasonal.usenet || {}) }
      }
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

<h4 class="mb-10 font-weight-bold">Seasonal Home</h4>
<SettingCard title="Enable Seasonal Mode" description="A home page of the shows you are catching up on, a week schedule, and AutoGrab to download new episodes.">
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
  <SettingCard title="Home Mode" description="Seasonal shows your list as posters to catch up on. Normal keeps the usual home sections.">
    <select
      class="form-control bg-dark w-160 mw-full text-truncate"
      value={settings.seasonal.homeMode}
      on:change={(e) => {
        settings.seasonal.homeMode = /** @type {'seasonal' | 'stock'} */ (e.currentTarget.value)
        persist()
      }}
    >
      <option value="seasonal">Seasonal</option>
      <option value="stock">Normal</option>
    </select>
  </SettingCard>

  <SettingCard title="Schedule View" description="Week shows a Monday to Sunday timetable of your list. Normal keeps the usual schedule.">
    <select
      class="form-control bg-dark w-160 mw-full text-truncate"
      value={settings.seasonal.scheduleView}
      on:change={(e) => {
        settings.seasonal.scheduleView = /** @type {'week' | 'stock'} */ (e.currentTarget.value)
        persist()
      }}
    >
      <option value="week">Week</option>
      <option value="stock">Normal</option>
    </select>
  </SettingCard>

  <SettingCard title="List Statuses" description="Which of your lists appear on the Seasonal home.">
    <div class="d-flex flex-column status-list">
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

  <SettingCard title="Continue Watching Sort" description="Starting order of Continue Watching on the Seasonal home. On disk · recent puts downloaded next episodes first, then the most recently watched.">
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

  <h4 class="mb-10 font-weight-bold">AutoGrab</h4>
  <SettingCard title="Enable AutoGrab" description="Downloads the next unwatched episode of shows on your list as they air. Download missing on the Seasonal home works either way.">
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

  <SettingCard title="Check Interval" description="How often AutoGrab looks for new episodes. At least 60 seconds.">
    <div class="input-group w-150 mw-full">
      <input
        class="form-control text-right bg-dark"
        type="number"
        min="60"
        step="30"
        aria-label="Seconds between checks"
        value={settings.seasonal.pollIntervalSec}
        on:change={(e) => {
          const n = Number(e.currentTarget.value)
          settings.seasonal.pollIntervalSec = Number.isFinite(n) ? Math.max(60, Math.floor(n)) : 300
          persist()
        }}
      />
      <div class="input-group-append">
        <span class="input-group-text bg-dark">sec</span>
      </div>
    </div>
  </SettingCard>

  <SettingCard title="Quiet Hours" description="No automatic checks and no download notifications between these times.">
    <div class="d-flex align-items-center flex-wrap quiet-row">
      <div class="custom-switch fit-content">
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
        <label class="text-muted mb-0" for="seasonal-quiet-start">From</label>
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
        <label class="text-muted mb-0" for="seasonal-quiet-end">to</label>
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
      {/if}
    </div>
  </SettingCard>

  <SettingCard title="Episodes Per Check" description="How many missed episodes of one show AutoGrab downloads at a time. 1 takes only the next one.">
    <input
      class="form-control text-right bg-dark w-100 mw-full"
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

  <SettingCard title="Grab Notifications" description="Tell you when an AutoGrab download is ready to watch. Reminders for new episodes are under Interface → New Episode Notifications.">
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

  <SettingCard title="AutoGrab Download Location" description="Where AutoGrab saves episodes. Empty uses the Download Location in Client. AutoGrab turns on Persist Files, so its episodes are kept after you watch them.">
    <div class="input-group w-400 mw-full flex-nowrap">
      <div class="input-group-prepend">
        <button type="button" use:click={setDownloadPath} class="btn btn-primary input-group-append d-flex align-items-center justify-content-center">
          <span>Select Folder</span>
        </button>
      </div>
      {#if !SUPPORTS.isAndroid}
        <input type="url" class="form-control bg-dark mw-100 text-truncate" readonly value={settings.seasonal.downloadPath || ''} placeholder="Same as Client" />
      {:else}
        <input type="text" class="form-control bg-dark mw-100 text-truncate" value={settings.seasonal.downloadPath || ''} disabled={true} placeholder="Same as Client" />
      {/if}
      <div class="input-group-prepend">
        <button type="button" use:click={clearDownloadPath} disabled={!settings.seasonal.downloadPath} class="btn btn-danger btn-square input-group-append px-5 d-flex align-items-center" title="Use the Client folder">
          <Eraser size="1.8rem" />
        </button>
      </div>
    </div>
  </SettingCard>

  <h4 class="mb-10 font-weight-bold">Release Preferences</h4>
  <SettingCard title="Preferred Resolution" description="The resolution AutoGrab looks for first.">
    <select
      class="form-control bg-dark w-160 mw-full text-truncate"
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

  <SettingCard title="Preferred Download Size" description="Size per 24-minute episode; a pack counts only the episodes taken from it. Other sizes are still taken when nothing else fits.">
    <select
      class="form-control bg-dark w-250 mw-full text-truncate"
      value={settings.seasonal.autoGrabSize || ''}
      on:change={(e) => {
        settings.seasonal.autoGrabSize = /** @type {any} */ (e.currentTarget.value)
        persist()
      }}
    >
      <option value="standard">Standard, up to 1500 MB</option>
      <option value="mini">Small, under 500 MB</option>
      <option value="tiny">Tiny, under 300 MB</option>
      <option value="huge">Highest quality, over 1500 MB</option>
      <option value="">No preference</option>
    </select>
  </SettingCard>

  <SettingCard
    title="Preferred Groups"
    description={settings.seasonal.groupPriority === 'ladder'
      ? 'Fansub groups, comma-separated, best first. Blacklisted groups are never taken.'
      : 'Fansub groups you like, comma-separated. Groups not listed rank lower but are still taken. Blacklisted groups are never taken.'}
  >
    <input
      class="form-control bg-dark w-md-400 w-full"
      type="text"
      aria-label="Preferred groups"
      placeholder="e.g. SubsPlease, Erai-raws"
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

  <SettingCard title="Group Priority" description="All equal ranks your preferred groups the same. Ladder gives each group, in listed order, time to release an episode before the next one is taken.">
    <select
      id="group-priority-mode"
      class="form-control bg-dark w-160 mw-full text-truncate"
      value={settings.seasonal.groupPriority || 'equivalent'}
      on:change={(e) => {
        settings.seasonal.groupPriority = /** @type {any} */ (e.currentTarget.value)
        persist()
      }}
    >
      <option value="equivalent">All equal</option>
      <option value="ladder">Ladder</option>
    </select>
  </SettingCard>

  {#if settings.seasonal.groupPriority === 'ladder'}
    {@const step = settings.seasonal.groupLadderStepMins ?? 180}
    {@const hours = (mins) => `${(mins / 60).toFixed(mins % 60 ? 1 : 0)} h`}
    <SettingCard
      title="Ladder Step"
      description={settings.seasonal.groups.length > 1
        ? `How long each group has an episode to itself before the next one joins. Now: ${settings.seasonal.groups[0]} first, then ${settings.seasonal.groups.slice(1).map((g, i) => `${g} after ${hours((i + 1) * step)}`).join(', ')}. An episode none of them releases waits for you to pick one.`
        : settings.seasonal.groups.length === 1
          ? `How long each group has an episode to itself before the next one joins. ${settings.seasonal.groups[0]} is the only group listed, so nothing else is taken.`
          : 'How long each group has an episode to itself before the next one joins. No preferred groups are listed, so any group is taken.'}
    >
      <div class="input-group w-150 mw-full">
        <input
          id="group-ladder-step"
          class="form-control text-right bg-dark"
          type="number"
          min="5"
          max="1440"
          step="5"
          aria-label="Minutes per group"
          value={step}
          on:change={(e) => {
            const n = Number(e.currentTarget.value)
            settings.seasonal.groupLadderStepMins = Number.isFinite(n)
              ? Math.min(1440, Math.max(5, Math.round(n)))
              : 180
            persist()
          }}
        />
        <div class="input-group-append">
          <span class="input-group-text bg-dark">min</span>
        </div>
      </div>
    </SettingCard>
  {/if}

  <SettingCard title="Blacklist Groups" description="Fansub groups AutoGrab never takes, comma-separated. A group set for one show in Fix the search still wins for that show.">
    <input
      class="form-control bg-dark w-md-400 w-full"
      type="text"
      aria-label="Blacklisted groups"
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

  <!-- One trust setting (owner 2026-11-03: "only one level and one setting"): Nyaa's flag on the uploader, a release listed on SeaDex
       (owner 2026-11-06: "SeaDex is trusted (also make that clear in the trust settings)"), plus the groups the user adds by name
       ("a derived from name release group not like a trusted nyaa flag on an account"); safety checks run on all three. -->
  <SettingCard title="Trusted Releases" description="Trusted means a Nyaa trusted uploader, a release listed on SeaDex, or a group you add here. A group you add is matched only by the name in the release, so anyone can upload under it. Untrusted Downloads sets when AutoGrab takes the rest; safety checks run on every release.">
    <div class="d-flex flex-column fields w-md-400 w-full">
      <input
        class="form-control bg-dark w-full"
        type="text"
        id="seasonal-trusted-groups"
        aria-label="Trusted groups"
        value={(settings.seasonal.trustedGroups || []).join(', ')}
        placeholder="Trusted groups, e.g. ASW, Judas"
        on:change={(e) => setTrustedGroups(e.currentTarget.value)}
      />
      <div class="d-flex align-items-center fields">
        <label class="mb-0 text-nowrap" for="seasonal-allow-untrusted">Untrusted Downloads</label>
        <select
          class="form-control bg-dark w-160 mw-full text-truncate ml-auto"
          id="seasonal-allow-untrusted"
          value={settings.seasonal.allowUntrustedDownloads ? 'allow' : settings.seasonal.untrustedDownloads === 'never' ? 'never' : 'last'}
          on:change={(e) => {
            const value = /** @type {'allow' | 'last' | 'never'} */ (e.currentTarget.value)
            settings.seasonal.allowUntrustedDownloads = value === 'allow'
            settings.seasonal.untrustedDownloads = value
            persist()
          }}
        >
          <option value="never">Never</option>
          <option value="last">Last resort</option>
          <option value="allow">Allowed</option>
        </select>
      </div>
    </div>
  </SettingCard>

  <SettingCard title="Allow Re-encodes" description="Take a group's re-encode of another group's release. Often lower quality.">
    <div class="custom-switch fit-content">
      <input
        type="checkbox"
        id="seasonal-remake"
        checked={settings.seasonal.allowRemake !== false}
        on:change={(e) => {
          settings.seasonal.allowRemake = e.currentTarget.checked
          persist()
        }}
      />
      <label for="seasonal-remake">{settings.seasonal.allowRemake !== false ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>

  <SettingCard title="Import / Export Grab Rules" description="Copy these release preferences and your Fix the search changes as text, to move them to another computer. Download history is not included.">
    <div class="d-inline-flex flex-column">
      <button type="button" use:click={exportRules} class="btn btn-primary d-flex align-items-center justify-content-center">
        <span class="text-truncate">Export to Clipboard</span>
      </button>
      <button type="button" use:click={importRules} class="btn btn-primary mt-5 d-flex align-items-center justify-content-center">
        <span class="text-truncate">Import from Clipboard</span>
      </button>
    </div>
  </SettingCard>

  <SettingCard
    title="Fix the search"
    description="Change AutoGrab, the group or the episode numbering for one show. Also opens from a show's right-click menu."
    stacked={true}
    class="fix-search"
  >
    <div class="w-full" style="max-width: 52rem;">
      <PerShowOverridesPanel mode="embedded" forceOpen={true} />
    </div>
  </SettingCard>
{/if}

<!-- Usenet shows with Seasonal mode on or off: the release list's "Set up Usenet" opens this page for everyone, and a release
     list download needs no Seasonal mode. Hidden behind the switch, the button led to a page with nothing to set up. -->
<div class="usenet-settings">
  <h4 class="mb-10 font-weight-bold">Usenet</h4>
  <p class="text-muted mb-15 wm-1200">
    Optional. Download releases from Usenet as well as torrents, in the release list and with AutoGrab. You need a paid Usenet provider, or SABnzbd or NZBGet.
  </p>

  {#if !settings.seasonal.usenet?.enabled}
    <button
      type="button"
      class="btn setup-toggle bg-dark-light rounded px-20 mb-15 wm-1200 w-full d-flex align-items-center font-size-16 font-weight-semi-bold shadow-none border-0"
      aria-expanded={usenetSetupOpen}
      use:click={() => { usenetSetupOpen = !usenetSetupOpen }}
    >
      <span class="text-left text-truncate">Set up Usenet</span>
      <svelte:component this={usenetSetupOpen ? ChevronUp : ChevronDown} class="ml-auto flex-shrink-0" size="2.2rem" />
    </button>
  {/if}

  {#if settings.seasonal.usenet?.enabled || usenetSetupOpen}
    <SettingCard title="Enable Usenet" description="Turn on once a Usenet provider, SABnzbd or NZBGet is filled in below.">
      <div class="custom-switch fit-content">
        <input
          type="checkbox"
          id="seasonal-usenet"
          checked={!!settings.seasonal.usenet?.enabled}
          on:change={(e) => {
            settings.seasonal.usenet = { ...settings.seasonal.usenet, enabled: e.currentTarget.checked }
            if (e.currentTarget.checked) usenetSetupOpen = true
            persist()
          }}
        />
        <label for="seasonal-usenet">{settings.seasonal.usenet?.enabled ? 'On' : 'Off'}</label>
      </div>
    </SettingCard>

    <SettingCard title="Default Download Route" description="For a release that is both a torrent and on Usenet: which one a click in the search downloads, and which one AutoGrab takes when both are equally good.">
      <select
        class="form-control bg-dark w-250 mw-full text-truncate"
        value={settings.seasonal.usenet.preferDelivery || 'auto'}
        on:change={(e) => {
          settings.seasonal.usenet = {
            ...settings.seasonal.usenet,
            preferDelivery: /** @type {'auto'|'torrent'|'usenet'} */ (e.currentTarget.value)
          }
          persist()
        }}
      >
        <option value="auto">Auto (torrent if it has seeders)</option>
        <option value="torrent">Torrent</option>
        <option value="usenet">Usenet</option>
      </select>
    </SettingCard>

    <!-- Owner 2026-11-01: "What is a news provider? it does not explain that and for what it is needed". The built-in downloader reads
         these (`usenet.provider`, usenetReady.js); nothing could set them before. -->
    <SettingCard title="Usenet Provider" description="The paid account your Usenet downloads come from. With one, Shiru downloads them itself; without one, they go to SABnzbd or NZBGet." stacked={true}>
      <div class="d-flex flex-column fields">
        <div class="d-flex flex-wrap align-items-end fields">
          <label class="field mb-0">
            <span class="field-label">Server</span>
            <input type="text" class="form-control bg-dark w-250 mw-full" placeholder="news.example.com" autocomplete="off"
              value={settings.seasonal.usenet.provider?.host || ''}
              on:change={(e) => setProvider({ host: e.currentTarget.value.trim() })} />
          </label>
          <label class="field mb-0">
            <span class="field-label">Port</span>
            <input type="number" min="1" max="65535" class="form-control text-right bg-dark w-100" placeholder="563"
              value={settings.seasonal.usenet.provider?.port ?? 563}
              on:change={(e) => setProvider({ port: Number(e.currentTarget.value) || 563 })} />
          </label>
          <div class="custom-switch fit-content switch-field">
            <input type="checkbox" id="seasonal-usenet-tls" checked={settings.seasonal.usenet.provider?.tls !== false}
              on:change={(e) => setProvider({ tls: e.currentTarget.checked })} />
            <label for="seasonal-usenet-tls">Secure</label>
          </div>
        </div>
        <div class="d-flex flex-wrap align-items-end fields">
          <label class="field mb-0">
            <span class="field-label">Username</span>
            <input type="text" class="form-control bg-dark w-200 mw-full" autocomplete="off"
              value={settings.seasonal.usenet.provider?.user || ''}
              on:change={(e) => setProvider({ user: e.currentTarget.value.trim() })} />
          </label>
          <label class="field mb-0">
            <span class="field-label">Password</span>
            <input type="password" class="form-control bg-dark w-200 mw-full" autocomplete="off"
              value={settings.seasonal.usenet.provider?.pass || ''}
              on:change={(e) => setProvider({ pass: e.currentTarget.value })} />
          </label>
          <label class="field mb-0">
            <span class="field-label">Connections</span>
            <input type="number" min="1" max="50" class="form-control text-right bg-dark w-100" placeholder="8"
              value={settings.seasonal.usenet.provider?.connections ?? 8}
              on:change={(e) => setProvider({ connections: Math.max(1, Math.min(50, Number(e.currentTarget.value) || 8)) })} />
          </label>
        </div>
      </div>
    </SettingCard>

    <SettingCard title="Download Client" description="SABnzbd or NZBGet on this computer or your network. Used when no provider is set, and for releases that need repair or unpacking." stacked={true}>
      <div class="d-flex flex-column fields">
        <div class="d-flex flex-wrap align-items-end fields">
          <label class="field mb-0">
            <span class="field-label">App</span>
            <select
              class="form-control bg-dark w-150 mw-full text-truncate"
              value={settings.seasonal.usenet.client || 'sabnzbd'}
              on:change={(e) => {
                settings.seasonal.usenet = {
                  ...settings.seasonal.usenet,
                  client: /** @type {'sabnzbd'|'nzbget'} */ (e.currentTarget.value)
                }
                persist()
              }}
            >
              <option value="sabnzbd">SABnzbd</option>
              <option value="nzbget">NZBGet</option>
            </select>
          </label>
          <label class="field mb-0">
            <span class="field-label">Address</span>
            <input
              type="url"
              class="form-control bg-dark w-300 mw-full text-truncate"
              placeholder="http://127.0.0.1:8080"
              value={settings.seasonal.usenet.clientUrl || ''}
              on:change={(e) => {
                settings.seasonal.usenet = { ...settings.seasonal.usenet, clientUrl: e.currentTarget.value.trim() }
                persist()
              }}
            />
          </label>
        </div>
        <div class="d-flex flex-wrap align-items-end fields">
          <label class="field mb-0">
            <span class="field-label">API key or password</span>
            <input
              type="password"
              class="form-control bg-dark w-300 mw-full text-truncate"
              value={settings.seasonal.usenet.clientApiKey || ''}
              on:change={(e) => {
                settings.seasonal.usenet = { ...settings.seasonal.usenet, clientApiKey: e.currentTarget.value.trim() }
                persist()
              }}
            />
          </label>
          <label class="field mb-0">
            <span class="field-label">Category</span>
            <input
              type="text"
              class="form-control bg-dark w-150 mw-full text-truncate"
              placeholder="Optional"
              value={settings.seasonal.usenet.category || ''}
              on:change={(e) => {
                settings.seasonal.usenet = { ...settings.seasonal.usenet, category: e.currentTarget.value.trim() }
                persist()
              }}
            />
          </label>
        </div>
      </div>
    </SettingCard>

    <!-- The user's own ameNZB key (owner 2026-11-03: "user still needs their own NZB keys to download the episodes tho we wont share
         ours"). The app never searches with it: the key downloads the NZB the release index names, from ameNZB only. -->
    <SettingCard title="ameNZB Key" description="Your own key. Used only to download releases Shiru found on ameNZB, and never sent anywhere else.">
      <input
        type="password"
        class="form-control bg-dark w-300 mw-full text-truncate"
        aria-label="ameNZB API key"
        value={settings.seasonal.usenet.amenzbApiKey || ''}
        on:change={(e) => {
          settings.seasonal.usenet = { ...settings.seasonal.usenet, amenzbApiKey: e.currentTarget.value.trim() }
          persist()
        }}
      />
    </SettingCard>
  {/if}
</div>

<style>
  .usenet-settings {
    margin-top: 3rem;
  }
  .status-list {
    gap: 0.4rem;
  }
  .quiet-row {
    gap: 1rem;
  }
  .fields {
    gap: 1rem;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }
  .field-label {
    font-size: 1.3rem;
    color: var(--dm-muted-text-color);
  }
  .switch-field {
    height: 3.2rem;
    display: flex;
    align-items: center;
  }
  .setup-toggle {
    height: 5rem;
  }
  .setup-toggle:hover {
    background-color: var(--dark-color-very-light) !important;
  }
  /* The panel's own "Fix the search" heading would repeat the card's title right above it. */
  :global(.fix-search .ov-embedded .ov-head) {
    display: none !important;
  }
</style>
