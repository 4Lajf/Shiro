<script>
  // "My calendar"'s note filters: delegates to shared `NoteFilterChips` for the shows on the calendar this week.
  import NoteFilterChips from '@/components/NoteFilterChips.svelte'

  /** The notes of the shows on the calendar, each with how many shows carry it. @type {Array<{ key: string, label: string, count: number, hue: { hex: string } }>} */
  export let items = []
  /** How many shows on the calendar have no note ("No note" shows only when some do and some do not). */
  export let noNoteCount = 0
  /** 'all', 'no_note' or 'label:<key>' (animeNotesCore `matchesNoteFilter`). */
  export let activeFilter = 'all'
  /** @type {'bar' | 'sheet'} */
  export let variant = 'bar'
  /** @type {(filter: string) => void} */
  export let onSelect = () => {}

  $: showNoNote = items.length > 0 && noNoteCount > 0
</script>

<NoteFilterChips
  {items}
  {showNoNote}
  noNoteCount={showNoNote ? noNoteCount : null}
  {activeFilter}
  {variant}
  {onSelect}
/>
