<script>
  /** @type {number} */
  export let index = -1
</script>

<!-- Same box as NotificationRow's compact row, so the list does not jump when the rows load. -->
<div class='notification-item d-flex align-items-center' class:first={index === 0} aria-hidden='true'>
  <div class='skeloader bg-ske poster-ct flex-shrink-0' />
  <div class='mw-0 flex-1'>
    <div class='d-flex align-items-center title-line'>
      <div class='skeloader bg-ske rounded sk-title' />
      <div class='skeloader bg-ske rounded sk-chip flex-shrink-0' />
    </div>
    <div class='skeloader bg-ske rounded sk-msg' />
  </div>
  <div class='skeloader bg-ske rounded sk-time flex-shrink-0' />
  <div class='skeloader bg-ske rounded sk-action flex-shrink-0' />
</div>

<style>
  .notification-item {
    gap: 1.1rem;
    padding: 0.55rem 1rem;
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl), 0.05);
  }
  .notification-item:last-child {
    border-bottom: 0;
  }
  .poster-ct {
    width: 3.6rem;
    aspect-ratio: 152 / 220;
    border-radius: 0.3rem;
  }
  @supports not (aspect-ratio: 1) {
    .poster-ct {
      height: 5.21rem;
    }
  }
  .title-line {
    gap: 0.6rem;
    min-width: 0;
  }
  .sk-title {
    width: min(24rem, 68%);
    height: 1.45rem;
  }
  .sk-chip {
    width: 3.8rem;
    height: 1.7rem;
  }
  .sk-msg {
    width: min(36rem, 88%);
    height: 1.2rem;
    margin-top: 0.45rem;
  }
  .sk-time {
    width: 6.4rem;
    height: 1.15rem;
  }
  .sk-action {
    width: 3.5rem;
    height: 3.5rem;
  }
  @media (pointer: coarse) {
    .sk-action {
      width: 4.2rem;
      height: 4.2rem;
    }
  }
</style>
