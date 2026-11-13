<script>
  /**
   * One line of ours that never wraps and is never cut off (owner 2026-11-13, R343: "dont wrap use shorter wording"). Of the
   * line's wordings (modules/shortWords.js: the full one, then "Ep", then "subs" as well) the longest that has room is shown.
   * Every wording is laid out unseen on one line and measured, so the choice follows the room there really is (a window resized,
   * a card of another size) and the words (a countdown ticking); no width is guessed.
   *
   * The letters are never drawn smaller. Where even the shortest wording has no room, a box that can grow reads `need` and
   * grows; one that cannot shows the shortest wording whole, reaching past its box (`fits` is false), never cut off.
   *
   * `text`: the full wording. The default slot draws one wording (`let:words`) for a line with parts of its own, such as a
   * countdown in bold after the words; without a slot the words are drawn plain.
   * `need` (bind): the width in the page's pixels that the shortest wording takes.
   * `fits` (bind): false when even the shortest wording has no room.
   */
  import { onMount, afterUpdate } from 'svelte'
  import { wordings, wordingThatFits } from '@/modules/shortWords.js'

  export let text = ''
  export let need = 0
  export let fits = true

  $: variants = wordings(text)
  let box
  let shown = 0
  $: if (shown >= variants.length) shown = variants.length - 1

  function measure () {
    if (!box || !box.offsetWidth) return
    const spans = [...box.querySelectorAll(':scope > .fit-wording')]
    if (!spans.length) return
    // A card is drawn larger under the pointer: the room and the words are measured the same way, so the comparison holds, and
    // `need` is given back in the page's own pixels.
    const room = box.getBoundingClientRect().width
    const zoom = room / box.offsetWidth || 1
    const widths = spans.map((s) => s.getBoundingClientRect().width)
    const pick = wordingThatFits(widths, room)
    const shortest = Math.ceil((widths[widths.length - 1] / zoom) * 10) / 10
    if (pick.index !== shown) shown = pick.index
    if (pick.fits !== fits) fits = pick.fits
    if (Math.abs(shortest - need) > 0.2) need = shortest
  }

  onMount(() => {
    const sized = new ResizeObserver(measure)
    sized.observe(box)
    // Letters measured before the app's font arrived are measured again with it.
    document.fonts?.ready?.then(measure).catch(() => {})
    measure()
    return () => sized.disconnect()
  })
  afterUpdate(measure)
</script>

<span class="fit-words" bind:this={box} data-fit={fits ? shown : 'none'}>{#each variants as words, i (i)}<span class="fit-wording" aria-hidden="true"><slot {words}>{words}</slot></span>{/each}<span class="fit-shown"><slot words={variants[shown]}>{variants[shown]}</slot></span></span>

<style>
  .fit-words {
    display: block;
    position: relative;
    min-width: 0;
    white-space: nowrap;
  }
  /* Every wording on one line, unseen and out of the flow: what each would need. */
  .fit-wording {
    position: absolute;
    left: 0;
    top: 0;
    visibility: hidden;
    pointer-events: none;
  }
</style>
