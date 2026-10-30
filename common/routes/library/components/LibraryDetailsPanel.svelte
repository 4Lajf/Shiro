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
  $: totalLabel = knownTotal || '?'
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
  $: groupTip = ($groupAffinityVersion, describeAutoGrabGroup(
    media?.id,
    $seasonalSettings.perShow?.[media?.id]?.autoGrabGroup
  ))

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

  $: if (media?.id && media.id !== metaForId) {
    metaForId = media.id
    epMeta = null
    grabbingEps = new Set()
    getEpisodeMetadataForMedia(media)
      .then(meta => { if (metaForId === media.id) epMeta = meta || null })
      .catch(() => { if (metaForId === media.id) epMeta = null })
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

  $: epHint = [
    `Click: ${ACTION_HINT[$settings.libraryEpClick] || 'torrent search'}`,
    `Double-click: ${ACTION_HINT[$settings.libraryEpDblClick] || 'download latest'}`,
    `Middle-click: ${ACTION_HINT[$settings.libraryEpMiddleClick] || 'play latest'}`,
    `Right-click: ${ACTION_HINT[$settings.libraryEpRightClick] || 'anime info'}`
  ].join(' · ')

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
      <button type='button' class='close-btn' aria-label='Close' on:click={onClose}>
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
        <div class='hero d-flex flex-column align-items-center text-center'>
          <div class='poster flex-shrink-0'>
            <SmartImage
              class='cover-img cover-ratio d-inline-block rounded w-full h-full'
              color={media?.coverImage?.color || 'var(--tertiary-color)'}
              images={[media?.coverImage?.extraLarge, media?.coverImage?.medium, './no_image_cover.jpg']}
            />
          </div>
          <div class='hero-meta mw-0 w-full'>
            <h2 class='title text-white font-weight-very-bold m-0'>{title}</h2>
            <div class='stats text-muted justify-content-center'>
              <span>{formatMap[media?.format] || 'N/A'}</span>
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
            <div class='actions'>
              <button type='button' class='action-btn action-primary' on:click={() => onPlay(card)}>
                <Play size='1.45rem' />
                <span>Continue</span>
              </button>
              <button type='button' class='action-btn' on:click={() => onDownload(card)}>
                <Download size='1.45rem' />
                <span>Download</span>
              </button>
              <button type='button' class='action-btn' aria-label='View details' on:click={viewDetails}>
                <Info size='1.45rem' />
                <span>Info</span>
              </button>
              <button type='button' class='action-btn' aria-label='Fix the search for this show' on:click={openFixTheSearch}>
                <Wrench size='1.45rem' />
                <span>Fix search</span>
              </button>
              <button type='button' class='action-btn action-danger' disabled={!hasDeletableFiles} title='Delete all downloaded files for this show (does not remove it from your list)' aria-label='Delete all downloaded files' on:click={remove}>
                <Trash2 size='1.45rem' />
                <span>Delete files</span>
              </button>
            </div>
            <!-- Stated plainly rather than hidden behind the tooltip: this is the reason
                 every episode below came from the same group, and the user should not
                 have to hunt for it to change their mind. -->
            {#if groupPref}
              <div class='group-pref' use:hoverTip={groupTip}>
                <span class='group-pref-label'>Downloads from</span>
                <strong class='group-pref-name'>{groupPref.group}</strong>
                <span class='group-pref-src'>{groupPref.source === 'override' ? 'pinned' : 'remembered'}</span>
                {#if groupPref.source === 'learned'}
                  <button type='button' class='group-pref-reset' on:click={resetGroupPreference} aria-label='Reset remembered release group'>
                    <RotateCcw size='1.2rem' />
                    <span>Reset</span>
                  </button>
                {/if}
              </div>
            {/if}
          </div>
        </div>

        {#if media?.genres?.length}
          <div class='tags d-flex flex-wrap justify-content-center'>
            {#each media.genres as genre}
              <span class='tag'>{genre}</span>
            {/each}
          </div>
        {/if}

        {#if synopsis}
          <div class='synopsis'>
            <h3 class='section-label'>Synopsis</h3>
            <p class='text-muted'>{synopsis}</p>
          </div>
        {/if}
      </div>

      <div class='episodes flex-1 min-h-0 d-flex flex-column'>
        <div class='episodes-head flex-shrink-0'>
          <h3 class='section-label'>Episodes <span class='ep-count'>{card.watched || 0} / {totalLabel}</span></h3>
          <p class='ep-hint text-muted'>{epHint}</p>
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
  .details {
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    background: var(--dark-color, #17191c);
    border: 0.1rem solid rgba(255, 255, 255, 0.08);
    border-radius: 0.6rem;
    overflow: hidden;
  }
  .details.empty {
    min-height: 28rem;
    border-style: dashed;
  }
  .details.drawer {
    border-radius: 0;
    border: 0;
    border-left: 0.1rem solid rgba(255, 255, 255, 0.12);
  }
  .close-btn {
    position: absolute;
    top: 1rem;
    right: 1rem;
    z-index: 5;
    width: 3.2rem;
    height: 3.2rem;
    border: 0;
    border-radius: 0.5rem;
    background: rgba(0, 0, 0, 0.45);
    color: #fff;
    display: grid;
    place-items: center;
    scale: 1 !important;
  }
  .banner {
    height: 14rem;
    flex-shrink: 0;
  }
  .banner :global(img),
  .banner :global(.banner-img) {
    object-fit: cover;
    display: block;
  }
  .banner-fade {
    position: absolute;
    inset: 0;
    background: linear-gradient(to bottom, transparent 15%, rgba(23, 25, 28, 0.55) 55%, var(--dark-color, #17191c) 100%);
    pointer-events: none;
  }
  .body {
    padding: 0 1.4rem 1rem;
    margin-top: -7.5rem;
    position: relative;
    z-index: 1;
    overflow: hidden;
    min-height: 0;
  }
  .static {
    flex: 0 1 auto;
    max-height: 52%;
    overflow-y: auto;
    overscroll-behavior: contain;
    min-height: 0;
  }
  .episodes {
    flex: 1 1 48%;
    min-height: 16rem;
  }
  .ep-list {
    padding-bottom: 0.8rem;
    overscroll-behavior: contain;
  }
  .hero {
    gap: 0.9rem;
    margin-bottom: 1rem;
  }
  .poster {
    width: 12rem;
    max-width: 42%;
    box-shadow: 0 1.2rem 3.2rem rgba(0, 0, 0, 0.55);
    border-radius: 0.5rem;
    overflow: hidden;
  }
  .poster :global(img) {
    aspect-ratio: 152 / 220;
    object-fit: cover;
    display: block;
  }
  .title {
    font-size: 2rem;
    line-height: 1.2;
    margin: 0.15rem 0 0.5rem;
  }
  .stats {
    display: flex;
    flex-wrap: wrap;
    gap: 0.45rem;
    font-size: 1.2rem;
    margin-bottom: 0.9rem;
    justify-content: center;
  }
  /* auto-fit rather than a fixed count: the same row renders in the wide pane and in the
     narrow drawer, and five fixed columns squeeze the labels to ellipses in the drawer. */
  .actions {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(8.5rem, 1fr));
    gap: 0.5rem;
    width: 100%;
  }
  .group-pref {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-top: 0.75rem;
    font-size: 1.2rem;
    color: rgba(255, 255, 255, 0.55);
  }
  .group-pref-name {
    color: rgba(255, 255, 255, 0.9);
  }
  .group-pref-src {
    padding: 0.1rem 0.45rem;
    border-radius: 0.35rem;
    background: rgba(255, 255, 255, 0.08);
    font-size: 1.05rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .group-pref-reset {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    padding: 0.15rem 0.5rem;
    border: 0.1rem solid rgba(255, 255, 255, 0.12);
    border-radius: 0.35rem;
    background: transparent;
    color: inherit;
    font-size: 1.15rem;
    cursor: pointer;
  }
  .group-pref-reset:hover {
    background: rgba(255, 255, 255, 0.08);
    color: rgba(255, 255, 255, 0.9);
  }
  .action-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.4rem;
    min-width: 0;
    height: 3.5rem;
    border: 0.1rem solid rgba(255, 255, 255, 0.12);
    border-radius: 0.55rem;
    background: rgba(255, 255, 255, 0.05);
    color: rgba(232, 232, 234, 0.88);
    padding: 0 0.45rem;
    font-size: 1.2rem;
    font-weight: 600;
    line-height: 1.15;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    box-shadow: none !important;
  }
  .action-btn span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .action-btn:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.09);
    border-color: rgba(255, 255, 255, 0.18);
    color: #fff;
    scale: 1 !important;
    transform: none !important;
  }
  .action-btn:disabled {
    opacity: 0.35;
    cursor: default;
  }
  .action-primary {
    background: rgba(94, 144, 220, 0.16);
    border-color: rgba(94, 144, 220, 0.35);
    color: #c8daf5;
  }
  .action-primary:hover:not(:disabled) {
    background: rgba(94, 144, 220, 0.24);
    border-color: rgba(94, 144, 220, 0.48);
    color: #e8f0fc;
  }
  .action-danger:hover:not(:disabled) {
    background: rgba(200, 80, 80, 0.14);
    border-color: rgba(200, 80, 80, 0.35);
    color: #f0b4b4;
  }
  .tags {
    gap: 0.45rem;
    margin-bottom: 0.9rem;
  }
  .tag {
    font-size: 1.15rem;
    padding: 0.3rem 0.8rem;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.08);
    color: #ccc;
  }
  .section-label {
    font-size: 1.2rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: #888;
    margin: 0 0 0.7rem;
    font-weight: 700;
    display: flex;
    align-items: baseline;
    gap: 0.75rem;
  }
  .ep-count {
    font-size: 1.15rem;
    font-weight: 600;
    color: rgba(255, 255, 255, 0.55);
    text-transform: none;
    letter-spacing: 0;
  }
  .episodes-head {
    margin-bottom: 0.45rem;
  }
  .episodes-head .section-label {
    margin-bottom: 0.2rem;
  }
  .ep-hint {
    margin: 0;
    font-size: 1.1rem;
    line-height: 1.3;
    color: rgba(255, 255, 255, 0.42);
  }
  .synopsis p {
    font-size: 1.25rem;
    line-height: 1.5;
    margin: 0 0 1rem;
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .ep-list {
    gap: 0.7rem;
  }
  @media (max-height: 820px), (max-width: 1200px) {
    .banner {
      height: 10rem;
    }
    .body {
      margin-top: -5.5rem;
    }
    .poster {
      width: 9.5rem;
      max-width: 36%;
    }
    .title {
      font-size: 1.75rem;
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
    .tags {
      margin-bottom: 0.6rem;
    }
  }
  @media (max-width: 700px) {
    .action-btn span {
      display: none;
    }
    .action-btn {
      padding: 0;
    }
  }
</style>
