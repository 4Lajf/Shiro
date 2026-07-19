<script>
  import { Play, Download, Trash2, Star, Tv, Info, FolderOpen } from 'lucide-svelte'
  import { click } from '@/modules/lib/click.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { formatMap } from '@/modules/anime/anime.js'
  import { status } from '@/modules/networking.js'
  import { modal } from '@/modules/navigation.js'
  import { COMMON } from '@/modules/bridge.js'
  import Helper from '@/modules/providers/helper.js'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import Scoring from '@/components/Scoring.svelte'
  import ConfirmButton from '@/components/inputs/ConfirmButton.svelte'
  import EpisodeBar from './EpisodeBar.svelte'

  /** @type {import('@/modules/library/types.js').LibraryCard} */
  export let card

  export let onPlay = () => {}
  export let onDownload = () => {}
  export let onRemove = () => {}

  $: media = card?.media
  $: title = media ? anilistClient.title(media) : ''
  $: offline = $status.match(/offline/i)

  function viewDetails () {
    if (media) modal.open(modal.ANIME_DETAILS, media)
  }

  function revealInFolder () {
    const path = card?.files?.[0]?.path
    if (path) COMMON.revealInFolder(path)
  }
</script>

<div class='library-card d-flex flex-row bg-dark-light rounded p-10 w-full'>
  <div class='poster-ct position-relative flex-shrink-0 mr-15'>
    <SmartImage
      class='cover-img cover-ratio d-inline-block rounded w-full h-full'
      color={media?.coverImage?.color || 'var(--tertiary-color)'}
      images={[media?.coverImage?.extraLarge, media?.coverImage?.medium, './no_image_cover.jpg']}
    />
  </div>
  <div class='d-flex flex-column flex-1 mw-0'>
    <div class='d-flex align-items-start justify-content-between'>
      <div class='title text-white font-weight-very-bold font-size-16 text-truncate mw-0 flex-1 mr-10' {title}>
        {title}
      </div>
      {#if media?.averageScore}
        <div class='score d-flex align-items-center flex-shrink-0 text-muted font-weight-semi-bold mr-5' title='Average Score'>
          <Star size='1.4rem' class='mr-3' />
          <span>{media.averageScore}%</span>
        </div>
      {/if}
      {#if Helper.isAuthorized()}
        <div class='scoring-ct flex-shrink-0' class:offline title={offline ? 'Unavailable while offline' : ''}>
          <Scoring {media} class='library-scoring' disabled={offline} />
        </div>
      {/if}
    </div>
    <div class='meta d-flex align-items-center text-muted font-weight-medium mb-10'>
      <Tv size='1.4rem' class='mr-5' />
      <span>{formatMap[media?.format] || 'N/A'}</span>
      {#if media?.status}
        <span class='count-sep mx-5'>·</span>
        <span class='text-capitalize'>{media.status.replace(/_/g, ' ').toLowerCase()}</span>
      {/if}
    </div>
    <EpisodeBar watched={card?.watched || 0} onDisk={card?.onDisk || 0} aired={card?.aired || 0} total={card?.total || 0} />
    <div class='actions d-flex align-items-center mt-auto pt-10'>
      <button type='button' class='btn btn-primary btn-square d-flex align-items-center justify-content-center mr-10' title='Play' use:click={() => onPlay(card)}>
        <Play size='1.6rem' />
      </button>
      <button type='button' class='btn btn-secondary btn-square d-flex align-items-center justify-content-center mr-10' title='Download' use:click={() => onDownload(card)}>
        <Download size='1.6rem' />
      </button>
      <ConfirmButton
        click={() => onRemove(card)}
        class='btn btn-danger btn-square d-flex align-items-center justify-content-center mr-10'
        title='Remove from disk'
        confirmText=''
        cancelText=''
        confirmClass='btn-danger btn-square w-auto'
        cancelClass='btn-secondary btn-square w-auto ml-5'
        actionClass='d-inline-flex flex-row-reverse mr-10'>
        <Trash2 size='1.6rem' />
      </ConfirmButton>
      <button type='button' class='btn btn-secondary btn-square d-flex align-items-center justify-content-center mr-10' title='View Details' use:click={viewDetails}>
        <Info size='1.6rem' />
      </button>
      {#if card?.files?.length}
        <button type='button' class='btn btn-secondary btn-square d-flex align-items-center justify-content-center' title='Reveal in Folder' use:click={revealInFolder}>
          <FolderOpen size='1.6rem' />
        </button>
      {/if}
    </div>
  </div>
</div>

<style>
  .library-card {
    border: 0.1rem solid transparent;
  }
  .library-card:hover {
    border-color: rgba(255, 255, 255, 0.12);
  }
  .poster-ct {
    width: 6.5rem;
  }
  .poster-ct :global(img) {
    aspect-ratio: 152 / 296;
    object-fit: cover;
  }
  .title {
    line-height: 1.2;
  }
  .score {
    font-size: 1.2rem;
  }
  .meta {
    font-size: 1.15rem;
  }
  .count-sep {
    opacity: 0.55;
  }
  .mr-3 {
    margin-right: 0.3rem;
  }
  .scoring-ct {
    position: relative;
  }
  .scoring-ct.offline {
    pointer-events: none;
    opacity: 0.5;
  }
  /* Scoring.svelte positions its dropdown assuming a banner/preview-card context; reanchor it
     to sit under the trigger button instead of relying on those large negative offsets. */
  :global(.library-card .library-scoring .modal.scoring) {
    position: absolute;
    top: 100%;
    left: auto;
    right: 0;
    margin: 0.5rem 0 0 0;
    width: 26rem;
  }
</style>
