<script>
  /** The mouse action a menu item also has on its card: 'left' (click), 'dbl' (double-click) or 'middle' (middle-click). */
  export let button = 'left'
</script>

<span class='mouse-hint' aria-hidden='true'>
  <svg viewBox='0 0 14 22' width='12' height='18'>
    <rect x='1' y='1' width='12' height='20' rx='6' fill='none' stroke='currentColor' stroke-width='1.4'/>
    <line x1='7' y1='1' x2='7' y2='9' stroke='currentColor' stroke-width='1.2'/>
    <line x1='1' y1='9' x2='13' y2='9' stroke='currentColor' stroke-width='1.2'/>
    {#if button === 'middle'}
      <rect x='5.7' y='3.2' width='2.6' height='4.4' rx='1' fill='currentColor'/>
    {:else}
      <rect x='2.2' y='2.2' width='4.3' height='6.2' rx='1.2' fill='currentColor'/>
    {/if}
  </svg>
  {#if button === 'dbl'}<span class='mouse-dbl'>2×</span>{/if}
</span>

<style>
  .mouse-hint {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    margin-left: 0.35rem;
    color: rgba(255, 255, 255, 0.55);
    line-height: 0;
  }
  .mouse-dbl {
    position: absolute;
    right: -0.55rem;
    top: -0.35rem;
    font-size: 0.85rem;
    font-weight: 700;
    line-height: 1;
    color: rgba(255, 255, 255, 0.7);
  }
</style>
