<script>
  import { writable } from 'simple-store-svelte'
  import SmallCard from '@/components/cards/SmallCard.svelte'
  import SmallCardSk from '@/components/skeletons/SmallCardSk.svelte'
  import EpisodeCardSk from '@/components/skeletons/EpisodeCardSk.svelte'
  import ErrorCard from '@/components/cards/ErrorCard.svelte'
  import ReleasesHomeSection from '@/routes/home/components/ReleasesHomeSection.svelte'
  import SceneShell from '../SceneShell.svelte'
  import { homeStripMedia, episodeCardData, media, mediaB, mediaC, mediaPlanning } from '../fixtures.js'

  /** @type {string} */
  export let state = 'populated'

  const STATES = [
    { id: 'populated', label: 'Populated' },
    { id: 'loading', label: 'Loading' },
    { id: 'empty', label: 'Empty' },
    { id: 'rss', label: 'New episodes (Sub / Dub)' }
  ]

  const HOUR = 3_600_000
  const DAY = 24 * HOUR

  /** Build a fixture section shape matching `sections.js` for the real `ReleasesHomeSection`. */
  function makeReleaseSection (title, items) {
    const cards = items.map((data) => ({ type: 'episode', data: Promise.resolve(data) }))
    return {
      title,
      isRSS: true,
      variables: { disableSearch: true },
      preview: writable(cards),
      load: () => cards
    }
  }

  // Includes an unwatched future episode (mediaPlanning ep 9) so clicking it exercises the inline "Continue anyway" prompt.
  const subSection = makeReleaseSection('Subbed Releases', [
    { ...episodeCardData, media: { id: mediaPlanning.id }, episode: 9, episodeData: { title: { en: 'Click to preview prompt' }, image: './no_image_episode.jpg' }, date: new Date(Date.now() - 2 * HOUR) },
    { ...episodeCardData, media: { id: media.id }, episode: 4, episodeData: { title: { en: 'The Encounter' }, image: './no_image_episode.jpg' }, date: new Date(Date.now() - 6 * HOUR) },
    { ...episodeCardData, media: { id: mediaB.id }, episode: 2, episodeData: { title: { en: 'The Road' }, image: './no_image_episode.jpg' }, date: new Date(Date.now() - 11 * HOUR) },
    { ...episodeCardData, media: { id: mediaC.id }, episode: 8, episodeData: { title: { en: 'Turning Point' }, image: './no_image_episode.jpg' }, date: new Date(Date.now() - DAY) }
  ])

  const dubSection = makeReleaseSection('Dubbed Releases', [
    { ...episodeCardData, media: { id: mediaB.id }, episode: 6, episodeData: { title: { en: 'English Dub Episode 6' }, image: './no_image_episode.jpg' }, date: new Date(Date.now() - 4 * HOUR) },
    { ...episodeCardData, media: { id: mediaC.id }, episode: 7, episodeData: { title: { en: 'Echoes' }, image: './no_image_episode.jpg' }, date: new Date(Date.now() - 18 * HOUR) },
    { ...episodeCardData, media: { id: media.id }, episode: 3, episodeData: { title: { en: 'Beginning' }, image: './no_image_episode.jpg' }, date: new Date(Date.now() - 2 * DAY) }
  ])
</script>

<SceneShell
  title='Home sections'
  hint='Horizontal card strips like Home, including the merged New episodes (Sub / Dub) row and inline unwatched-episode prompt.'
  states={STATES}
  {state}
  onState={(id) => { state = id }}
>
  <div class='home h-full w-full overflow-y-auto overflow-x-hidden pb-30'>
    {#if state === 'empty'}
      <div class='px-20'>
        <ErrorCard promise={Promise.resolve(null)} />
      </div>
    {:else if state === 'rss'}
      <section class='section'>
        <ReleasesHomeSection {subSection} {dubSection} index={0} />
      </section>

      <section class='section'>
        <h3 class='section-title px-20 mb-5 font-weight-semi-bold'>Sequels You Missed</h3>
        <div class='strip d-flex flex-row overflow-x-auto px-10'>
          {#each homeStripMedia as item (item.id)}
            <div class='card-slot'><SmallCard data={item} /></div>
          {/each}
        </div>
      </section>

      <section class='section'>
        <h3 class='section-title px-20 mb-5 font-weight-semi-bold'>Loading episodes</h3>
        <div class='strip d-flex flex-row overflow-x-auto px-10'>
          {#each { length: 3 } as _}
            <div class='ep-slot'><EpisodeCardSk /></div>
          {/each}
        </div>
      </section>
    {:else}
      <section class='section'>
        <h3 class='section-title px-20 mb-5 font-weight-semi-bold'>Trending Now</h3>
        <div class='strip d-flex flex-row overflow-x-auto px-10'>
          {#if state === 'loading'}
            {#each { length: 8 } as _}
              <div class='card-slot'><SmallCardSk /></div>
            {/each}
          {:else}
            {#each homeStripMedia as item (item.id)}
              <div class='card-slot'><SmallCard data={item} /></div>
            {/each}
          {/if}
        </div>
      </section>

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
  </div>
</SceneShell>

<style>
  .section { margin-top: 1.8rem; }
  .section:first-child { margin-top: 1rem; }
  .section-title { font-size: 1.8rem; }
  .strip { gap: 0.2rem; padding-bottom: 0.5rem; }
  .card-slot { flex: 0 0 14rem; width: 14rem; }
  .ep-slot { flex: 0 0 36rem; width: 36rem; }
</style>
