<script>
  // The app's one "busy" mark: a ring that turns, in place of an icon that would otherwise be spun. `size` is the size of the
  // icon it stands in for (lucide's `size`); the ring fills that icon's drawn area and takes the surrounding text colour.
  /** @type {string} */
  export let size = '1.5rem'
  let className = ''
  export { className as class }
</script>

<span class='spinner {className}' style='--spinner-size: {size}' role='status' aria-label='Loading' />

<style>
  .spinner {
    display: inline-block;
    flex-shrink: 0;
    box-sizing: border-box;
    width: calc(var(--spinner-size) * 5 / 6);
    height: calc(var(--spinner-size) * 5 / 6);
    margin: calc(var(--spinner-size) / 12);
    border: max(2px, calc(var(--spinner-size) / 10)) solid hsla(var(--white-color-hsl), 0.25);
    border-top-color: currentColor;
    border-radius: 50%;
    vertical-align: middle;
    animation: spinner-turn .8s linear infinite;
  }
  @media (prefers-reduced-motion: reduce) {
    .spinner {
      animation-duration: 2.2s;
    }
  }
  @supports (color: color-mix(in srgb, red, blue)) {
    .spinner {
      border-color: color-mix(in srgb, currentColor 25%, transparent);
      border-top-color: currentColor;
    }
  }
  @keyframes spinner-turn {
    to { transform: rotate(360deg); }
  }
</style>
