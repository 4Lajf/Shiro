<script>
  // Release preferences (the settings cut of 2026-11-10): one tab, shown with Seasonal mode on or off, since they choose the release
  // of every download (by hand, from the release list, and AutoGrab's) and order the release list. Stored under settings.seasonal.
  import { toast } from 'svelte-sonner'
  import SettingCard from '@/routes/settings/components/SettingCard.svelte'
  import SelectMenu from '@/components/SelectMenu.svelte'
  import { settings as settingsStore } from '@/modules/settings.js'
  import { DEFAULT_SEASONAL } from '@/modules/seasonal/defaults.js'

  const RESOLUTION_OPTIONS = [
    { value: '2160', label: '2160p' },
    { value: '1080', label: '1080p' },
    { value: '720', label: '720p' },
    { value: '', label: 'Any' }
  ]
  const SIZE_OPTIONS = [
    { value: 'standard', label: 'Standard, up to 1500 MB' },
    { value: 'mini', label: 'Small, under 500 MB' },
    { value: 'tiny', label: 'Tiny, under 300 MB' },
    { value: 'huge', label: 'Highest quality, over 1500 MB' },
    { value: '', label: 'No preference' }
  ]
  const GROUP_PRIORITY_OPTIONS = [
    { value: 'ladder', label: 'Always wait' },
    { value: 'equivalent', label: 'Prefer' }
  ]
  const UNTRUSTED_OPTIONS = [
    { value: 'never', label: 'Never' },
    { value: 'last', label: 'Only when nothing trusted exists' },
    { value: 'allow', label: 'Allowed' }
  ]

  /** @type {typeof import('@/modules/util.js').defaults & { seasonal?: import('@/modules/seasonal/types.js').SeasonalSettings }} */
  export let settings
  export let simple = false

  $: if (!settings.seasonal) settings.seasonal = { ...DEFAULT_SEASONAL }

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
</script>

{#if !simple}
  <h4 class="mb-10 font-weight-bold">Download choice</h4>
{/if}
<p class="text-muted mb-15 wm-1200">Which download of an episode Shiru takes, for you or automatically, and the order downloads are listed in.</p>
<SettingCard title="Preferred resolution" description="The resolution automatic downloads look for first.">
  <SelectMenu
    variant="control"
    class="bg-dark w-160 mw-full"
    label="Preferred resolution"
    options={RESOLUTION_OPTIONS}
    value={settings.seasonal.resolution}
    on:change={(e) => {
      settings.seasonal.resolution = /** @type {any} */ (e.detail)
      persist()
    }}
  />
</SettingCard>

<SettingCard title="Preferred download size" description="File size of one 24-minute episode. From a download that holds many episodes, only the episodes you take count. Other sizes are still downloaded when nothing else fits.">
  <SelectMenu
    variant="control"
    class="bg-dark w-250 mw-full"
    label="Preferred download size"
    options={SIZE_OPTIONS}
    value={settings.seasonal.autoGrabSize || ''}
    on:change={(e) => {
      settings.seasonal.autoGrabSize = /** @type {any} */ (e.detail)
      persist()
    }}
  />
</SettingCard>

<SettingCard
  title="Preferred groups"
  description={settings.seasonal.groupPriority === 'ladder'
    ? 'Groups are the teams that upload episodes; their name starts the file name, like [SubsPlease]. List the ones you like, separated by commas, best first.'
    : 'Groups are the teams that upload episodes; their name starts the file name, like [SubsPlease]. List the ones you like, separated by commas. Other groups rank lower but are still downloaded.'}
>
  <input
    class="form-control bg-dark w-md-400 w-full"
    type="text"
    aria-label="Preferred groups"
    spellcheck="false"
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

{#if !simple}
<SettingCard title="Last group" description="Wait for the group you used last, or prefer it and take another good download after a while.">
  <!-- Owner R334 / R495; "Group Order: One after another" folded in (R426): "Always wait" is the group ladder (only your groups),
       "Prefer" waits `lastGroupWaitMins` (default 1 hour) for the last group, then takes any good download. -->
  <!-- On a narrow screen "Wait" and its hours drop under the choice together, flush left; the row's gap gives the same
       space the label's left margin gave on one line (review of 4 Dec). -->
  <div class="d-flex flex-wrap align-items-center last-group-row">
    <SelectMenu
      variant="control"
      id="group-priority-mode"
      class="bg-dark w-160 mw-full"
      label="Last group"
      options={GROUP_PRIORITY_OPTIONS}
      value={settings.seasonal.groupPriority || 'equivalent'}
      on:change={(e) => {
        settings.seasonal.groupPriority = /** @type {any} */ (e.detail)
        persist()
      }}
    />
    {#if (settings.seasonal.groupPriority || 'equivalent') !== 'ladder'}
      <div class="d-flex align-items-center">
      <label class="mb-0 mr-10" for="last-group-wait">Wait</label>
      <div class="input-group w-150 mw-full">
        <input
          id="last-group-wait"
          class="form-control text-right bg-dark"
          type="number"
          min="0"
          max="168"
          step="0.5"
          value={(settings.seasonal.lastGroupWaitMins ?? DEFAULT_SEASONAL.lastGroupWaitMins) / 60}
          on:change={(e) => {
            const n = Number(e.currentTarget.value)
            settings.seasonal.lastGroupWaitMins = Number.isFinite(n) && n >= 0
              ? Math.min(10080, Math.round(n * 60))
              : DEFAULT_SEASONAL.lastGroupWaitMins
            persist()
          }}
        />
        <div class="input-group-append">
          <span class="input-group-text bg-dark">h</span>
        </div>
      </div>
      </div>
    {/if}
  </div>
</SettingCard>

{#if settings.seasonal.groupPriority === 'ladder'}
  {@const step = settings.seasonal.groupLadderStepMins ?? 180}
  {@const hours = (mins) => `${(mins / 60).toFixed(mins % 60 ? 1 : 0)} h`}
  <SettingCard
    title="Wait per group"
    description={settings.seasonal.groups.length > 1
      ? `How long Shiru waits for one group before it also accepts the next. Now: ${settings.seasonal.groups[0]} first, then ${settings.seasonal.groups.slice(1).map((g, i) => `${g} after ${hours((i + 1) * step)}`).join(', ')}. If none of them uploads an episode, Shiru asks you to choose.`
      : settings.seasonal.groups.length === 1
        ? `How long Shiru waits for one group before it also accepts the next. ${settings.seasonal.groups[0]} is the only group listed, so nothing else is downloaded.`
        : 'How long Shiru waits for one group before it also accepts the next. No preferred groups are listed, so any group is used.'}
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

<SettingCard title="Blocked groups" description="Groups that automatic downloads never use, separated by commas. A group you chose for one show in Fix the search is still used for that show.">
  <input
    class="form-control bg-dark w-md-400 w-full"
    type="text"
    aria-label="Blacklisted groups"
    spellcheck="false"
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
{/if}

<!-- One trust setting (owner 2026-11-03: "only one level and one setting"): Nyaa's flag on the uploader, a release listed on SeaDex
     (owner 2026-11-06: "SeaDex is trusted (also make that clear in the trust settings)"), plus the groups the user adds by name
     ("a derived from name release group not like a trusted nyaa flag on an account"); safety checks run on all three. -->
<SettingCard title="Trusted downloads" description="Trusted means the uploader is marked as trusted on Nyaa, the download is listed on SeaDex (a site where fans pick the best version), or it carries the name of a group you add here. A group you add is recognised only by its name in the file name, so anyone can upload under it; safety checks run on every download. &quot;Untrusted downloads&quot; decides when automatic downloads take the rest.">
  <div class="d-flex flex-column fields w-md-400 w-full">
    <div class="field">
      <label class="field-label mb-0" for="seasonal-trusted-groups">Trusted groups</label>
      <input
        class="form-control bg-dark w-full"
        type="text"
        id="seasonal-trusted-groups"
        spellcheck="false"
        value={(settings.seasonal.trustedGroups || []).join(', ')}
        placeholder="e.g. ASW, Judas"
        on:change={(e) => setTrustedGroups(e.currentTarget.value)}
      />
    </div>
    <div class="field">
      <label class="field-label mb-0" for="seasonal-allow-untrusted">Untrusted downloads</label>
      <SelectMenu
        variant="control"
        class="bg-dark w-full"
        id="seasonal-allow-untrusted"
        label="Untrusted downloads"
        options={UNTRUSTED_OPTIONS}
        value={settings.seasonal.untrustedDownloads || 'last'}
        on:change={(e) => {
          settings.seasonal.untrustedDownloads = /** @type {'allow' | 'last' | 'never'} */ (e.detail)
          persist()
        }}
      />
    </div>
  </div>
</SettingCard>

{#if !simple}
<!-- Shown, never changeable (owner 2026-07-20: "expose this as an option in the settings but make it always on and you cant turn
     it off it is htere purerly for information purposes"). The check itself is the download engine's and the Usenet
     downloader's (torrentSafety.js); nothing here can reach it. -->
<SettingCard title="Dangerous file protection" description="Program and script files that come inside a download (.exe, .bat and the like) are never saved to your disk. A download that holds nothing else is refused. Always on: it cannot be switched off.">
  <div class="custom-switch fit-content">
    <input type="checkbox" id="seasonal-dangerous-files" checked disabled />
    <label for="seasonal-dangerous-files">On</label>
  </div>
</SettingCard>

<SettingCard title="Allow re-encodes" description="Download a group's re-encode of another group's download. Often lower quality.">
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
{/if}

<style>
  /* The Last group row: the space between the choice and "Wait" on one line, and between the lines when it wraps
     (review of 4 Dec). */
  .last-group-row {
    column-gap: 1.5rem;
    row-gap: 0.8rem;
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
  /* On a TV, read from the sofa, the labels at the TV's smallest text size (review of 4 Dec). */
  :global(:root.tv) .field-label {
    font-size: 1.35rem;
  }
  @media (hover: none) and (pointer: none) {
    .field-label {
      font-size: 1.35rem;
    }
  }
</style>
