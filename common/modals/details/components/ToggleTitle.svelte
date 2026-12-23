<script>
  export let title
</script>
<div class='w-full d-flex flex-row align-items-center pt-10 text-white {$$restProps.class}'>
  <div class='title font-size-18 font-weight-bold pr-15 text-nowrap'>{title}</div>
  <hr class='w-full' />
</div>

<style>
  @media (hover: hover) and (pointer: fine) {
    .more:hover {
      color: var(--dm-link-text-color-hover) !important;
    }
  }
</style>
