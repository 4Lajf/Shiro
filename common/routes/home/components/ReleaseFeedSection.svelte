<script>
  // The server's "New on Shiru" row (releaseFeed.js): drawn only while the Shiru source is on and its feed has an episode in it
  // (releaseFeedShown.js); otherwise no row and no empty header.
  import HomeSection from '@/routes/home/components/HomeSection.svelte'
  import { releaseFeedVisible } from '@/modules/releaseFeedShown.js'

  export let opts
  export let index = 0
  export let lastEpisode = false
</script>

{#if $releaseFeedVisible}
  <HomeSection bind:opts {index} {lastEpisode} />
{/if}
