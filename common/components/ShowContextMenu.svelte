<script>
  // The one right-click menu of a show, wherever a show is shown (owner 2026-11-02: "unify the context menus so they are
  // the same in the same places"): the seasonal poster's menu, item for item. A surface adds its own items only below,
  // in the `extra` slot. No mouse-button glyphs beside the items (owner 2026-11-03: usage hints removed).
  import { tick } from 'svelte'
  import { Search, Download, Play, MonitorPlay } from 'lucide-svelte'
  import { toast } from 'svelte-sonner'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { modal } from '@/modules/navigation.js'
  import { openAnimeDetails } from '@/modules/seasonal/hooks.js'
  import { grabShow, grabMissing } from '@/modules/seasonal/grab/client.js'
  import { KEEPS_DOWNLOAD_RECORDS } from '@/modules/bridgeShiru.js'
  import { reasonLabel } from '@/modules/seasonal/grab/reasons.js'
  import { updateSeasonalSettings, seasonalSettings } from '@/modules/seasonal/settings.js'
  import { openOverridesPanel } from '@/modules/seasonal/overridesPanel.js'
  import { openAirDates, hasAirDates } from '@/modules/seasonal/airDatesPanel.js'
  import { askedFrom, coveredByList, WHEN_AVAILABLE_WORDS } from '@/modules/seasonal/grab/whenAvailableCore.js'
  import { askWhenAvailable, stopWhenAvailable } from '@/modules/seasonal/grab/whenAvailable.js'
  import { adultRefused } from '@/modules/seasonal/grab/waitingForRelease.js'
  import { settings as appSettings } from '@/modules/settings.js'
  import Helper from '@/modules/providers/helper.js'
  import { showMenuRows } from '@/modules/seasonal/showMenuRows.js'
  import { effectivePreferredGroup, clearGroup, groupAffinityVersion } from '@/modules/seasonal/grab/groupAffinity.js'

  /** @type {import('@/modules/seasonal/types.js').MissedCard & { targetEpisode?: number | null }} */
  export let card
  /** True while a download this menu started is being looked for (the card can show it too). */
  export let grabbing = false
  export let menuOpen = false
  /** The gestures the card answers to, by action ('search', 'download', 'play', 'online'), named beside those entries (owner 2026-11-10:
   *  gestures are fine "as long as context menu documents this"). @type {Record<string, string>} */
  export let gestures = {}

  $: media = card?.media
  $: airedCount = Math.max(0, card?.latestAired || 0)
  $: watchedCount = Math.min(Math.max(0, card?.progress || 0), airedCount || card?.progress || 0)
  $: behindCount = Math.max(0, card?.behind || (airedCount - watchedCount))
  /** The episode the menu acts on: the card's own episode, else the next unwatched aired one. */
  $: grabTargetEp = card?.targetEpisode ?? (behindCount > 0 ? (Number(card?.nextEpisode) || watchedCount + 1) : null)
  // Which of the four top rows are greyed, why, and the episode "Find downloads", "Play" and "Download" are about
  // (showMenuRows.js): signed out, those three work for the newest aired episode, as a plain click on the card does (owner
  // 2026-11-10: the default view must work with no AniList sign-in; 2026-11-13: "Download" too). Whether the viewer is signed
  // in is read each time the menu opens.
  let signedIn = true
  $: rows = showMenuRows({ behindEpisode: grabTargetEp, latestAired: card?.latestAired, behind: behindCount, signedIn })
  $: showEnabled = $seasonalSettings.perShow?.[media?.id]?.enabled !== false
  $: groupPref = ($groupAffinityVersion, effectivePreferredGroup(media?.id, $seasonalSettings.perShow?.[media?.id]?.preferredGroup))
  $: hasLearnedGroup = ($groupAffinityVersion, !!groupPref && groupPref.source === 'learned')

  let menuX = 0
  let menuY = 0
  let menuEl = null
  let menuLayerEl = null

  /** Keep overlays on document.body — card scale/filter break position:fixed. */
  function ensureBody (node) {
    if (node && node.parentNode !== document.body) document.body.appendChild(node)
  }

  function portal (node) {
    ensureBody(node)
    return {
      update () { ensureBody(node) },
      destroy () {
        if (node.parentNode) node.parentNode.removeChild(node)
      }
    }
  }

  /**
   * Place a fixed menu at viewport (clientX, clientY), then correct if a
   * transformed/filtered ancestor still skews getBoundingClientRect.
   */
  function clampMenu (clientX, clientY) {
    if (!menuEl) return
    const pad = 8
    const w = menuEl.offsetWidth || 220
    const h = menuEl.offsetHeight || 200
    let x = Math.min(Math.max(pad, clientX), Math.max(pad, window.innerWidth - w - pad))
    let y = Math.min(Math.max(pad, clientY), Math.max(pad, window.innerHeight - h - pad))

    menuEl.style.left = `${x}px`
    menuEl.style.top = `${y}px`

    const rect = menuEl.getBoundingClientRect()
    const dx = x - rect.left
    const dy = y - rect.top
    if (dx || dy) {
      x += dx
      y += dy
      menuEl.style.left = `${x}px`
      menuEl.style.top = `${y}px`
    }

    menuX = x
    menuY = y
  }

  /** Open the menu at a mouse event's position (a card's `contextmenu`). */
  export async function open (e) {
    e?.preventDefault?.()
    e?.stopPropagation?.()
    const clientX = e?.clientX ?? 0
    const clientY = e?.clientY ?? 0
    menuX = clientX
    menuY = clientY
    try { signedIn = !!Helper.isAuthorized() } catch { signedIn = true }
    menuOpen = true
    await tick()
    ensureBody(menuLayerEl)
    clampMenu(clientX, clientY)
    requestAnimationFrame(() => {
      ensureBody(menuLayerEl)
      clampMenu(clientX, clientY)
    })
  }

  export function close () {
    menuOpen = false
  }

  /** Esc closes the menu, as the release card's menu does (owner 2026-11-01: "the context meni doesnt close on ESC"). */
  function onWindowKey (/** @type {KeyboardEvent} */ e) {
    if (menuOpen && e.key === 'Escape') {
      e.stopPropagation()
      close()
    }
  }

  /** Episode to search / grab / watch for this card. */
  function targetEpisode () {
    if (grabTargetEp != null) return grabTargetEp
    const latest = Number(card?.latestAired)
    return Number.isFinite(latest) && latest >= 1 ? latest : null
  }

  /** @param {{ autoplayBest?: boolean }} [opts] */
  export function search (opts = {}) {
    close()
    if (!media?.id) return
    const ep = targetEpisode()
    if (ep == null) {
      openAnimeDetails(media)
      return
    }
    modal.open(modal.TORRENT_MENU, { media, episode: ep, autoplayBest: !!opts.autoplayBest })
  }

  export function streamBest () {
    search({ autoplayBest: true })
  }

  /**
   * A hand grab that took nothing for its episode (`grabShow`'s `picker`): the user picks, in
   * the search modal for that episode, rather than AutoGrab falling back to another group.
   * @param {{ episode: number, reason: string }} picker
   */
  function openGrabPicker (picker) {
    if (!media?.id) return
    toast.message(`${showName()} · Episode ${picker.episode}`, { description: reasonLabel(picker.reason) })
    modal.open(modal.TORRENT_MENU, { media, episode: picker.episode })
  }

  // Every toast here names the show: the menu is gone when it shows, and several shows can be asked for at once.
  const showName = () => anilistClient.title(media) || 'This show'

  async function runGrab (fn, okMsg) {
    close()
    if (!media?.id || grabbing) return
    grabbing = true
    try {
      const res = await fn()
      if (res?.picker) openGrabPicker(res.picker)
      else if (res?.ok) toast.success(showName(), { description: okMsg })
      else toast.message(showName(), { description: reasonLabel(res?.reason || 'no_match') })
    } catch (err) {
      // The error's own text is for the log, not the viewer (plain-words sweep 2026-11-11).
      console.error('grab failed', err)
      toast.error(showName(), { description: 'Could not download this episode. Try again, or choose a download yourself.', raw: err })
    } finally {
      grabbing = false
    }
  }

  /**
   * The app picks a download for the row's episode and starts it. Also the card's double-click, which can come with the menu
   * never opened: whether the viewer is signed in is read now. False when there is no episode to take (the caller may open the
   * downloads window instead).
   */
  export function downloadBest () {
    let signedInNow = true
    try { signedInNow = !!Helper.isAuthorized() } catch { signedInNow = true }
    const ep = showMenuRows({ behindEpisode: grabTargetEp, latestAired: card?.latestAired, behind: behindCount, signedIn: signedInNow }).downloadEpisode
    if (ep == null || !media?.id) return false
    // Signed out the show is on no list: the app's stored data of the show goes with the request (grab/client.js `grabShow`).
    return runGrab(() => grabShow({ anilistId: media.id, episode: ep, media }), `Episode ${ep} queued`)
  }

  function downloadMissing () {
    if (!airedCount || behindCount < 1) return
    const count = behindCount
    return runGrab(
      () => grabMissing({ anilistId: media.id, progress: card.progress, latestAired: card.latestAired }),
      `Downloading ${count || 1} missing episode${count === 1 ? '' : 's'}`
    )
  }

  function openDetails () {
    close()
    openAnimeDetails(media)
  }

  // "Download when available" (owner 2026-11-11): for a show that is not downloaded for by itself, one click and its episodes
  // are downloaded when a release exists; a second click stops it.
  $: askedShow = askedFrom($seasonalSettings.perShow, media?.id) != null
  $: coveredShow = coveredByList({ status: media?.mediaListEntry?.status || null, automatic: !!$seasonalSettings.autoGrab })
  // Not offered for a show the adult-content setting refuses: nothing would be done for it.
  $: refusedShow = ($appSettings.adult, adultRefused(media?.id, media))
  function toggleWhenAvailable () {
    close()
    if (!media?.id) return
    if (askedShow) {
      stopWhenAvailable(media.id)
      toast.message(showName(), { description: 'Shiru stopped looking for new episodes of this show.' })
    } else {
      // From the next episode not watched, else the next one to air.
      askWhenAvailable({ anilistId: media.id, episode: grabTargetEp ?? ((Number(card?.latestAired) || 0) + 1), title: anilistClient.title(media) || null })
      toast.message(showName(), { description: 'Shiru will download its episodes when they are there.' })
    }
  }

  /** The show's episodes with the day each aired or airs, and the weeks that had none (owner 2026-11-11). */
  function showAirDates () {
    close()
    openAirDates(media)
  }

  function toggleAutoGrabForShow (enabled) {
    close()
    if (!media?.id) return
    const cur = $seasonalSettings
    const perShow = { ...(cur.perShow || {}) }
    perShow[media.id] = { ...(perShow[media.id] || {}), enabled }
    updateSeasonalSettings({ perShow })
    toast.message(showName(), { description: enabled ? 'Automatic downloads on for this show' : 'Automatic downloads off for this show' })
  }

  function resetGroupPreference () {
    close()
    const was = groupPref?.group
    if (!clearGroup(media?.id)) return
    toast.success(showName(), { description: was ? `${was} is no longer preferred` : 'No group is preferred any more' })
  }

  function openFixTheSearch () {
    close()
    openOverridesPanel({ anilistId: media?.id })
  }
</script>

<svelte:window on:keydown={onWindowKey} />
{#if menuOpen}
  <div class='menu-layer' bind:this={menuLayerEl} use:portal>
    <button type='button' class='menu-backdrop' aria-label='Close menu' on:click={close} on:contextmenu|preventDefault={close}></button>
    <div bind:this={menuEl} class='card-menu' style='left: {menuX}px; top: {menuY}px;' role='menu'>
      <!-- A greyed row says why in the row itself, where a working row names its gesture (no hover-only text). -->
      <!-- The owner's order (R433, 14 Nov): Play the best one, Download the best one, Download missing episodes, Watch online (greyed);
           "Find downloads", not in his list, stays below them (R445, answered for him). -->
      <button type='button' class='card-menu-item' on:click={streamBest} disabled={grabbing || rows.play.off}>
        <Play size='1.4rem' class='menu-icon' />
        <span class='menu-item-text'>{rows.openEpisode != null ? `Play episode ${rows.openEpisode}` : 'Play the best one'}</span>
        {#if rows.play.why}<span class='menu-gesture'>{rows.play.why}</span>{:else if gestures.play}<span class='menu-gesture'>{gestures.play}</span>{/if}
      </button>
      <button type='button' class='card-menu-item' on:click={downloadBest} disabled={grabbing || rows.download.off}>
        <Download size='1.4rem' class='menu-icon' />
        <span class='menu-item-text'>{rows.downloadEpisode != null ? `Download episode ${rows.downloadEpisode}` : 'Download the best one'}</span>
        {#if rows.download.why}<span class='menu-gesture'>{rows.download.why}</span>{:else if gestures.download}<span class='menu-gesture'>{gestures.download}</span>{/if}
      </button>
      <button type='button' class='card-menu-item' on:click={downloadMissing} disabled={grabbing || rows.missing.off}>
        <Download size='1.4rem' class='menu-icon' />
        <span class='menu-item-text'>Download missing episodes</span>
        {#if rows.missing.why}<span class='menu-gesture'>{rows.missing.why}</span>{/if}
      </button>
      <!-- A placeholder, back beside Play where it was until 10 Nov (owner 2026-11-13: "this would be opening the unoficial
           streams from other websites but isint implemented yet hence it should be a button placeholder disabled now"). Never
           enabled and no setting; why it cannot be pressed is said in the row itself, not in a hover text. -->
      <button type='button' class='card-menu-item' disabled>
        <MonitorPlay size='1.4rem' class='menu-icon' />
        <span class='menu-item-text'>Watch online</span>
        <span class='menu-gesture'>{gestures.online ? `${gestures.online} · Not available yet` : 'Not available yet'}</span>
      </button>
      <button type='button' class='card-menu-item' on:click={() => search()} disabled={grabbing || rows.find.off}>
        <Search size='1.4rem' class='menu-icon' />
        <span class='menu-item-text'>{rows.openEpisode != null ? `Find downloads for episode ${rows.openEpisode}` : 'Find downloads'}</span>
        {#if rows.find.why}<span class='menu-gesture'>{rows.find.why}</span>{:else if gestures.search}<span class='menu-gesture'>{gestures.search}</span>{/if}
      </button>
      <div class='menu-sep'></div>
      <button type='button' class='card-menu-item' on:click={openDetails}>
        <span class='menu-item-text'>Open details</span>
      </button>
      {#if hasAirDates(media)}
        <button type='button' class='card-menu-item' on:click={showAirDates}>
          <span class='menu-item-text'>Air dates</span>
        </button>
      {/if}
      {#if KEEPS_DOWNLOAD_RECORDS && (askedShow || (!coveredShow && !refusedShow))}
        <button type='button' class='card-menu-item' on:click={toggleWhenAvailable}>
          <span class='menu-item-text'>{askedShow ? WHEN_AVAILABLE_WORDS.stopShow : WHEN_AVAILABLE_WORDS.ask}</span>
        </button>
      {/if}
      <!-- A show's own switch means something only while automatic downloads are on as a whole: with them off it changed
           nothing and still said "Automatic downloads on for this show" (half-built audit HB10). "Download when available"
           above is the offer that works then. -->
      {#if $seasonalSettings.autoGrab}
        <button type='button' class='card-menu-item' on:click={() => toggleAutoGrabForShow(!showEnabled)}>
          {showEnabled ? 'Stop automatic downloads for this show' : 'Download this show automatically'}
        </button>
      {/if}
      <!-- Sits next to Fix the search because it answers the same question ("why did it
           pick that?"), and naming the group in the label means the user does not have to
           open a panel to find out what they are about to clear. -->
      {#if hasLearnedGroup}
        <button type='button' class='card-menu-item' on:click={resetGroupPreference}>
          Stop preferring {groupPref.group}
        </button>
      {/if}
      <button type='button' class='card-menu-item' on:click={openFixTheSearch}>Fix the search…</button>
      {#if $$slots.extra}
        <div class='menu-sep'></div>
        <slot name='extra' {close} />
      {/if}
    </div>
  </div>
{/if}

<style>
  /* Portaled to body — keep layer out of any transformed/filtered ancestors. */
  .menu-layer {
    position: fixed;
    inset: 0;
    z-index: 100000;
    pointer-events: none;
  }
  .menu-backdrop {
    position: fixed;
    inset: 0;
    z-index: 0;
    background: transparent;
    border: none;
    padding: 0;
    pointer-events: auto;
  }
  .card-menu {
    position: fixed;
    z-index: 1;
    /* As wide as its longest row: no row of the menu takes a second line (owner 2026-11-13: texts do not wrap). At 28rem
       "Find downloads for episode 6" beside "Click, Enter" was broken over two lines. */
    min-width: 22rem;
    width: max-content;
    max-width: calc(100vw - 1.6rem);
    padding: 0.4rem 0;
    /* The app's dropdown panel, the same surface as its tooltips and modal menus. */
    background: var(--tip-bg);
    border: var(--tip-border);
    border-radius: var(--tip-radius);
    box-shadow: var(--tip-shadow);
    pointer-events: auto;
  }
  .card-menu :global(.card-menu-item) {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    width: 100%;
    border: none;
    background: transparent;
    color: inherit;
    text-align: left;
    padding: 0.55rem 1rem;
    font-size: 1.3rem;
    cursor: pointer;
    scale: 1 !important;
  }
  .card-menu :global(.card-menu-item:hover:not(:disabled)) {
    background: rgba(255, 255, 255, 0.08);
  }
  .card-menu :global(.card-menu-item:disabled) {
    opacity: 0.45;
    cursor: default;
  }
  .card-menu :global(.menu-icon) {
    flex-shrink: 0;
    opacity: 0.9;
  }
  .card-menu :global(.menu-item-text) {
    flex: 1;
    min-width: 0;
    white-space: nowrap;
  }
  /* The gesture that does the same thing as the entry. */
  .card-menu :global(.menu-gesture) {
    flex-shrink: 0;
    white-space: nowrap;
    margin-left: 1.5rem;
    font-size: 1.2rem;
    color: var(--dm-muted-text-color);
  }
  .menu-sep {
    height: 1px;
    margin: 0.35rem 0;
    background: var(--tip-divider);
  }
</style>
