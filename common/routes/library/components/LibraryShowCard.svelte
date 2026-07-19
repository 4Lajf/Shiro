<script>
  import { Play, Download, Trash2, Star, Tv } from 'lucide-svelte'
  import { click } from '@/modules/lib/click.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { formatMap } from '@/modules/anime/anime.js'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import EpisodeBar from './EpisodeBar.svelte'

  /** @type {import('@/modules/library/types.js').LibraryCard} */
  export let card

  export let onPlay = () => {}
  export let onDownload = () => {}
  export let onRemove = () => {}

  $: media = card?.media
  $: title = media ? anilistClient.title(media) : ''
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
        <div class='score d-flex align-items-center flex-shrink-0 text-muted font-weight-semi-bold' title='Average Score'>
          <Star size='1.4rem' class='mr-3' />
          <span>{media.averageScore}%</span>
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
      <button type='button' class='btn btn-danger btn-square d-flex align-items-center justify-content-center' title='Remove' use:click={() => onRemove(card)}>
        <Trash2 size='1.6rem' />
      </button>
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
</style>
