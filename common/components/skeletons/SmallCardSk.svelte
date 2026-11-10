<script>

  export let variables = null
  let _variables = variables
</script>
<div class='d-flex px-md-10 px-sm-5 px-5 py-10 wrapper content-visibility-auto'>
  <div class='item load-in d-flex flex-column h-full small-card'>
    {#if _variables?.scheduleList}
      <div class='d-flex flex-column align-items-center w-full pb-13'>
        <div class='skeloader rounded bg-ske h-15 w-100 mt-5'/>
      </div>
    {/if}
    <div class='img w-full rounded skeloader bg-ske'/>
    <div class='skeloader rounded bg-ske h-10 w-150 mt-15'/>
    <div class='skeloader rounded bg-ske h-10 w-100 mt-15'/>
  </div>
</div>

<style>
  .img {
    width: 100%;
    aspect-ratio: 230/331;
  }
  .item {
    width: 100%;
    aspect-ratio: 152/296;
  }
</style>
