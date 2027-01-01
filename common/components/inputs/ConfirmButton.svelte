<script>
  import { Check, X } from 'lucide-svelte'
  import { onDestroy, tick } from 'svelte'
  import { click } from '@/modules/lib/click.js'
  import { wasPointerInteraction } from '@/modules/lib/dialogActions.js'

  let _click = () => {}
  export { _click as click }
  export let confirmClass = 'ui-btn ui-btn-primary'
  export let confirmText = 'Confirm'
  export let confirmIcon = Check
  export let cancelClass = 'ui-btn ui-btn-quiet'
  export let cancelText = 'Cancel'
  export let cancelIcon = X
  export let primaryClass = ''
  export let actionClass = ''
  export let timeout = 5_000
  export let disabled = false
  export let dataTitle = ''
  export let title = ''

  /** @type {HTMLElement | null} */
  let root = null
  let timeoutId = null
  let intervalId = null
  let timeRemaining = timeout || 1
  $: progress = (timeRemaining / (timeout || 1)) * 100
  $: reversed = actionClass.split(/\s+/).includes('flex-row-reverse')

  const CLAZZ_TYPES = ['btn-primary', 'btn-secondary', 'btn-success', 'btn-danger', 'btn-danger-dim', 'ui-btn-primary', 'ui-btn-quiet', 'ui-btn-ghost', 'ui-btn-danger', 'ui-btn-danger-quiet', 'text-dark', 'text-primary', 'text-secondary', 'text-success', 'text-danger', 'text-muted', 'text-white']
  /**
   * Removes button type classes from a base class list when the component already defines its own button type.
   *
   * @param {string} rest Class list (e.g. from $$restProps.class).
   * @param {string} own Class list defined by the component itself.
   * @return {string} The sanitized class list with conflicting button types removed.
   */
  const sanitize = (rest = '', own = '') => {
    const ownTokens = own.split(/\s+/).filter(Boolean)
    const ownHasBtnType = ownTokens.some(c => CLAZZ_TYPES.includes(c))
    const ownHasUiBtn = ownTokens.includes('ui-btn')
    return rest
      .split(/\s+/)
      .filter(c => c && (!ownHasBtnType || !CLAZZ_TYPES.includes(c)) && (!ownHasUiBtn || (c !== 'btn' && c !== 'ui-btn')))
      .join(' ')
  }

  /** The pressed button gives way to others: the keyboard or a TV remote goes on to the first of them, not to nothing. */
  async function keepFocus() {
    if (!root?.contains(document.activeElement) || wasPointerInteraction()) return
    await tick()
    root?.querySelector('button')?.focus({ preventScroll: true })
  }

  /** A key held down repeats: the press that asked must not confirm as well. @param {KeyboardEvent} event */
  function ignoreHeld(event) {
    if (!event.repeat || event.key !== 'Enter') return
    event.preventDefault()
    event.stopPropagation()
  }

  /**
   * Starts the confirmation countdown or executes the action if confirmed.
   *
   * @param {boolean} [confirmed=false] Whether the action is confirmed.
   */
  function confirm(confirmed = false) {
    if (confirmed) {
      if (!disabled) _click()
      cleanup()
    } else {
      if (disabled) return
      keepFocus()
      intervalId = setInterval(() => timeRemaining -= 100, 100)
      timeoutId = setTimeout(cleanup, timeout)
    }
  }

  /** Clears timers and resets state. */
  function cleanup() {
    keepFocus()
    timeRemaining = timeout || 1
    clearTimeout(timeoutId)
    timeoutId = null
    clearInterval(intervalId)
    intervalId = null
  }

  /** Clears timers on component destroy. */
  onDestroy(cleanup)
</script>

{#if timeoutId === null}
  <div bind:this={root} class='d-contents'>
    <button type='button' class='{$$restProps.class || ``} {primaryClass}' title={title || dataTitle || undefined} {disabled} use:click={() => confirm()}>
      <slot />
    </button>
  </div>
{:else}
  <div bind:this={root} class='{actionClass} position-relative action-container d-contents' role='presentation' on:keydown|capture={ignoreHeld}>
    <button type='button' class='{sanitize($$restProps.class, confirmClass)} {!confirmClass.includes(`w-auto`) ? `w-full` : ``} d-flex align-items-center justify-content-center position-relative overflow-hidden border-0 {confirmClass.replace(`w-auto`, ``)}' {disabled} use:click={() => confirm(true)}>
      {#if confirmIcon}
        <svelte:component this={confirmIcon} size='2rem' strokeWidth='3'/>
      {/if}
      {#if confirmText}
        <span class:ml-5={confirmIcon && !confirmClass.includes('ui-btn') && !($$restProps.class || '').includes('ui-btn')}>{confirmText}</span>
      {/if}
      <div class='position-absolute left-0 bottom-0 progress-bar' style='width: {reversed ? Math.max((progress - 50) * 2, 0) : Math.min(progress * 2, 100)}%'></div>
    </button>
    <button type='button' class='{sanitize($$restProps.class, cancelClass)} {!cancelClass.includes(`w-auto`) ? `w-full` : ``} d-flex align-items-center justify-content-center position-relative overflow-hidden border-0 {cancelClass.replace(`w-auto`, ``)}' {disabled} use:click={cleanup}>
      {#if cancelIcon}
        <svelte:component this={cancelIcon} size='2rem' strokeWidth='3'/>
      {/if}
      {#if cancelText}
        <span class:ml-5={cancelIcon && !cancelClass.includes('ui-btn') && !($$restProps.class || '').includes('ui-btn')}>{cancelText}</span>
      {/if}
      <div class='position-absolute left-0 bottom-0 progress-bar' style='width: {reversed ? Math.min(progress * 2, 100) : Math.max((progress - 50) * 2, 0)}%'></div>
    </button>
  </div>
{/if}

<style>
  .progress-bar {
    height: 2px;
    background: var(--warning-color);
    transition: width 0.1s linear;
  }
  .action-container {
    gap: 0.5rem;
  }
</style>