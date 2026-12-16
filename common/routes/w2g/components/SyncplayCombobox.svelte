<script>
  import { onDestroy } from 'svelte'
  import { ChevronDown, Trash2 } from 'lucide-svelte'

  /** @type {string} */
  export let id = ''
  /** @type {string} */
  export let label = ''
  /** @type {string} */
  export let value = ''
  /** @type {string} */
  export let placeholder = ''
  /** @type {{ label: string, value: string, custom?: boolean }[]} */
  export let options = []
  /** @type {(value: string) => void} */
  export let onDelete = () => {}
  /** @type {(value: string) => void} */
  export let onSelect = () => {}
  /** @type {(value: string) => void} */
  export let onCommit = () => {}
  /** @type {string} */
  export let error = ''
  /** @type {boolean} */
  export let initialFocus = false
  /** @type {HTMLInputElement | null} */
  export let inputEl = null

  let open = false
  /** @type {ReturnType<typeof setTimeout> | null} */
  let blurTimer = null

  function clearBlurTimer () {
    if (blurTimer != null) {
      clearTimeout(blurTimer)
      blurTimer = null
    }
  }

  function scheduleClose () {
    clearBlurTimer()
    blurTimer = setTimeout(() => {
      blurTimer = null
      open = false
    }, 120)
  }

  function keepOpenForMenu () {
    clearBlurTimer()
  }

  function toggleOpen () {
    clearBlurTimer()
    open = !open
  }

  function select (opt) {
    clearBlurTimer()
    value = opt.value
    open = false
    onSelect(opt.value)
  }

  function remove (e, optValue) {
    e?.stopPropagation?.()
    e?.preventDefault?.()
    onDelete(optValue)
  }

  onDestroy(() => {
    clearBlurTimer()
  })

  function onWindowClick (e) {
    if (!open) return
    const root = e.target?.closest?.(`[data-sp-combo="${id}"]`)
    if (!root) {
      clearBlurTimer()
      open = false
    }
  }

  function commit () {
    const v = String(value || '').trim()
    if (v) onCommit(v)
  }

  function onKeydown (e) {
    if (e.key === 'Escape') {
      e.preventDefault()
      clearBlurTimer()
      open = false
      return
    }
    if (e.key === 'Enter') {
      commit()
      clearBlurTimer()
      open = false
    }
  }
</script>

<svelte:window on:click={onWindowClick} />

<div class="sp-combo" data-sp-combo={id}>
  {#if label}
    <label class="sp-combo-label" for={id}>{label}</label>
  {/if}
  <div class="sp-combo-row">
    <input
      {id}
      bind:this={inputEl}
      class="form-control bg-dark rounded-1 h-40 border text-truncate flex-grow-1 long-input"
      class:is-invalid={Boolean(error)}
      aria-invalid={error ? 'true' : undefined}
      autofocus={initialFocus || undefined}
      bind:value
      {placeholder}
      autocomplete="off"
      spellcheck="false"
      on:focus={() => { clearBlurTimer(); open = true }}
      on:blur={() => { commit(); scheduleClose() }}
      on:keydown={onKeydown}
    />
    <button
      type="button"
      class="btn btn-square bg-dark-very-light border-0 d-flex align-items-center justify-content-center h-40 sp-combo-toggle"
      title="Show saved options"
      aria-label="Show saved options"
      on:click={toggleOpen}
      aria-expanded={open}
    >
      <ChevronDown size="1.5rem" />
    </button>
  </div>
  {#if error}
    <div class="sp-combo-error">{error}</div>
  {/if}
  {#if open && options.length}
    <div
      class="sp-combo-menu"
      role="listbox"
      tabindex="-1"
      data-focus-keep-bg
      on:mousedown|preventDefault={keepOpenForMenu}
    >
      {#each options as opt (`${opt.value}:${opt.custom ? 'c' : 'b'}`)}
        <div class="sp-combo-item">
          <button type="button" class="sp-combo-pick text-truncate" on:click={() => select(opt)}>
            {opt.label}
            {#if !opt.custom && opt.label !== opt.value}
              <span class="text-muted font-size-11 ml-5">default</span>
            {/if}
          </button>
          {#if opt.custom}
            <button
              type="button"
              class="sp-combo-del flex-shrink-0"
              title="Remove from history"
              on:mousedown|stopPropagation|preventDefault={(e) => remove(e, opt.value)}
            >
              <Trash2 size="1.25rem" />
            </button>
          {/if}
        </div>
      {/each}
    </div>
  {/if}
</div>

<style>
  .sp-combo {
    position: relative;
  }
  .sp-combo-label {
    display: block;
    font-size: 1.2rem;
    font-weight: 600;
    color: var(--dm-muted-text-color);
    margin-bottom: 0.4rem;
  }
  .sp-combo-row {
    display: flex;
    gap: 0.4rem;
    align-items: stretch;
  }
  .sp-combo-error {
    margin-top: 0.35rem;
    font-size: 1.2rem;
    color: var(--danger-ink);
  }
  .sp-combo-row input.is-invalid {
    border-color: var(--danger-fill) !important;
  }
  .sp-combo-toggle {
    width: 2.75rem !important;
    flex-shrink: 0;
  }
  .sp-combo-menu {
    position: absolute;
    z-index: 30;
    left: 0;
    right: 0;
    top: calc(100% + 0.25rem);
    max-height: 14rem;
    overflow-y: auto;
    padding: 0.25rem;
    /* The app's dropdown panel (common/css.css --tip-*). */
    background: var(--tip-bg);
    border: var(--tip-border);
    border-radius: var(--tip-radius);
    box-shadow: var(--tip-shadow);
  }
  .sp-combo-item {
    display: flex;
    align-items: center;
    gap: 0.15rem;
  }
  .sp-combo-pick {
    flex: 1;
    min-width: 0;
    text-align: left;
    border: none;
    background: transparent;
    color: inherit;
    padding: 0.55rem 0.65rem;
    border-radius: 0.3rem;
    cursor: pointer;
    font-size: 1.2rem;
  }
  .sp-combo-pick:hover {
    background: hsla(var(--white-color-hsl), 0.06);
  }
  .sp-combo-del {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2.25rem;
    height: 2.25rem;
    padding: 0;
    border: none;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.55);
    border-radius: 0.3rem;
    cursor: pointer;
    opacity: 1;
  }
  .sp-combo-del:hover {
    color: hsla(var(--white-color-hsl), 0.9);
    background: hsla(var(--white-color-hsl), 0.06);
  }
  /* Opt out of global hover scale — zooming breaks the dropdown layout */
  .sp-combo :global(button:hover),
  .sp-combo :global(button.btn-square:hover),
  .sp-combo :global(input:hover),
  .sp-combo :global(.form-control:hover),
  .sp-combo :global(.long-input:hover) {
    scale: 1 !important;
  }
  .ml-5 { margin-left: 0.4rem; }
  .flex-grow-1 { flex-grow: 1; min-width: 0; }
  .flex-shrink-0 { flex-shrink: 0; }
</style>
