<script>
  export let title = ''
  export let description = ''
  /** When true, title/description stack above the controls (full-width forms). */
  export let stacked = false
</script>
<div class='bg-dark-light rounded px-20 py-10 d-flex mb-15 wm-1200 w-full {stacked ? "flex-column align-items-stretch" : "flex-column flex-md-row align-items-md-center justify-content-between"} {$$restProps.class || ""}'>
  <div class='{stacked ? "mb-10" : "mr-md-80 mb-5 mb-md-0"}'>
    <div class='font-size-16 font-weight-semi-bold'>
      {title}
    </div>
    <div class='text-muted pre-wrap'>
      {description}
    </div>
  </div>
  <slot />
</div>