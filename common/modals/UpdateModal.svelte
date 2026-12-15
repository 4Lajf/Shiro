<script context='module'>
  import { click } from '@/modules/lib/click.js'
  import { writable } from 'simple-store-svelte'
  import { version } from '@/routes/settings/SettingsPage.svelte'
  import { TriangleAlert, CloudAlert, ExternalLink, Flame, Download, Info, X, ChevronDown, ChevronUp } from 'lucide-svelte'
  import { SUPPORTS } from '@/modules/support.js'
  import UpdatelogSk from '@/components/skeletons/UpdatelogSk.svelte'
  import SoftModal from '@/components/modals/SoftModal.svelte'
  import Changelog, { changeLog, latestVersion, updateChannel, getReleaseByTag } from '@/routes/settings/components/Changelog.svelte'
  import { settings } from '@/modules/settings.js'
  import { windowsDate } from '@/modules/humanDate.js'
  import { page, modal } from '@/modules/navigation.js'
  import { createDeferred, uniqueStore } from '@/modules/util.js'
  import { COMMON } from '@/modules/bridge.js'
  import { toast } from 'svelte-sonner'
  import semver from 'semver'

  export const updateState = writable('up-to-date')
  const updateVersion = writable()
  uniqueStore(updateChannel).subscribe(() => {
    updateState.set('up-to-date')
    updateVersion.set(null)
  })

  const platformInfo = COMMON.getPlatformInfo()
  const manualInstall = platformInfo.manualInstall ?? false

  /**
   * Distills a release body down to the most relevant highlights for the compact update popup:
   * drops noisy trailing sections ("New Contributors", "Full Changelog", checksums) and trims
   * long lists past the top highlights, returning `{ summary, trimmed }` so the user can expand
   * everything inline if desired.
   * @param {string} raw
   */
  function summarizeNotes (raw) {
    const full = String(raw || '').trim()
    if (!full) return { summary: '', trimmed: false }
    const lines = full.split(/\r?\n/)
    const kept = []
    let bullets = 0
    let trimmed = false
    const MAX_BULLETS = 8
    for (const line of lines) {
      const t = line.trim()
      if (/^#{1,4}\s+(new contributors|full changelog|contributors|checksums?|sha\d*)\b/i.test(t) ||
        /^\*\*full changelog\*\*/i.test(t)) {
        trimmed = true
        break
      }
      if (/^[-*+]\s+/.test(t) || /^\d+\.\s+/.test(t)) {
        if (bullets >= MAX_BULLETS) {
          trimmed = true
          break
        }
        bullets++
      }
      kept.push(line)
    }
    while (kept.length && (/^#{1,6}\s+/.test(kept[kept.length - 1].trim()) || !kept[kept.length - 1].trim())) {
      kept.pop()
    }
    const summary = kept.join('\n').trim()
    return { summary: summary || full, trimmed: trimmed && summary.length < full.length }
  }

  /** @param {{ progress?: number }} v */
  function progressOf (v) {
    return Math.max(0, Math.min(100, Math.round(Number(v?.progress) || 0)))
  }

  /** @param {{ manualInstall?: boolean, android?: boolean, state?: string, updating?: boolean, progress?: number }} v */
  function actionLabelOf (v) {
    const pct = progressOf(v)
    if (v?.manualInstall) return 'Download update'
    if (v?.android && v?.state !== 'aborted') {
      return !v.updating ? 'Download update' : (pct > 0 ? `Downloading ${pct}%` : 'Downloading…')
    }
    return !v?.updating ? 'Update now' : (pct > 0 ? `Updating ${pct}%` : 'Updating…')
  }

  /**
   * Retrieves changelog data for a specific update version.
   * Finds previous version and collects nightly changes if applicable.
   * @param {string} updateVersion Version string to get changelog for
   * @returns {Promise<Object|null>} Changelog object with entry, previous version, and previous nightly changes
   */
  async function getChangelog(updateVersion) {
    const changelog = await changeLog.value
    if (!changelog?.length) return null
    let updateIndex = changelog.findIndex(entry => semver.valid(entry.version) === semver.valid(updateVersion))
    let entry
    if (updateIndex === -1) {
      entry = await getReleaseByTag(updateVersion)
      if (!entry) return { entry: changelog[0], preVersion: null }
    } else entry = changelog[updateIndex]
    const preStableIndex = changelog.findIndex((e, index) => (updateIndex === -1 || index > updateIndex) && !semver.prerelease(e.version))
    let nightlies = []
    if (semver.prerelease(updateVersion)) {
      if (changelog.findIndex(e => semver.valid(e.version) === semver.valid(version)) !== -1) {
        const effectiveIndex = updateIndex === -1 ? -1 : updateIndex
        const nextStableIndex = changelog.findIndex((e, index) => index > (effectiveIndex + 1) && !semver.prerelease(e.version))
        if (effectiveIndex !== -1 && nextStableIndex !== -1) {
          nightlies = changelog.slice(effectiveIndex + 1, nextStableIndex).filter(e => semver.prerelease(e.version) && semver.eq(semver.coerce(e.version), semver.coerce(updateVersion)))
        }
      }
    }
    return {
      entry,
      preVersion: preStableIndex !== -1 ? changelog[preStableIndex].version : null,
      nightlies
    }
  }

  COMMON.onUpdateAvailable((version) => {
    if (!SUPPORTS.isAndroid && !manualInstall && updateState.value !== 'ready') updateState.value = 'downloading'
    if (SUPPORTS.isAndroid || manualInstall) updateReady(version)
  })
  COMMON.onUpdateDownloaded((version) => updateReady(version))
  function updateReady(version) {
    if (updateState.value !== 'ignored' && latestVersion === version && updateVersion.value !== version && (!document.fullscreenElement || page.value !== page.PLAYER)) {
      updateVersion.set(version)
      if (settings.value.updateVersion !== version) {
        updateState.value = 'ready'
        if (settings.value.systemNotify || SUPPORTS.isAndroid) {
          COMMON.notify({
            title: 'Update Available!',
            message: `An update to v${version}${semver.prerelease(version) ? ' (Nightly)' : ''} ${SUPPORTS.isAndroid || manualInstall ? 'is available for download and installation' : 'has been downloaded and is ready for installation'}.`,
            // 'Update Now' brings the app forward with its update window open; the update itself starts from that window's button. A link
            // that installs (shiru://update/) no longer exists: any web page could carry it (security audit 2026-11-11, second pass, row 22).
            button: [{ text: 'Update Now', activation: 'shiru://show/' }, { text: `What's New`, activation: 'shiru://changelog/' }],
            activation: {
              type: 'protocol',
              launch: 'shiru://show/'
            }
          })
        }
      } else updateState.value = 'ignored'
    }
  }

  // An update that did not pass Shiru's own check (the main process, updateCheck.js) has been deleted there: nothing is ready or
  // on its way any more, and the viewer reads the one sentence it sends. Other systems have no such event.
  const updateRefused = writable(null)
  COMMON.onUpdateRefused?.((sentence) => {
    updateVersion.set(null)
    updateRefused.set(sentence)
    updateState.set('up-to-date')
  })

  const updateProgress = writable(0)
  COMMON.onUpdateProgress((progress) => updateProgress.set(progress))
  setTimeout(() => COMMON.checkForUpdates(updateChannel.value), 2_500).unref?.()
  // Hourly after the start-up check: every check asks GitHub for the release feed, and releases do not come every five minutes.
  setInterval(() => COMMON.checkForUpdates(updateChannel.value), 60 * 60_000).unref?.()
</script>
<script>
  /**
   * The UI Kit's update window scene (R339, common/routes/showcase/updateWindow.js): the one state it shows, in place of the app's
   * own update state; the window is then always open and touches nothing of the app's (no settings, no install, no events). The app
   * leaves it unset.
   * @type {null | { version: string, current?: string, changelog: any, android?: boolean, manualInstall?: boolean, platform?: any, state?: string, updating?: boolean, progress?: number }}
   */
  export let kit = null
  $: view = kit
    ? { current: version, android: false, manualInstall: false, platform: platformInfo, state: 'ready', updating: false, progress: 0, ...kit }
    : { version: $updateVersion, current: version, android: SUPPORTS.isAndroid, manualInstall, platform: platformInfo, state: $updateState, updating, progress: $updateProgress }
  // The notes are asked again only when the update's version changes, as before the seam (not on each progress or button change).
  $: notesVersion = kit ? kit.version : $updateVersion
  /** @param {string} v */
  const notesOf = (v) => (kit ? Promise.resolve(kit.changelog) : getChangelog(v))

  $: !kit && $updateState === 'ready' && modal.open(modal.UPDATE_PROMPT)
  $: !kit && ($updateState === 'up-to-date' || $updateState === 'downloading') && close()
  $: updating = false
  $: isNightlyVersion = view.version && semver.prerelease(view.version)
  $: if (notesVersion) showAllNotes = false
  let showAllNotes = false
  let updatePromise = createDeferred()

  /**
   * Closes the update modal.
   * @param {boolean} ignored Whether update was explicitly ignored by user
   */
  function close(ignored = false) {
    if (updating || kit) return
    if (ignored) {
      $updateState = 'ignored'
      settings.value.updateVersion = updateVersion.value
    }
    modal.close(modal.UPDATE_PROMPT)
  }

  /** Confirms and initiates the update installation process. */
  function confirm() {
    if (updating || kit) return
    updating = true
    updatePromise = createDeferred()
    const id = toast.loading(manualInstall ? 'Opening download page...' : SUPPORTS.isAndroid ? 'Downloading update...' : 'Preparing update...', { duration: Infinity, description: !manualInstall && !SUPPORTS.isAndroid ? 'Shiru will restart when ready.' : undefined })
    updatePromise.promise.then(() => {
      toast.success(manualInstall ? 'Download page opened' : 'Update complete', {
        id, duration: 6_000, description: manualInstall ? undefined : 'Restarting...'
      })
    }).catch((refused) => {
      if (typeof refused === 'string') return toast.error(refused, { id, duration: 15_000, description: '' })
      toast.error(manualInstall ? 'Could not open download page' : SUPPORTS.isAndroid ? 'Update cancelled' : 'Update failed', {
        id, duration: 15_000
      })
    })
    COMMON.quitAndInstall()
  }

  // Refused while the viewer waits for the install: the waiting note becomes the sentence. Refused before that: the sentence alone.
  $: if (!kit && $updateRefused) {
    const sentence = $updateRefused
    $updateRefused = null
    if (updating) {
      updating = false
      updatePromise.reject(sentence)
      modal.close(modal.UPDATE_PROMPT)
    } else toast.error(sentence, { duration: 15_000 })
  }

  if (!kit) COMMON.onUpdateAborted((aborted) => {
    if (!updating) return
    updating = false
    $updateProgress = 0
    if (aborted) $updateState = 'aborted'
    updatePromise.reject()
  })

  const deliveryText = 'Delivered directly from GitHub releases. If you installed Shiru via F-Droid or IzzyOnDroid, updating here bypasses their screening.'
</script>

<SoftModal class='update-popup m-0 d-flex flex-column' overflowY='auto' css='z-105 m-0 p-0 update-scrim' innerCss='m-0 p-0' showModal={kit ? true : $modal[modal.UPDATE_PROMPT]} close={() => close(false)} id={kit ? 'kit_update_prompt' : modal.UPDATE_PROMPT}>
  <div class='update-shell d-flex flex-column'>
    <div class='update-head d-flex align-items-center'>
      <span class='update-icon flex-shrink-0' class:nightly={isNightlyVersion}>
        {#if isNightlyVersion}
          <Flame size='1.8rem' />
        {:else}
          <Download size='1.8rem' />
        {/if}
      </span>
      <div class='update-head-meta flex-1 min-w-0'>
        <div class='d-flex align-items-center update-title-row'>
          <h3 class='update-title mb-0'>Update available</h3>
          {#if isNightlyVersion}
            <span class='nightly-badge'>Nightly</span>
          {/if}
        </div>
        <div class='update-sub d-flex align-items-center flex-wrap'>
          <span class='version-flow'>
            {#if view.current && view.current !== view.version}
              v{view.current} <span class='version-arrow' aria-hidden='true'>→</span> <strong class='version-next'>v{view.version}</strong>
            {:else}
              <strong class='version-next'>v{view.version}</strong>
            {/if}
          </span>
          {#await notesOf(notesVersion)}
            <span class='sub-dot' aria-hidden='true'>·</span>
            <span class='skeloader rounded date-sk'></span>
          {:then changelog}
            {#if changelog?.entry?.date}
              <span class='sub-dot' aria-hidden='true'>·</span>
              <span>{windowsDate(changelog.entry.date) || new Date(changelog.entry.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>
            {/if}
          {/await}
        </div>
      </div>
      {#if !kit}
        <button type='button' class='update-close flex-shrink-0' aria-label='Close' title='Close' disabled={view.updating} on:click={() => close(false)}>
          <X size='1.65rem' strokeWidth='2.3' />
        </button>
      {/if}
    </div>

    <div class='update-body flex-1 min-h-0 d-flex flex-column'>
      {#await notesOf(notesVersion)}
        <UpdatelogSk {deliveryText} />
      {:then changelog}
        {@const isLesser = changelog?.preVersion && semver.lt(view.current, changelog.preVersion)}
        {@const parsed = summarizeNotes(changelog?.entry?.body)}

        {#if isNightlyVersion}
          <div class='notice-strip notice-warn d-flex align-items-start'>
            <TriangleAlert class='notice-icon flex-shrink-0' size='1.55rem' />
            <div class='min-w-0'>
              <div class='notice-title'>Nightly pre-release</div>
              <div class='notice-text'>
                May contain experimental changes and bugs.{#if !semver.prerelease(view.current)}{' '}Once installed, you cannot downgrade back to stable.{/if}
              </div>
              {#if isLesser && !SUPPORTS.isTV}
                <div class='notice-text mt-4'>
                  Upgrading from an earlier version? <button type='button' class='inline-link' on:click={() => COMMON.openURI('https://github.com/4Lajf/Shiru/releases')}>View previous releases</button>.
                </div>
              {/if}
            </div>
          </div>
        {:else if isLesser}
          <div class='notice-strip notice-info d-flex align-items-start'>
            <Info class='notice-icon flex-shrink-0' size='1.55rem' />
            <div class='min-w-0'>
              <div class='notice-title'>Multiple versions behind</div>
              <div class='notice-text'>
                Some intermediate updates are skipped here.{#if !SUPPORTS.isTV} <button type='button' class='inline-link' on:click={() => COMMON.openURI('https://github.com/4Lajf/Shiru/releases')}>See all release notes</button>.{/if}
              </div>
            </div>
          </div>
        {/if}

        {#if view.manualInstall}
          <div class='notice-strip notice-manual d-flex align-items-start'>
            <CloudAlert class='notice-icon flex-shrink-0' size='1.55rem' />
            <div class='min-w-0'>
              <div class='notice-title'>Manual download required</div>
              <div class='notice-text'>
                {#if view.platform.flatpak}
                  Flatpak builds cannot self-update. Download and install the new release from GitHub.
                {:else if view.platform.platform === 'darwin'}
                  macOS builds cannot self-update yet. Download and install the new release from GitHub.
                {:else}
                  Download and install the new release directly from GitHub.
                {/if}
              </div>
            </div>
          </div>
        {/if}

        {#if parsed.summary || changelog?.nightlies?.length > 0}
          <div class='notes-section d-flex flex-column min-h-0'>
            <div class='notes-label-row d-flex align-items-center justify-content-between'>
              <span class='notes-label'>What's new</span>
              <!-- A TV cannot open a web page: the link is left out there, so it does not take a remote's first press (review of 4 Dec). -->
              {#if changelog?.entry?.url && !SUPPORTS.isTV}
                <button type='button' class='notes-ext-link d-inline-flex align-items-center' use:click={() => COMMON.openURI(changelog.entry.url)}>
                  <span>Full changelog</span>
                  <ExternalLink size='1.2rem' />
                </button>
              {/if}
            </div>
            <div class='notes-box'>
              {#if parsed.summary}
                <Changelog body={showAllNotes ? changelog.entry.body : parsed.summary} />
              {/if}
              {#if parsed.trimmed}
                <button type='button' class='notes-more-btn d-inline-flex align-items-center' on:click={() => { showAllNotes = !showAllNotes }}>
                  {#if showAllNotes}
                    <ChevronUp size='1.3rem' />
                    <span>Show highlights only</span>
                  {:else}
                    <ChevronDown size='1.3rem' />
                    <span>Show all changes</span>
                  {/if}
                </button>
              {/if}
              {#if changelog?.nightlies?.length > 0}
                <div class='nightly-divider'>Earlier nightly changes</div>
                {#each changelog.nightlies as nightlyEntry}
                  {#if nightlyEntry.body?.trim()}
                    <Changelog body={nightlyEntry.body} />
                  {/if}
                {/each}
              {/if}
            </div>
          </div>
        {:else}
          <div class='notes-empty d-flex align-items-center justify-content-between'>
            <span>No release notes were included for v{view.version}.</span>
            <!-- Left out on a TV, which cannot open a web page (review of 4 Dec). -->
            {#if changelog?.entry?.url && !SUPPORTS.isTV}
              <button type='button' class='notes-ext-link d-inline-flex align-items-center flex-shrink-0' use:click={() => COMMON.openURI(changelog.entry.url)}>
                <span>View on GitHub</span>
                <ExternalLink size='1.2rem' />
              </button>
            {/if}
          </div>
        {/if}

        {#if view.android}
          <div class='android-note'>{deliveryText}</div>
        {/if}
      {:catch}
        <UpdatelogSk {deliveryText} />
      {/await}
    </div>

    <div class='update-foot d-flex align-items-center justify-content-between flex-wrap'>
      <div class='foot-hint'>
        {#if !view.manualInstall && view.android}
          Downloads the APK installer
        {:else if !view.manualInstall && view.updating}
          Shiru will restart when ready
        {:else if !view.manualInstall}
          Ready to install on restart
        {/if}
      </div>
      <div class='foot-actions d-flex align-items-center'>
        <button class='dialog-btn dialog-btn-cancel' type='button' disabled={view.updating} on:click={() => close(true)}>Not now</button>
        <!-- While an Android update downloads the close button and "Not now" are off (closing cannot stop the download), so the
             progress button stays reachable and only marked as off: a remote's focus stays on it instead of on nothing; a press on it
             does nothing then (review of 4 Dec). -->
        <button
          class='dialog-btn dialog-btn-primary position-relative overflow-hidden'
          class:is-progress={view.updating && progressOf(view) > 0}
          type='button'
          disabled={view.updating && !view.android}
          aria-disabled={view.updating && view.android ? 'true' : undefined}
          on:click={confirm}
          style={view.updating && progressOf(view) > 0 ? `--progress-pct: ${progressOf(view)}%` : ''}
        >
          <span class='btn-label'>{actionLabelOf(view)}</span>
        </button>
      </div>
    </div>
  </div>
</SoftModal>

<style>
  :global(.update-scrim) {
    background-color: hsla(var(--black-color-hsl), 0.62) !important;
  }
  :global(.update-popup) {
    width: min(54rem, calc(100vw - 3.2rem));
    max-height: min(calc(100% - 1.6rem), 76vh, 60rem);
    border-radius: 0.75rem !important;
    background: var(--dark-color-light) !important;
    border: 0.1rem solid hsla(var(--white-color-hsl), 0.1) !important;
    box-shadow: 0 1.4rem 4rem hsla(var(--black-color-hsl), 0.62);
    overflow: hidden !important;
  }
  .update-shell {
    max-height: min(calc(100% - 1.6rem), 76vh, 60rem);
    min-height: 0;
    white-space: normal;
  }
  :global(:root.phone:not(.tv)) :global(.update-popup),
  :global(:root.phone:not(.tv)) .update-shell {
    max-height: calc(100% - 12px);
  }
  @media (max-height: 500px) {
    .update-head {
      padding: 1rem 1.4rem 0.9rem !important;
    }
    .update-body {
      padding: 1rem 1.4rem !important;
    }
    .update-foot {
      padding: 0.9rem 1.4rem !important;
    }
  }
  .update-head {
    gap: 1rem;
    padding: 1.6rem 2rem 1.3rem;
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl), 0.07);
    flex-shrink: 0;
  }
  .update-icon {
    color: var(--current-color);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .update-icon.nightly {
    color: var(--planning-color);
  }
  .update-title-row {
    gap: 0.7rem;
  }
  .update-title {
    font-size: 1.65rem;
    font-weight: 700;
    color: hsl(var(--white-color-hsl));
    line-height: 1.2;
  }
  .nightly-badge {
    display: inline-flex;
    align-items: center;
    padding: 0.2rem 0.55rem;
    border-radius: 0.35rem;
    background: hsla(var(--warning-color-hsl), 0.16);
    color: var(--planning-color);
    font-size: 1rem;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    line-height: 1.1;
  }
  .update-sub {
    gap: 0.5rem;
    margin-top: 0.3rem;
    font-size: 1.22rem;
    color: hsla(var(--white-color-hsl), 0.58);
    font-variant-numeric: tabular-nums;
    line-height: 1.3;
  }
  .version-arrow {
    padding: 0 0.25rem;
    color: hsla(var(--white-color-hsl), 0.36);
  }
  .version-next {
    color: hsla(var(--white-color-hsl), 0.92);
    font-weight: 600;
  }
  .sub-dot {
    color: hsla(var(--white-color-hsl), 0.3);
  }
  .date-sk {
    display: inline-block;
    width: 7.5rem;
    height: 1.2rem;
    background: var(--dark-color-very-light);
  }
  .update-close {
    width: 3.2rem;
    height: 3.2rem;
    padding: 0;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.62);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .update-close:hover:not(:disabled) {
    background: hsla(var(--white-color-hsl), 0.09);
    color: hsl(var(--white-color-hsl));
  }
  .update-close:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none !important;
  }
  .update-close:disabled {
    opacity: 0.35;
    cursor: default;
  }

  .update-body {
    padding: 1.5rem 2rem;
    gap: 1.3rem;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .notice-strip {
    gap: 0.85rem;
    padding-bottom: 1.2rem;
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl), 0.07);
    font-size: 1.24rem;
    line-height: 1.45;
    flex-shrink: 0;
  }
  .notice-strip :global(.notice-icon) {
    margin-top: 0.15rem;
  }
  .notice-title {
    font-weight: 700;
    color: hsl(var(--white-color-hsl));
    margin-bottom: 0.15rem;
  }
  .notice-text {
    color: hsla(var(--white-color-hsl), 0.72);
  }
  .notice-warn :global(.notice-icon) {
    color: var(--planning-color);
  }
  .notice-info :global(.notice-icon) {
    color: var(--current-color);
  }
  .notice-manual :global(.notice-icon) {
    color: var(--completed-color);
  }
  .inline-link {
    border: 0;
    padding: 0 0.25rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.92);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background-color 0.12s ease, color 0.12s ease;
  }
  .inline-link:hover {
    background: hsla(var(--white-color-hsl), 0.08);
    color: hsl(var(--white-color-hsl));
  }
  .inline-link:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none !important;
  }

  .notes-section {
    gap: 0.75rem;
    flex: 1 1 auto;
  }
  .notes-label-row {
    gap: 1rem;
    flex-shrink: 0;
  }
  .notes-label {
    font-size: 1.12rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: hsla(var(--white-color-hsl), 0.5);
  }
  .notes-ext-link {
    gap: 0.4rem;
    border: 0;
    padding: 0.2rem 0.55rem;
    margin: -0.2rem -0.55rem;
    border-radius: 0.4rem;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.65);
    font-size: 1.18rem;
    font-weight: 600;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background-color 0.12s ease, color 0.12s ease;
  }
  .notes-ext-link:hover {
    background: hsla(var(--white-color-hsl), 0.07);
    color: hsl(var(--white-color-hsl));
  }
  .notes-ext-link:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none !important;
  }
  .notes-box {
    max-height: 28rem;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding-right: 0.4rem;
  }
  .notes-box :global(.changelog) {
    white-space: normal;
    font-size: 1.28rem;
    line-height: 1.48;
    color: hsla(var(--white-color-hsl), 0.84);
  }
  .notes-box :global(.changelog h1),
  .notes-box :global(.changelog h2),
  .notes-box :global(.changelog h3),
  .notes-box :global(.changelog h4) {
    font-size: 1.3rem;
    font-weight: 700;
    color: hsl(var(--white-color-hsl));
    margin: 1rem 0 0.35rem;
    line-height: 1.3;
  }
  .notes-box :global(.changelog > :first-child) {
    margin-top: 0;
  }
  .notes-box :global(.changelog ul),
  .notes-box :global(.changelog ol) {
    margin: 0 0 0.7rem;
    padding-left: 1.7rem;
  }
  .notes-box :global(.changelog ul:last-child),
  .notes-box :global(.changelog ol:last-child) {
    margin-bottom: 0;
  }
  .notes-box :global(.changelog li) {
    margin: 0 0 0.3rem;
    padding: 0;
  }
  .notes-box :global(.changelog li:last-child) {
    margin-bottom: 0;
  }
  .notes-box :global(.changelog p) {
    margin: 0.35rem 0;
  }
  .notes-box :global(.changelog code) {
    padding: 0.1rem 0.4rem;
    border-radius: 0.3rem;
    background: hsla(var(--white-color-hsl), 0.07);
    font-size: 1.15rem;
  }
  .notes-more-btn {
    gap: 0.35rem;
    margin-top: 0.8rem;
    padding: 0.35rem 0.75rem;
    border-radius: var(--base-border-radius, 0.4rem);
    border: 0;
    background: hsla(var(--white-color-hsl), 0.06);
    color: hsla(var(--white-color-hsl), 0.78);
    font-size: 1.18rem;
    font-weight: 600;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background-color 0.12s ease, color 0.12s ease;
  }
  .notes-more-btn:hover {
    background: hsla(var(--white-color-hsl), 0.12);
    color: hsl(var(--white-color-hsl));
  }
  .notes-more-btn:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none !important;
  }
  .nightly-divider {
    margin: 1rem 0 0.5rem;
    padding-top: 0.9rem;
    border-top: 0.1rem solid hsla(var(--white-color-hsl), 0.07);
    font-size: 1.12rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: hsla(var(--white-color-hsl), 0.5);
  }
  .notes-empty {
    gap: 1rem;
    padding: 0.2rem 0;
    font-size: 1.26rem;
    color: hsla(var(--white-color-hsl), 0.62);
  }
  .android-note {
    font-size: 1.15rem;
    line-height: 1.4;
    color: hsla(var(--white-color-hsl), 0.5);
  }

  .update-foot {
    gap: 0.8rem 1.2rem;
    padding: 1.25rem 2rem;
    border-top: 0.1rem solid hsla(var(--white-color-hsl), 0.07);
    flex-shrink: 0;
  }
  .foot-hint {
    font-size: 1.18rem;
    color: hsla(var(--white-color-hsl), 0.5);
  }
  .foot-actions {
    gap: 0.75rem;
    margin-left: auto;
  }
  .dialog-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 3.4rem;
    padding: 0 1.45rem;
    border-radius: var(--base-border-radius, 0.4rem);
    border: 0;
    font-size: 1.32rem;
    font-weight: 600;
    line-height: 1;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background-color 0.14s ease, color 0.14s ease, opacity 0.14s ease;
  }
  .dialog-btn:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none !important;
  }
  .dialog-btn:disabled {
    opacity: 0.55;
    cursor: default;
  }
  /* The Android progress button, reachable while it is off, looks as off as a disabled one (review of 4 Dec). */
  .dialog-btn[aria-disabled='true'] {
    opacity: 0.55;
    cursor: default;
  }
  .dialog-btn-cancel {
    background: hsla(var(--white-color-hsl), 0.07);
    color: hsla(var(--white-color-hsl), 0.9);
  }
  .dialog-btn-cancel:hover:not(:disabled) {
    background: hsla(var(--white-color-hsl), 0.13);
    color: hsl(var(--white-color-hsl));
  }
  .dialog-btn-primary {
    background: hsl(var(--white-color-hsl));
    color: hsl(var(--dark-color-hsl));
  }
  /* No hover look on the Android progress button while it is off (review of 4 Dec). */
  .dialog-btn-primary:hover:not(:disabled):not([aria-disabled='true']) {
    background: hsla(var(--white-color-hsl), 0.86);
    color: hsl(var(--dark-color-hsl));
  }
  .dialog-btn-primary.is-progress {
    background: var(--dark-color-very-light);
    color: hsl(var(--white-color-hsl));
    opacity: 1;
  }
  .dialog-btn-primary.is-progress::before {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    width: var(--progress-pct, 0%);
    background: var(--gray-color-light);
    transition: width 0.25s ease;
  }
  /* Native Android TV Tier 2 dialog buttons (overrides transform: none !important). */
  :global(:root.tv) .dialog-btn {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .dialog-btn-primary {
    background: var(--tv-primary-rest-bg, rgba(255, 255, 255, 0.22)) !important;
    color: #ffffff !important;
  }
  :global(:root.tv) .dialog-btn-cancel:focus,
  :global(:root.gamepad-nav) .dialog-btn-cancel:focus {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.04)) !important;
  }
  :global(:root.tv) .dialog-btn-primary:focus,
  :global(:root.gamepad-nav) .dialog-btn-primary:focus {
    outline: none !important;
    opacity: 1 !important;
    background: #ffffff !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-cta, 1.07)) !important;
  }
  :global(:root.tv) .update-close,
  :global(:root.tv) .notes-ext-link,
  :global(:root.tv) .notes-more-btn {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .update-close:focus,
  :global(:root.gamepad-nav) .update-close:focus {
    outline: none !important;
    border-radius: var(--base-border-radius, 0.4rem) !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-disc) !important;
    transform: scale(var(--tv-scale-icon, 1.12)) !important;
  }
  :global(:root.tv) .update-close:focus :global(svg),
  :global(:root.gamepad-nav) .update-close:focus :global(svg) {
    color: var(--tv-ink-focus, #0e1015) !important;
  }
  :global(:root.tv) .inline-link:focus,
  :global(:root.tv) .notes-ext-link:focus,
  :global(:root.tv) .notes-more-btn:focus,
  :global(:root.gamepad-nav) .inline-link:focus,
  :global(:root.gamepad-nav) .notes-ext-link:focus,
  :global(:root.gamepad-nav) .notes-more-btn:focus {
    outline: none !important;
    border-color: transparent !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.04)) !important;
  }
  :global(:root.tv) .notes-ext-link:focus :global(svg),
  :global(:root.tv) .notes-more-btn:focus :global(svg),
  :global(:root.gamepad-nav) .notes-ext-link:focus :global(svg),
  :global(:root.gamepad-nav) .notes-more-btn:focus :global(svg) {
    color: var(--tv-ink-focus, #0e1015) !important;
  }
  .btn-label {
    position: relative;
    z-index: 1;
    font-variant-numeric: tabular-nums;
  }
  .min-w-0 { min-width: 0; }
  .min-h-0 { min-height: 0; }
  /* A finger: the window's buttons as tall as the app's other touch buttons (29 pixels). */
  @media (pointer: coarse) {
    .dialog-btn { height: var(--button-height, 3.4rem); }
    /* The "Full changelog" link tall enough for a thumb, its words still centred (review of 4 Dec). */
    .notes-ext-link { min-height: 3.6rem; }
    /* The version line, the notes' heading, the links, the delivery note and the closing line at the phone's reading size;
       "Full changelog" and "Show all changes" as tall as the other touch buttons (review of 4 Dec). */
    .update-sub, .notes-label, .notes-ext-link, .notes-more-btn, .android-note, .foot-hint { font-size: 1.3rem; }
    .notes-ext-link, .notes-more-btn { min-height: var(--button-height, 3.6rem); }
  }
  :global(:root.phone:not(.tv)) .update-close {
    width: 36px;
    height: 36px;
    min-height: 36px;
  }
  :global(:root.phone:not(.tv)) .dialog-btn,
  :global(:root.phone:not(.tv)) .notes-ext-link,
  :global(:root.phone:not(.tv)) .notes-more-btn {
    min-height: var(--phone-touch-min, 36px);
    height: auto;
  }
  :global(:root.phone:not(.tv)) .notes-empty {
    flex-wrap: wrap;
    gap: 6px;
  }
  /* On a TV the notes' heading and its link are read from the sofa: at the TV's reading size (review of 4 Dec). */
  :global(:root.tv) .notes-label, :global(:root.tv) .notes-ext-link { font-size: 1.4rem; }
  @media (hover: none) and (pointer: none) {
    .notes-label, .notes-ext-link { font-size: 1.4rem; }
  }
  /* On a TV the notes themselves at the TV's body size, and the version line, the notices, the delivery note, "Show all changes"
     and the closing line at its reading size (review of 4 Dec). */
  :global(:root.tv) .notes-box :global(.changelog), :global(:root.tv) .notes-box :global(.changelog h1),
  :global(:root.tv) .notes-box :global(.changelog h2), :global(:root.tv) .notes-box :global(.changelog h3),
  :global(:root.tv) .notes-box :global(.changelog h4), :global(:root.tv) .notes-empty { font-size: 1.4rem; }
  :global(:root.tv) .update-sub, :global(:root.tv) .notice-strip, :global(:root.tv) .android-note,
  :global(:root.tv) .notes-more-btn, :global(:root.tv) .foot-hint { font-size: 1.35rem; }
  @media (hover: none) and (pointer: none) {
    .notes-box :global(.changelog), .notes-box :global(.changelog h1), .notes-box :global(.changelog h2),
    .notes-box :global(.changelog h3), .notes-box :global(.changelog h4), .notes-empty { font-size: 1.4rem; }
    .update-sub, .notice-strip, .android-note, .notes-more-btn, .foot-hint { font-size: 1.35rem; }
  }
  /* On a TV the Nightly badge, "Earlier nightly changes" and the window's buttons at its reading size, the buttons' words on one
     line (review of 4 Dec). */
  :global(:root.tv) .nightly-badge, :global(:root.tv) .nightly-divider, :global(:root.tv) .dialog-btn { font-size: 1.35rem; }
  :global(:root.tv) .dialog-btn { white-space: nowrap; }
  @media (hover: none) and (pointer: none) {
    .nightly-badge, .nightly-divider, .dialog-btn { font-size: 1.35rem; }
    .dialog-btn { white-space: nowrap; }
  }
</style>
