<script>
  // Release preferences (the settings cut of 2026-11-10): one tab, shown with Seasonal mode on or off, since they choose the release
  // of every download (by hand, from the release list, and AutoGrab's) and order the release list. Stored under settings.seasonal.
  import { toast } from 'svelte-sonner'
  import SettingCard from '@/routes/settings/components/SettingCard.svelte'
  import SelectMenu from '@/components/SelectMenu.svelte'
  import { settings as settingsStore } from '@/modules/settings.js'
  import { DEFAULT_SEASONAL } from '@/modules/seasonal/defaults.js'
  import { RESOLUTION_OPTIONS } from '@/modules/settingsOptions.js'
  import { KEEPS_DOWNLOAD_RECORDS } from '@/modules/bridgeShiro.js'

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
      toast.message(added.length === 1 ? `${added[0]} is trusted by name` : `${added.length} groups are trusted by name`, {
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
<p class="text-muted mb-15 wm-1200">{KEEPS_DOWNLOAD_RECORDS ? 'Which download of an episode Shiro takes, for you or automatically, and the order downloads are listed in.' : 'Which release of an episode Shiro picks for you, and the order releases are listed in.'}</p>
<SettingCard title="Preferred resolution">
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
    ? 'Release groups are the tag at the start of a file name, like [GroupA]. List the ones you prefer, separated by commas, best first.'
    : 'Release groups are the tag at the start of a file name, like [GroupA]. List the ones you prefer, separated by commas. Other groups rank lower but can still be selected.'}
>
  <input
    class="form-control bg-dark w-md-400 w-full"
    type="text"
    aria-label="Preferred groups"
    spellcheck="false"
    placeholder="e.g. GroupA, GroupB"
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
  <div class="last-group-row" class:has-wait={(settings.seasonal.groupPriority || 'equivalent') !== 'ladder'}>
    <SelectMenu
      variant="control"
      id="group-priority-mode"
      class="bg-dark w-full"
      label="Last group"
      options={GROUP_PRIORITY_OPTIONS}
      value={settings.seasonal.groupPriority || 'equivalent'}
      on:change={(e) => {
        settings.seasonal.groupPriority = /** @type {any} */ (e.detail)
        persist()
      }}
    />
    {#if (settings.seasonal.groupPriority || 'equivalent') !== 'ladder'}
      <div class="last-group-wait">
        <label class="mb-0 text-muted font-size-13 text-nowrap" for="last-group-wait">Wait</label>
        <div class="input-group flex-nowrap wait-input-group">
          <input
            id="last-group-wait"
            class="form-control text-right bg-dark num-input"
            type="number"
            min="0"
            max="168"
            step="0.5"
            value={(settings.seasonal.lastGroupWaitMins ?? DEFAULT_SEASONAL.lastGroupWaitMins) / 60}
            on:change={(e) => {
              const n = parseFloat(e.currentTarget.value) // an empty field is no 0
              settings.seasonal.lastGroupWaitMins = Number.isFinite(n) && n >= 0
                ? Math.min(10080, Math.round(n * 60))
                : DEFAULT_SEASONAL.lastGroupWaitMins
              e.currentTarget.value = String(settings.seasonal.lastGroupWaitMins / 60)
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
      ? `How long Shiro waits for one group before it also accepts the next. Now: ${settings.seasonal.groups[0]} first, then ${settings.seasonal.groups.slice(1).map((g, i) => `${g} after ${hours((i + 1) * step)}`).join(', ')}. If none of them uploads an episode, Shiro asks you to choose.`
      : settings.seasonal.groups.length === 1
        ? `How long Shiro waits for one group before it also accepts the next. ${settings.seasonal.groups[0]} is the only group listed, so nothing else is downloaded.`
        : 'How long Shiro waits for one group before it also accepts the next. No preferred groups are listed, so any group is used.'}
  >
    <div class="input-group w-150 mw-full">
      <input
        id="group-ladder-step"
        class="form-control text-right bg-dark num-input"
        type="number"
        min="5"
        max="1440"
        step="5"
        aria-label="Minutes per group"
        value={step}
        on:change={(e) => {
          const n = parseFloat(e.currentTarget.value)
          settings.seasonal.groupLadderStepMins = Number.isFinite(n)
            ? Math.min(1440, Math.max(5, Math.round(n)))
            : 180
          e.currentTarget.value = String(settings.seasonal.groupLadderStepMins)
          persist()
        }}
      />
      <div class="input-group-append">
        <span class="input-group-text bg-dark">min</span>
      </div>
    </div>
  </SettingCard>
{/if}

<SettingCard title="Blocked groups" description={KEEPS_DOWNLOAD_RECORDS ? 'Groups that automatic downloads never use, separated by commas. A group you chose for one show in Fix the search is still used for that show.' : 'Groups that Shiro avoids when picking releases, separated by commas. A group you chose for one show in Fix the search is still used for that show.'}>
  <input
    class="form-control bg-dark w-md-400 w-full"
    type="text"
    aria-label="Blacklisted groups"
    spellcheck="false"
    value={(settings.seasonal.blacklistGroups || []).join(', ')}
    placeholder="e.g. GroupC, GroupD"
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
<SettingCard title="Trusted downloads" description={KEEPS_DOWNLOAD_RECORDS ? 'Trusted means the release is marked as trusted by your source, listed as curated, or matches a group name you add here. A group you add is matched by its name in the file name; safety checks run on every download. "Untrusted downloads" decides when automatic downloads take the rest.' : 'Trusted means the release is marked as trusted by your source, listed as curated, or matches a group name you add here. A group you add is matched by its name in the file name; safety checks run on every release. "Untrusted downloads" decides when Shiro picks the rest.'}>
  <div class="d-flex flex-column fields w-md-400 w-full">
    <div class="field">
      <label class="field-label mb-0" for="seasonal-trusted-groups">Trusted groups</label>
      <input
        class="form-control bg-dark w-full"
        type="text"
        id="seasonal-trusted-groups"
        spellcheck="false"
        value={(settings.seasonal.trustedGroups || []).join(', ')}
        placeholder="e.g. GroupA, GroupB"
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
  .num-input {
    font-variant-numeric: tabular-nums;
  }
  /* The Last group row fits cleanly on one flush line in the 28rem column when Wait is shown. */
  .last-group-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.8rem;
    align-items: center;
    width: 100%;
  }
  .last-group-row.has-wait {
    grid-template-columns: minmax(0, 1fr) auto;
  }
  .last-group-wait {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    flex-shrink: 0;
  }
  .wait-input-group {
    width: 9rem !important;
    max-width: 9rem !important;
  }
  @media (max-width: 420px) {
    .last-group-row.has-wait {
      grid-template-columns: minmax(0, 1fr);
    }
    .wait-input-group {
      width: 100% !important;
      max-width: 100% !important;
    }
  }
  @container (max-width: 360px) {
    .last-group-row.has-wait {
      grid-template-columns: minmax(0, 1fr);
    }
    .wait-input-group {
      width: 100% !important;
      max-width: 100% !important;
    }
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
