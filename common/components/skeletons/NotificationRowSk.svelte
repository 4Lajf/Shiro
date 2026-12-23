<script>
  /** @type {number} */
  export let index = -1
</script>

<!-- Same box as NotificationRow's compact row, so the list does not jump when the rows load. -->
<div class='notification-item d-flex align-items-center' class:first={index === 0} aria-hidden='true'>
  <div class='skeloader bg-ske poster-ct flex-shrink-0' />
  <div class='sk-content mw-0 flex-1'>
    <div class='d-flex align-items-center title-line'>
      <div class='skeloader bg-ske rounded sk-title' />
      <div class='skeloader bg-ske rounded sk-chip flex-shrink-0' />
    </div>
    <div class='skeloader bg-ske rounded sk-msg' />
  </div>
  <div class='skeloader bg-ske rounded sk-time flex-shrink-0' />
  <div class='sk-actions d-flex align-items-center flex-shrink-0'>
    <div class='skeloader bg-ske rounded sk-action flex-shrink-0' />
  </div>
</div>

<style>
  .notification-item {
    gap: 1.1rem;
    padding: 0.55rem 1rem;
    border-bottom: 0.1rem solid var(--hairline-subtle);
  }
  .notification-item:last-child {
    border-bottom: 0;
  }
  .poster-ct {
    width: 3.6rem;
    aspect-ratio: 152 / 220;
    border-radius: var(--media-radius, 0px);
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
    height: 1.75rem;
  }
  .sk-chip {
    width: 3.8rem;
    height: 1.7rem;
  }
  .sk-msg {
    width: min(36rem, 88%);
    height: 1.56rem;
    margin-top: 0.2rem;
  }
  .sk-time {
    width: 6.4rem;
    height: 1.4rem;
  }
  .sk-action {
    width: 3.5rem;
    height: 3.5rem;
  }
  @media (pointer: coarse) {
    .sk-msg {
      height: 1.76rem;
    }
    .sk-time {
      height: 1.55rem;
    }
    .sk-action {
      width: 4.2rem;
      height: 4.2rem;
    }
  }
  :global(:root.tv) .sk-title {
    height: 1.94rem;
  }
  :global(:root.tv) .sk-msg {
    height: 1.82rem;
  }
  @media (max-width: 576px) {
    .notification-item {
      display: grid !important;
      grid-template-columns: auto minmax(0, 1fr) auto;
      grid-template-rows: auto auto;
      align-items: center;
      column-gap: 10px;
      row-gap: 3px;
      padding: 8px 10px;
    }
    .poster-ct {
      grid-column: 1;
      grid-row: 1 / -1;
    }
    .sk-content {
      grid-column: 2;
      grid-row: 1;
    }
    .sk-time {
      grid-column: 2;
      grid-row: 2;
      justify-self: start;
    }
    .sk-actions {
      grid-column: 3;
      grid-row: 1 / -1;
    }
  }
  :global(:root.phone:not(.tv)) .sk-title {
    height: 17.5px;
  }
  :global(:root.phone:not(.tv)) .sk-chip {
    height: 16px;
  }
  :global(:root.phone:not(.tv)) .sk-msg {
    height: 16.3px;
    margin-top: 2px;
  }
  :global(:root.phone:not(.tv)) .sk-time {
    height: 13px;
  }
  :global(:root.phone:not(.tv)) .sk-action {
    width: 36px;
    height: 36px;
  }
</style>
