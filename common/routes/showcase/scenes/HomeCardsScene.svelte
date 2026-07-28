<script>
  import SmallCard from '@/components/cards/SmallCard.svelte'
  import EpisodeCard from '@/components/cards/EpisodeCard.svelte'
  import SmallCardSk from '@/components/skeletons/SmallCardSk.svelte'
  import EpisodeCardSk from '@/components/skeletons/EpisodeCardSk.svelte'
  import ErrorCard from '@/components/cards/ErrorCard.svelte'
  import SceneShell from '../SceneShell.svelte'
  import { homeStripMedia, episodeCardData, media } from '../fixtures.js'

  /** @type {string} */
  export let state = 'populated'

  const STATES = [
    { id: 'populated', label: 'Populated' },
    { id: 'loading', label: 'Loading' },
    { id: 'empty', label: 'Empty' },
    { id: 'rss', label: 'RSS episodes' }
  ]

  const episodeRows = [
    episodeCardData,
    { ...episodeCardData, episode: 2, episodeData: { title: { en: 'The Road' }, image: './no_image_episode.jpg' }, date: new Date(Date.now() - 86_400_000) },
    { ...episodeCardData, episode: 1, media: { id: media.id }, episodeData: { title: { en: 'Beginning' }, image: './no_image_episode.jpg' }, date: new Date(Date.now() - 172_800_000) }
  ]
</script>

<SceneShell
  title='Home sections'
  hint='Horizontal card strips like Home. Poster clicks open anime details; episode cards use live play handlers.'
  states={STATES}
  {state}
  onState={(id) => { state = id }}
>
  <div class='home h-full w-full overflow-y-auto overflow-x-hidden pb-30'>
    {#if state === 'empty'}
      <div class='px-20'>
        <ErrorCard promise={Promise.resolve(null)} />
      </div>
    {:else}
      <section class='section'>
        <h3 class='section-title px-20 mb-5 font-weight-semi-bold'>Trending Now</h3>
        <div class='strip d-flex flex-row overflow-x-auto px-10'>
          {#if state === 'loading'}
            {#each { length: 8 } as _}
              <div class='card-slot'><SmallCardSk /></div>
            {/each}
          {:else if state === 'rss'}
            {#each episodeRows as data (data.episode)}
              <div class='ep-slot'><EpisodeCard {data} section={true} /></div>
            {/each}
          {:else}
            {#each homeStripMedia as item (item.id)}
              <div class='card-slot'><SmallCard data={item} /></div>
            {/each}
          {/if}
        </div>
      </section>

      {#if state === 'populated' || state === 'loading'}
        <section class='section'>
          <h3 class='section-title px-20 mb-5 font-weight-semi-bold'>Popular This Season</h3>
          <div class='strip d-flex flex-row overflow-x-auto px-10'>
            {#if state === 'loading'}
              {#each { length: 6 } as _}
                <div class='card-slot'><SmallCardSk /></div>
              {/each}
            {:else}
              {#each [...homeStripMedia].reverse() as item (item.id)}
                <div class='card-slot'><SmallCard data={item} /></div>
              {/each}
            {/if}
          </div>
        </section>
      {/if}

      {#if state === 'rss'}
        <section class='section'>
          <h3 class='section-title px-20 mb-5 font-weight-semi-bold'>Loading episodes</h3>
          <div class='strip d-flex flex-row overflow-x-auto px-10'>
            {#each { length: 3 } as _}
              <div class='ep-slot'><EpisodeCardSk /></div>
            {/each}
          </div>
        </section>
      {/if}
    {/if}
  </div>
</SceneShell>

<style>
  .section { margin-top: 1.8rem; }
  .section:first-child { margin-top: 1rem; }
  .section-title { font-size: 1.8rem; }
  .strip { gap: 0.2rem; padding-bottom: 0.5rem; }
  .card-slot { flex: 0 0 14rem; width: 14rem; }
  .ep-slot { flex: 0 0 24rem; width: 24rem; }
</style>
