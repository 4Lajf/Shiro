<script context='module'>
  import SoftModal from '@/components/modals/SoftModal.svelte'
  import { modal } from '@/modules/navigation.js'
  import { click } from '@/modules/lib/click.js'
  import { X, Check } from 'lucide-svelte'
  import { toast } from 'svelte-sonner'
  import { mediaCache } from '@/modules/cache.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { getMediaMaxEp } from '@/modules/anime/anime.js'
  import { getId } from '@/modules/anime/animehash.js'
  import { keepViewersWord } from '@/modules/library/playerCorrection.js'
  import { episodePickerChoices, isEpisodeNumber } from '@/modules/torrentEpisodes.js'
  import { movedSpan, namedRun, recordSpan, spanHolds } from '@/modules/anime/joinedFile.js'

  /**
   * "This file is not the episode we think it is."
   *
   * The correction a per-episode download list makes possible and previously had no answer
   * for: a pack whose names the parser read wrong, or one that fell back to fetching
   * everything because it could not match the wanted episode to a file at all. Both leave
   * rows labelled with the wrong number — or with no number — and the bytes are already on
   * disk, so the fix is a pointer, not a re-download.
   *
   * Never deletes anything: a choice writes a locked mapping for this one file.
   *
   * @param {{ infoHash: string, fileHash: string, name: string, episode: number | null, mediaId: number, currentMediaId?: number, fileCount?: number, localPath?: string | null, size?: number }} target
   *   `mediaId` is the entry whose episodes are listed; `currentMediaId` the entry the file is
   *   mapped to now (an OVA it was re-pointed at), for marking the current choice.
   *   `fileCount`: how many video files the torrent holds, mapped or not.
   *   `localPath`, `size`: the file on this disk, so that the Library lists it as the same episode.
   *
   * Another caller's question with the same grid (the Library's "Wrong show…", modules/library/wrongShowFlow.js): with
   * `onChoose(choice, { also })` the answer goes to that caller and nothing is written here; `media` is the show whose episodes
   * are listed (one the viewer has just picked may not be in the app's memory of shows yet); `heading` replaces the heading;
   * `noZero` leaves episode 0 out; `also` is the text of a checkbox above the grid, handed back as `also`; `notes` are lines
   * above them (what the viewer should know before answering).
   */
  export function openEpisodePicker (target) {
    if (!target?.infoHash || !target?.fileHash) return
    modal.open(modal.EPISODE_PICKER, target)
  }
</script>

<script>
  import { cutText } from '@/modules/lib/cutText.js'
  function close () {
    modal.close(modal.EPISODE_PICKER)
  }

  $: target = $modal[modal.EPISODE_PICKER]?.data || null
  $: media = target ? (target.media || $mediaCache[target.mediaId]) : null
  /** The other caller's checkbox (`target.also`): unticked for every new question. */
  let alsoTicked = false
  let askedFor = null
  $: if (target !== askedFor) { askedFor = target; alsoTicked = false }
  /**
   * Every episode the show has, not only the ones already aired.
   *
   * `getMediaMaxEp(media, false)` rather than the playable count: this is a correction to a
   * file that already exists, and a file can perfectly well be an episode AniList has not
   * marked as aired yet — that mismatch is one of the reasons the parse went wrong.
   */
  // (For another caller's question the number read from the file belongs to the show it was wrongly listed under: it sets the
  // length of the grid only when the chosen show's own count is not known.)
  $: maxEpisode = target?.onChoose
    ? (Number(getMediaMaxEp(media, false)) || Number(target?.episode) || 0)
    : Math.max(Number(getMediaMaxEp(media, false)) || 0, Number(target?.episode) || 0)
  /**
   * Episode 0 first (a prologue or `S00` file is a real answer), then the entry's episodes,
   * then its related OVA / Special / ONA entries — a file in a parent's pack is often one of
   * those rather than any TV number (`episodePickerChoices`).
   */
  $: choices = target
    ? episodePickerChoices(media || { id: target.mediaId }, { maxEpisode, currentEpisode: target.episode, currentMediaId: target.currentMediaId ?? target.mediaId })
    : { episodes: [], extras: [] }

  /** @param {{ mediaId: number, episode: number }} choice @param {string} [title] */
  function choose (choice, title = '') {
    if (!target || !isEpisodeNumber(choice?.episode)) return
    const episode = Number(choice.episode)
    const mediaId = Number(choice.mediaId) || target.mediaId
    // Another caller's question: the answer is theirs, nothing is written here.
    if (typeof target.onChoose === 'function') {
      const answer = target.onChoose
      const also = alsoTicked
      close()
      answer({ mediaId, episode, title }, { also })
      return
    }
    // The existing mapping is read back rather than rebuilt: `setHash` writes `parseObject`
    // unconditionally, so passing nothing here would erase what the resolver worked out about
    // the file in order to correct one number on it.
    const existing = getId(target.infoHash, { fileHash: target.fileHash }, true)
    // A file re-pointed at another entry (the series' OVA) does not keep the series' season.
    const sameEntry = !existing?.mediaId || Number(existing.mediaId) === mediaId
    // A file of several episodes stays one: as it is when the answer is one of them, else from the answer on.
    const held = recordSpan(existing) || namedRun(existing?.episode)
    const span = held && sameEntry && spanHolds(held, episode) ? held : movedSpan(held, null, episode)
    keepViewersWord(target.infoHash, {
      fileHash: target.fileHash,
      mediaId,
      episode: span ? span.first : episode,
      ...(span ? { episodeRange: span } : {}),
      season: sameEntry ? (existing?.season || existing?.parseObject?.anime_season) : undefined,
      // A file the server proved has no reading of its name: it needs the name to be found again as a download of this episode.
      parseObject: { ...existing?.parseObject, file_name: existing?.parseObject?.file_name || target.name },
      // Locked, like the file manager's own episode field: a number the user typed must not
      // be quietly overwritten the next time the parser has an opinion about this name.
      locked: true,
      failed: false,
      // The pack's file count: its other files keep the torrent on its own entry, so this one
      // file's re-point does not move the whole card (`torrentMediaIdForFiles`).
      torrentFileCount: Number(target.fileCount) || 0
    }, { path: target.localPath, size: Number(target.size) || 0, span })
    // The same event the file manager fires; the download card and player both re-resolve on it.
    window.dispatchEvent(new CustomEvent('fileEdit'))
    toast.success('Episode updated')
    close()
  }
</script>

<SoftModal class='episode-picker-sheet m-0 w-full wm-600 mx-20' overflowY='auto' sheetOnPhone={true} bind:showModal={$modal[modal.EPISODE_PICKER]} {close} id={modal.EPISODE_PICKER}>
  {#if target}
    <div class='ep-picker-head d-flex align-items-start gap-10'>
      <div class='flex-1 mw-0'>
        <h3 class='mb-0 font-weight-semi-bold text-white font-size-18 line-height-1'>{target.heading || 'Which episode is this?'}</h3>
        <p class='mb-0 mt-5 text-muted font-size-12 text-truncate' title={target.name} data-tip-overflow use:cutText>{target.name}</p>
        {#if media}
          <p class='mb-0 text-muted font-size-12 text-truncate' use:cutText>{anilistClient.title(media)}</p>
        {/if}
      </div>
      <button type='button' class='ui-btn ui-btn-ghost ui-btn-icon ml-auto flex-shrink-0 ep-close-btn' aria-label='Close' use:click={close}>
        <X size='1.7rem' strokeWidth='2.3' />
      </button>
    </div>
    <div class='picker-body px-20 pb-20'>
      {#each target.notes || [] as line}
        <p class='mt-0 mb-10 font-size-14'>{line}</p>
      {/each}
      {#if target.also}
        <div class='custom-checkbox mb-15'>
          <input type='checkbox' id='episode-picker-also' bind:checked={alsoTicked} />
          <label for='episode-picker-also'>{target.also}</label>
        </div>
      {/if}
      <div class='episode-grid'>
        {#each choices.episodes.filter((c) => !(target.noZero && c.episode === 0)) as choice (choice.key)}
          <button
            type='button'
            class='ui-tab episode-choice tv-focus-pill'
            class:active={choice.current}
            class:current={choice.current}
            use:click={() => choose(choice)}
          >
            <span>{choice.label}</span>
            {#if choice.current}<Check size='1.2rem' />{/if}
          </button>
        {/each}
      </div>
      {#if !maxEpisode}
        <p class='mt-10 mb-0 text-muted font-size-12'>
          No episode count is known for this series yet. Open the file manager to set a higher
          number by hand.
        </p>
      {/if}
      {#each choices.extras as extra (extra.mediaId)}
        <p class='extra-heading mt-15 mb-5 text-muted font-size-12 text-truncate' title={`${extra.format}: ${extra.title}`} data-tip-overflow use:cutText>{extra.format}: {extra.title}</p>
        <div class='episode-grid'>
          {#each extra.choices as choice (choice.key)}
            <button
              type='button'
              class='ui-tab episode-choice tv-focus-pill'
              class:active={choice.current}
              class:current={choice.current}
              use:click={() => choose(choice, extra.title)}
            >
              <span>{choice.label}</span>
              {#if choice.current}<Check size='1.2rem' />{/if}
            </button>
          {/each}
        </div>
      {/each}
    </div>
  {/if}
</SoftModal>

<style>
  :global(.episode-picker-sheet) {
    background: var(--surface-card) !important;
    border: 1px solid var(--hairline-control);
    border-radius: var(--radius-modal, 0.75rem) !important;
    box-shadow: var(--tip-shadow);
  }
  .ep-picker-head {
    padding: 1.8rem 2rem 1.2rem;
  }
  .ep-close-btn {
    --ui-btn-height: 3.2rem;
  }
  .picker-body {
    max-height: 60vh;
    overflow-y: auto;
  }
  .episode-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(5.5rem, 1fr));
    gap: 0.5rem;
  }
  .episode-choice {
    --ui-tab-height: 3.4rem;
    padding: 0 0.5rem;
    font-size: 1.3rem;
    font-variant-numeric: tabular-nums;
  }
  :global(:root.phone:not(.tv)) :global(.episode-picker-sheet) {
    width: 100% !important;
    max-width: 560px !important;
    margin: 0 !important;
    border-radius: 14px 14px 0 0 !important;
    border-bottom: 0 !important;
    max-height: calc(100vh - max(16px, var(--safe-area-top, 0px)));
  }
  @supports (height: 100dvh) {
    :global(:root.phone:not(.tv)) :global(.episode-picker-sheet) {
      max-height: calc(100dvh - max(16px, var(--safe-area-top, 0px)));
    }
  }
  :global(:root.phone:not(.tv)) .ep-picker-head {
    padding: 14px 16px 10px;
  }
  :global(:root.phone:not(.tv)) .ep-close-btn {
    --ui-btn-height: 36px;
  }
  :global(:root.phone:not(.tv)) .episode-choice {
    --ui-tab-height: 40px;
    font-size: 13.5px;
  }
  :global(:root.phone:not(.tv)) .picker-body {
    padding-left: 16px !important;
    padding-right: 16px !important;
    padding-bottom: max(16px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px)) !important;
  }
</style>
