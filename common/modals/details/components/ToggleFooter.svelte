<script>
  import { click } from '@/modules/lib/click.js'
  import { ChevronDown } from 'lucide-svelte'
  export let size = 0
  export let rowSize = 4
  export let showMore = false
  export let toggleList
</script>

{#if size > rowSize}
  <div class='d-flex justify-content-center mb-30'>
    <hr class='w-full' />
    <button type='button' class='btn btn-square h-40 w-40 rounded-circle border border-light bg-dark-light position-absolute d-flex align-items-center justify-content-center pointer toggle-btn' class:expanded={showMore} title={showMore ? 'Show Less' : 'Show More'} use:click={toggleList}>
      <ChevronDown size='2.2rem' style='margin-right: .05rem' strokeWidth='3' />
    </button>
  </div>
{/if}

<style>
  .btn {
    margin-top: -1rem;
  }
  .toggle-btn :global(svg) {
    transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .toggle-btn.expanded :global(svg) {
    transform: rotate(180deg);
  }
  :global(:root.tv) .btn {
    border-radius: var(--base-border-radius, 0.4rem) !important;
  }
</style>