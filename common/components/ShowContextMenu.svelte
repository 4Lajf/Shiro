<script>
  // The one right-click menu of a show, wherever a show is shown (owner 2026-11-02: "unify the context menus so they are
  // the same in the same places"): the seasonal poster's menu, item for item. A surface adds its own items only below,
  // in the `extra` slot. No mouse-button glyphs beside the items (owner 2026-11-03: usage hints removed).
  import { onDestroy, tick } from 'svelte'
  import { windowControls, windowFocusKeeper } from '@/modules/lib/windowFocus.js'
  import { Search, Download, Play, MonitorPlay } from 'lucide-svelte'
  import { toast } from 'svelte-sonner'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { modal, registerBackOverlay } from '@/modules/navigation.js'
  import { openAnimeDetails } from '@/modules/seasonal/hooks.js'
  import { grabShow, grabMissing, grabEntireAnime } from '@/modules/seasonal/grab/client.js'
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
  import { SUPPORTS } from '@/modules/support.js'
  import { remoteServerEnabled, remoteServerLabel, sendDownloadToRemote } from '@/modules/remoteServer/client.js'
  import { buildRemoteDownloadPayload } from '@/modules/remoteServer/protocol.js'
  import { notesVersion, liveNoteOf, parseAnimeNote, getKnownNoteLabels, openNoteEditor, saveAnimeNote } from '@/modules/animeNotes.js'

  /** How many notes used before the menu offers as one press each. */
  const QUICK_NOTES = 2
  /** The longest note a row shows whole: the menu is as wide as its longest row. */
  const NOTE_FITS = 28
  /** @param {string} text */
  const shortNote = (text) => (text.length > NOTE_FITS ? `${text.slice(0, NOTE_FITS - 1).trimEnd()}…` : text)

  /** @type {import('@/modules/seasonal/types.js').MissedCard & { targetEpisode?: number | null }} */
  export let card
  /** True while a download this menu started is being looked for (the card can show it too). */
  export let grabbing = false
  export let menuOpen = false
  /** The gestures the card answers to, by action ('search', 'download', 'play', 'online', 'details'), named beside those entries (owner 2026-11-10:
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
  // Compute menu-only derived state lazily while the menu is open so 200+ closed cards do zero work on store updates.
  $: rows = menuOpen ? showMenuRows({ behindEpisode: grabTargetEp, latestAired: card?.latestAired, behind: behindCount, signedIn }) : null
  $: showCfg = menuOpen ? ($seasonalSettings.perShow?.[media?.id] || null) : null
  $: showEnabled = showCfg?.enabled !== false
  $: hasShowOverride = !!(showCfg && (showCfg.preferredGroup || showCfg.autoGrabGroup || showCfg.allowUntrusted || showCfg.titleOverrides?.length || showCfg.episodeNumbering || showCfg.episodeOffset != null))
  $: groupPref = menuOpen ? ($groupAffinityVersion, effectivePreferredGroup(media?.id, showCfg?.preferredGroup)) : null
  $: hasLearnedGroup = !!(groupPref && groupPref.source === 'learned')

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
    try { signedIn = !!Helper.hasList() } catch { signedIn = true }
    // The notes used most, read when the menu opens: a closed menu reads nothing.
    try { quickNotes = getKnownNoteLabels([], { limit: QUICK_NOTES }) } catch { quickNotes = [] }
    menuByKeys = openedByKeys()
    if (SUPPORTS.isPhone) {
      try { navigator.vibrate?.(18) } catch {}
    }
    menuOpen = true
    await tick()
    ensureBody(menuLayerEl)
    if (!SUPPORTS.isPhone) {
      clampMenu(clientX, clientY)
      requestAnimationFrame(() => {
        ensureBody(menuLayerEl)
        clampMenu(clientX, clientY)
      })
    }
  }

  export function close () {
    menuOpen = false
  }

  // A keyboard or a TV remote: the menu opens on its first item, and closed (Esc, Back, or a pick that stays on the page) it gives
  // the focus back to what opened it; it fell to the page body, from where the remote had to find its way again (review of 3 Dec).
  // Opened with a mouse, the focus stays where it was.
  let menuByKeys = false
  const menuFocus = windowFocusKeeper({
    active: () => (document.activeElement === document.body ? null : document.activeElement),
    frame: () => menuEl,
    isOpen: () => menuOpen,
    controls: (frame) => (menuByKeys ? windowControls(frame) : []),
    later: (fn, ms) => tick().then(() => setTimeout(fn, ms))
  })
  $: menuFocus(menuOpen)

  /** A TV, or a keyboard's focus on what opened the menu (a mouse's or a finger's focus is not :focus-visible). */
  function openedByKeys () {
    try {
      return document.documentElement.classList.contains('tv') || matchMedia('(hover: none) and (pointer: none)').matches || !!document.activeElement?.matches(':focus-visible')
    } catch { return false }
  }

  /** Esc closes the menu, as the release card's menu does (owner 2026-11-01: "the context meni doesnt close on ESC"). */
  function onWindowKey (/** @type {KeyboardEvent} */ e) {
    if (menuOpen && e.key === 'Escape') {
      e.stopPropagation()
      close()
    }
  }
  let keyListening = false
  let unregBack = null
  $: if (typeof window !== 'undefined') {
    if (menuOpen && !keyListening) {
      keyListening = true
      window.addEventListener('keydown', onWindowKey)
      if (!unregBack) unregBack = registerBackOverlay(() => { close(); return true })
    } else if (!menuOpen && keyListening) {
      keyListening = false
      window.removeEventListener('keydown', onWindowKey)
      if (unregBack) { unregBack(); unregBack = null }
    }
  }
  onDestroy(() => {
    if (keyListening && typeof window !== 'undefined') {
      keyListening = false
      window.removeEventListener('keydown', onWindowKey)
    }
    if (unregBack) { unregBack(); unregBack = null }
  })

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
      else if (res?.ok && !res?._toasted) toast.success(showName(), { description: okMsg })
      else if (!res?.ok) toast.message(showName(), { description: reasonLabel(res?.reason || 'no_match') })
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
    try { signedInNow = !!Helper.hasList() } catch { signedInNow = true }
    const ep = showMenuRows({ behindEpisode: grabTargetEp, latestAired: card?.latestAired, behind: behindCount, signedIn: signedInNow }).downloadEpisode
    if (ep == null || !media?.id) return false
    if (SUPPORTS.isTV && remoteServerEnabled.value) {
      close()
      return sendDownloadToRemote(buildRemoteDownloadPayload({ media, episode: ep }))
    }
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

  function downloadEntireAnime () {
    if (!airedCount || !media?.id) return
    const total = airedCount
    return runGrab(
      async () => {
        const res = await grabEntireAnime({ anilistId: media.id, totalEpisodes: total, media })
        if (res?.ok && res?.group) {
          toast.success(showName(), {
            description: `Queued ${res.enqueued || total} episode${(res.enqueued || total) === 1 ? '' : 's'} from ${res.group} (single group)`
          })
          return { ...res, _toasted: true }
        }
        return res
      },
      `Downloading entire anime (${total} episodes, 1 group)`
    )
  }

  function openDetails () {
    close()
    openAnimeDetails(media)
  }

  // "Download when available" (owner 2026-11-11): for a show that is not downloaded for by itself, one click and its episodes
  // are downloaded when a release exists; a second click stops it.
  $: askedShow = menuOpen ? (askedFrom($seasonalSettings.perShow, media?.id) != null) : false
  $: coveredShow = menuOpen ? coveredByList({ status: media?.mediaListEntry?.status || null, automatic: !!$seasonalSettings.autoGrab }) : false
  // Not offered for a show the adult-content setting refuses: nothing would be done for it.
  $: refusedShow = menuOpen ? ($appSettings.adult, adultRefused(media?.id, media)) : false
  function toggleWhenAvailable () {
    close()
    if (!media?.id) return
    if (askedShow) {
      stopWhenAvailable(media.id)
      toast.message(showName(), { description: 'Shiru stopped auto-downloading episodes of this show.' })
    } else {
      // From the next episode not watched, else the next one to air.
      askWhenAvailable({ anilistId: media.id, episode: grabTargetEp ?? ((Number(card?.latestAired) || 0) + 1), title: anilistClient.title(media) || null })
      toast.message(showName(), { description: 'Shiru will automatically download episodes of this show as they become available.' })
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

  // The show's note (animeNotes.js): its first line beside "Edit note…"; with no note yet, the notes used most are one press each.
  /** @type {Array<{ label: string, key: string }>} */
  let quickNotes = []
  $: canNote = menuOpen && Number(media?.id) > 0 && !media?.unlinked && Helper.keepsList()
  $: noteNow = canNote ? ($notesVersion, parseAnimeNote(liveNoteOf(media)).label) : ''
  async function editNote () {
    close()
    await tick()
    openNoteEditor(media)
  }
  /** @param {string} label */
  async function quickNote (label) {
    close()
    if (!media?.id) return
    const res = await saveAnimeNote(media, label)
    if (res?.ok) toast.success(showName(), { description: res.addedToPlanning ? `Note: ${shortNote(label)}. Added to Planning.` : `Note: ${shortNote(label)}` })
  }
</script>

{#if menuOpen}
  <div class='menu-layer' class:phone-action-layer={SUPPORTS.isPhone} bind:this={menuLayerEl} use:portal>
    <button type='button' class='menu-backdrop' aria-label='Close menu' on:click={close} on:contextmenu|preventDefault={close}></button>
    <div bind:this={menuEl} class='card-menu' class:phone-action-sheet={SUPPORTS.isPhone} style={SUPPORTS.isPhone ? '' : `left: ${menuX}px; top: ${menuY}px;`} role='menu'>
      {#if SUPPORTS.isPhone}
        <div class='phone-sheet-handle-wrap' role='button' tabindex='-1' aria-label='Close menu' on:click={close}>
          <div class='phone-sheet-handle'></div>
        </div>
        <div class='phone-sheet-header'>
          {#if media?.coverImage?.medium || media?.coverImage?.large}
            <img src={media.coverImage.medium || media.coverImage.large} alt='' class='phone-sheet-poster' />
          {/if}
          <div class='phone-sheet-meta'>
            <div class='phone-sheet-title'>{showName()}</div>
            {#if rows?.openEpisode != null}
              <div class='phone-sheet-sub'>Episode {rows.openEpisode}{airedCount ? ` of ${airedCount}` : ''}</div>
            {:else if airedCount}
              <div class='phone-sheet-sub'>{airedCount} aired episode{airedCount === 1 ? '' : 's'}</div>
            {/if}
          </div>
        </div>
      {/if}
      <!-- A greyed row says why in the row itself, where a working row names its gesture (no hover-only text). -->
      <!-- The owner's order (R433, 14 Nov): Play the best one, Download the best one, Download missing episodes, Watch online (greyed);
           "Find downloads", not in his list, stays below them (R445, answered for him). -->
      <button type='button' class='card-menu-item' on:click={streamBest} disabled={grabbing || rows.play.off}>
        <Play size='1.8rem' class='menu-icon' />
        <span class='menu-item-text'>{rows.openEpisode != null ? `Play episode ${rows.openEpisode}` : 'Play the best one'}</span>
        {#if rows.play.why}<span class='menu-gesture'>{rows.play.why}</span>{:else if !SUPPORTS.isTV && !SUPPORTS.isPhone && gestures.play}<span class='menu-gesture'>{gestures.play}</span>{/if}
      </button>
      <!-- An Android TV streams and keeps nothing locally (owner rule R528); when a remote server is paired (item 2.51),
           it offers sending the download there. -->
      {#if !SUPPORTS.isTV || $remoteServerEnabled}
        <button type='button' class='card-menu-item' on:click={downloadBest} disabled={grabbing || rows.download.off}>
          <Download size='1.8rem' class='menu-icon' />
          <span class='menu-item-text'>{SUPPORTS.isTV ? (rows.downloadEpisode != null ? `Download episode ${rows.downloadEpisode} on ${$remoteServerLabel}` : `Download on ${$remoteServerLabel}`) : (rows.downloadEpisode != null ? `Download episode ${rows.downloadEpisode}` : 'Download the best one')}</span>
          {#if rows.download.why}<span class='menu-gesture'>{rows.download.why}</span>{:else if !SUPPORTS.isTV && !SUPPORTS.isPhone && gestures.download}<span class='menu-gesture'>{gestures.download}</span>{/if}
        </button>
        {#if !SUPPORTS.isTV}
          <button type='button' class='card-menu-item' on:click={downloadMissing} disabled={grabbing || rows.missing.off}>
            <Download size='1.8rem' class='menu-icon' />
            <span class='menu-item-text'>Download missing episodes</span>
            {#if rows.missing.why}<span class='menu-gesture'>{rows.missing.why}</span>{/if}
          </button>
          {#if airedCount > 1}
            <button type='button' class='card-menu-item' on:click={downloadEntireAnime} disabled={grabbing || !airedCount}>
              <Download size='1.8rem' class='menu-icon' />
              <span class='menu-item-text'>Download entire anime</span>
              <span class='menu-gesture'>1 group</span>
            </button>
          {/if}
        {/if}
      {/if}
      <!-- A placeholder, back beside Play where it was until 10 Nov (owner 2026-11-13: "this would be opening the unoficial
           streams from other websites but isint implemented yet hence it should be a button placeholder disabled now"). Never
           enabled and no setting; why it cannot be pressed is said in the row itself, not in a hover text. -->
      <button type='button' class='card-menu-item phone-hide-placeholder' disabled>
        <MonitorPlay size='1.8rem' class='menu-icon' />
        <span class='menu-item-text'>Watch online</span>
        <span class='menu-gesture'>{!SUPPORTS.isTV && !SUPPORTS.isPhone && gestures.online ? `${gestures.online} · Not available yet` : 'Not available yet'}</span>
      </button>
      <button type='button' class='card-menu-item' on:click={() => search()} disabled={grabbing || rows.find.off}>
        <Search size='1.8rem' class='menu-icon' />
        <span class='menu-item-text'>{rows.openEpisode != null ? `Find downloads for episode ${rows.openEpisode}` : 'Find downloads'}</span>
        {#if rows.find.why}<span class='menu-gesture'>{rows.find.why}</span>{:else if !SUPPORTS.isTV && !SUPPORTS.isPhone && gestures.search}<span class='menu-gesture'>{gestures.search}</span>{/if}
      </button>
      <div class='menu-sep'></div>
      <button type='button' class='card-menu-item' on:click={openDetails}>
        <span class='menu-item-text'>Open details</span>
        {#if !SUPPORTS.isTV && !SUPPORTS.isPhone && gestures.details}<span class='menu-gesture'>{gestures.details}</span>{/if}
      </button>
      {#if hasAirDates(media)}
        <button type='button' class='card-menu-item' on:click={showAirDates}>
          <span class='menu-item-text'>Air dates</span>
        </button>
      {/if}
      {#if canNote}
        <button type='button' class='card-menu-item' on:click={editNote}>
          <span class='menu-item-text'>{noteNow ? 'Edit note…' : 'Add note…'}</span>
          {#if noteNow}<span class='menu-gesture'>{shortNote(noteNow)}</span>{/if}
        </button>
        {#if !noteNow}
          {#each quickNotes as item (item.key)}
            <button type='button' class='card-menu-item' on:click={() => quickNote(item.label)}>
              <span class='menu-item-text'>Note: {shortNote(item.label)}</span>
            </button>
          {/each}
        {/if}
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
      {#if hasShowOverride}
        <button type='button' class='card-menu-item' on:click={openFixTheSearch}>Fix the search…</button>
      {/if}
      {#if $$slots.extra}
        <div class='menu-sep'></div>
        <slot name='extra' {close} />
      {/if}
    </div>
  </div>
{/if}

<style>
  .phone-action-layer .menu-backdrop {
    background: rgba(0, 0, 0, 0.62) !important;
  }
  .card-menu.phone-action-sheet {
    position: fixed !important;
    left: 0 !important;
    right: 0 !important;
    bottom: 0 !important;
    top: auto !important;
    width: 100% !important;
    max-width: 100% !important;
    max-height: min(78dvh, calc(100dvh - 48px)) !important;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    background: var(--phone-sheet, hsl(220, 10%, 13%)) !important;
    border: 0 !important;
    border-top: 1px solid hsla(0, 0%, 100%, 0.09) !important;
    border-radius: 20px 20px 0 0 !important;
    padding: 0 12px max(16px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px)) !important;
    box-shadow: 0 -12px 36px rgba(0, 0, 0, 0.55) !important;
  }
  .phone-sheet-handle-wrap {
    padding: 10px 0 8px;
    display: flex;
    justify-content: center;
  }
  .phone-sheet-handle {
    width: 38px;
    height: 4px;
    border-radius: 999px;
    background: hsla(0, 0%, 100%, 0.24);
  }
  .phone-sheet-header {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 4px 8px 12px;
    margin-bottom: 6px;
    border-bottom: 1px solid var(--phone-hairline, hsla(0, 0%, 100%, 0.07));
  }
  .phone-sheet-poster {
    width: 38px;
    height: 54px;
    border-radius: 8px;
    object-fit: cover;
    flex-shrink: 0;
  }
  .phone-sheet-meta {
    min-width: 0;
    flex: 1 1 auto;
  }
  .phone-sheet-title {
    font-size: 15px;
    line-height: 20px;
    font-weight: 700;
    color: hsla(0, 0%, 100%, 0.94);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .phone-sheet-sub {
    font-size: 12.5px;
    line-height: 16px;
    color: hsla(0, 0%, 100%, 0.6);
    margin-top: 2px;
  }
  .phone-action-sheet :global(.card-menu-item) {
    min-height: 48px !important;
    padding: 10px 12px !important;
    border-radius: 12px !important;
    font-size: 15px !important;
    font-weight: 600;
    gap: 12px !important;
  }
  .phone-action-sheet :global(.card-menu-item.phone-hide-placeholder) {
    display: none !important;
  }
  .phone-action-sheet :global(.menu-sep) {
    margin: 6px 4px !important;
    background: var(--phone-hairline, hsla(0, 0%, 100%, 0.07)) !important;
  }
</style>
