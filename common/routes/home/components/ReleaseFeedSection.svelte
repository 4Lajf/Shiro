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
{:else}
  <!-- HomePage still counts this row as an episode row, so the next row is pulled up by HomeSection's `.mv-10` (-15rem) to sit
       under its tall cards. While the row is hidden this empty block takes that pull, so the next row stays below the banner
       (rss-restore shot 70, 2026-11-05: Subbed Releases rose into the banner's genre line). -->
  <div class='release-feed-hidden' aria-hidden='true'></div>
{/if}

<style>
  /* Equal to HomeSection.svelte's `.mv-10 { margin-top: -15rem }`. */
  .release-feed-hidden {
    height: 15rem;
    flex-shrink: 0;
  }
</style>
