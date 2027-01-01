<!-- After the last episode: the show is rated, marked completed, and its sequel offered. -->
<script>
  import { mediaCache } from '@/modules/cache.js'
  import { page, modal } from '@/modules/navigation.js'
  import { playAnime } from '@/modals/torrent/TorrentModal.svelte'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { malClient } from '@/modules/providers/myanimelist/myanimelist.js'
  import { localMediaListEntry } from '@/modules/localList/index.js'
  import { lastEpisodePlaying } from '@/modules/anime/joinedFile.js'
  import { seriesRatingChange } from '@/modules/player/seriesRating.js'
  import { scrimFade, modalPop } from '@/modules/motion.js'
  import { tryPlayRemoteEpisode } from '@/modules/remoteServer/client.js'
  import { humanDay } from '@/modules/humanDate.js'
  import { toast } from 'svelte-sonner'
  import { countedEpisode } from '../drawerNumbers.js'
  import Helper from '@/modules/providers/helper.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { X, Star, ArrowRight } from 'lucide-svelte'
  import { cutText } from '@/modules/lib/cutText.js'

  export let media
  /** The file that plays: another one means that the viewer went on. */
  export let current
  export let miniplayer = false
  export let seriesRateOpen = false
  /** @type {() => void} */
  export let onClose = () => {}

  const SERIES_SCORE_LABELS = {
    0: 'Not rated',
    1: '1 / 10 (Appalling)',
    2: '2 / 10 (Horrible)',
    3: '3 / 10 (Very Bad)',
    4: '4 / 10 (Bad)',
    5: '5 / 10 (Average)',
    6: '6 / 10 (Fine)',
    7: '7 / 10 (Good)',
    8: '8 / 10 (Very Good)',
    9: '9 / 10 (Great)',
    10: '10 / 10 (Masterpiece)'
  }

  let seriesRateStars = 0
  let seriesRateTouched = false
  let seriesRateHover = 0
  let seriesRateSaving = false
  let nextSequelMedia = null
  let sequelStarting = false

  // End-of-Series Full Rating Screen (AniList / MAL / Local List)
  /** The day the list keeps for the show, today when it has none. @param {any} date `{ year, month, day }` */
  function completedOn (date) {
    if (date?.year && !(date.month && date.day)) return String(date.year)
    return humanDay(date?.year ? new Date(date.year, date.month - 1, date.day) : new Date(), { weekday: false, relative: false })
  }

  let seriesRateLiveEntry = null
  let seriesRateFetchSeq = 0

  /** The viewer's entry as the list site has it, null when the show is not on the list. Throws when the site did not say. */
  async function fetchLiveListEntryForRating (targetMedia) {
    if (!targetMedia?.id) return null
    if (Helper.isAniAuth()) {
      const res = await anilistClient.listEntry({ id: targetMedia.id })
      if (res?.data?.MediaList === undefined) throw new Error('AniList gave no answer about this list entry')
      return res.data.MediaList
    }
    if (Helper.isMalAuth() && Number(targetMedia.idMal) > 0) {
      return await malClient.getAnimeListStatus(targetMedia.idMal)
    }
    return localMediaListEntry(targetMedia.id)
  }

  /** Shows it for the show that plays, with the rating it has. */
  export function start () {
    const targetMedia = media?.media
    if (!targetMedia?.id) return
    const cached = $mediaCache[targetMedia.id] || targetMedia
    const initialEntry = cached?.mediaListEntry || (!Helper.isAuthorized() ? localMediaListEntry(targetMedia.id) : null)
    seriesRateLiveEntry = initialEntry
    const existingScore = Number(initialEntry?.score) || 0
    seriesRateStars = existingScore > 10 ? Math.round(existingScore / 10) : Math.max(0, Math.min(10, Math.round(existingScore)))
    seriesRateTouched = false
    seriesRateHover = 0
    seriesRateSaving = false
    nextSequelMedia = null
    seriesRateOpen = true
    resolveNextSequel(cached)
    if (Helper.isAuthorized() && (!initialEntry || (Helper.isAniAuth() && initialEntry.scoreRaw == null))) {
      const seq = ++seriesRateFetchSeq
      fetchLiveListEntryForRating(targetMedia).then((live) => {
        if (seq !== seriesRateFetchSeq || !seriesRateOpen || media?.media?.id !== targetMedia.id || !live) return
        seriesRateLiveEntry = live
        if (!seriesRateTouched) {
          const liveScore = Number(live.score) || 0
          seriesRateStars = liveScore > 10 ? Math.round(liveScore / 10) : Math.max(0, Math.min(10, Math.round(liveScore)))
        }
      }).catch(() => {})
    }
  }

  function findSequelNode (mediaObj) {
    const edges = mediaObj?.relations?.edges
    if (!Array.isArray(edges)) return null
    const hit = edges.find((e) => e?.relationType === 'SEQUEL' && e?.node?.type === 'ANIME')
    return hit?.node || null
  }

  async function resolveNextSequel (mediaObj) {
    if (!mediaObj?.id) return
    const immediate = findSequelNode(mediaObj)
    if (immediate) {
      nextSequelMedia = immediate
      return
    }
    try {
      const res = await anilistClient.searchIDSingle({ id: mediaObj.id })
      const full = res?.data?.Media
      if (full && media?.media?.id === mediaObj.id) {
        nextSequelMedia = findSequelNode(full)
      }
    } catch {}
  }

  async function startNextSequel () {
    const seq = nextSequelMedia
    if (!seq?.id || sequelStarting || seriesRateSaving) return
    sequelStarting = true
    // Saving and looking it up can take seconds: what the viewer opens, or where they go, meanwhile stays.
    const before = { file: current, show: media?.media?.id, episode: media?.episode, windows: modal.length }
    let isLeft = false
    let fullSeq = null
    try {
      if (seriesRateStars > 0 && Helper.keepsList()) {
        ratingClosed = false
        await saveSeriesRating()
        isLeft = ratingClosed
      } else {
        close()
      }
      fullSeq = $mediaCache?.[seq.id] || (await anilistClient.searchIDSingle({ id: seq.id }).catch(() => null))?.data?.Media || seq
    } finally {
      sequelStarting = false
    }
    if (isLeft || current !== before.file || media?.media?.id !== before.show || media?.episode !== before.episode || $page !== page.PLAYER || modal.length > before.windows) return
    if (fullSeq?.status === 'NOT_YET_RELEASED') {
      modal.open(modal.ANIME_DETAILS, fullSeq)
      return
    }
    if (!tryPlayRemoteEpisode(fullSeq, 1)) {
      playAnime(fullSeq, 1)
    }
  }

  let ratingClosed = false // by the viewer, not by saving
  export function close () {
    if (!seriesRateOpen) return
    ratingClosed = true
    seriesRateOpen = false
    onClose()
  }

  async function saveSeriesRating () {
    const targetMedia = media?.media
    if (!targetMedia?.id || seriesRateSaving) return
    seriesRateSaving = true
    try {
      const finalEp = Number(targetMedia.episodes) || countedEpisode(lastEpisodePlaying(media), media?.zeroEpisode) || 1
      const score10 = Math.max(0, Math.min(10, Math.round(Number(seriesRateStars) || 0)))
      const held = $mediaCache?.[targetMedia.id]?.mediaListEntry || seriesRateLiveEntry || targetMedia?.mediaListEntry || (!Helper.isAuthorized() ? localMediaListEntry(targetMedia.id) : null)
      // The account is asked: what the app holds can be older. Without an answer nothing is written, unless the change waits to be sent.
      const basis = await Helper.changeBasis({ ...targetMedia, mediaListEntry: held }, 'COMPLETED', { ask: true })
      if (!basis.known && !Helper.queuesOffline()) {
        toast.error('Could not save rating to list', { description: 'Please check your connection or list login and try again.' })
        return
      }
      const variables = seriesRatingChange({
        media: targetMedia,
        finalEpisode: finalEp,
        basis,
        score: seriesRateTouched ? (Helper.isAniAuth() ? score10 * 10 : score10) : null
      })
      const res = await Helper.entry(targetMedia, variables)
      const savedOk = Boolean(res?.data?.SaveMediaListEntry && !res?.errors?.length && !res?.error && res?.refusedBySite !== true)
      if (savedOk) {
        Helper.syncLinkedProfiles(targetMedia, variables, { syncScore: seriesRateTouched, score10 }).catch(() => {})
        const keptScore = Number(basis.entry?.score) || 0
        const shownScore = seriesRateTouched ? score10 : Math.min(10, Math.round(keptScore > 10 ? keptScore / 10 : keptScore))
        const scoreLabel = shownScore > 0 ? ` (${shownScore}/10)` : ''
        toast.success(`Marked Completed${scoreLabel}`, {
          description: `${anilistClient.title(targetMedia)} · Completed on ${completedOn(basis.entry?.completedAt)}`,
          duration: 6_000
        })
        seriesRateOpen = false
        onClose()
      } else {
        toast.error('Could not save rating to list', {
          description: 'Please check your connection or list login and try again.'
        })
      }
    } catch (e) {
      toast.error('Could not save rating to list', { description: e?.message || 'Unexpected error' })
    } finally {
      seriesRateSaving = false
    }
  }
</script>

{#if seriesRateOpen && !miniplayer && media?.media}
  <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-noninteractive-element-interactions -->
  <div class='quick-actions-backdrop position-absolute z-50 d-flex align-items-center justify-content-center' in:scrimFade|global={{ duration: 180 }} out:scrimFade|global={{ duration: 140 }} role='dialog' aria-modal='true' aria-label='Rate Completed Series' on:click|self={close}>
    <div class='series-rate-card d-flex flex-column text-left' in:modalPop|global={{ duration: 210, sheetOnPhone: true }} out:modalPop|global={{ duration: 160, sheetOnPhone: true, out: true }}>
      <div class='d-flex align-items-start justify-content-between w-full mb-15' style='gap: 1.2rem;'>
        <div class='d-flex align-items-center mw-0 flex-1' style='gap: 1.2rem;'>
          {#if media.media.coverImage?.large || media.media.coverImage?.medium}
            <img
              src={media.media.coverImage.large || media.media.coverImage.medium}
              alt={anilistClient.title(media.media)}
              class='series-rate-poster flex-shrink-0'
            />
          {/if}
          <div class='mw-0 flex-1'>
            <span class='pl-chip pl-chip-success font-size-12 px-10 py-5 mb-5 d-inline-flex'>Series Completed</span>
            <h4 class='font-weight-bold text-white mb-0 text-truncate mw-full' use:cutText>{anilistClient.title(media.media)}</h4>
          </div>
        </div>
        <button type='button' class='ui-btn ui-btn-ghost ui-btn-icon flex-shrink-0' aria-label='Close rating screen' on:click={close}>
          <X size='1.7rem' strokeWidth='2.3' />
        </button>
      </div>
      <div class='series-stars-row d-flex align-items-center justify-content-start flex-wrap mb-10' role='radiogroup' aria-label='Score from 1 to 10 stars'>
        {#each [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as starVal (starVal)}
          {@const filled = (seriesRateHover || seriesRateStars) >= starVal}
          <button data-focus-tier='pill'
            type='button'
            class='series-star-btn'
            class:star-filled={filled}
            role='radio'
            aria-checked={seriesRateStars === starVal}
            aria-label={`${starVal} of 10 stars`}
            data-dpad-entry={starVal === (seriesRateStars || 8) && SUPPORTS.isTV ? '' : undefined}
            on:mouseenter={() => { seriesRateHover = starVal }}
            on:mouseleave={() => { seriesRateHover = 0 }}
            on:focus={() => { seriesRateHover = starVal }}
            on:blur={() => { seriesRateHover = 0 }}
            on:click={() => { seriesRateStars = starVal; seriesRateTouched = true }}
          >
            <Star size='2.2rem' fill={filled ? 'currentColor' : 'none'} />
            <span class='font-size-12'>{starVal}</span>
          </button>
        {/each}
      </div>
      <div class='font-size-14 font-weight-semi-bold text-white mb-15' style='font-variant-numeric: tabular-nums;'>
        {SERIES_SCORE_LABELS[seriesRateHover || seriesRateStars] || SERIES_SCORE_LABELS[0]}
      </div>
      <div class='d-flex flex-wrap align-items-center justify-content-start mb-15 font-size-12 text-muted' style='gap: 0.75rem; font-variant-numeric: tabular-nums;'>
        <span class='pl-chip px-10 py-5'>Completed: {completedOn(seriesRateLiveEntry?.completedAt)}</span>
        {#if media.media.episodes}
          <span class='pl-chip px-10 py-5'>Episodes: {media.media.episodes} / {media.media.episodes}</span>
        {/if}
      </div>
      <div class='d-flex align-items-center justify-content-end w-full' style='gap: 0.85rem;'>
        <button type='button' class='ui-btn ui-btn-quiet' disabled={seriesRateSaving} on:click={close}>
          Skip
        </button>
        <button type='button' class='ui-btn ui-btn-primary' disabled={seriesRateSaving} on:click={saveSeriesRating}>
          {seriesRateSaving ? 'Saving...' : (seriesRateStars > 0 ? `Save ${seriesRateStars}/10 & Complete` : 'Mark Completed')}
        </button>
      </div>
      {#if nextSequelMedia}
        <div class='sequel-card d-flex align-items-center justify-content-between w-full mt-15 text-left'>
          <div class='d-flex align-items-center mw-0' style='gap: 0.9rem;'>
            {#if nextSequelMedia.coverImage?.medium || nextSequelMedia.coverImage?.large}
              <img src={nextSequelMedia.coverImage.medium || nextSequelMedia.coverImage.large} alt='' class='sequel-thumb flex-shrink-0' />
            {/if}
            <div class='mw-0'>
              <div class='font-size-11 text-muted font-weight-bold text-uppercase'>Up Next: Sequel</div>
              <div class='font-size-14 font-weight-bold text-white text-truncate' use:cutText>{anilistClient.title(nextSequelMedia)}</div>
              <div class='font-size-12 text-muted'>
                {nextSequelMedia.format || 'ANIME'}{#if nextSequelMedia.episodes} · {nextSequelMedia.episodes} eps{/if}{#if nextSequelMedia.status === 'NOT_YET_RELEASED'} · Upcoming{/if}
              </div>
            </div>
          </div>
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm flex-shrink-0' disabled={seriesRateSaving || sequelStarting} on:click={startNextSequel}>
            <span>{nextSequelMedia.status === 'NOT_YET_RELEASED' ? 'View Sequel' : 'Start Sequel'}</span>
            <ArrowRight size='1.4rem' />
          </button>
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  :global(:root.phone:not(.tv)) .series-rate-card .ui-btn-sm,
  :global(:root.phone:not(.tv)) .sequel-card .ui-btn-sm,
  :global(:root.phone:not(.tv)) .series-star-btn {
    min-height: 36px;
    min-width: 36px;
  }
  :global(:root.phone:not(.tv)) .sequel-card {
    flex-wrap: wrap;
  }
  /* Unify TV focus inside Episode Drawer, Status Pills & Rating card. */
  :global(:root.tv) .series-star-btn {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .series-star-btn:focus,
  :global(:root.gamepad-nav) .series-star-btn:focus {
    outline: none !important;
    border-color: transparent !important;
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.04));
  }
  .pl-chip {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0.22rem 0.55rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.82);
    font-weight: 600;
    line-height: 1.2;
  }
  .pl-chip-success {
    background: hsla(var(--completed-hsl), 0.18);
    color: var(--completed-color);
  }
  .series-rate-card {
    width: min(50rem, calc(100% - 3rem));
    max-height: calc(100% - 3rem);
    overflow-y: auto;
    background: var(--surface-card);
    border: 1px solid var(--hairline-control);
    border-radius: var(--radius-modal, 0.75rem);
    padding: 1.8rem;
    box-shadow: var(--tip-shadow);
  }
  .series-rate-poster {
    width: 9.5rem;
    height: 13.5rem;
    object-fit: cover;
    border-radius: var(--media-radius, 0px);
    box-shadow: 0 8px 20px hsla(var(--black-color-hsl), 0.5);
  }
  .series-stars-row {
    gap: 0.35rem;
  }
  .series-star-btn {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.15rem;
    padding: 0.45rem 0.55rem;
    border-radius: var(--base-border-radius, 0.4rem);
    border: 0;
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.45);
    font-variant-numeric: tabular-nums;
    cursor: pointer;
    min-width: 3.6rem;
    transition: background-color 0.12s ease, color 0.12s ease;
  }
  .series-star-btn.star-filled {
    color: var(--warning-color);
    background: hsla(var(--warning-color-hsl), 0.16);
  }
  @media (hover: hover) {
    .series-star-btn:hover {
      color: var(--warning-color);
      background: hsla(var(--warning-color-hsl), 0.26);
      outline: none;
    }
  }
  .series-star-btn:focus-visible {
    color: var(--warning-color);
    background: hsla(var(--warning-color-hsl), 0.26);
    outline: none;
  }
  .sequel-card {
    background: var(--dark-color-very-light);
    border: 0;
    border-radius: 0.6rem;
    padding: 0.9rem 1rem;
    gap: 0.8rem;
    font-variant-numeric: tabular-nums;
  }
  .sequel-thumb {
    width: 4rem;
    height: 5.6rem;
    object-fit: cover;
    border-radius: var(--media-radius, 0px);
  }
</style>
