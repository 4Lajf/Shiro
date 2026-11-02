<script>
  import { Play, Download, Trash2, Info, X, Wrench, RotateCcw } from 'lucide-svelte'
  import { openOverridesPanel } from '@/modules/seasonal/overridesPanel.js'
  import { seasonalSettings } from '@/modules/seasonal/settings.js'
  import { effectivePreferredGroup, clearGroup, groupAffinityVersion } from '@/modules/seasonal/grab/groupAffinity.js'
  import { describeAutoGrabGroup } from '@/modules/seasonal/grab/groupTip.js'
  import { hoverTip } from '@/modules/lib/hoverTip.js'
  import { toast } from 'svelte-sonner'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import Helper from '@/modules/providers/helper.js'
  import { formatMap, getEpisodeMetadataForMedia } from '@/modules/anime/anime.js'
  import { getHash } from '@/modules/anime/animehash.js'
  import { modal } from '@/modules/navigation.js'
  import { playAnime } from '@/modals/torrent/TorrentModal.svelte'
  import { settings } from '@/modules/settings.js'
  import { availableEpisodes, resolveBarTotal, UNKNOWN_EPISODE_TOTAL, episodeHasDownload } from '@/modules/library/index.js'
  import { stagingTorrents, loadedTorrent } from '@/modules/torrent.js'
  import { grabShow } from '@/modules/seasonal/grab/client.js'
  import { reasonLabel } from '@/modules/seasonal/grab/reasons.js'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import LibraryEpisodeCard from './LibraryEpisodeCard.svelte'

  /** @type {import('@/modules/library/types.js').LibraryCard | null} */
  export let card = null
  export let drawer = false
  export let onPlay = () => {}
  export let onDownload = () => {}
  export let onRemove = () => {}
  /** @type {(card: any, episode: number) => void | Promise<void>} */
  export let onRemoveEpisode = () => {}
  export let onClose = () => {}

  let epMeta = null
  let metaForId = null
  /** @type {Set<number>} */
  let grabbingEps = new Set()

  $: media = card?.media
  $: title = media ? anilistClient.title(media) : ''
  $: scoreFormat = Helper.getUser()?.mediaListOptions?.scoreFormat
  $: userScoreLabel = Helper.formatListScore(media?.mediaListEntry?.score, scoreFormat)
  $: synopsis = media?.description
    ? media.description.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()
    : ''
  $: available = card ? availableEpisodes(card) : new Set()
  $: hasDeletableFiles = !!(card?.files || []).some(f => f?.path)
    || !!(card?.torrentEpisodes || []).length
    || !!(card?.torrentHashes || []).length
  $: knownTotal = card?.total || 0
  // An unknown total is a dash, never a guess.
  $: totalLabel = knownTotal || '—'
  // Slot count: known total, else assume 12 (still show ? in the episodes field)
  $: slotCount = Math.min(
    100,
    resolveBarTotal({
      total: knownTotal,
      aired: card?.aired || 0,
      watched: card?.watched || 0,
      assume: UNKNOWN_EPISODE_TOTAL
    })
  )
  $: episodes = Array.from({ length: slotCount }, (_, i) => i + 1)
  // Which group the next automatic download will take, and why. Shown here rather than
  // only in the search modal because this panel is where a user reviews a whole season at
  // once — which is exactly when an inconsistent set of groups becomes visible.
  $: groupPref = ($groupAffinityVersion, effectivePreferredGroup(
    media?.id,
    $seasonalSettings.perShow?.[media?.id]?.preferredGroup
  ))
  // The unattended pin, not the browsing one — this tooltip claims what AutoGrab will take.
  // Said only when it names another group than the line it sits on (no tip repeats visible text).
  $: groupTip = ($groupAffinityVersion, describeAutoGrabGroup(
    media?.id,
    $seasonalSettings.perShow?.[media?.id]?.autoGrabGroup
  ))
  $: groupLineTip = groupTip && groupPref?.group && !groupTip.includes(groupPref.group) ? groupTip : ''

  function openFixTheSearch () {
    if (media?.id) openOverridesPanel({ anilistId: media.id })
  }

  function resetGroupPreference () {
    if (!clearGroup(media?.id)) return
    toast.success('Group preference reset', {
      description: 'The next download picks on quality alone.'
    })
  }
  $: airedCount = card?.aired || 0
  $: finished = media?.status === 'FINISHED'
  $: bannerImages = [
    media?.bannerImage,
    media?.trailer?.id ? `https://i.ytimg.com/vi/${media.trailer.id}/hqdefault.jpg` : null,
    media?.coverImage?.extraLarge
  ].filter(Boolean)
  $: downloadByEp = buildDownloadMap(
    media?.id,
    $stagingTorrents,
    $loadedTorrent,
    grabbingEps,
    episodes
  )

  // The id is captured: by the time the metadata arrives the selection may be gone (media undefined).
  $: if (media?.id && media.id !== metaForId) {
    const forId = media.id
    metaForId = forId
    epMeta = null
    grabbingEps = new Set()
    getEpisodeMetadataForMedia(media)
      .then(meta => { if (metaForId === forId) epMeta = meta || null })
      .catch(() => { if (metaForId === forId) epMeta = null })
  }

  function episodeTitle (ep) {
    const node = epMeta?.[ep]
    return node?.title?.en || node?.title?.ja || node?.title || ''
  }

  function isAired (ep) {
    if (airedCount > 0) return ep <= airedCount
    return finished
  }

  function isBlank (ep) {
    return !isAired(ep)
  }

  /**
   * @param {number|undefined} mediaId
   * @param {any[]} staging
   * @param {any} loaded
   * @param {Set<number>} grabbing
   * @param {number[]} epList
   */
  function buildDownloadMap (mediaId, staging, loaded, grabbing, epList) {
    /** @type {Map<number, { progress: number, statusText: string }>} */
    const map = new Map()
    if (!mediaId) return map

    const torrents = [...(staging || [])]
    if (loaded?.infoHash && (loaded.progress ?? 1) < 1) torrents.push(loaded)

    for (const ep of grabbing) {
      map.set(ep, { progress: 0, statusText: 'Grabbing…' })
    }

    if (!torrents.length) return map

    for (const ep of epList || []) {
      const resolved = getHash(mediaId, { episode: ep, client: true, batchGuess: true }, false, true)
      if (!resolved) continue
      const torrent = torrents.find(t => t.infoHash === resolved)
      if (!torrent) continue
      const progress = Number(torrent.progress) || 0
      if (progress >= 1 && !grabbing.has(ep)) continue
      map.set(ep, {
        progress,
        statusText: progress > 0 ? `Downloading ${(progress * 100).toFixed(0)}%` : 'Downloading…'
      })
    }
    return map
  }

  /** Single click / configured action: open torrent search for this episode */
  function openTorrentSearch (ep) {
    if (!media || isBlank(ep)) return
    playAnime(media, ep, true)
  }

  /** Play episode in player (on-disk) or open search to stream */
  function playEpisodeOnline (ep) {
    if (!media || isBlank(ep)) return
    playAnime(media, ep, !available.has(ep))
  }

  function latestAiredEpisode () {
    const aired = Number(card?.aired) || 0
    if (aired > 0) return aired
    return null
  }

  /** Double click: AutoGrab best match when missing */
  async function autoGrabEpisode (ep) {
    if (!media || isBlank(ep)) return
    if (available.has(ep) && !grabbingEps.has(ep)) {
      playAnime(media, ep, false)
      return
    }
    if (grabbingEps.has(ep)) return

    grabbingEps = new Set([...grabbingEps, ep])
    try {
      // Asked for by hand, so search the way the torrent modal does — every host, waited
      // on, extended mirrors if nothing turns up. The library is mostly finished shows,
      // where the fast unattended path is the wrong trade.
      const res = await grabShow({ anilistId: media.id, episode: ep, thorough: true })
      if (res?.picker) {
        // Nothing was taken (the group it waits for is absent, or no release would do): the
        // user picks, in the search modal for that episode, rather than AutoGrab picking another.
        toast.message(`Grab: ${reasonLabel(res.picker.reason)}`, { description: `Pick a release for episode ${res.picker.episode}` })
        playAnime(media, res.picker.episode, true)
      } else if (res?.ok) {
        toast.success(`Grabbing episode ${ep}`, {
          description: title,
          duration: 4000
        })
      } else {
        toast.message(`Grab: ${reasonLabel(res?.reason || 'no_match')}`)
      }
    } catch (err) {
      toast.error(err?.message || 'Grab failed')
    } finally {
      const next = new Set(grabbingEps)
      next.delete(ep)
      grabbingEps = next
    }
  }

  /**
   * @param {'torrentSearch'|'download'|'downloadLatest'|'playOnline'|'playLatest'|'animeInfo'} action
   * @param {number} ep
   */
  function runEpisodeAction (action, ep) {
    if (!media) return
    const latest = latestAiredEpisode()
    switch (action) {
      case 'torrentSearch':
        openTorrentSearch(ep)
        break
      case 'playOnline':
        playEpisodeOnline(ep)
        break
      case 'playLatest':
        if (latest == null) {
          toast.message('No aired episode to play yet')
          return
        }
        playEpisodeOnline(latest)
        break
      case 'download':
        autoGrabEpisode(ep)
        break
      case 'downloadLatest':
        if (latest == null) {
          toast.message('No aired episode to download yet')
          return
        }
        autoGrabEpisode(latest)
        break
      case 'animeInfo':
        viewDetails()
        break
      default:
        openTorrentSearch(ep)
    }
  }

  function onEpClick (ep) {
    runEpisodeAction($settings.libraryEpClick || 'torrentSearch', ep)
  }

  function onEpDblClick (ep) {
    runEpisodeAction($settings.libraryEpDblClick || 'downloadLatest', ep)
  }

  function onEpMiddleClick (ep) {
    runEpisodeAction($settings.libraryEpMiddleClick || 'playLatest', ep)
  }

  function onEpRightClick (ep) {
    runEpisodeAction($settings.libraryEpRightClick || 'animeInfo', ep)
  }

  const ACTION_HINT = {
    torrentSearch: 'torrent search',
    playOnline: 'play episode',
    playLatest: 'play latest',
    download: 'download episode',
    downloadLatest: 'download latest',
    animeInfo: 'anime info'
  }

  $: epHints = [
    { button: 'Click', action: ACTION_HINT[$settings.libraryEpClick] || 'torrent search' },
    { button: 'Double-click', action: ACTION_HINT[$settings.libraryEpDblClick] || 'download latest' },
    { button: 'Middle-click', action: ACTION_HINT[$settings.libraryEpMiddleClick] || 'play latest' },
    { button: 'Right-click', action: ACTION_HINT[$settings.libraryEpRightClick] || 'anime info' }
  ]

  function viewDetails () {
    if (media) modal.open(modal.ANIME_DETAILS, media)
  }

  function remove () {
    if (!hasDeletableFiles) return
    onRemove(card)
  }

  function removeEpisode (ep) {
    if (!episodeHasDownload(card, ep)) return
    onRemoveEpisode(card, ep)
  }
</script>

{#if !card}
  <div class='details empty d-flex align-items-center justify-content-center text-muted'>
    Select a show
  </div>
{:else}
  <div class='details' class:drawer>
    {#if drawer}
      <button type='button' class='btn btn-square bg-dark-very-light rounded-2 d-flex align-items-center justify-content-center close-btn' aria-label='Close' on:click={onClose}>
        <X size='1.8rem' />
      </button>
    {/if}

    <div class='banner position-relative flex-shrink-0'>
      <SmartImage
        class='banner-img w-full h-full'
        color={media?.coverImage?.color || 'var(--tertiary-color)'}
        images={[...bannerImages, './no_image_banner.jpg']}
      />
      <div class='banner-fade'></div>
    </div>

    <div class='body flex-1 min-h-0 d-flex flex-column'>
      <div class='static'>
        <div class='hero d-flex align-items-end'>
          <div class='poster flex-shrink-0'>
            <SmartImage
              class='cover-img cover-ratio d-inline-block rounded w-full h-full'
              color={media?.coverImage?.color || 'var(--tertiary-color)'}
              images={[media?.coverImage?.extraLarge, media?.coverImage?.medium, './no_image_cover.jpg']}
            />
          </div>
          <div class='hero-meta mw-0 flex-1'>
            <h3 class='title m-0 text-white font-weight-semi-bold font-size-20'>{title}</h3>
            <div class='stats text-muted'>
              <span>{formatMap[media?.format] || '—'}</span>
              {#if media?.status}
                <span>·</span>
                <span class='text-capitalize'>{media.status.replace(/_/g, ' ').toLowerCase()}</span>
              {/if}
              {#if userScoreLabel}
                <span>·</span>
                <span>{userScoreLabel}</span>
              {/if}
              <span>·</span>
              <span>{card.watched || 0} / {totalLabel}</span>
            </div>
          </div>
        </div>

        <!-- The torrent modal's controls: text actions as form controls, the rest as square icon buttons. -->
        <div class='actions d-flex align-items-center'>
          <button type='button' class='btn btn-primary d-flex align-items-center justify-content-center action-main' on:click={() => onPlay(card)}>
            <Play size='1.6rem' />
            <span>Continue</span>
          </button>
          <button type='button' class='form-control bg-dark-very-light control pointer d-flex align-items-center justify-content-center action-main' on:click={() => onDownload(card)}>
            <Download size='1.6rem' />
            <span>Download</span>
          </button>
          <button type='button' class='btn btn-square bg-dark-very-light rounded-2 d-flex align-items-center justify-content-center flex-shrink-0' title='Details' aria-label='Details' on:click={viewDetails}>
            <Info size='1.8rem' />
          </button>
          <button type='button' class='btn btn-square bg-dark-very-light rounded-2 d-flex align-items-center justify-content-center flex-shrink-0' title='Fix the search' aria-label='Fix the search' on:click={openFixTheSearch}>
            <Wrench size='1.8rem' />
          </button>
          <button type='button' class='btn btn-square bg-dark-very-light rounded-2 d-flex align-items-center justify-content-center flex-shrink-0 action-danger' disabled={!hasDeletableFiles} title='Delete downloaded files' aria-label='Delete downloaded files' on:click={remove}>
            <Trash2 size='1.8rem' />
          </button>
        </div>

        <!-- Stated plainly rather than hidden behind the tooltip: this is the reason
             every episode below came from the same group, and the user should not
             have to hunt for it to change their mind. -->
        {#if groupPref}
          <div class='group-pref d-flex align-items-center flex-wrap' use:hoverTip={groupLineTip}>
            <span class='text-muted'>Downloads from</span>
            <strong class='group-pref-name'>{groupPref.group}</strong>
            <span class='chip chip-neutral rounded'>{groupPref.source === 'override' ? 'Pinned' : 'Remembered'}</span>
            {#if groupPref.source === 'learned'}
              <button type='button' class='btn btn-sm bg-dark-very-light d-flex align-items-center group-pref-reset' on:click={resetGroupPreference} aria-label='Reset remembered release group'>
                <RotateCcw size='1.3rem' />
                <span>Reset</span>
              </button>
            {/if}
          </div>
        {/if}

        {#if media?.genres?.length}
          <div class='tags d-flex flex-wrap'>
            {#each media.genres as genre}
              <span class='chip chip-neutral rounded'>{genre}</span>
            {/each}
          </div>
        {/if}

        {#if synopsis}
          <p class='synopsis text-muted'>{synopsis}</p>
        {/if}
      </div>

      <div class='episodes flex-1 min-h-0 d-flex flex-column'>
        <div class='episodes-head flex-shrink-0'>
          <div class='d-flex align-items-baseline'>
            <h4 class='m-0 font-weight-semi-bold font-size-16 text-white'>Episodes</h4>
            <span class='ep-count text-muted'>{card.watched || 0} / {totalLabel} watched</span>
          </div>
          <div class='ep-hint text-muted'>
            {#each epHints as hint, i}
              {#if i}<span class='hint-sep'> · </span>{/if}<span class='text-nowrap'>{hint.button}: {hint.action}</span>{' '}
            {/each}
          </div>
        </div>
        <div class='ep-list d-flex flex-column flex-1 min-h-0 overflow-y-auto'>
          {#each episodes as ep}
            {@const dl = downloadByEp.get(ep)}
            <LibraryEpisodeCard
              episode={ep}
              title={episodeTitle(ep)}
              watched={ep <= (card.watched || 0)}
              onDisk={available.has(ep)}
              aired={isAired(ep)}
              blank={isBlank(ep)}
              downloading={!!dl}
              progress={dl?.progress || 0}
              statusText={dl?.statusText || ''}
              canDelete={episodeHasDownload(card, ep)}
              onSelect={() => onEpClick(ep)}
              onAutoGrab={() => onEpDblClick(ep)}
              onMiddleClick={() => onEpMiddleClick(ep)}
              onContextInfo={() => onEpRightClick(ep)}
              onDelete={() => removeEpisode(ep)}
            />
          {/each}
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  /* Framed like the list beside it (LibraryPage .list-pane). */
  .details {
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    background: var(--dark-color, #17191c);
    border: 0.1rem solid hsla(0, 0%, 100%, 0.08);
    border-radius: 0.4rem;
    overflow: hidden;
  }
  .details.empty {
    min-height: 28rem;
  }
  .details.drawer {
    border-radius: 0;
    border: 0;
    border-left: 0.1rem solid hsla(0, 0%, 100%, 0.08);
  }
  /* Below the window's menu bar (Menubar.svelte, --navbar-height 28px), which spans the top of the drawer and takes
     its clicks. */
  .close-btn {
    position: absolute;
    top: calc(28px + 0.8rem);
    right: 1rem;
    z-index: 5;
  }
  .banner {
    height: 12rem;
  }
  .banner :global(img),
  .banner :global(.banner-img) {
    object-fit: cover;
    display: block;
  }
  .banner-fade {
    position: absolute;
    inset: 0;
    background: linear-gradient(to bottom, hsla(var(--dark-color-hsl), 0.2) 0%, hsla(var(--dark-color-hsl), 0.7) 55%, var(--dark-color) 100%);
    pointer-events: none;
  }
  .body {
    padding: 0 1.5rem 1rem;
    margin-top: -6rem;
    position: relative;
    z-index: 1;
    overflow: hidden;
    min-height: 0;
  }
  .static {
    flex: 0 1 auto;
    max-height: 55%;
    overflow-y: auto;
    overscroll-behavior: contain;
    min-height: 0;
  }
  .hero {
    gap: 1.2rem;
    margin-bottom: 1.2rem;
  }
  .poster {
    width: 9rem;
    border-radius: 0.4rem;
    overflow: hidden;
    box-shadow: 0 0.8rem 2.4rem rgba(0, 0, 0, 0.5);
  }
  .poster :global(img) {
    aspect-ratio: 152 / 220;
    object-fit: cover;
    display: block;
  }
  .title {
    line-height: 1.2;
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .stats {
    display: flex;
    flex-wrap: wrap;
    gap: 0.45rem;
    font-size: 1.25rem;
    margin-top: 0.5rem;
  }
  .actions {
    gap: 0.5rem;
    margin-bottom: 1rem;
  }
  .action-main {
    flex: 1 1 0;
    min-width: 0;
    gap: 0.5rem;
    font-weight: 600;
    white-space: nowrap;
  }
  .action-main span {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .action-danger:not(:disabled):hover {
    color: #fca5a5;
  }
  .action-danger:disabled {
    opacity: 0.4;
  }
  .group-pref {
    gap: 0.6rem;
    margin-bottom: 1rem;
    font-size: 1.25rem;
  }
  .group-pref-name {
    color: #fff;
    font-weight: 600;
  }
  .group-pref-reset {
    gap: 0.35rem;
    font-size: 1.15rem;
  }
  .tags {
    gap: 0.4rem;
    margin-bottom: 1rem;
  }
  .synopsis {
    font-size: 1.25rem;
    line-height: 1.5;
    margin: 0 0 1rem;
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .episodes {
    flex: 1 1 45%;
    min-height: 16rem;
    border-top: 0.1rem solid hsla(0, 0%, 100%, 0.08);
    padding-top: 1rem;
  }
  .episodes-head {
    margin-bottom: 0.8rem;
  }
  .ep-count {
    margin-left: 0.8rem;
    font-size: 1.25rem;
    font-variant-numeric: tabular-nums;
  }
  .ep-hint {
    margin-top: 0.3rem;
    font-size: 1.1rem;
    line-height: 1.4;
    opacity: 0.8;
  }
  .hint-sep {
    margin: 0 0.1rem;
  }
  .ep-list {
    gap: 0.4rem;
    padding-bottom: 0.4rem;
    overscroll-behavior: contain;
  }
  /* The torrent modal's label chip (TorrentCard .chip). */
  .chip {
    padding: 0.35rem 0.65rem;
    font-size: 1.15rem;
    font-weight: 700;
    line-height: 1;
    white-space: nowrap;
    background: color-mix(in srgb, var(--chip, #ffffff) 20%, transparent);
    color: color-mix(in srgb, var(--chip, #ffffff) 55%, #ffffff);
  }
  .chip-neutral { --chip: #94a3b8; }
  @media (max-height: 820px), (max-width: 1200px) {
    .banner {
      height: 9rem;
    }
    .body {
      margin-top: -4.5rem;
    }
    .poster {
      width: 7.5rem;
    }
    .static {
      max-height: none;
      overflow: visible;
    }
    .synopsis {
      display: none;
    }
    .episodes {
      min-height: 18rem;
      flex-basis: 55%;
    }
  }
</style>
