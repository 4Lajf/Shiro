<script context='module'>
  import SoftModal from '@/components/modals/SoftModal.svelte'
  import { modal } from '@/modules/navigation.js'
  import { click } from '@/modules/lib/click.js'
  import { X, Check } from 'lucide-svelte'
  import { toast } from 'svelte-sonner'
  import { mediaCache } from '@/modules/cache.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { getMediaMaxEp } from '@/modules/anime/anime.js'
  import { setHash, getId } from '@/modules/anime/animehash.js'
  import { episodePickerChoices, isEpisodeNumber, restageAfterChoice } from '@/modules/torrentEpisodes.js'
  import { stage } from '@/modules/torrent.js'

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
   * @param {{ infoHash: string, fileHash: string, name: string, episode: number | null, mediaId: number, currentMediaId?: number, restageOnChoice?: boolean, fileCount?: number }} target
   *   `mediaId` is the entry whose episodes are listed; `currentMediaId` the entry the file is
   *   mapped to now (an OVA it was re-pointed at), for marking the current choice.
   *   `restageOnChoice`: nothing is downloading from this torrent (its selection was vetoed),
   *   so the answer also stages the chosen episode (`restageAfterChoice`).
   *   `fileCount`: how many video files the torrent holds, mapped or not.
   */
  export function openEpisodePicker (target) {
    if (!target?.infoHash || !target?.fileHash) return
    modal.open(modal.EPISODE_PICKER, target)
  }
</script>

<script>
  function close () {
    modal.close(modal.EPISODE_PICKER)
  }

  $: target = $modal[modal.EPISODE_PICKER]?.data || null
  $: media = target ? $mediaCache[target.mediaId] : null
  /**
   * Every episode the show has, not only the ones already aired.
   *
   * `getMediaMaxEp(media, false)` rather than the playable count: this is a correction to a
   * file that already exists, and a file can perfectly well be an episode AniList has not
   * marked as aired yet — that mismatch is one of the reasons the parse went wrong.
   */
  $: maxEpisode = Math.max(Number(getMediaMaxEp(media, false)) || 0, Number(target?.episode) || 0)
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
    // The existing mapping is read back rather than rebuilt: `setHash` writes `parseObject`
    // unconditionally, so passing nothing here would erase what the resolver worked out about
    // the file in order to correct one number on it.
    const existing = getId(target.infoHash, { fileHash: target.fileHash }, true)
    // A file re-pointed at another entry (the series' OVA) does not keep the series' season.
    const sameEntry = !existing?.mediaId || Number(existing.mediaId) === mediaId
    setHash(target.infoHash, {
      fileHash: target.fileHash,
      mediaId,
      episode,
      season: sameEntry ? (existing?.season || existing?.parseObject?.anime_season) : undefined,
      parseObject: existing?.parseObject,
      // Locked, like the file manager's own episode field: a number the user typed must not
      // be quietly overwritten the next time the parser has an opinion about this name.
      locked: true,
      failed: false,
      // The pack's file count: its other files keep the torrent on its own entry, so this one
      // file's re-point does not move the whole card (`torrentMediaIdForFiles`).
      torrentFileCount: Number(target.fileCount) || 0
    })
    // The same event the file manager fires; the download card and player both re-resolve on it.
    window.dispatchEvent(new CustomEvent('fileEdit'))
    // A pack nothing was downloading from: the answer is also what to fetch.
    const restage = restageAfterChoice(target, { episode })
    const chosenMedia = $mediaCache[mediaId] || media
    if (restage && chosenMedia) {
      stage(target.infoHash, { media: chosenMedia, episode }, target.infoHash, undefined, restage.episodes, restage.opts)
    }
    toast.success(restage && chosenMedia ? 'Downloading the chosen episode' : 'Episode updated', {
      description: title ? `${target.name} is ${title} episode ${episode}.` : `${target.name} is episode ${episode}.`
    })
    close()
  }
</script>

<SoftModal class='m-0 w-full wm-600 rounded bg-very-dark mx-20' bind:showModal={$modal[modal.EPISODE_PICKER]} {close} id={modal.EPISODE_PICKER}>
  {#if target}
    <div class='d-flex align-items-start mt-10 mb-10'>
      <div class='ml-20 mw-0'>
        <h3 class='mb-0 font-weight-bold text-white font-size-20 line-height-1'>Which episode is this?</h3>
        <p class='mb-0 mt-5 text-muted font-size-12 text-truncate' title={target.name}>{target.name}</p>
        {#if media}
          <p class='mb-0 text-muted font-size-12 text-truncate'>{anilistClient.title(media)}</p>
        {/if}
      </div>
      <button type='button' class='btn btn-square ml-auto mr-20 d-flex align-items-center justify-content-center rounded-2 flex-shrink-0' use:click={close}>
        <X size='1.7rem' strokeWidth='3' />
      </button>
    </div>
    <div class='picker-body px-20 pb-20'>
      <div class='episode-grid'>
        {#each choices.episodes as choice (choice.key)}
          <button
            type='button'
            class='episode-choice'
            class:current={choice.current}
            use:click={() => choose(choice)}
          >
            {choice.label}
            {#if choice.current}<Check size='1.2rem' class='ml-5' />{/if}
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
        <p class='extra-heading mt-15 mb-5 text-muted font-size-12 text-truncate' title={extra.title}>{extra.format}: {extra.title}</p>
        <div class='episode-grid'>
          {#each extra.choices as choice (choice.key)}
            <button
              type='button'
              class='episode-choice'
              class:current={choice.current}
              use:click={() => choose(choice, extra.title)}
            >
              {choice.label}
              {#if choice.current}<Check size='1.2rem' class='ml-5' />{/if}
            </button>
          {/each}
        </div>
      {/each}
    </div>
  {/if}
</SoftModal>

<style>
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
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 3.4rem;
    border: 0.1rem solid rgba(255, 255, 255, 0.1);
    border-radius: 0.4rem;
    background: rgba(255, 255, 255, 0.04);
    color: rgba(255, 255, 255, 0.85);
    font-size: 1.3rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    cursor: pointer;
  }
  .episode-choice:hover {
    background: rgba(255, 255, 255, 0.1);
    border-color: rgba(255, 255, 255, 0.2);
    color: #fff;
  }
  .episode-choice.current {
    background: rgba(255, 255, 255, 0.16);
    border-color: rgba(255, 255, 255, 0.3);
    color: #fff;
  }
</style>
