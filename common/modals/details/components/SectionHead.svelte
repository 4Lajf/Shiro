<script>
  /** Two sections standing side by side each take the compact head: the name at the left edge, the section's own switch right
   * after it (slot `lead`), one rule, and its fold at the right edge (slot `trail`), all on one line of one fixed height, so the
   * two heads sit level. */
  export let compact = false
</script>

{#if compact}
  <div class='compact-head d-flex align-items-center'>
    <div class='compact-name font-weight-bold text-white text-nowrap'><slot /></div>
    <slot name='lead' />
    <hr class='rule' />
    <slot name='trail' />
  </div>
{:else}
  <!-- Left-aligned section heading with trailing divider (Design Canvas Rule 7). -->
  <div class='std-head w-full d-flex flex-row align-items-center pt-20 mt-10'>
    <div class='font-size-18 font-weight-bold pr-15 text-white text-nowrap'><slot /></div>
    <hr class='w-full' />
    {#if $$slots.trail}
      <div class='std-trail d-inline-flex align-items-center flex-shrink-0 pl-15'>
        <slot name='trail' />
      </div>
    {/if}
  </div>
{/if}

<style>
  .compact-head {
    gap: 1.4rem;
    height: 3.2rem;
    margin-top: 3rem;
  }
  .compact-name {
    font-size: 1.6rem;
    line-height: 1;
  }
  .rule {
    flex: 1 1 0;
    min-width: 0;
    margin: 0;
  }
</style>
