<script>
  import { SUPPORTS } from '@/modules/support.js'
  export let deliveryText
</script>

<div class='update-sk d-flex flex-column'>
  <div class='skeloader rounded bg-ske sk-label'></div>
  <div class='sk-box d-flex flex-column'>
    <div class='skeloader rounded bg-ske sk-heading'></div>
    <div class='skeloader rounded bg-ske sk-line sk-w-85'></div>
    <div class='skeloader rounded bg-ske sk-line sk-w-70'></div>
    <div class='skeloader rounded bg-ske sk-heading sk-mt'></div>
    <div class='skeloader rounded bg-ske sk-line sk-w-90'></div>
    <div class='skeloader rounded bg-ske sk-line sk-w-60'></div>
  </div>
  {#if SUPPORTS.isAndroid && deliveryText}
    <div class='sk-delivery'>{deliveryText}</div>
  {/if}
</div>

<style>
  .update-sk {
    gap: 0.7rem;
  }
  .sk-label {
    width: 8rem;
    height: 1.2rem;
  }
  .sk-box {
    gap: 0.75rem;
    padding: 0.35rem 0;
  }
  .sk-heading {
    width: 11rem;
    height: 1.5rem;
  }
  .sk-mt {
    margin-top: 0.4rem;
  }
  .sk-line {
    height: 1.3rem;
    margin-left: 1rem;
  }
  .sk-w-90 { width: 88%; }
  .sk-w-85 { width: 80%; }
  .sk-w-70 { width: 66%; }
  .sk-w-60 { width: 54%; }
  .sk-delivery {
    font-size: 1.15rem;
    line-height: 1.4;
    color: rgba(232, 232, 234, 0.5);
  }
</style>
