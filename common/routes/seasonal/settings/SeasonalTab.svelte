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
    Polls and Manual Check only cover shows airing today. Per-show Grab still targets that show.
  </p>

  <SettingCard title="Enable AutoGrab" description="Periodically search Nyaa for the next episode you need among shows airing today. Manual Check always works when Seasonal is on.">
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

  <SettingCard title="Quiet Hours" description="Skip automatic polls in this local time window. Manual Check now on Seasonal still runs.">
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

  <SettingCard
    title="Preferred Groups"
    description={settings.seasonal.groupPriority === 'ladder'
      ? 'Comma-separated fansub groups, best first — the order is the ladder. Blacklist still hard-rejects.'
      : 'Comma-separated fansub groups (e.g. SubsPlease, Erai-raws). Order does not matter. Non-listed groups are demoted, not rejected. Blacklist still hard-rejects.'}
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
    description="How Preferred Groups is read. Either way, the group you last played a show in comes first, and AutoGrab never silently takes another group instead: while it is absent the episode waits. A download you started opens the search modal for that episode so you can pick; an automatic one joins the “episodes need your decision” banner 24 hours after the episode aired. All groups equivalent (default) treats the list as a set for shows with no last-played group — a non-listed group is ranked lower, never refused. Ladder reads it top-down and holds an episode for the highest-priority group, letting the next one join only after the step below has passed; the group you last played or pinned for a show leads its ladder. Applies to everything unattended — automatic sweeps, context-menu downloads and backfill. The search modal is unaffected: you are there to choose."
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
          An episode no listed group ever releases waits indefinitely. It is shown on the poster as
          “Waiting for your group”, and you can always take a release by hand from the search modal.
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

  <SettingCard title="What counts as trusted" description="Level 1: only uploads Nyaa (or nekoBT) marks trusted, the green rows on Nyaa. Level 2: those, plus uploads Anime Tosho lists that are still on Nyaa and contain no dangerous files. SeaDex picks count as trusted at both levels. This decides the green check in search results, Trusted First, Untrusted Downloads and each show's Enable untrusted.">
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
    description="Automatic AutoGrab of airing shows only; what counts as trusted is set above. Last resort (default): an untrusted upload is taken only when no trusted release can be downloaded. Never: AutoGrab takes only trusted uploads. Allowed: untrusted uploads rank with the rest. Override per show in Fix the search. Context-menu / library downloads and the search modal may still take untrusted releases. Every identity check applies either way, and Shiru never downloads executables/scripts (.exe, .bat, .ps1, …), blacklisted groups, wrong episode/resolution, or duplicates."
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
    description="Applies whenever a download commits without the search modal — automatic AutoGrab (airing shows) and context-menu / library download actions. It decides only the order releases are tried in, never whether one is: among releases of the same standing (SeaDex, your pinned group, a known group, a counted swarm), those at or under your size are tried first, then those of unknown size, then bigger ones, the least oversized first. A bigger release from a stronger source still comes before a smaller no-name one, and nothing is skipped for being big. In the search modal you can see the sizes and choose for yourself, so this leaves it alone. Measured per episode in megabytes (1 MB = 1,000,000 bytes). A season pack is judged by the files actually downloaded: with streamed download on (the default), once its file list is known, by the selected files for the episode plus any non-video files (fonts, subtitles, extra audio, music), which always download; otherwise by the whole pack per episode. The labels below are for a typical 24-minute TV episode — thresholds scale with each title's runtime, so a movie encode is not forced into Huge."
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
    description="Controls how search results, AutoGrab, and the Best Release badge rank releases. Simple and Advanced edit the same weighted score — Simple reorders priorities, Advanced edits the numbers. Hold Ctrl+Alt and hover any result card to see the score."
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
          <div class="text-muted font-size-12">Codecs affect release weight on disk.</div>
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
            Default is <strong>AV1 → HEVC → AVC</strong>. Newer codecs are more efficient, so the same episode is usually much smaller (e.g. ~400&nbsp;MB HEVC vs ~1.4&nbsp;GB AVC at 1080p). Missing tags (e.g. SubsPlease) default to AVC/AAC. SeaDex filenames keep exact parsed tags.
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
            Preferred resolution, Blu-ray-over-WEB, and seeder tiebreaks are applied automatically.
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
          toast.success('Sort engine restored to defaults')
        }}
      >
        Restore to defaults
      </button>
    </div>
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

  <h5 class="mt-30 mb-10 font-weight-bold">Usenet archives</h5>
  <p class="text-muted mb-15 font-size-13">
    Optional. When enabled, NZB indexers compete with torrents in AutoGrab. With a Usenet provider account, Shiru downloads an NZB itself over its built-in downloader; releases that need repair or extraction go to SABnzbd or NZBGet if you set one up.
  </p>

  {#if !settings.seasonal.usenet?.enabled}
    <button
      type="button"
      class="long-button mb-15 control bd-highlight h-50 btn w-full p-5 rounded-3 d-flex align-items-center font-size-16 font-weight-semi-bold overflow-hidden bg-dark"
      use:click={() => { usenetSetupOpen = !usenetSetupOpen }}
    >
      <span class="ml-20 text-left text-truncate">Usenet / NZB available</span>
      <svelte:component this={usenetSetupOpen ? ChevronUp : ChevronDown} class="ml-auto mr-10 flex-shrink-0" size="2.2rem" />
    </button>
  {/if}

  {#if settings.seasonal.usenet?.enabled || usenetSetupOpen}
    <SettingCard title="Enable Usenet" description="Schedule ameNZB in Wave A alongside SeaDex and mirrors. Requires a download client + Usenet provider.">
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
        Turn on Enable Usenet below after you have a Usenet provider, SABnzbd or NZBGet, and (recommended) an ameNZB API key. Until then, torrent search can still show NZB matches under a collapsed section.
      </p>
    {/if}

    <SettingCard title="Default download route" description="For a release that exists as both a torrent and an NZB: what a click in the torrent search downloads, and AutoGrab's tie-break when both rank equally (ladder and quality still win first). Right-click a release in the torrent search to take the other route.">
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

    <SettingCard title="ameNZB API key" description="Required for ameNZB, and sent to ameNZB only. ameNZB allows 10,000 API requests and 100 NZB downloads a day (reset 00:00 UTC); Shiru counts its own use and stops at 9,500 and 90. Pin your API IP in ameNZB Account Settings → IP Security or searches fail with error 100.">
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

  <SettingCard
    title="Fix the search"
    description="Teach AutoGrab per-show Nyaa titles, preferred groups, and episode numbering — or use Find on Nyaa to infer them. You can also open this from a poster."
    stacked={true}
  >
    <div class="w-full" style="max-width: 52rem;">
      <PerShowOverridesPanel mode="embedded" forceOpen={true} />
    </div>
  </SettingCard>
{/if}
