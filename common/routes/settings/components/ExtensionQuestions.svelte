<script>
  /**
   * The extensions' questions that still wait for an answer ("Update …?", "… changed"), each with the two buttons its pop-up
   * message had (extensionQuestionsCore.js). Nothing is drawn when none waits.
   */
  import { click } from '@/modules/lib/click.js'
  import { waitingQuestions, extensionQuestions } from '@/modules/extensions/extensionQuestions.js'

  /**
   * Inline UI Kit seam (R339): renders fixture extension approval questions without mutating real extension pins/approvals.
   * @type {null | { questions: Array<{ id: number, kind: string, title: string, description: string, yes: string, no: string }>, onAnswer?: (id: number, yes: boolean) => void }}
   */
  export let kit = null

  $: items = kit ? (kit.questions || []) : $waitingQuestions

  function respond (id, yes) {
    if (kit) {
      kit.onAnswer?.(id, yes)
      return
    }
    extensionQuestions.answer(id, yes)
  }
</script>

{#each items as question (question.id)}
  <div class='card m-0 p-15 mb-10 bg-dark-light border ext-question' role='group' aria-label={question.title}>
    <div class='d-flex flex-column flex-md-row align-items-md-center'>
      <div class='mr-md-20 mb-10 mb-md-0'>
        <div class='font-size-18 font-weight-bold text-break-word ext-question-title'>{question.title}</div>
        <div class='text-muted text-break-word ext-question-text'>{question.description}</div>
      </div>
      <div class='d-flex ml-md-auto flex-shrink-0 ext-question-buttons'>
        <button type='button' class='btn bg-transparent shadow-none border-0 text-muted ext-question-no' use:click={() => respond(question.id, false)}>{question.no}</button>
        <button type='button' class='btn bg-dark-very-light text-white shadow-none border-0 ext-question-yes' use:click={() => respond(question.id, true)}>{question.yes}</button>
      </div>
    </div>
  </div>
{/each}

<style>
  .ext-question-buttons {
    gap: 1rem;
  }
  .ext-question-buttons .btn {
    min-width: 12rem;
    white-space: nowrap;
  }
  .ext-question-no:hover,
  .ext-question-no:focus-visible {
    color: var(--white-color) !important;
  }
  .ext-question-yes:hover,
  .ext-question-yes:focus-visible {
    filter: brightness(1.25);
  }
</style>
