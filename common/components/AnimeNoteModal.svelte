<script>
  // The note editor: one window for the whole app, opened for a show from its page, its right-click menu or the Library's side
  // panel (`openNoteEditor`). A note is one short line (the chip on the show's cards) and, when wanted, more lines under it.
  // A line used before is one press: no typing, which on a TV means no on-screen keyboard.
  import { onDestroy } from 'svelte'
  import { X, ChevronDown, StickyNote } from 'lucide-svelte'
  import { registerBackOverlay } from '@/modules/navigation.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { scrimFade, modalPop, smoothSlide } from '@/modules/motion.js'
  import { dialogPortal as portal } from '@/modules/lib/dialogActions.js'
  import {
    MAX_NOTE_LENGTH,
    noteEditorState,
    closeNoteEditor,
    saveAnimeNote,
    getKnownNoteLabels,
    parseAnimeNote,
    composeAnimeNote,
    normalizeNoteKey,
    liveNoteOf
  } from '@/modules/animeNotes.js'

  const SUGGESTIONS_SHOWN = 8
  // Read more than are shown, so typing can find a line that is not among the most used.
  const SUGGESTIONS_READ = 40

  /** @type {any} */
  let media = null
  let label = ''
  let details = ''
  let detailsOpen = false
  /** The show's note as it was when the editor opened, written the way a save writes it. */
  let original = ''
  /** The label was typed in: only then do the suggestions narrow to it. */
  let typed = false
  let saving = false
  /** @type {Array<{ label: string, key: string, count: number, hue: { name: string, hex: string } }>} */
  let known = []
  let openedAt = 0
  /** @type {HTMLInputElement | null} */
  let labelEl = null

  $: open = !!$noteEditorState?.media
  $: if ($noteEditorState?.media && $noteEditorState.openedAt !== openedAt) start($noteEditorState)
  $: if (!open && openedAt) openedAt = 0

  /** @param {{ media: any, openedAt: number }} state */
  function start (state) {
    openedAt = state.openedAt
    media = state.media
    const parsed = parseAnimeNote(liveNoteOf(media))
    original = composeAnimeNote(parsed.label, parsed.details)
    label = parsed.label
    details = parsed.details
    detailsOpen = !!parsed.details
    typed = false
    saving = false
    known = getKnownNoteLabels([], { limit: SUGGESTIONS_READ })
  }

  $: title = media ? (anilistClient.title(media) || 'This show') : ''
  $: hadNote = !!original
  $: labelKey = normalizeNoteKey(label)
  $: suggestions = known
    .filter((item) => !typed || !labelKey || item.key.includes(labelKey))
    .slice(0, SUGGESTIONS_SHOWN)
  // The other lines are kept while their field is folded away: folding hides them, it does not delete them.
  $: composed = composeAnimeNote(label, details)
  $: canSave = !saving && (hadNote || !!composed)

  function close () {
    if (saving) return
    closeNoteEditor()
  }

  /** @param {string} text the whole note; '' takes it away */
  async function save (text) {
    if (saving || !media) return
    if (text === original) {
      closeNoteEditor()
      return
    }
    saving = true
    const show = media
    try {
      const res = await saveAnimeNote(show, text)
      if (!res?.ok) return
      closeNoteEditor()
    } finally {
      saving = false
    }
  }

  /** A line used before: it becomes the note's first line (the other lines stay), saved at once. @param {string} text */
  function pick (text) {
    label = text
    typed = false
    save(composeAnimeNote(text, details))
  }

  function toggleDetails () {
    detailsOpen = !detailsOpen
  }

  /** @param {KeyboardEvent} event */
  function onLabelKey (event) {
    if (event.key !== 'Enter' || event.isComposing) return
    event.preventDefault()
    if (canSave) save(composed)
  }

  /** Ctrl + Enter saves from the larger field, where Enter alone is a new line. @param {KeyboardEvent} event */
  function onDetailsKey (event) {
    if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return
    event.preventDefault()
    if (canSave) save(composed)
  }

  // Where the keyboard and the remote start: on a TV the first line used before (one press tags the show), else a non-input
  // button so we never call raw `.focus()` on a text `<input>` on TV (which bypasses dpadNavigate's deferred-edit guard and pops
  // up the Android TV IME); on desktop/phone, focus the label input.
  function focusStart (node) {
    requestAnimationFrame(() => {
      if (!node.isConnected) return
      let target = labelEl
      if (SUPPORTS.isTV) {
        target = node.querySelector('.suggestion[data-dpad-entry]') ||
          node.querySelector('.note-body button:not([disabled])') ||
          node.querySelector('.note-close')
      }
      if (target instanceof HTMLElement) {
        target.focus({ preventScroll: true })
        if (target === labelEl) labelEl?.select()
      }
    })
  }

  // Escape closes this window only: caught before the show's page or any other window under it hears it.
  function onKey (/** @type {KeyboardEvent} */ event) {
    if (!open || event.key !== 'Escape') return
    event.stopImmediatePropagation()
    event.preventDefault()
    close()
  }

  let unregBack = null
  $: if (open) {
    if (!unregBack) unregBack = registerBackOverlay(() => { close(); return true })
  } else if (unregBack) {
    unregBack()
    unregBack = null
  }
  onDestroy(() => { unregBack?.(); unregBack = null })
</script>

<svelte:window on:keydown|capture={onKey} />
{#if open && media}
  <!-- 'modal show': keeps TV-remote / keyboard arrow focus inside the window (click.js). -->
  <div class='note-layer modal show' use:portal>
    <button
      type='button'
      class='note-scrim'
      tabindex='-1'
      aria-label='Close'
      out:scrimFade|global={{ duration: 160 }}
      on:click={close}
    ></button>
    {#key openedAt}
      <div
        class='note-dialog'
        role='dialog'
        aria-modal='true'
        aria-label='Note for {title}'
        out:modalPop|global={{ duration: 190, sheetOnPhone: true, out: true }}
        use:focusStart
      >
        {#if $phoneLayout}
          <button type='button' class='phone-note-handle-wrap' aria-label='Close' on:click={close}>
            <span class='phone-note-handle' aria-hidden='true'></span>
          </button>
        {/if}
        <header class='note-head d-flex align-items-center'>
          <span class='note-head-icon d-flex flex-shrink-0' aria-hidden='true'><StickyNote size='1.7rem' /></span>
          <div class='note-title text-truncate' title={title} data-tip-overflow>{title}</div>
          <button type='button' class='note-close tv-focus-pill d-flex align-items-center justify-content-center flex-shrink-0 pointer' aria-label='Close' title='Close' on:click={close}><X size='1.65rem' strokeWidth='2.5' /></button>
        </header>

        <div class='note-body'>
          <input
            type='text'
            class='note-field'
            aria-label='Note'
            placeholder='e.g. With Sarah'
            autocomplete='off'
            spellcheck='false'
            maxlength={MAX_NOTE_LENGTH}
            bind:this={labelEl}
            bind:value={label}
            on:input={() => { typed = true }}
            on:keydown={onLabelKey} />

          {#if suggestions.length}
            <div class='note-section'>
              <div class='note-caption'>Used before</div>
              <div class='suggestions d-flex flex-wrap'>
                {#each suggestions as item, index (item.key)}
                  <button
                    type='button'
                    class='suggestion tv-focus-pill pointer'
                    class:on={item.key === labelKey}
                    style:--note-hue={item.hue.hex}
                    aria-pressed={item.key === labelKey}
                    data-dpad-entry={index === 0 ? '' : undefined}
                    disabled={saving}
                    on:click={() => pick(item.label)}
                  ><span class='text-truncate'>{item.label}</span></button>
                {/each}
              </div>
            </div>
          {/if}

          <div class='note-section'>
            <button type='button' class='details-toggle tv-focus-pill d-inline-flex align-items-center pointer' class:on={detailsOpen} aria-expanded={detailsOpen} on:click={toggleDetails}>
              <ChevronDown size='1.5rem' class='details-chevron' />
              <span>{details.trim() ? 'Details' : 'Add details'}</span>
            </button>
            {#if detailsOpen}
              <textarea
                transition:smoothSlide={{ duration: 170 }}
                class='note-field note-details'
                aria-label='Details'
                rows='3'
                maxlength={MAX_NOTE_LENGTH}
                bind:value={details}
                on:keydown={onDetailsKey}></textarea>
            {/if}
          </div>
        </div>

        <footer class='note-foot d-flex align-items-center'>
          {#if hadNote}
            <button type='button' class='note-btn danger-quiet tv-focus-danger pointer' disabled={saving} on:click={() => save('')}>Clear</button>
          {/if}
          <button type='button' class='note-btn quiet tv-focus-pill pointer ml-auto' disabled={saving} on:click={close}>Cancel</button>
          <button type='button' class='note-btn primary tv-focus-cta pointer' disabled={!canSave} on:click={() => save(composed)}>Save</button>
        </footer>
      </div>
    {/key}
  </div>
{/if}

<style>
  .note-layer.modal.show {
    background: none;
    transition: none;
    overflow: visible;
  }
  .note-layer {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 100000;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 4.4rem 1.6rem 1.6rem;
    cursor: auto;
  }
  .note-scrim {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    padding: 0;
    border: 0;
    background: hsla(var(--black-color-hsl), 0.68);
    cursor: default;
    animation: note-scrim-in .15s ease;
  }
  /* Aligned with Shiru's Design Canvas (docs/design-canvas.md) and Scoring.svelte / DialogShell.svelte:
     --dark-color-light modal surface, recessed --dark-color inputs, outline-less rounded-rectangle buttons, plain fills. */
  .note-dialog {
    position: relative;
    display: flex;
    flex-direction: column;
    width: min(46rem, 100%);
    max-height: 100%;
    overflow: hidden;
    border: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.08);
    border-radius: 0.6rem;
    background: var(--dark-color-light);
    box-shadow: 0 1.4rem 4rem hsla(var(--black-color-hsl), 0.62);
    color: hsla(var(--white-color-hsl), 0.9);
    text-align: left;
    white-space: normal;
    animation: note-in .18s cubic-bezier(.2, .8, .2, 1);
  }
  @keyframes note-scrim-in {
    from { opacity: 0; }
    to { opacity: 1; }
  }
  @keyframes note-in {
    from { opacity: 0; transform: translateY(.8rem) scale(.98); }
    to { opacity: 1; transform: none; }
  }
  :global(:root.tv) .note-scrim,
  :global(:root.tv) .note-dialog {
    animation: none !important;
  }
  /* No button of the window grows under the pointer: each answers with its own fill. */
  .note-layer button:hover {
    scale: 1;
  }
  /* Desktop keyboard focus uses Shiru's plain lighter fill (R6), never the legacy blue inset ring. */
  :global(:root:not(.tv):not(.phone):not(.gamepad-nav)) .note-dialog button:focus-visible {
    box-shadow: none !important;
  }

  .note-head {
    flex: none;
    gap: .9rem;
    padding: 1.5rem 1.4rem 1.2rem 1.8rem;
  }
  .note-head-icon {
    color: hsla(var(--white-color-hsl), 0.55);
  }
  .note-title {
    flex: 1 1 0;
    min-width: 0;
    font-size: 1.65rem;
    font-weight: 700;
    line-height: 1.3;
    color: hsl(var(--white-color-hsl));
  }
  .note-close {
    width: 3.2rem;
    height: 3.2rem;
    padding: 0;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.68);
    transition: background-color .14s ease, color .14s ease;
  }
  .note-close:hover, .note-close:focus-visible {
    background: var(--dark-color-very-light);
    color: hsl(var(--white-color-hsl));
  }

  .note-body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: .2rem 1.8rem 1.8rem;
  }
  .note-section {
    margin-top: 1.4rem;
  }
  .note-caption {
    margin-bottom: .7rem;
    font-size: 1.25rem;
    font-weight: 600;
    line-height: 1.5rem;
    color: hsla(var(--white-color-hsl), 0.58);
  }
  .note-field {
    display: block;
    width: 100%;
    height: 3.8rem;
    margin: 0;
    padding: 0 1.2rem;
    border: var(--base-border-width, 1px) solid transparent;
    border-radius: var(--base-border-radius, 0.4rem);
    outline: none;
    appearance: none;
    background-color: var(--dark-color);
    color: hsl(var(--white-color-hsl));
    font-family: inherit;
    font-size: 1.35rem;
    color-scheme: dark;
    transition: background-color .14s ease, border-color .14s ease;
  }
  .note-field::placeholder {
    color: hsla(var(--white-color-hsl), 0.36);
  }
  .note-field:hover {
    border-color: hsla(var(--white-color-hsl), 0.1);
  }
  .note-field:focus,
  .note-field:focus-visible {
    border-color: hsla(var(--white-color-hsl), 0.22);
  }
  .note-details {
    height: auto;
    min-height: 8.4rem;
    max-height: 24rem;
    margin-top: .8rem;
    padding: .9rem 1.2rem;
    line-height: 1.5;
    resize: vertical;
  }
  .note-details::-webkit-resizer {
    background: linear-gradient(135deg, transparent 0 52%, hsla(var(--white-color-hsl), 0.22) 52% 60%, transparent 60% 72%, hsla(var(--white-color-hsl), 0.22) 72% 80%, transparent 80%);
  }

  /* A line used before, in the colour its chip has on the show's cards. */
  .suggestions {
    gap: .7rem;
  }
  .suggestion {
    --note-hue: #919eb0;
    display: inline-flex;
    align-items: center;
    min-width: 0;
    max-width: 100%;
    height: 3.2rem;
    padding: 0 1.1rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsla(var(--white-color-hsl), 0.12);
    color: hsl(var(--white-color-hsl));
    font-family: inherit;
    font-size: 1.3rem;
    font-weight: 600;
    line-height: 1.3;
    transition: background-color .14s ease, color .14s ease;
  }
  .suggestion:not([disabled]):hover, .suggestion.on {
    background: hsla(var(--white-color-hsl), 0.24);
    color: hsl(var(--white-color-hsl));
  }
  .suggestion:focus-visible {
    background: hsla(var(--white-color-hsl), 0.24);
    color: hsl(var(--white-color-hsl));
  }
  @supports (color: color-mix(in srgb, red 50%, transparent)) {
    .suggestion {
      background: color-mix(in srgb, var(--note-hue) 16%, transparent);
      color: color-mix(in srgb, var(--note-hue) 55%, hsl(var(--white-color-hsl)));
    }
    .suggestion:not([disabled]):hover, .suggestion.on {
      background: color-mix(in srgb, var(--note-hue) 34%, transparent);
    }
    .suggestion:focus-visible {
      background: color-mix(in srgb, var(--note-hue) 34%, transparent);
    }
  }
  .suggestion[disabled] {
    opacity: .5;
    cursor: default;
  }

  .details-toggle {
    gap: .45rem;
    height: 2.8rem;
    margin-left: -.55rem;
    padding: 0 .85rem 0 .55rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.64);
    font-family: inherit;
    font-size: 1.3rem;
    font-weight: 600;
    line-height: 1;
    transition: background-color .14s ease, color .14s ease;
  }
  .details-toggle:hover {
    background: hsla(var(--white-color-hsl), 0.07);
    color: hsl(var(--white-color-hsl));
  }
  .details-toggle:focus-visible {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .details-toggle.on {
    color: hsla(var(--white-color-hsl), 0.86);
  }
  .details-toggle.on:hover {
    background: hsla(var(--white-color-hsl), 0.07);
    color: hsl(var(--white-color-hsl));
  }
  .details-toggle :global(.details-chevron) {
    flex-shrink: 0;
    transform: rotate(-90deg);
    transition: transform .15s ease;
  }
  .details-toggle.on :global(.details-chevron) {
    transform: rotate(0deg);
  }

  .note-foot {
    flex: none;
    gap: .8rem;
    padding: 1.2rem 1.8rem 1.5rem;
    border-top: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.06);
  }
  .note-btn {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    height: 3.4rem;
    padding: 0 1.5rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    font-family: inherit;
    font-size: 1.35rem;
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
    transition: background-color .14s ease, color .14s ease, opacity .14s ease;
  }
  .note-btn[disabled] {
    opacity: .4;
    cursor: default;
  }
  .note-btn.primary {
    min-width: 8.8rem;
    background: hsl(var(--white-color-hsl));
    color: hsl(var(--dark-color-hsl));
  }
  .note-btn.primary:not([disabled]):hover, .note-btn.primary:not([disabled]):focus-visible {
    background: hsla(var(--white-color-hsl), 0.86);
  }
  .note-btn.primary[disabled] {
    opacity: 1;
    background: var(--dark-color);
    color: hsla(var(--white-color-hsl), 0.34);
    cursor: default;
  }
  .note-btn.quiet {
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.9);
  }
  .note-btn.quiet:not([disabled]):hover, .note-btn.quiet:not([disabled]):focus-visible {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .note-btn.danger-quiet {
    background: hsla(var(--danger-fill-hsl), 0.16);
    color: var(--danger-ink);
  }
  .note-btn.danger-quiet:not([disabled]):hover, .note-btn.danger-quiet:not([disabled]):focus-visible {
    background: hsla(var(--danger-fill-hsl), 0.28);
    color: var(--danger-ink);
  }

  /* A phone: a sheet along the bottom of the screen, under the thumb. */
  @media (max-width: 640px) {
    .note-layer {
      align-items: flex-end;
      padding: 4.4rem 0 0;
    }
    .note-dialog {
      width: 100%;
      border-right: 0;
      border-bottom: 0;
      border-left: 0;
      border-radius: 1.2rem 1.2rem 0 0;
      padding-bottom: max(var(--safe-area-navigation-bottom, 0px), var(--safe-area-gesture-bottom, 0px));
      animation-name: note-sheet-in;
    }
    .note-head {
      padding: 1.6rem 1rem 1.2rem 1.6rem;
    }
    .note-body {
      padding: .4rem 1.6rem 1.6rem;
    }
    .note-foot {
      padding: 1.2rem 1.6rem 1.4rem;
    }
  }
  @keyframes note-sheet-in {
    from { opacity: 0; transform: translateY(2.4rem); }
    to { opacity: 1; transform: none; }
  }
  /* A finger: fields, chips and buttons a finger's size. */
  @media (pointer: coarse) {
    .note-field:not(.note-details) {
      height: 5rem;
    }
    .note-close {
      width: var(--button-height, 3.4rem);
      height: var(--button-height, 3.4rem);
    }
    .note-btn {
      height: max(3.8rem, var(--button-height, 3.8rem));
    }
    .suggestion {
      height: 4rem;
      font-size: 1.4rem;
    }
    .details-toggle {
      height: 4rem;
      font-size: 1.4rem;
    }
    .note-caption {
      font-size: 1.3rem;
    }
  }
  /* A TV: read from the sofa + native TV Tier 2/3 focus treatments. */
  :global(:root.tv) .suggestion, :global(:root.tv) .details-toggle {
    font-size: 1.45rem;
  }
  :global(:root.tv) .details-toggle {
    padding: 0 0.85rem;
    border-radius: 0.5rem;
  }
  :global(:root.tv) .note-caption {
    font-size: 1.35rem;
  }
  :global(:root.tv) .note-close,
  :global(:root.tv) .suggestion,
  :global(:root.tv) .details-toggle,
  :global(:root.tv) .note-btn {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), opacity 140ms ease, background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .note-close:focus,
  :global(:root.gamepad-nav) .note-close:focus {
    border-radius: 0.5rem !important;
    box-shadow: var(--tv-shadow-disc) !important;
    transform: scale(var(--tv-scale-icon, 1.12));
  }
  :global(:root.tv) .note-btn.primary[disabled] {
    opacity: 0.4 !important;
  }
  :global(:root.tv) .note-btn.primary:not([disabled]):focus,
  :global(:root.gamepad-nav) .note-btn.primary:not([disabled]):focus {
    transform: scale(var(--tv-scale-cta, 1.07));
  }
  :global(:root.tv) .note-btn.quiet:not([disabled]):focus,
  :global(:root.tv) .note-btn.danger-quiet:not([disabled]):focus,
  :global(:root.gamepad-nav) .note-btn.quiet:not([disabled]):focus,
  :global(:root.gamepad-nav) .note-btn.danger-quiet:not([disabled]):focus {
    transform: scale(var(--tv-scale-btn, 1.05));
  }
  :global(:root.tv) .suggestion:not([disabled]):focus,
  :global(:root.tv) .details-toggle:focus,
  :global(:root.gamepad-nav) .suggestion:not([disabled]):focus,
  :global(:root.gamepad-nav) .details-toggle:focus {
    transform: scale(var(--tv-scale-btn, 1.04));
  }
  @media (hover: none) and (pointer: none) {
    .suggestion, .details-toggle {
      font-size: 1.45rem;
    }
    .note-caption {
      font-size: 1.35rem;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .note-dialog, .note-scrim {
      animation: none;
    }
  }

  /* Android Phone Note Sheet Polish (:root.phone only) */
  .phone-note-handle-wrap {
    width: 100%;
    padding: 10px 0 4px;
    border: 0;
    background: transparent;
    display: flex;
    justify-content: center;
  }
  .phone-note-handle {
    width: 38px;
    height: 4px;
    border-radius: 0.4rem;
    background: hsla(var(--white-color-hsl), 0.24);
  }
  :global(:root.phone) .note-layer {
    align-items: flex-end;
    padding: max(24px, var(--safe-area-top, 0px)) 0 0;
  }
  :global(:root.phone) .note-dialog {
    width: 100%;
    max-width: 560px;
    background: var(--dark-color-light) !important;
    border-radius: 1rem 1rem 0 0 !important;
    padding-bottom: max(var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px));
    max-height: calc(100vh - max(var(--safe-area-top, 0px), 24px));
    max-height: calc(100dvh - max(var(--safe-area-top, 0px), 24px));
  }
  @media (max-height: 500px) and (orientation: landscape) {
    :global(:root.phone) .note-layer {
      padding: max(12px, var(--safe-area-top, 0px)) max(12px, var(--safe-area-right, 0px)) 0 max(12px, var(--safe-area-left, 0px));
    }
    :global(:root.phone) .note-dialog {
      max-height: calc(100vh - max(12px, var(--safe-area-top, 0px)));
      max-height: calc(100dvh - max(12px, var(--safe-area-top, 0px)));
    }
  }
  :global(:root.phone) .note-close {
    width: 36px;
    height: 36px;
    min-height: 36px;
  }
  :global(:root.phone) .note-field:focus,
  :global(:root.phone) .note-field:focus-visible {
    outline: none !important;
    box-shadow: none !important;
    border: 1.5px solid hsla(var(--white-color-hsl), 0.45) !important;
  }
  :global(:root.phone) .note-foot {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  :global(:root.phone) .note-btn {
    height: 36px !important;
    min-height: 36px !important;
    border-radius: 0.4rem !important;
    font-size: 13px !important;
  }
  :global(:root.phone) .note-btn.primary {
    flex: 1 1 auto;
    font-size: 13.5px !important;
    font-weight: 700 !important;
  }
</style>
