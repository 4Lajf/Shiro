<script>
  import { SUPPORTS } from '@/modules/support.js'
  export let deliveryText
</script>

<div class='update-sk d-flex flex-column' aria-hidden='true'>
  <div class='sk-label-row d-flex align-items-center justify-content-between'>
    <div class='skeloader rounded sk-fill sk-label'></div>
    {#if !SUPPORTS.isTV}
      <div class='skeloader rounded sk-fill sk-link'></div>
    {/if}
  </div>
  <div class='sk-box d-flex flex-column'>
    <div class='skeloader rounded sk-fill sk-heading'></div>
    <div class='skeloader rounded sk-fill sk-line sk-w-85'></div>
    <div class='skeloader rounded sk-fill sk-line sk-w-70'></div>
    <div class='skeloader rounded sk-fill sk-heading sk-mt'></div>
    <div class='skeloader rounded sk-fill sk-line sk-w-90'></div>
    <div class='skeloader rounded sk-fill sk-line sk-w-60'></div>
  </div>
  {#if SUPPORTS.isAndroid && deliveryText}
    <div class='sk-delivery'>{deliveryText}</div>
  {/if}
</div>

<style>
  .update-sk {
    gap: 0.75rem;
  }
  /* UpdateModal sits on var(--dark-color-light), so bars use var(--dark-color-very-light) to stay clearly visible. */
  .sk-fill {
    background: var(--dark-color-very-light);
  }
  .sk-label-row {
    gap: 1rem;
  }
  .sk-label {
    width: 8.2rem;
    height: 1.2rem;
  }
  .sk-link {
    width: 9.4rem;
    height: 1.25rem;
  }
  .sk-box {
    gap: 0.75rem;
    padding: 0.35rem 0;
  }
  .sk-heading {
    width: 11.5rem;
    height: 1.45rem;
  }
  .sk-mt {
    margin-top: 0.45rem;
  }
  .sk-line {
    height: 1.25rem;
    margin-left: 1.4rem;
  }
  .sk-w-90 { width: 84%; }
  .sk-w-85 { width: 76%; }
  .sk-w-70 { width: 62%; }
  .sk-w-60 { width: 50%; }
  .sk-delivery {
    font-size: 1.15rem;
    line-height: 1.4;
    color: hsla(var(--white-color-hsl), 0.5);
  }
</style>
