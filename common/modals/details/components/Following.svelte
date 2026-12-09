<script>
  import { createEventDispatcher } from 'svelte'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { click } from '@/modules/lib/click.js'
  import User from '@/modals/details/components/User.svelte'
  import Helper from '@/modules/providers/helper.js'

  /** @type {import('@/modules/providers/anilist/al.d.ts').Media} */
  export let media
  $: following = anilistClient.userID?.viewer?.data?.Viewer && anilistClient.following({ id: media.id })

  // People you follow who have this show: an expanded row of faces (no clipping overlap), with a "+N" circle for any beyond
  // SHOWN that jumps to the page's own section on them.
  const SHOWN = 8
  const dispatch = createEventDispatcher()
</script>

{#await following then res}
  {@const following = [...new Map(res?.data?.Page?.mediaList.filter(item => !Helper.isAuthorized() || item.user.id !== Helper.getUser().id).map(item => [item.user.name, item])).values()]}
  {#if following?.length}
    <div class='friends position-relative d-flex flex-wrap align-items-center'>
      <div class='faces d-flex flex-wrap align-items-center'>
        {#each following.slice(0, SHOWN) as user, i}
          <div class='avatar z-5'>
            <User user={{...user.user, score: user.score, status: user.status, progress: user.progress, updatedAt: user.updatedAt }} style='z-index: {i + 1}'/>
          </div>
        {/each}
        {#if following.length > SHOWN}
          <button type='button' class='more rounded-circle d-flex align-items-center justify-content-center font-weight-bold pointer' title='{following.length - SHOWN} more people you follow' use:click={() => dispatch('open')}>
            +{following.length - SHOWN}
          </button>
        {/if}
      </div>
    </div>
  {/if}
{/await}

<style>
  .friends {
    --face-size: 4.2rem;
    gap: .6rem 1.2rem;
  }
  .faces {
    gap: .5rem;
  }
  .avatar {
    transition: z-index .05s;
  }
  .avatar:focus-within {
    z-index: 10 !important;
  }
  .avatar:hover {
    z-index: 10 !important;
  }
  .more {
    position: relative;
    z-index: 5;
    width: var(--face-size);
    height: var(--face-size);
    padding: 0;
    border: .2rem solid hsl(var(--dark-color-hsl));
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.85);
    font-size: 1.3rem;
    font-variant-numeric: tabular-nums;
    transition: background-color .15s ease, color .15s ease;
  }
  .more:hover, .more:focus-visible {
    background: hsla(var(--white-color-hsl), 0.14);
    color: hsl(var(--white-color-hsl));
  }
  :global(:root.tv) .more {
    border-radius: var(--base-border-radius, 0.4rem) !important;
  }
  :global(:root.tv) .more:focus {
    outline: none !important;
    border-color: transparent !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
</style>
