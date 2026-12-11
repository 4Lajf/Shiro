<script>
  import { ChevronUp, ChevronDown } from 'lucide-svelte'
  import { click } from '@/modules/lib/click.js'
  import { toast } from 'svelte-sonner'
  import SettingCard from '@/routes/settings/components/SettingCard.svelte'
  import ChoiceChips from '@/routes/settings/components/ChoiceChips.svelte'
  import PerShowOverridesPanel from '@/routes/seasonal/components/PerShowOverridesPanel.svelte'
  import SelectMenu from '@/components/SelectMenu.svelte'
  import TimePicker from '@/components/TimePicker.svelte'

  const DELIVERY_OPTIONS = [
    { value: 'auto', label: 'Automatic' },
    { value: 'torrent', label: 'Torrent' },
    { value: 'usenet', label: 'Usenet' }
  ]
  const USENET_APP_OPTIONS = [
    { value: 'sabnzbd', label: 'SABnzbd' },
    { value: 'nzbget', label: 'NZBGet' }
  ]
  import { settings as settingsStore } from '@/modules/settings.js'
  import { DEFAULT_SEASONAL } from '@/modules/seasonal/defaults.js'
  import { COMMON } from '@/modules/bridge.js'
  import { KEEPS_DOWNLOAD_RECORDS } from '@/modules/bridgeShiru.js'
  import { SUPPORTS } from '@/modules/support.js'

  /** @type {typeof import('@/modules/util.js').defaults & { seasonal?: import('@/modules/seasonal/types.js').SeasonalSettings }} */
  export let settings
  export let requestFileAccess = () => {}
  export let simple = false

  $: if (!settings.seasonal) settings.seasonal = { ...DEFAULT_SEASONAL }
  $: if (!settings.seasonal.usenet) settings.seasonal.usenet = { ...DEFAULT_SEASONAL.usenet }
  $: quiet = settings.seasonal.quietHours || { start: '01:00', end: '08:00' }
  $: quietEnabled = !!settings.seasonal.quietHours

  // The bar "Set up Usenet" stays where it is whether Usenet is on or off (it used to vanish when Usenet was switched on, and
  // everything under it jumped up). With Usenet on, the section starts opened.
  let usenetSetupOpen = !!settings?.seasonal?.usenet?.enabled
  /** The built-in downloader's news-server account (`usenet.provider`). @param {Record<string, any>} patch */
  function setProvider (patch) {
    settings.seasonal.usenet = { ...settings.seasonal.usenet, provider: { ...DEFAULT_SEASONAL.usenet.provider, ...(settings.seasonal.usenet.provider || {}), ...patch } }
    persist()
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
    COMMON.pickFolder('Choose the folder for automatic downloads').then(({ path, cancelled = false }) => {
      if (cancelled) {
        toast.warning('Nothing chosen', {
          description: 'The folder for automatic downloads was not changed.',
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

</script>

<h4 class="mb-10 font-weight-bold">Seasonal home</h4>
<SettingCard title="Lists to show" description="Which of your lists appear in the Seasonal sections on Home.">
  <ChoiceChips
    label='Lists to Show'
    options={[['CURRENT', 'Watching'], ['REPEATING', 'Rewatching'], ['PLANNING', 'Planning']].map(([value, label]) => ({ value, label }))}
    values={settings.seasonal.listStatuses}
    on:change={(e) => { settings.seasonal.listStatuses = e.detail; persist() }}
  />
</SettingCard>

<!-- Automatic downloads need the record the desktop app keeps: their switch, quiet hours, notes and folder are not offered
     where there is none (Android). "Fix the search" below also serves a download started by hand, and stays. -->
{#if KEEPS_DOWNLOAD_RECORDS}
<h4 class="mb-10 font-weight-bold">Automatic downloads</h4>
<SettingCard title="Download new episodes automatically" description="For shows you are watching that are still airing: downloads the episodes you have not watched, one after another, and each new one when it comes out. Shows that have finished airing are left alone: use &quot;Download missing episodes&quot; in the show&apos;s menu for those.">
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

<SettingCard title="Quiet hours" description="No automatic checks and no download notifications between these times." class={quietEnabled ? 'quiet-open' : ''}>
  {#if !quietEnabled}
    <div class="custom-switch fit-content">
      <input
        type="checkbox"
        id="seasonal-quiet-enabled"
        checked={false}
        on:change={(e) => {
          if (e.currentTarget.checked) {
            settings.seasonal.quietHours = { start: quiet.start || '01:00', end: quiet.end || '08:00' }
            persist()
          }
        }}
      />
      <label for="seasonal-quiet-enabled">Off</label>
    </div>
  {:else}
    <div class="quiet on">
      <div class="custom-switch fit-content">
        <input
          type="checkbox"
          id="seasonal-quiet-enabled"
          checked={true}
          on:change={(e) => {
            if (!e.currentTarget.checked) {
              settings.seasonal.quietHours = null
              persist()
            }
          }}
        />
        <label for="seasonal-quiet-enabled">On</label>
      </div>
      <div class="quiet-times">
        <div class="field mb-0">
          <label class="field-label mb-0" for="seasonal-quiet-start">From</label>
          <TimePicker
            id="seasonal-quiet-start"
            class="bg-dark w-full"
            label="Quiet hours start"
            value={quiet.start}
            on:change={(e) => {
              settings.seasonal.quietHours = { ...quiet, start: e.detail }
              persist()
            }}
          />
        </div>
        <div class="field mb-0">
          <label class="field-label mb-0" for="seasonal-quiet-end">To</label>
          <TimePicker
            id="seasonal-quiet-end"
            class="bg-dark w-full"
            label="Quiet hours end"
            value={quiet.end}
            on:change={(e) => {
              settings.seasonal.quietHours = { ...quiet, end: e.detail }
              persist()
            }}
          />
        </div>
      </div>
    </div>
  {/if}
</SettingCard>

<SettingCard title="Download notifications" description="Tell you when an automatically downloaded episode is ready to watch. Reminders for new episodes are under Interface → New episode notifications.">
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

<SettingCard title="Folder for automatic downloads" description="Where automatically downloaded episodes are saved. Empty uses the Download location in Settings → Client. These episodes are kept after you watch them.">
  <!-- The chosen folder is shown whole, on as many lines as it needs: squeezed between two buttons it had 104 px, about 16
       letters. Both buttons carry their words: the second was an eraser icon whose only name was a hover text. -->
  <div class="folder">
    <div class="folder-path" class:unset={!settings.seasonal.downloadPath}>{settings.seasonal.downloadPath || 'Download location'}</div>
    <div class="folder-buttons">
      <button type="button" use:click={setDownloadPath} class="btn btn-primary">Select Folder</button>
      <button type="button" use:click={clearDownloadPath} disabled={!settings.seasonal.downloadPath} class="btn btn-primary">Clear</button>
    </div>
  </div>
</SettingCard>

{/if}

{#if !simple}
<SettingCard
  title="Fix the search"
  description={KEEPS_DOWNLOAD_RECORDS ? "Turn automatic downloads on or off, choose the group or correct the episode numbers, for one show. Also opens from a show's menu." : "Choose the group or correct the episode numbers, for one show. Also opens from a show's menu."}
  stacked={true}
  class="fix-search"
>
  <div class="field-block">
    <PerShowOverridesPanel mode="embedded" forceOpen={true} />
  </div>
</SettingCard>
{/if}

<!-- Usenet shows with Seasonal mode on or off: the release list's "Set up Usenet" opens this page for everyone, and a release
     list download needs no Seasonal mode. Hidden behind the switch, the button led to a page with nothing to set up. -->
<div class="usenet-settings">
  <h4 class="mb-10 font-weight-bold">Usenet</h4>
  <p class="text-muted mb-15 wm-1200">
    Optional. Usenet is a paid download network, separate from torrents. With it Shiru can also download episodes from there, both the ones you choose yourself and the automatic ones. With a Usenet provider filled in, Shiru downloads them itself; without one, they go to the app SABnzbd or NZBGet, which is also used for downloads that need repair or unpacking.
  </p>

  <button
    type="button"
    class="btn setup-toggle bg-dark-light rounded px-20 mb-15 wm-1200 w-full d-flex align-items-center font-size-16 font-weight-semi-bold shadow-none border-0"
    aria-expanded={usenetSetupOpen}
    use:click={() => { usenetSetupOpen = !usenetSetupOpen }}
  >
    <span class="text-left text-truncate">Set up Usenet</span>
    <svelte:component this={usenetSetupOpen ? ChevronUp : ChevronDown} class="ml-auto flex-shrink-0" size="2.2rem" />
  </button>

  {#if usenetSetupOpen}
    <SettingCard title="Enable Usenet" description="Turn on once a provider or an app is filled in below.">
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

    <SettingCard title="Torrent or Usenet first" description="When an episode can be downloaded both ways: which one a click uses, and which one automatic downloads use when both are equally good. Automatic: the torrent when people are sharing it, Usenet when nobody is.">
      <SelectMenu
        variant="control"
        class="bg-dark w-250 mw-full"
        label="Torrent or Usenet first"
        options={DELIVERY_OPTIONS}
        value={settings.seasonal.usenet.preferDelivery || 'auto'}
        on:change={(e) => {
          settings.seasonal.usenet = {
            ...settings.seasonal.usenet,
            preferDelivery: /** @type {'auto'|'torrent'|'usenet'} */ (e.detail)
          }
          persist()
        }}
      />
    </SettingCard>

    <!-- Owner 2026-11-01: "What is a news provider? it does not explain that and for what it is needed". The built-in downloader reads
         these (`usenet.provider`, usenetReady.js); nothing could set them before. -->
    <SettingCard title="Usenet provider" description="The paid account your Usenet downloads come from." stacked={true}>
      <div class="field-block provider-grid">
        <div class="field-row provider">
          <label class="field mb-0 span-2">
            <span class="field-label">Server</span>
            <input type="text" class="form-control bg-dark w-full" placeholder="news.example.com" autocomplete="off"
              value={settings.seasonal.usenet.provider?.host || ''}
              on:change={(e) => setProvider({ host: e.currentTarget.value.trim() })} />
          </label>
          <label class="field mb-0">
            <span class="field-label">Port</span>
            <input type="number" min="1" max="65535" class="form-control text-right bg-dark w-full" placeholder="563"
              value={settings.seasonal.usenet.provider?.port ?? 563}
              on:change={(e) => setProvider({ port: Number(e.currentTarget.value) || 563 })} />
          </label>
          <div class="custom-switch fit-content switch-field">
            <input type="checkbox" id="seasonal-usenet-tls" checked={settings.seasonal.usenet.provider?.tls !== false}
              on:change={(e) => setProvider({ tls: e.currentTarget.checked })} />
            <label for="seasonal-usenet-tls">Secure</label>
          </div>
        </div>
        <div class="field-row provider">
          <label class="field mb-0">
            <span class="field-label">Username</span>
            <input type="text" class="form-control bg-dark w-full" autocomplete="off"
              value={settings.seasonal.usenet.provider?.user || ''}
              on:change={(e) => setProvider({ user: e.currentTarget.value.trim() })} />
          </label>
          <label class="field mb-0">
            <span class="field-label">Password</span>
            <input type="password" class="form-control bg-dark w-full" autocomplete="off"
              value={settings.seasonal.usenet.provider?.pass || ''}
              on:change={(e) => setProvider({ pass: e.currentTarget.value })} />
          </label>
          <label class="field mb-0 span-2">
            <span class="field-label">Connections</span>
            <input type="number" min="1" max="50" class="form-control text-right bg-dark w-full" placeholder="8"
              value={settings.seasonal.usenet.provider?.connections ?? 8}
              on:change={(e) => setProvider({ connections: Math.max(1, Math.min(50, Number(e.currentTarget.value) || 8)) })} />
          </label>
        </div>
      </div>
    </SettingCard>

    <SettingCard title="Usenet app" description="SABnzbd or NZBGet, on this computer or your network." stacked={true}>
      <div class="field-block field-rows">
        <div class="field-row app">
          <div class="field mb-0">
            <label class="field-label mb-0" for="seasonal-usenet-app">App</label>
            <SelectMenu
              variant="control"
              id="seasonal-usenet-app"
              class="bg-dark w-full"
              label="Usenet app"
              options={USENET_APP_OPTIONS}
              value={settings.seasonal.usenet.client || 'sabnzbd'}
              on:change={(e) => {
                settings.seasonal.usenet = {
                  ...settings.seasonal.usenet,
                  client: /** @type {'sabnzbd'|'nzbget'} */ (e.detail)
                }
                persist()
              }}
            />
          </div>
          <label class="field mb-0">
            <span class="field-label">Address</span>
            <input
              type="url"
              class="form-control bg-dark w-full text-truncate"
              placeholder="http://127.0.0.1:8080"
              value={settings.seasonal.usenet.clientUrl || ''}
              on:change={(e) => {
                settings.seasonal.usenet = { ...settings.seasonal.usenet, clientUrl: e.currentTarget.value.trim() }
                persist()
              }}
            />
          </label>
        </div>
        {#if settings.seasonal.usenet.client === 'nzbget'}
          <!-- NZBGet signs a caller in by user name and password (SABnzbd by its key alone). -->
          <div class="field-row">
            <label class="field mb-0">
              <span class="field-label">User name (NZBGet's own is nzbget)</span>
              <input
                type="text"
                class="form-control bg-dark w-full text-truncate"
                autocomplete="off"
                value={settings.seasonal.usenet.clientUsername || ''}
                on:change={(e) => {
                  settings.seasonal.usenet = { ...settings.seasonal.usenet, clientUsername: e.currentTarget.value.trim() }
                  persist()
                }}
              />
            </label>
          </div>
        {/if}
        <div class="field-row app">
          <label class="field mb-0">
            <span class="field-label">Category</span>
            <input
              type="text"
              class="form-control bg-dark w-full text-truncate"
              placeholder="Optional"
              value={settings.seasonal.usenet.category || ''}
              on:change={(e) => {
                settings.seasonal.usenet = { ...settings.seasonal.usenet, category: e.currentTarget.value.trim() }
                persist()
              }}
            />
          </label>
          <label class="field mb-0">
            <span class="field-label">Key or password (from that app's settings)</span>
            <input
              type="password"
              class="form-control bg-dark w-full text-truncate"
              value={settings.seasonal.usenet.clientApiKey || ''}
              on:change={(e) => {
                settings.seasonal.usenet = { ...settings.seasonal.usenet, clientApiKey: e.currentTarget.value.trim() }
                persist()
              }}
            />
          </label>
        </div>
      </div>
    </SettingCard>

    <!-- The user's own ameNZB key (owner 2026-11-03: "user still needs their own NZB keys to download the episodes tho we wont share
         ours"). The app never searches with it: the key downloads the NZB the release index names, from ameNZB only. -->
    <SettingCard title="ameNZB key" description="Your own key from ameNZB, a Usenet search site. Used only to download what Shiru found there, and never sent anywhere else.">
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
  /* Quiet Hours: the switch at the column's right edge; switched on, the two times under it, half the column each. */
  .quiet {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 1rem;
  }
  /* Switched on, the card grows downwards only: its text and its switch stay exactly where they were (in a wide window the
     card centres its two halves, which moved the switch up by 11 px under the pointer that had just pressed it). The space
     above the switch is what centring gives it in the closed card: half of (title + one line of description - the switch). */
  @container (min-width: 560px) {
    :global(.quiet-open) {
      align-items: flex-start !important;
    }
    .quiet.on {
      padding-top: 1.35rem;
    }
  }
  .quiet-times {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 1rem;
    width: 100%;
  }
  /* A card that lays out its own fields ("Fix the search", "Usenet Provider", "Usenet App"): one block of one width, every
     row filling it, so the three end at the same right edge. A narrow window stacks cards, and the block takes the full width
     as the control column does there (SettingCard.svelte). */
  /* (Named field-*, not form-*: the app's base styles give "form-row" a margin of their own.) */
  .field-block {
    width: 52rem;
    max-width: 100%;
  }
  @container (max-width: 559px) {
    .field-block {
      width: 100%;
    }
  }
  .field-rows {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }
  .field-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 1rem;
    align-items: end;
  }
  /* One set of columns per card, so the fields of its rows stand under each other: Server over Username and Password, Port
     over Connections (which also takes the room of the "Secure" switch above it); App over Category, Address over the key. */
  .provider-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) 10rem auto;
    gap: 1rem;
    align-items: end;
  }
  /* Its two rows share that one grid (each row a grid of its own would size the last column by its own content). */
  .field-row.provider {
    display: contents;
  }
  .field-row.app {
    grid-template-columns: 15rem minmax(0, 1fr);
  }
  .span-2 {
    grid-column: span 2;
  }
  @container (max-width: 559px) {
    .provider-grid {
      grid-template-columns: minmax(0, 1fr);
    }
    .provider-grid .span-2 {
      grid-column: span 1;
    }
    .field-row.app {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    min-width: 0;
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
  /* As high as the fields beside it, its switch and word in the middle of that height (they sat 5 px above it). */
  .switch-field {
    height: 3.2rem;
    display: flex;
    align-items: center;
  }
  .switch-field :global(label) {
    margin-top: auto !important;
    margin-bottom: auto !important;
  }
  /* The folder: its path in a box like a field's, as high as the path needs; under it the two buttons, half the column each. */
  .folder {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .folder-path {
    display: flex;
    align-items: center;
    min-height: 3.2rem;
    padding: 0.5rem 0.8rem;
    border-radius: 0.4rem;
    background-color: var(--dark-color);
    font-size: 1.4rem;
    line-height: 1.3;
    overflow-wrap: anywhere;
    user-select: text;
  }
  .folder-path.unset {
    color: hsla(var(--white-color-hsl), 0.45);
  }
  .folder-buttons {
    display: flex;
    gap: 0.5rem;
  }
  .folder-buttons .btn {
    flex: 1 1 0;
    min-width: 0;
  }
  .setup-toggle {
    height: 5rem;
  }
  /* A full-width bar: under the pointer it only gets lighter. The app's buttons grow there, which pushed this one 18 px out
     of both sides of the cards. */
  .setup-toggle:hover {
    background-color: var(--dark-color-very-light) !important;
    scale: 1 !important;
  }
  /* The panel's own "Fix the search" heading would repeat the card's title right above it. */
  :global(.fix-search .ov-embedded .ov-head) {
    display: none !important;
  }
</style>
