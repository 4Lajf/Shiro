<script>
  // The warning before signing in while a list is kept on this PC (R344; words and the question: modules/localList/words.js). Shown in
  // the sign-in window (ProfilesModal.svelte) while its sign-in waits for the answer: Sign in goes on, Cancel keeps you signed out.
  import { click } from '@/modules/lib/click.js'
  import { signInAsk, answerSignIn, warningText, WARNING_TITLE, WARNING_GO, WARNING_STOP } from '@/modules/localList/words.js'
  import { onDestroy } from 'svelte'

  // The sign-in window closed with the warning open: no answer is a Cancel.
  onDestroy(() => { if (signInAsk.value) answerSignIn(false) })
</script>

{#if $signInAsk}
  <div class='local-list-warning bg-dark-light rounded p-20 mb-20 w-full' role='alertdialog' aria-labelledby='local-list-warning-title' aria-describedby='local-list-warning-text'>
    <div id='local-list-warning-title' class='font-size-18 font-weight-bold mb-10'>{WARNING_TITLE}</div>
    <div id='local-list-warning-text' class='text-muted pre-wrap mb-20'>{warningText($signInAsk.service)}</div>
    <div class='d-flex justify-content-end'>
      <button type='button' class='btn btn-secondary mr-10' use:click={() => answerSignIn(false)}>{WARNING_STOP}</button>
      <button type='button' class='btn btn-primary' use:click={() => answerSignIn(true)}>{WARNING_GO}</button>
    </div>
  </div>
{/if}

<style>
  .local-list-warning {
    max-width: 35rem;
  }
</style>
