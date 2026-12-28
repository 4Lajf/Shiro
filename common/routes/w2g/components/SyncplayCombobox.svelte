<script>
  import { onDestroy } from 'svelte'
  import { ChevronDown, Trash2 } from 'lucide-svelte'
  import { cutText } from '@/modules/lib/cutText.js'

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
      class="ui-input sp-combo-input text-truncate flex-grow-1"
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
      class="ui-btn ui-btn-quiet ui-btn-icon sp-combo-toggle"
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
          <button type="button" data-focus-tier="row" class="sp-combo-pick text-truncate" on:click={() => select(opt)}>
            <span class="d-block text-truncate" use:cutText>{opt.label}
            {#if !opt.custom && opt.label !== opt.value}
              <span class="text-muted font-size-11 ml-5">default</span>
            {/if}</span>
          </button>
          {#if opt.custom}
            <button
              type="button"
              class="ui-btn ui-btn-ghost ui-btn-icon sp-combo-del flex-shrink-0"
              title="Remove from history"
              aria-label="Remove from history"
              on:click|stopPropagation={(e) => remove(e, opt.value)}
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
  .sp-combo-input {
    --ui-input-height: 4rem;
  }
  .sp-combo-row input.is-invalid {
    border-color: var(--danger-ink) !important;
  }
  .sp-combo-toggle {
    --ui-btn-height: 4rem;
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
    border-radius: var(--base-border-radius, 0.4rem);
    cursor: pointer;
    font-size: 1.2rem;
  }
  .sp-combo-pick:hover {
    background: hsla(var(--white-color-hsl), 0.06);
  }
  .sp-combo-del {
    --ui-btn-height: 2.25rem;
    --ui-btn-radius: var(--base-border-radius, 0.4rem);
  }
  .flex-grow-1 { flex-grow: 1; min-width: 0; }
  .flex-shrink-0 { flex-shrink: 0; }
</style>
