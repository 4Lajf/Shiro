<script>
  /** @type {number} */
  export let index = -1
</script>

<!-- Same box as NotificationCard's compact row, so the list does not jump when the rows load. -->
<div class='notification-item d-flex align-items-center' class:first={index === 0}>
  <div class='skeloader bg-ske poster-ct flex-shrink-0'/>
  <div class='mw-0 flex-1'>
    <div class='skeloader bg-ske h-15 rounded w-300 mw-full'/>
    <div class='skeloader bg-ske h-10 rounded mt-10 w-400 mw-full'/>
  </div>
  <div class='skeloader bg-ske h-10 rounded w-80 flex-shrink-0'/>
  <div class='skeloader bg-ske h-30 rounded w-30 flex-shrink-0'/>
</div>

<style>
  .notification-item {
    gap: 1.1rem;
    padding: 0.55rem 1rem;
    border-bottom: 0.1rem solid hsla(0, 0%, 100%, 0.05);
  }
  .notification-item:last-child {
    border-bottom: 0;
  }
  .poster-ct {
    width: 3.6rem;
    aspect-ratio: 152 / 220;
    border-radius: 0.3rem;
  }
</style>
