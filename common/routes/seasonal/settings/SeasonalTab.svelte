<script>
  import { Eraser, ChevronUp, ChevronDown, Info } from 'lucide-svelte'
  import { click } from '@/modules/lib/click.js'
  import { toast } from 'svelte-sonner'
  import SettingCard from '@/routes/settings/components/SettingCard.svelte'
  import PerShowOverridesPanel from '@/routes/seasonal/components/PerShowOverridesPanel.svelte'
  import { settings as settingsStore } from '@/modules/settings.js'
  import { DEFAULT_SEASONAL } from '@/modules/seasonal/defaults.js'
  import { SORT_FACTOR_LABELS, EDITABLE_ADVANCED_WEIGHTS, ADVANCED_WEIGHT_HELP, defaultSortEngine, weightsFromSimpleOrder } from '@/modules/seasonal/grab/sortEngine.js'
  import { COMMON, SEASONAL } from '@/modules/bridge.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { exportGrabRules, parseGrabRulesImport } from '@/modules/seasonal/grab/grabRules.js'
  import { copyToClipboard } from '@/modules/lib/clipboard.js'
  import { INDEXER_PRESETS, normalizeIndexerBase } from '@/modules/seasonal/grab/usenetIndexers.js'

  /** @type {typeof import('@/modules/util.js').defaults & { seasonal?: import('@/modules/seasonal/types.js').SeasonalSettings }} */
  export let settings
  export let requestFileAccess = () => {}

  $: if (!settings.seasonal) settings.seasonal = { ...DEFAULT_SEASONAL }
  $: if (!settings.seasonal.usenet) settings.seasonal.usenet = { ...DEFAULT_SEASONAL.usenet }
  $: if (!settings.seasonal.sortEngine) settings.seasonal.sortEngine = { ...DEFAULT_SEASONAL.sortEngine, weights: { ...DEFAULT_SEASONAL.sortEngine.weights }, simpleOrder: [...DEFAULT_SEASONAL.sortEngine.simpleOrder], preferredCodecs: [...DEFAULT_SEASONAL.sortEngine.preferredCodecs] }
  // Drop legacy resolution/seeders/source/disc/web from editable order (Blu-ray-over-WEB is implicit)
  $: if (settings.seasonal.sortEngine?.simpleOrder?.some((k) => ['resolution', 'seeders', 'source', 'disc', 'web'].includes(k))) {
    const next = settings.seasonal.sortEngine.simpleOrder.filter((k) => SORT_FACTOR_LABELS[k])
    for (const k of DEFAULT_SEASONAL.sortEngine.simpleOrder) {
      if (!next.includes(k)) next.push(k)
    }
    settings.seasonal.sortEngine.simpleOrder = next
    settings.seasonal.sortEngine.weights = weightsFromSimpleOrder(next, settings.seasonal.sortEngine.weights || {})
  }
  $: quiet = settings.seasonal.quietHours || { start: '01:00', end: '08:00' }
  $: quietEnabled = !!settings.seasonal.quietHours

  let usenetSetupOpen = false
  /** The preset the next added indexer starts from ('' = any other Newznab indexer). */
  let newIndexerPreset = 'nzbfinder'
  /** The user's own Newznab indexers (`usenet.indexers`, usenetIndexers.js `userIndexers`): a name, an https base and a key each. */
  function setIndexers (/** @type {any[]} */ list) {
    settings.seasonal.usenet = { ...settings.seasonal.usenet, indexers: list }
    persist()
  }
  function addIndexer () {
    const preset = INDEXER_PRESETS[newIndexerPreset]
    setIndexers([...(settings.seasonal.usenet.indexers || []), preset
      ? { preset: newIndexerPreset, name: preset.name, baseUrl: preset.base, apiKey: '', apiPerDay: preset.limits.api, nzbPerDay: preset.limits.nzb, enabled: true }
      : { name: '', baseUrl: '', apiKey: '', apiPerDay: 100, nzbPerDay: 5, enabled: true }])
  }
  function updateIndexer (/** @type {number} */ index, /** @type {any} */ patch) {
    setIndexers((settings.seasonal.usenet.indexers || []).map((entry, i) => i === index ? { ...entry, ...patch } : entry))
  }
  /** The built-in downloader's news-server account (`usenet.provider`). @param {Record<string, any>} patch */
  function setProvider (patch) {
    settings.seasonal.usenet = { ...settings.seasonal.usenet, provider: { ...DEFAULT_SEASONAL.usenet.provider, ...(settings.seasonal.usenet.provider || {}), ...patch } }
    persist()
  }
  function removeIndexer (/** @type {number} */ index) {
    setIndexers((settings.seasonal.usenet.indexers || []).filter((_, i) => i !== index))
    toast('Indexer removed', { duration: 3_000 })
  }
  let codecInfoOpen = false
  /** Plain names for the Advanced weight keys. */
  const WEIGHT_LABELS = {
    seadexBest: 'SeaDex best',
    seadex: 'SeaDex',
    trusted: 'Trusted upload',
    groupHit: 'Preferred group',
    groupMiss: 'Other group',
    source: 'WEB-DL over WEBRip',
    codec: 'Video codec',
    audio: 'Audio quality',
    fansub: 'Fansub',
    surround: 'Surround audio',
    sizeEfficiency: 'Smaller size',
    deadPenalty: 'No seeders',
    supersededPenalty: 'Older revision'
  }
  /** Reassign so simple-store subscribers (feature flags, cache) see the change. */
  function persist () {
    settingsStore.value = {
      ...settingsStore.value,
      seasonal: {
        ...settings.seasonal,
        perShow: { ...(settings.seasonal.perShow || {}) },
        usenet: { ...(settings.seasonal.usenet || {}) },
        sortEngine: {
          ...(settings.seasonal.sortEngine || DEFAULT_SEASONAL.sortEngine),
          weights: { ...(settings.seasonal.sortEngine?.weights || DEFAULT_SEASONAL.sortEngine.weights) },
          simpleOrder: [...(settings.seasonal.sortEngine?.simpleOrder || DEFAULT_SEASONAL.sortEngine.simpleOrder)],
          preferredCodecs: [...(settings.seasonal.sortEngine?.preferredCodecs || DEFAULT_SEASONAL.sortEngine.preferredCodecs)]
        }
      }
    }
    try {
      SEASONAL.settingsUpdated(settings.seasonal)
    } catch (_) {}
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
  AutoGrab downloads your next unwatched episode.
</p>

<SettingCard title="Enable Seasonal Mode" description="Home shows the seasonal wall instead of the discovery home.">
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
  <SettingCard title="Home Mode" description="Seasonal shows your airing and unwatched shows as posters. Stock keeps the normal home sections.">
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

  <SettingCard title="Schedule View" description="Week shows a Mon–Sun timetable of episodes from your list. Stock keeps the default schedule list.">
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

  <SettingCard title="List Statuses" description="Which list statuses appear on the Seasonal home.">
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
    Downloads the next unwatched episode of shows on your list that air today.
  </p>

  <SettingCard title="Enable AutoGrab" description="Checks on a timer. Download missing on the Seasonal home works either way.">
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

  <SettingCard title="Grab Notifications" description="Notify when an AutoGrab download becomes ready. Skipped during quiet hours. Air reminders still use Interface → Releases Notifications.">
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

  <SettingCard title="Check Interval" description="Seconds between automatic checks (minimum 60). None run during quiet hours.">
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

  <SettingCard title="Quiet Hours" description="No automatic checks in this local time window. Download missing on the Seasonal home still works.">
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

  <SettingCard title="Episodes Per Check" description="How many missing aired episodes to queue per show at a time (1 = only the next one). Higher values search more.">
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

  <SettingCard
    title="Preferred Groups"
    description={settings.seasonal.groupPriority === 'ladder'
      ? 'Comma-separated fansub groups, best first — the order is the ladder. Blacklisted groups are never taken.'
      : 'Comma-separated fansub groups (e.g. SubsPlease, Erai-raws). Order does not matter. Groups not listed rank lower but are still taken. Blacklisted groups are never taken.'}
  >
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

  <SettingCard
    title="Group Priority"
    description="Equivalent ranks listed groups equally. Ladder waits for each group in order before taking the next."
  >
    <div class="d-flex flex-column w-full" style="gap: 1rem; max-width: 52rem;">
      <div class="d-flex align-items-center" style="gap: 1rem;">
        <label class="mb-0 font-size-13 text-muted" for="group-priority-mode">Mode</label>
        <select
          id="group-priority-mode"
          class="form-control bg-dark w-200 mw-full text-truncate"
          value={settings.seasonal.groupPriority || 'equivalent'}
          on:change={(e) => {
            settings.seasonal.groupPriority = /** @type {any} */ (e.currentTarget.value)
            persist()
          }}
        >
          <option value="equivalent">All groups equivalent</option>
          <option value="ladder">Ladder — wait for higher priority</option>
        </select>
      </div>
      {#if settings.seasonal.groupPriority === 'ladder'}
        <div class="d-flex align-items-center" style="gap: 1rem;">
          <label class="mb-0 font-size-13 text-muted" for="group-ladder-step">Step</label>
          <input
            id="group-ladder-step"
            class="form-control bg-dark w-160"
            type="number"
            min="5"
            max="1440"
            step="5"
            value={settings.seasonal.groupLadderStepMins ?? 180}
            on:change={(e) => {
              const n = Number(e.currentTarget.value)
              settings.seasonal.groupLadderStepMins = Number.isFinite(n)
                ? Math.min(1440, Math.max(5, Math.round(n)))
                : 180
              persist()
            }}
          />
          <span class="font-size-13 text-muted">minutes after the episode airs before the next group joins</span>
        </div>
        <div class="font-size-13 text-muted">
          {#if settings.seasonal.groups.length}
            {@const step = settings.seasonal.groupLadderStepMins ?? 180}
            Right now: <b>{settings.seasonal.groups[0]}</b> has each new episode to itself
            {#if settings.seasonal.groups.length > 1}
              for {step >= 60 ? `${(step / 60).toFixed(step % 60 ? 1 : 0)} h` : `${step} min`}, then
              {settings.seasonal.groups.slice(1).map((g, i) => `${g} (+${(((i + 1) * step) / 60).toFixed(((i + 1) * step) % 60 ? 1 : 0)} h)`).join(', ')} join in turn.
            {:else}
              — and it is the only group listed, so nothing else will ever be taken.
            {/if}
          {:else}
            No preferred groups are listed, so there is no ladder to climb and any group is taken.
          {/if}
        </div>
        <div class="font-size-13 text-muted">
          An episode no listed group releases waits until you pick a release in the search modal.
        </div>
      {/if}
    </div>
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

  <!-- One trust setting (owner 2026-11-03: "only one level and one setting"): Nyaa's flag on the uploader, plus the groups the user
       adds by name ("a derived from name release group not like a trusted nyaa flag on an account"); safety checks run on both. -->
  <SettingCard title="Trusted Releases" description="Nyaa's trusted uploaders, plus the groups you add here. A group is matched by the name in the release, not by a Nyaa account, and still goes through every safety check. Untrusted Downloads sets when AutoGrab takes the rest.">
    <div class="d-flex flex-column gap-10 w-full">
      <input
        class="form-control bg-dark w-md-400 w-full"
        type="text"
        id="seasonal-trusted-groups"
        aria-label="Trusted groups"
        value={(settings.seasonal.trustedGroups || []).join(', ')}
        placeholder="Trusted groups, e.g. ASW, Judas"
        on:change={(e) => {
          settings.seasonal.trustedGroups = e.currentTarget.value
            .split(',')
            .map((g) => g.trim())
            .filter(Boolean)
          persist()
        }}
      />
      <div class="d-flex align-items-center gap-10">
        <label class="mb-0 text-nowrap" for="seasonal-allow-untrusted">Untrusted Downloads</label>
        <select
          class="form-control bg-dark w-200 mw-full text-truncate"
          id="seasonal-allow-untrusted"
          value={settings.seasonal.allowUntrustedDownloads ? 'allow' : settings.seasonal.untrustedDownloads === 'never' ? 'never' : 'last'}
          on:change={(e) => {
            const value = /** @type {'allow' | 'last' | 'never'} */ (e.currentTarget.value)
            settings.seasonal.allowUntrustedDownloads = value === 'allow'
            settings.seasonal.untrustedDownloads = value
            persist()
          }}
        >
          <option value="last">Last resort</option>
          <option value="never">Never</option>
          <option value="allow">Allowed</option>
        </select>
      </div>
    </div>
  </SettingCard>

  <SettingCard
    title="Allow re-encodes"
    description="Accept re-encodes of another group's release. Often lower quality."
  >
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

  <SettingCard title="Preferred Resolution" description="Resolution AutoGrab looks for first.">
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

  <SettingCard
    title="Preferred Download Size"
    description="Prefer releases at or under this size per episode; a pack counts only its selected files. Bigger ones are still taken if nothing else fits."
  >
    <select
      class="form-control bg-dark w-200 mw-full text-truncate"
      value={settings.seasonal.autoGrabSize || ''}
      on:change={(e) => {
        settings.seasonal.autoGrabSize = /** @type {any} */ (e.currentTarget.value)
        persist()
      }}
    >
      <option value="standard">Standard — 1500 MB or below / 24-min episode</option>
      <option value="mini">Mini encode — under 500 MB / 24-min episode</option>
      <option value="tiny">Tiny encode — under 300 MB / 24-min episode</option>
      <option value="huge">Highest quality — over 1500 MB / 24-min episode</option>
      <option value="">No preference</option>
    </select>
  </SettingCard>

  <SettingCard
    title="Torrent Sort Engine"
    description="How search results and AutoGrab rank releases. Simple reorders priorities, Advanced edits the weights."
  >
    <div class="d-flex flex-column w-full" style="gap: 1rem; max-width: 52rem;">
      <div class="d-flex align-items-center" style="gap: 1rem;">
        <label class="mb-0 font-size-13 text-muted" for="sort-engine-mode">Mode</label>
        <select
          id="sort-engine-mode"
          class="form-control bg-dark w-160"
          value={settings.seasonal.sortEngine?.mode || 'simple'}
          on:change={(e) => {
            if (!settings.seasonal.sortEngine) settings.seasonal.sortEngine = { ...DEFAULT_SEASONAL.sortEngine }
            const mode = /** @type {'simple'|'advanced'} */ (e.currentTarget.value)
            settings.seasonal.sortEngine.mode = mode
            if (mode === 'simple') {
              settings.seasonal.sortEngine.weights = weightsFromSimpleOrder(
                settings.seasonal.sortEngine.simpleOrder || DEFAULT_SEASONAL.sortEngine.simpleOrder,
                settings.seasonal.sortEngine.weights || {}
              )
            }
            persist()
          }}
        >
          <option value="simple">Simple</option>
          <option value="advanced">Advanced</option>
        </select>
      </div>

      <div>
        <div class="font-size-13 text-muted mb-5">Preferred codecs (earlier = higher priority)</div>
        <input
          class="form-control bg-dark w-full"
          type="text"
          value={(settings.seasonal.sortEngine?.preferredCodecs || ['av1', 'hevc', 'avc', 'mpeg']).join(', ')}
          placeholder="av1, hevc, avc, mpeg"
          on:change={(e) => {
            if (!settings.seasonal.sortEngine) settings.seasonal.sortEngine = { ...DEFAULT_SEASONAL.sortEngine }
            settings.seasonal.sortEngine.preferredCodecs = e.currentTarget.value
              .split(',')
              .map((g) => g.trim().toLowerCase())
              .filter(Boolean)
            persist()
          }}
        />
        <div class="d-flex align-items-center mt-5" style="gap: 0.5rem;">
          <div class="text-muted font-size-12">Newer codecs make smaller files.</div>
          <button
            type="button"
            class="btn btn-sm btn-square bg-dark-very-light d-inline-flex align-items-center justify-content-center"
            use:click={() => { codecInfoOpen = !codecInfoOpen }}
            title="Codec details"
            aria-label="Codec details"
          >
            <Info size="1.35rem" />
          </button>
        </div>
        {#if codecInfoOpen}
          <div class="text-muted font-size-12 mt-5 bg-dark rounded px-10 py-10">
            Default is <strong>AV1 → HEVC → AVC</strong>. Newer codecs are more efficient, so the same episode is usually much smaller (e.g. ~400&nbsp;MB HEVC vs ~1.4&nbsp;GB AVC at 1080p). Missing tags (e.g. SubsPlease) default to AVC/AAC.
          </div>
        {/if}
      </div>

      {#if (settings.seasonal.sortEngine?.mode || 'simple') === 'simple'}
        <div>
          <div class="font-size-13 text-muted mb-5">Priority order (top = stronger weight)</div>
          <div class="d-flex flex-column" style="gap: 0.35rem;">
            {#each (settings.seasonal.sortEngine?.simpleOrder || DEFAULT_SEASONAL.sortEngine.simpleOrder) as factor, i}
              <div class="d-flex align-items-center bg-dark rounded px-10 py-5" style="gap: 0.5rem;">
                <span class="flex-grow-1 font-size-13">{SORT_FACTOR_LABELS[factor] || factor}</span>
                <button
                  type="button"
                  class="btn btn-sm bg-dark-very-light"
                  disabled={i === 0}
                  on:click={() => {
                    const order = [...(settings.seasonal.sortEngine.simpleOrder || [])]
                    const prev = order[i - 1]
                    order[i - 1] = order[i]
                    order[i] = prev
                    settings.seasonal.sortEngine.simpleOrder = order
                    settings.seasonal.sortEngine.weights = weightsFromSimpleOrder(order, settings.seasonal.sortEngine.weights || {})
                    persist()
                  }}
                >↑</button>
                <button
                  type="button"
                  class="btn btn-sm bg-dark-very-light"
                  disabled={i >= (settings.seasonal.sortEngine?.simpleOrder?.length || 1) - 1}
                  on:click={() => {
                    const order = [...(settings.seasonal.sortEngine.simpleOrder || [])]
                    const next = order[i + 1]
                    order[i + 1] = order[i]
                    order[i] = next
                    settings.seasonal.sortEngine.simpleOrder = order
                    settings.seasonal.sortEngine.weights = weightsFromSimpleOrder(order, settings.seasonal.sortEngine.weights || {})
                    persist()
                  }}
                >↓</button>
              </div>
            {/each}
          </div>
        </div>
      {:else}
        <div class="d-flex flex-column" style="gap: 0.55rem;">
          <div class="font-size-13 text-muted">Advanced weights (higher = stronger boost)</div>
          <div class="text-muted font-size-12 mb-5">
            Resolution, Blu-ray over web and seeders always count too.
          </div>
          {#each EDITABLE_ADVANCED_WEIGHTS as key}
            <div class="d-flex align-items-center" style="gap: 0.75rem;">
              <label class="mb-0 font-size-13" style="min-width: 9rem;" for="sort-w-{key}">{WEIGHT_LABELS[key] || key}</label>
              <input
                id="sort-w-{key}"
                class="form-control bg-dark w-120 flex-shrink-0"
                type="number"
                step="1"
                value={settings.seasonal.sortEngine?.weights?.[key] ?? DEFAULT_SEASONAL.sortEngine.weights[key]}
                on:change={(e) => {
                  if (!settings.seasonal.sortEngine) settings.seasonal.sortEngine = { ...DEFAULT_SEASONAL.sortEngine }
                  if (!settings.seasonal.sortEngine.weights) settings.seasonal.sortEngine.weights = { ...DEFAULT_SEASONAL.sortEngine.weights }
                  settings.seasonal.sortEngine.weights[key] = Number(e.currentTarget.value) || 0
                  persist()
                }}
              />
              <span class="text-muted font-size-12">{ADVANCED_WEIGHT_HELP[key] || ''}</span>
            </div>
          {/each}
        </div>
      {/if}

      <button
        type="button"
        class="btn btn-sm bg-dark-very-light fit-content"
        use:click={() => {
          settings.seasonal.sortEngine = defaultSortEngine()
          persist()
          toast.success('Defaults restored')
        }}
      >
        Restore to defaults
      </button>
    </div>
  </SettingCard>

  <SettingCard title="AutoGrab Download Location" description="Where AutoGrab saves files; empty uses Client → Download Location. Persist Files turns on when AutoGrab downloads.">
    <div class="input-group mw-100 w-400 mw-full">
      <div class="input-group-prepend">
        <button type="button" use:click={setDownloadPath} class="btn btn-primary input-group-append d-flex align-items-center justify-content-center">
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

  <h5 class="mt-30 mb-10 font-weight-bold">Usenet archives</h5>
  <p class="text-muted mb-15 font-size-13">
    Optional. Lets AutoGrab use NZB releases alongside torrents. With a Usenet provider account Shiru downloads them itself; releases that need repair or extraction go to SABnzbd or NZBGet.
  </p>

  {#if !settings.seasonal.usenet?.enabled}
    <button
      type="button"
      class="long-button mb-15 control bd-highlight h-50 btn w-full p-5 rounded-3 d-flex align-items-center font-size-16 font-weight-semi-bold overflow-hidden bg-dark"
      use:click={() => { usenetSetupOpen = !usenetSetupOpen }}
    >
      <span class="ml-20 text-left text-truncate">Set up Usenet</span>
      <svelte:component this={usenetSetupOpen ? ChevronUp : ChevronDown} class="ml-auto mr-10 flex-shrink-0" size="2.2rem" />
    </button>
  {/if}

  {#if settings.seasonal.usenet?.enabled || usenetSetupOpen}
    <SettingCard title="Enable Usenet" description="Needs a download client or a Usenet provider.">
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

    {#if !settings.seasonal.usenet?.enabled}
      <p class="text-muted font-size-12 mb-15">
        Turn it on once you have a Usenet provider, SABnzbd or NZBGet.
      </p>
    {/if}

    <SettingCard title="Default download route" description="For a release offered as both torrent and NZB: what a click in the search downloads, and AutoGrab's pick when both rank equally.">
      <select
        class="form-control bg-dark w-200 mw-full text-truncate"
        value={settings.seasonal.usenet.preferDelivery || 'auto'}
        on:change={(e) => {
          settings.seasonal.usenet = {
            ...settings.seasonal.usenet,
            preferDelivery: /** @type {'auto'|'torrent'|'usenet'} */ (e.currentTarget.value)
          }
          persist()
        }}
      >
        <option value="auto">Auto (torrent while it has seeders)</option>
        <option value="torrent">Torrent</option>
        <option value="usenet">Usenet / NZB</option>
      </select>
    </SettingCard>

    <!-- Owner 2026-11-01: "What is a news provider? it does not explain that and for what it is needed". The built-in downloader reads
         these (`usenet.provider`, usenetReady.js); nothing could set them before. -->
    <SettingCard title="Usenet provider" description="The paid news-server account your NZB downloads come from. With one, Shiru downloads them itself; without, they go to SABnzbd or NZBGet below.">
      <div class="d-flex flex-column gap-10 w-full">
        <div class="d-flex flex-wrap align-items-center gap-5">
          <input type="text" class="form-control bg-dark w-250 mw-full" placeholder="news.example.com" aria-label="Server" autocomplete="off"
            value={settings.seasonal.usenet.provider?.host || ''}
            on:change={(e) => setProvider({ host: e.currentTarget.value.trim() })} />
          <input type="number" min="1" max="65535" class="form-control bg-dark w-100" placeholder="563" aria-label="Port"
            value={settings.seasonal.usenet.provider?.port ?? 563}
            on:change={(e) => setProvider({ port: Number(e.currentTarget.value) || 563 })} />
          <div class="custom-switch fit-content ml-5">
            <input type="checkbox" id="seasonal-usenet-tls" checked={settings.seasonal.usenet.provider?.tls !== false}
              on:change={(e) => setProvider({ tls: e.currentTarget.checked })} />
            <label for="seasonal-usenet-tls">Secure</label>
          </div>
        </div>
        <div class="d-flex flex-wrap align-items-center gap-5">
          <input type="text" class="form-control bg-dark w-200 mw-full" placeholder="Username" aria-label="Username" autocomplete="off"
            value={settings.seasonal.usenet.provider?.user || ''}
            on:change={(e) => setProvider({ user: e.currentTarget.value.trim() })} />
          <input type="password" class="form-control bg-dark w-200 mw-full" placeholder="Password" aria-label="Password" autocomplete="off"
            value={settings.seasonal.usenet.provider?.pass || ''}
            on:change={(e) => setProvider({ pass: e.currentTarget.value })} />
          <input type="number" min="1" max="50" class="form-control bg-dark w-100" placeholder="8" aria-label="Connections"
            value={settings.seasonal.usenet.provider?.connections ?? 8}
            on:change={(e) => setProvider({ connections: Math.max(1, Math.min(50, Number(e.currentTarget.value) || 8)) })} />
        </div>
      </div>
    </SettingCard>

    <SettingCard title="Download client" description="SABnzbd or NZBGet: its address and API key. Used when no provider is set, or for releases that need repair.">
      <div class="d-flex flex-column gap-10 w-full">
        <select
          class="form-control bg-dark w-200 mw-full text-truncate"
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
        <input
          type="url"
          class="form-control bg-dark w-400 mw-full text-truncate"
          placeholder="http://127.0.0.1:8080"
          value={settings.seasonal.usenet.clientUrl || ''}
          on:change={(e) => {
            settings.seasonal.usenet = { ...settings.seasonal.usenet, clientUrl: e.currentTarget.value.trim() }
            persist()
          }}
        />
        <input
          type="password"
          class="form-control bg-dark w-400 mw-full text-truncate"
          placeholder="API key / control password"
          value={settings.seasonal.usenet.clientApiKey || ''}
          on:change={(e) => {
            settings.seasonal.usenet = { ...settings.seasonal.usenet, clientApiKey: e.currentTarget.value.trim() }
            persist()
          }}
        />
        <input
          type="text"
          class="form-control bg-dark w-200 mw-full text-truncate"
          placeholder="Category (optional)"
          value={settings.seasonal.usenet.category || ''}
          on:change={(e) => {
            settings.seasonal.usenet = { ...settings.seasonal.usenet, category: e.currentTarget.value.trim() }
            persist()
          }}
        />
      </div>
    </SettingCard>

    <!-- The user's own NZB indexer keys (owner 2026-11-03: "user still needs their own NZB keys to download the episodes tho we wont
         share ours"). The app never searches with them: a key downloads the NZB the release index names, from that indexer only. -->
    <SettingCard title="Your NZB indexers" description="Your own keys. Shiru uses one only to download an NZB its release list points to on that indexer, and never sends it anywhere else.">
      <div class="d-flex flex-column gap-10 w-full">
        <input
          type="password"
          class="form-control bg-dark w-400 mw-full text-truncate"
          placeholder="ameNZB API key"
          aria-label="ameNZB API key"
          value={settings.seasonal.usenet.amenzbApiKey || ''}
          on:change={(e) => {
            settings.seasonal.usenet = { ...settings.seasonal.usenet, amenzbApiKey: e.currentTarget.value.trim() }
            persist()
          }}
        />
        {#each settings.seasonal.usenet.indexers || [] as entry, i (i)}
          <div class="d-flex flex-wrap align-items-center gap-5">
            <input type="text" class="form-control bg-dark w-150" placeholder="Name" aria-label="Indexer name" value={entry.name || ''}
              on:change={(e) => updateIndexer(i, { name: e.currentTarget.value.trim() })} />
            <input type="url" class="form-control bg-dark w-250" placeholder="https://indexer.example" aria-label="Indexer address" value={entry.baseUrl || ''}
              on:change={(e) => updateIndexer(i, { baseUrl: e.currentTarget.value.trim() })} />
            <input type="password" class="form-control bg-dark w-200" placeholder="API key" aria-label="Indexer API key" value={entry.apiKey || ''}
              on:change={(e) => updateIndexer(i, { apiKey: e.currentTarget.value.trim() })} />
            <input type="number" min="0" class="form-control bg-dark w-100" placeholder="NZBs a day" aria-label="NZBs a day" value={entry.nzbPerDay ?? ''}
              on:change={(e) => updateIndexer(i, { nzbPerDay: e.currentTarget.value === '' ? null : Number(e.currentTarget.value) })} />
            <div class="custom-switch fit-content">
              <input type="checkbox" id="seasonal-indexer-{i}" checked={entry.enabled !== false}
                on:change={(e) => updateIndexer(i, { enabled: e.currentTarget.checked })} />
              <label for="seasonal-indexer-{i}">{entry.enabled !== false ? 'On' : 'Off'}</label>
            </div>
            <button type="button" class="btn btn-sm fit-content" use:click={() => removeIndexer(i)}>Remove</button>
            {#if entry.baseUrl && !normalizeIndexerBase(entry.baseUrl)}
              <span class="text-danger font-size-12">The address must start with https://</span>
            {/if}
          </div>
        {/each}
        <div class="d-flex flex-wrap align-items-center gap-5">
          <select class="form-control bg-dark w-200" aria-label="Indexer to add" bind:value={newIndexerPreset}>
            {#each Object.entries(INDEXER_PRESETS) as [id, preset]}
              <option value={id}>{preset.name}</option>
            {/each}
            <option value="">Other (Newznab)</option>
          </select>
          <button type="button" class="btn btn-sm btn-primary fit-content" use:click={addIndexer}>Add indexer</button>
        </div>
      </div>
    </SettingCard>

  {/if}

  <h5 class="mt-30 mb-10 font-weight-bold">Continue Watching</h5>

  <SettingCard title="Continue Watching Sort" description="Default order on the Seasonal home. On disk · recent puts downloaded next episodes first, then the most recently watched.">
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

  <SettingCard title="Import / Export Grab Rules" description="Copies preferred groups, trust, re-encode and resolution settings and per-show search fixes as text. Download history is not included.">
    <div class="d-flex flex-column">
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
    description="Per-show AutoGrab, group and episode numbering. Also opens from a poster."
    stacked={true}
  >
    <div class="w-full" style="max-width: 52rem;">
      <PerShowOverridesPanel mode="embedded" forceOpen={true} />
    </div>
  </SettingCard>
{/if}
