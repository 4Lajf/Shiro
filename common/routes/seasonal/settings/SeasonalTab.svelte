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

  let usenetHelpOpen = false
  let usenetSetupOpen = false
  let codecInfoOpen = false
  /** The preset the next added indexer starts from ('' = a custom Newznab indexer). */
  let newIndexerPreset = 'nzbfinder'

  /** The user's Newznab indexers (`usenet.indexers`, usenetIndexers.js `userIndexers`): each a name, an https base, a key and caps. */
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
  function removeIndexer (/** @type {number} */ index) {
    setIndexers((settings.seasonal.usenet.indexers || []).filter((_, i) => i !== index))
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

{#if !SUPPORTS.isAndroid}
  <SettingCard title="Identity API" description="Let other programs on this computer ask AutoGrab's matcher whether a release is a given episode of an anime (by AniList, MAL or AniDB id): POST or GET http://127.0.0.1:41595/identity. Local only; off by default.">
    <div class="custom-switch fit-content">
      <input
        type="checkbox"
        id="seasonal-identity-api"
        checked={!!settings.seasonal.identityApi?.enabled}
        on:change={(e) => {
          settings.seasonal.identityApi = { ...(settings.seasonal.identityApi || {}), enabled: e.currentTarget.checked }
          persist()
        }}
      />
      <label for="seasonal-identity-api">{settings.seasonal.identityApi?.enabled ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>
{/if}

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
    description="How Preferred Groups is read. Either way your last-played or pinned group for a show comes first, and while it is missing the episode waits: a download you start opens the search modal, and an automatic one joins “episodes need your decision” 24 hours after airing. All groups equivalent (default) treats the list as a set, unlisted groups ranked lower; Ladder holds each episode for the highest group and lets the next join after each step. Automatic and menu downloads follow this, the search modal does not."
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

  <SettingCard title="What counts as trusted" description="Level 1: uploads Nyaa (or nekoBT) marks trusted. Level 2: also uploads Anime Tosho lists that are still on Nyaa and have no dangerous files. SeaDex picks count at both levels; this sets the green check, Trusted First and Untrusted Downloads.">
    <select
      class="form-control bg-dark w-200 mw-full text-truncate"
      id="seasonal-trust-level"
      value={settings.seasonal.trustLevel === 'nyaa' ? 'nyaa' : 'verified'}
      on:change={(e) => {
        settings.seasonal.trustLevel = e.currentTarget.value === 'nyaa' ? 'nyaa' : 'verified'
        persist()
      }}
    >
      <option value="nyaa">Level 1: Nyaa only</option>
      <option value="verified">Level 2: Nyaa or verified</option>
    </select>
  </SettingCard>

  <SettingCard title="Trusted First" description="Show trusted uploads ahead of the rest in search results and AutoGrab. Untrusted ones are still listed.">
    <div class="custom-switch fit-content">
      <input
        type="checkbox"
        id="seasonal-trusted"
        checked={settings.seasonal.trustedFirst !== false}
        on:change={(e) => {
          settings.seasonal.trustedFirst = e.currentTarget.checked
          persist()
        }}
      />
      <label for="seasonal-trusted">{settings.seasonal.trustedFirst !== false ? 'On' : 'Off'}</label>
    </div>
  </SettingCard>

  <SettingCard
    title="Untrusted Downloads"
    description="For automatic downloads of airing shows. Last resort (default): untrusted only when no trusted release can be downloaded; Never: trusted only; Allowed: ranked with the rest. Override per show in Fix the search; menu, Library and search downloads may still take untrusted releases, and executables, scripts and blacklisted groups are never downloaded."
  >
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
  </SettingCard>

  <SettingCard
    title="Allow re-encodes"
    description="Accept releases flagged on Nyaa as someone's re-encode of another group's release — often compressed or otherwise lossy. On by default."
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

  <SettingCard
    title="Preferred Download Size"
    description="Orders downloads that start without the search modal (AutoGrab, menu and Library): among releases of the same standing, those at or under your size come first, then unknown sizes, then bigger ones, and nothing is skipped for size. Sizes are per episode in MB for a 24-minute episode (scaled by runtime); a pack counts its selected files plus fonts and subtitles, or the whole pack when Streamed Download is off."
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
    description="How search results and AutoGrab rank releases. Simple reorders priorities, Advanced edits the weights; hold Ctrl+Alt over a result to see its score."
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
              <label class="mb-0 font-size-13" style="min-width: 9rem;" for="sort-w-{key}">{key}</label>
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
    <SettingCard title="Enable Usenet" description="Search ameNZB for NZB releases too. Needs a download client and a Usenet provider.">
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
        Turn on Enable Usenet once you have a Usenet provider, SABnzbd or NZBGet, and (recommended) an ameNZB API key. Until then the search lists NZB releases in its Usenet tab.
      </p>
    {/if}

    <SettingCard title="Default download route" description="For a release offered as both torrent and NZB: what a click in the search downloads, and AutoGrab's pick when both rank equally. Right-click a release for the other route.">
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

    <SettingCard title="Download client" description="SABnzbd or NZBGet URL + API key. Provider credentials stay in that client.">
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

    <SettingCard title="ameNZB API key" description="Sent to ameNZB only. ameNZB allows 10,000 API requests and 100 NZB downloads a day (reset 00:00 UTC) and Shiru stops at 9,500 and 90; pin your IP in ameNZB Account Settings → IP Security or searches fail with error 100.">
      <div class="d-flex flex-column gap-10 w-full">
        <input
          type="password"
          class="form-control bg-dark w-400 mw-full text-truncate"
          placeholder="ameNZB API key"
          value={settings.seasonal.usenet.amenzbApiKey || ''}
          on:change={(e) => {
            settings.seasonal.usenet = { ...settings.seasonal.usenet, amenzbApiKey: e.currentTarget.value.trim() }
            persist()
          }}
        />
        <button type="button" class="btn btn-sm btn-primary fit-content" use:click={() => { usenetHelpOpen = !usenetHelpOpen }}>
          {usenetHelpOpen ? 'Hide' : 'How to get a key'}
        </button>
        {#if usenetHelpOpen}
          <ol class="text-muted font-size-12 pl-20 mb-0">
            <li>Register at <a href="https://amenzb.moe/register" target="_blank" rel="noreferrer">amenzb.moe/register</a> (real email + 2FA).</li>
            <li>Profile → copy API key.</li>
            <li>Account Settings → IP Security → pin the public IP Shiru uses.</li>
            <li>Also configure SABnzbd/NZBGet with your Usenet provider.</li>
          </ol>
        {/if}
      </div>
    </SettingCard>

    <SettingCard title="Your Usenet indexers" description="Any Newznab indexer: its API base URL (https) and your own key. Each key is sent to its own indexer only. Shiru searches each by title in its anime category, counts its own use per UTC day and stops at 95% of the API requests and 90% of the NZB downloads you set (preset values are the free tier's published caps; raise them for a paid tier).">
      <div class="d-flex flex-column gap-10 w-full">
        {#each settings.seasonal.usenet.indexers || [] as entry, i (i)}
          <div class="d-flex flex-wrap align-items-center gap-5">
            <input type="text" class="form-control bg-dark w-150" placeholder="Name" value={entry.name || ''}
              on:change={(e) => updateIndexer(i, { name: e.currentTarget.value.trim() })} />
            <input type="url" class="form-control bg-dark w-250" placeholder="https://indexer.example" value={entry.baseUrl || ''}
              on:change={(e) => updateIndexer(i, { baseUrl: e.currentTarget.value.trim() })} />
            <input type="password" class="form-control bg-dark w-200" placeholder="API key" value={entry.apiKey || ''}
              on:change={(e) => updateIndexer(i, { apiKey: e.currentTarget.value.trim() })} />
            <input type="number" min="0" class="form-control bg-dark w-100" title="API requests per day" value={entry.apiPerDay ?? ''}
              on:change={(e) => updateIndexer(i, { apiPerDay: e.currentTarget.value === '' ? null : Number(e.currentTarget.value) })} />
            <input type="number" min="0" class="form-control bg-dark w-100" title="NZB downloads per day" value={entry.nzbPerDay ?? ''}
              on:change={(e) => updateIndexer(i, { nzbPerDay: e.currentTarget.value === '' ? null : Number(e.currentTarget.value) })} />
            <div class="custom-switch fit-content">
              <input type="checkbox" id="seasonal-indexer-{i}" checked={entry.enabled !== false}
                on:change={(e) => updateIndexer(i, { enabled: e.currentTarget.checked })} />
              <label for="seasonal-indexer-{i}">{entry.enabled !== false ? 'On' : 'Off'}</label>
            </div>
            <button type="button" class="btn btn-sm fit-content" use:click={() => removeIndexer(i)}>Remove</button>
            {#if !normalizeIndexerBase(entry.baseUrl)}
              <span class="text-danger font-size-12">The base URL must be https.</span>
            {/if}
          </div>
        {/each}
        <div class="d-flex flex-wrap align-items-center gap-5">
          <select class="form-control bg-dark w-200" bind:value={newIndexerPreset}>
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
    description="Per-show search titles, groups and episode numbering; Find on Nyaa fills them in from a release. Also opens from a poster."
    stacked={true}
  >
    <div class="w-full" style="max-width: 52rem;">
      <PerShowOverridesPanel mode="embedded" forceOpen={true} />
    </div>
  </SettingCard>
{/if}
