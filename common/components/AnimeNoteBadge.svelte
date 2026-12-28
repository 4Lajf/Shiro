<script>
  // A show's note as a quiet, borderless colored-dot label: the note's first line, in that label's own colour,
  // the same on every screen. On a card it is plain text (never a control: a remote crossing 200 cards must not
  // stop on 200 chips); where the note can be changed (the Library's details panel) it is a button that opens
  // the note editor.
  import { PencilLine, Plus } from 'lucide-svelte'
  import { hoverTip } from '@/modules/lib/hoverTip.js'
  import { notesVersion, liveNoteOf, parseAnimeNote, noteHueFor, openNoteEditor } from '@/modules/animeNotes.js'
  import { cutText } from '@/modules/lib/cutText.js'

  /** @type {any} */
  export let media = null
  /** A note to show in place of the show's own. */
  export let note = ''
  /** A button that opens the note editor; off, the chip is plain text. */
  export let interactive = false
  /** With no note, a quiet "Add note" button in its place (only where the chip is a button). */
  export let showEmptyPrompt = false
  /** The smaller variant for a card or a list row. */
  export let compact = false
  /** @type {(() => void) | null} what a press does; the note editor when not given */
  export let onClick = null
  /** Whether a note is shown: a card binds it to give the note's line its room. */
  export let present = false

  const TIP_LINES = 6
  const TIP_LINE_LENGTH = 90

  // Read again whenever an in-app note is saved anywhere in the app, so every chip of the show changes at once.
  $: raw = note || ($notesVersion, liveNoteOf(media))
  $: parsed = parseAnimeNote(raw)
  $: present = !!parsed.label
  $: hue = noteHueFor(parsed.label)
  // A show the app cannot link to AniList (the Library's note on it) has no id to key an in-app note on.
  $: canEdit = interactive && !!media?.id && !media.unlinked

  /** The whole note for the hover text: its label in bold, then its other lines. */
  function tipOf (noteParts) {
    if (!noteParts.details) return null
    const rows = noteParts.details.split('\n').map((line) => line.trim()).filter(Boolean)
    const shown = rows.slice(0, TIP_LINES).map((line) => ({ text: line.length > TIP_LINE_LENGTH ? `${line.slice(0, TIP_LINE_LENGTH - 1)}…` : line }))
    if (rows.length > TIP_LINES) shown.push({ text: '…' })
    return { lines: [{ text: noteParts.label, bold: true }, ...shown], delay: 500 }
  }
  $: tip = tipOf(parsed)

  /** @param {MouseEvent} event */
  function press (event) {
    event.stopPropagation()
    if (onClick) onClick()
    else openNoteEditor(media)
  }
</script>

{#if parsed.label}
  {#if canEdit}
    <button data-focus-tier='pill' type='button' class='anime-note is-button' class:compact style:--note-hue={hue.hex} aria-label='Edit note: {parsed.label}' use:hoverTip={tip} on:click={press}>
      <span class='note-dot' aria-hidden='true'></span>
      <span class='note-label' title={tip ? undefined : parsed.label} data-tip-overflow use:cutText>{parsed.label}</span>
      <PencilLine size={compact ? '1.1rem' : '1.2rem'} class='note-edit-icon' aria-hidden='true' />
    </button>
  {:else}
    <span class='anime-note' class:compact style:--note-hue={hue.hex} use:hoverTip={tip}>
      <span class='note-dot' aria-hidden='true'></span>
      <span class='note-label' title={tip ? undefined : parsed.label} data-tip-overflow use:cutText>{parsed.label}</span>
    </span>
  {/if}
{:else if showEmptyPrompt && canEdit}
  <button data-focus-tier='pill' type='button' class='anime-note is-button empty' class:compact on:click={press}>
    <Plus size={compact ? '1.15rem' : '1.3rem'} strokeWidth='2.2' class='note-plus-icon' aria-hidden='true' />
    <span class='note-label'>Add note</span>
  </button>
{/if}

<style>
  /* Clean, borderless colored-dot label used uniformly across cards, list rows, and details panels. */
  .anime-note {
    --note-hue: var(--note-hue-default);
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    min-width: 0;
    max-width: 100%;
    height: 2rem;
    padding: 0;
    border: 0;
    border-radius: 0.4rem;
    background: transparent;
    box-shadow: none;
    /* Plain fallback for Chromium/WebView < 111 before color-mix() support. */
    color: hsla(var(--white-color-hsl), 0.78);
    font-family: inherit;
    font-size: 1.3rem;
    font-weight: 500;
    line-height: 1.3;
    white-space: nowrap;
    text-align: left;
    vertical-align: middle;
  }
  @supports (color: color-mix(in srgb, red, blue)) {
    .anime-note {
      color: color-mix(in srgb, var(--note-hue) 44%, hsla(var(--white-color-hsl), 0.92));
    }
  }
  .anime-note.compact {
    gap: 0.5rem;
    height: 1.8rem;
    font-size: 1.2rem;
    font-weight: 500;
  }
  .note-dot {
    width: 0.65rem;
    height: 0.65rem;
    border-radius: 50%;
    background: var(--note-hue);
    flex-shrink: 0;
  }
  .anime-note.compact .note-dot {
    width: 0.55rem;
    height: 0.55rem;
  }
  .note-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    line-height: 1.3;
  }
  .anime-note :global(.note-edit-icon) {
    flex-shrink: 0;
    opacity: 0.48;
    transition: opacity 0.14s ease;
  }
  .anime-note :global(.note-plus-icon) {
    flex-shrink: 0;
    opacity: 0.72;
  }
  .anime-note.is-button {
    position: relative;
    height: 2.6rem;
    padding: 0 0.6rem;
    margin-left: -0.6rem;
    font-weight: 600;
    cursor: pointer;
    scale: 1 !important;
    transition: background-color 0.14s ease, color 0.14s ease, transform 95ms ease;
  }
  .anime-note.is-button:focus-visible {
    background: hsla(var(--white-color-hsl), 0.08);
    color: hsl(var(--white-color-hsl));
  }
  .anime-note.is-button:focus-visible :global(.note-edit-icon) {
    opacity: 0.9;
  }
  @media (hover: hover) {
    .anime-note.is-button:hover {
      background: hsla(var(--white-color-hsl), 0.08);
      color: hsl(var(--white-color-hsl));
    }
    .anime-note.is-button:hover :global(.note-edit-icon) {
      opacity: 0.9;
    }
  }
  /* No note yet: quiet inline "+ Add note" trigger. */
  .anime-note.empty {
    background: transparent;
    box-shadow: none;
    color: hsla(var(--white-color-hsl), 0.54);
    font-weight: 600;
  }
  .anime-note.empty:focus-visible {
    background: hsla(var(--white-color-hsl), 0.08);
    color: hsla(var(--white-color-hsl), 0.9);
  }
  @media (hover: hover) {
    .anime-note.empty:hover {
      background: hsla(var(--white-color-hsl), 0.08);
      color: hsla(var(--white-color-hsl), 0.9);
    }
  }
  :global(:root.tv) .anime-note.is-button {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .anime-note.is-button:focus,
  :global(:root.gamepad-nav) .anime-note.is-button:focus {
    outline: none !important;
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.04));
  }
  :global(:root.tv) .anime-note.is-button:focus :global(.note-edit-icon),
  :global(:root.gamepad-nav) .anime-note.is-button:focus :global(.note-edit-icon) {
    opacity: 0.85;
  }
  /* Phone: fixed integer px sizing, flush-left alignment, 44px touch target on interactive button via ::after. */
  :global(:root.phone) .anime-note {
    gap: 6px;
    height: 16px;
    font-size: 12px;
    line-height: 16px;
  }
  :global(:root.phone) .anime-note .note-dot {
    width: 6px;
    height: 6px;
  }
  :global(:root.phone) .anime-note.is-button {
    height: 30px;
    padding: 0 8px;
    margin-left: -8px;
    border-radius: 0.4rem;
    font-size: 12px;
    font-weight: 600;
    line-height: 16px;
  }
  :global(:root.phone) .anime-note.is-button::after {
    content: '';
    position: absolute;
    top: -6px;
    right: -4px;
    bottom: -6px;
    left: -4px;
  }
  :global(:root.phone) .anime-note.is-button :global(.note-edit-icon) {
    width: 11px;
    height: 11px;
  }
  :global(:root.phone) .anime-note.is-button :global(.note-plus-icon) {
    width: 13px;
    height: 13px;
  }
  :global(:root.phone) .anime-note.is-button:active {
    background: var(--phone-surface-2, var(--dark-color-very-light));
    color: hsl(var(--white-color-hsl));
    transform: scale(0.96);
  }
  @media (prefers-reduced-motion: reduce) {
    :global(:root.phone) .anime-note.is-button:active {
      transform: none;
    }
  }
  /* A TV: read from the sofa. */
  :global(:root.tv) .anime-note {
    font-size: 1.45rem;
    height: 2.2rem;
  }
  :global(:root.tv) .anime-note.compact {
    font-size: 1.35rem;
    height: 2rem;
  }
  :global(:root.tv) .anime-note.is-button {
    height: 3.2rem;
    padding: 0 0.8rem;
    margin-left: -0.8rem;
  }
  @media (hover: none) and (pointer: none) {
    .anime-note {
      font-size: 1.45rem;
    }
    .anime-note.compact {
      font-size: 1.35rem;
    }
  }
</style>
