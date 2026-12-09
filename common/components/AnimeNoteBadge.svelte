<script>
  // A show's note as one small chip: the note's first line, in that label's own colour, the same on every screen. On a card it
  // is plain text (never a control: a remote crossing 200 cards must not stop on 200 chips); where the note can be changed
  // (the show's page, the Library's side panel) it is a button that opens the note editor.
  import { StickyNote } from 'lucide-svelte'
  import { hoverTip } from '@/modules/lib/hoverTip.js'
  import Helper from '@/modules/providers/helper.js'
  import { notesVersion, liveNoteOf, parseAnimeNote, noteHueFor, openNoteEditor } from '@/modules/animeNotes.js'

  /** @type {any} */
  export let media = null
  /** A note to show in place of the show's own. */
  export let note = ''
  /** A button that opens the note editor; off, the chip is plain text. */
  export let interactive = false
  /** With no note, a quiet "Add note" button in its place (only where the chip is a button). */
  export let showEmptyPrompt = false
  /** The smaller chip of a card or a list row. */
  export let compact = false
  /** @type {(() => void) | null} what a press does; the note editor when not given */
  export let onClick = null
  /** Whether a note is shown: a card binds it to give the note's line its room. */
  export let present = false

  const TIP_LINES = 6
  const TIP_LINE_LENGTH = 90

  // Read again whenever a note is saved anywhere in the app, so every chip of the show changes at once.
  $: raw = note || ($notesVersion, media?.mediaListEntry?.notes, liveNoteOf(media))
  $: parsed = parseAnimeNote(raw)
  $: present = !!parsed.label
  $: hue = noteHueFor(parsed.label)
  // A show the app cannot link to AniList (the Library's note on it) has no entry of its own to keep a note in.
  $: canEdit = interactive && !!media?.id && !media.unlinked && Helper.keepsList()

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
    <button type='button' class='anime-note is-button' class:compact style:--note-hue={hue.hex} aria-label='Edit note: {parsed.label}' use:hoverTip={tip} on:click={press}>
      <StickyNote size={compact ? '1.2rem' : '1.4rem'} class='note-icon' />
      <span class='note-label' title={tip ? undefined : parsed.label} data-tip-overflow>{parsed.label}</span>
    </button>
  {:else}
    <span class='anime-note' class:compact style:--note-hue={hue.hex} use:hoverTip={tip}>
      <StickyNote size={compact ? '1.2rem' : '1.4rem'} class='note-icon' />
      <span class='note-label' title={tip ? undefined : parsed.label} data-tip-overflow>{parsed.label}</span>
    </span>
  {/if}
{:else if showEmptyPrompt && canEdit}
  <button type='button' class='anime-note is-button empty' class:compact on:click={press}>
    <StickyNote size={compact ? '1.2rem' : '1.4rem'} class='note-icon' />
    <span class='note-label'>Add note</span>
  </button>
{/if}

<style>
  /* The app's chip (WeekEntry .chip, the release cards): a soft fill of its colour, a light tint of it as the text. The edge is
     drawn inside the chip, so it is exactly as tall as its line and never pushes a card's rows apart. */
  .anime-note {
    --note-hue: #94a3b8;
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
    max-width: 100%;
    height: 2.8rem;
    padding: 0 1rem;
    border: 0;
    border-radius: 0.5rem;
    /* Plain fallbacks for Chromium/WebView < 111 before color-mix() support. */
    background: hsla(var(--white-color-hsl), 0.1);
    box-shadow: inset 0 0 0 1px hsla(var(--white-color-hsl), 0.16);
    color: hsla(var(--white-color-hsl), 0.88);
    font-family: inherit;
    font-size: 1.3rem;
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
    text-align: left;
    vertical-align: middle;
  }
  @supports (color: color-mix(in srgb, red, blue)) {
    .anime-note {
      background: color-mix(in srgb, var(--note-hue) 20%, transparent);
      box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--note-hue) 34%, transparent);
      color: color-mix(in srgb, var(--note-hue) 55%, #ffffff);
    }
  }
  .anime-note.compact {
    gap: 0.4rem;
    height: 1.9rem;
    padding: 0 0.6rem;
    border-radius: 0.4rem;
    font-size: 1.1rem;
    font-weight: 700;
  }
  .anime-note :global(.note-icon) {
    flex-shrink: 0;
  }
  .note-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    /* Room for the letters' tails, which a line as tall as its letters would cut off. */
    line-height: 1.3;
  }
  .anime-note.is-button {
    cursor: pointer;
    scale: 1 !important;
    transition: background-color 0.15s ease, box-shadow 0.15s ease, color 0.15s ease;
  }
  :global(:root.tv) .anime-note.is-button {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .anime-note.is-button:focus {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.04));
  }
  .anime-note.is-button:focus-visible {
    background: hsla(var(--white-color-hsl), 0.18);
    box-shadow: inset 0 0 0 1px hsla(var(--white-color-hsl), 0.32);
    color: hsl(var(--white-color-hsl));
  }
  @media (hover: hover) {
    .anime-note.is-button:hover {
      background: hsla(var(--white-color-hsl), 0.18);
      box-shadow: inset 0 0 0 1px hsla(var(--white-color-hsl), 0.32);
      color: hsl(var(--white-color-hsl));
    }
  }
  @supports (color: color-mix(in srgb, red, blue)) {
    .anime-note.is-button:focus-visible {
      background: color-mix(in srgb, var(--note-hue) 32%, transparent);
      box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--note-hue) 60%, transparent);
      color: color-mix(in srgb, var(--note-hue) 35%, #ffffff);
    }
    @media (hover: hover) {
      .anime-note.is-button:hover {
        background: color-mix(in srgb, var(--note-hue) 32%, transparent);
        box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--note-hue) 60%, transparent);
        color: color-mix(in srgb, var(--note-hue) 35%, #ffffff);
      }
    }
  }
  /* No note yet: the same shape, with no colour of its own. */
  .anime-note.empty {
    background: transparent;
    box-shadow: inset 0 0 0 1px hsla(var(--white-color-hsl), 0.14);
    color: hsla(var(--white-color-hsl), 0.62);
    font-weight: 500;
  }
  .anime-note.empty:focus-visible {
    background: hsla(var(--white-color-hsl), 0.08);
    box-shadow: inset 0 0 0 1px hsla(var(--white-color-hsl), 0.26);
    color: hsl(var(--white-color-hsl));
  }
  @media (hover: hover) {
    .anime-note.empty:hover {
      background: hsla(var(--white-color-hsl), 0.08);
      box-shadow: inset 0 0 0 1px hsla(var(--white-color-hsl), 0.26);
      color: hsl(var(--white-color-hsl));
    }
  }
  /* A finger: the button as tall as the app's other controls on a phone, and the card's chip at the phone's reading size. */
  @media (pointer: coarse) {
    .anime-note.is-button:not(.compact) {
      height: max(2.8rem, var(--button-height, 3.4rem));
      font-size: 1.4rem;
    }
    .anime-note.compact {
      font-size: 1.3rem;
    }
  }
  :global(:root.phone) .anime-note:not(.compact) {
    font-size: 12px;
    line-height: 16px;
  }
  :global(:root.phone) .anime-note.compact {
    height: 20px;
    padding: 0 6px;
    font-size: 12px;
    line-height: 16px;
  }
  :global(:root.phone) .anime-note.is-button:not(.compact) {
    position: relative;
    height: 36px;
    padding: 0 10px;
    font-size: 13px;
  }
  :global(:root.phone) .anime-note.is-button:not(.compact)::after {
    content: '';
    position: absolute;
    top: -4px;
    right: -4px;
    bottom: -4px;
    left: -4px;
  }
  :global(:root.phone) .anime-note.is-button:active {
    background: var(--phone-surface-2, var(--dark-color-very-light));
    color: hsl(var(--white-color-hsl));
  }
  /* A TV: read from the sofa, at the size of the Schedule's own chips. */
  :global(:root.tv) .anime-note {
    font-size: 1.45rem;
  }
  :global(:root.tv) .anime-note.compact {
    font-size: 1.35rem;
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
