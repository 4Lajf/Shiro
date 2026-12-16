<script>
  // The warning before signing in while a list is kept on this PC (R344; words and the question: modules/localList/words.js). Shown in
  // the sign-in window (ProfilesModal.svelte) while its sign-in waits for the answer: Sign in goes on, Cancel keeps you signed out.
  import { click } from '@/modules/lib/click.js'
  import { signInAsk, answerSignIn, warningText, WARNING_TITLE, WARNING_GO, WARNING_STOP } from '@/modules/localList/words.js'
  import { onDestroy } from 'svelte'

  /** UI Kit seam (R339): shows the warning with fixture service without reading or writing `signInAsk`. @type {null | { service: string, onAnswer?: (go: boolean) => void }} */
  export let kit = null

  $: active = kit || $signInAsk

  // The sign-in window closed with the warning open: no answer is a Cancel.
  onDestroy(() => { if (!kit && signInAsk.value) answerSignIn(false) })

  function choose (go) {
    if (kit) {
      kit.onAnswer?.(go)
      return
    }
    answerSignIn(go)
  }
</script>

{#if active}
  <div class='local-list-warning w-full' role='alertdialog' aria-labelledby='local-list-warning-title' aria-describedby='local-list-warning-text'>
    <div id='local-list-warning-title' class='warning-title'>{WARNING_TITLE}</div>
    <div id='local-list-warning-text' class='warning-text text-muted pre-wrap'>{warningText(active.service)}</div>
    <div class='warning-actions'>
      <button type='button' class='btn warning-btn warning-btn-cancel border-0' use:click={() => choose(false)}>{WARNING_STOP}</button>
      <button type='button' class='btn btn-secondary warning-btn warning-btn-go text-dark font-weight-bold border-0' use:click={() => choose(true)}>{WARNING_GO}</button>
    </div>
  </div>
{/if}

<style>
  .local-list-warning {
    width: 100%;
    padding: 0.4rem 0 0.8rem;
    text-align: left;
  }
  .warning-title {
    font-size: 1.65rem;
    font-weight: 700;
    color: hsl(var(--white-color-hsl));
    margin-bottom: 0.7rem;
  }
  .warning-text {
    font-size: 1.35rem;
    line-height: 1.48;
    margin-bottom: 1.8rem;
  }
  .warning-actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.8rem;
  }
  .warning-btn {
    height: 3.6rem;
    padding: 0 1.4rem;
    border-radius: var(--base-border-radius, 0.4rem);
    font-size: 1.35rem;
    font-weight: 600;
  }
  .warning-btn-cancel {
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.9);
  }
  .warning-btn-cancel:hover {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  :global(:root.phone:not(.tv)) .local-list-warning {
    padding: 2px 0 4px;
  }
  :global(:root.phone:not(.tv)) .warning-title {
    font-size: 15px;
    margin-bottom: 6px;
  }
  :global(:root.phone:not(.tv)) .warning-text {
    font-size: 13.5px;
    margin-bottom: 16px;
  }
  :global(:root.phone:not(.tv)) .warning-actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  :global(:root.phone:not(.tv)) .warning-btn {
    height: 44px;
    min-height: 44px;
    font-size: 14px;
  }
  :global(:root.phone:not(.tv):not(.gamepad-nav)) .warning-btn:focus {
    outline: none !important;
    box-shadow: none !important;
  }
</style>
