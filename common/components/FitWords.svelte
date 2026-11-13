<script>
  /**
   * One line of ours that never wraps and is never cut off (owner 2026-11-13, R343: "dont wrap use shorter wording"). Of the
   * line's wordings (modules/shortWords.js: the full one, then "Ep", then "subs" as well) the longest that has room is shown.
   * Every wording is laid out unseen on one line and measured, so the choice follows the room there really is (a window resized,
   * a card of another size) and the words (a countdown ticking); no width is guessed.
   *
   * Where even the shortest wording has no room, its letters are drawn smaller by just what is missing, down to `smallest` of
   * their size; a box that can grow instead reads `need` and passes `smallest={1}`.
   *
   * `text`: the full wording. The default slot draws one wording (`let:words`) for a line with parts of its own, such as a
   * countdown in bold after the words; without a slot the words are drawn plain.
   * `need` (bind): the width in the page's pixels that the shortest wording takes at full size.
   * `fits` (bind): false when the line has no room even so (it then sticks out of its box; nothing is cut off).
   */
  import { onMount, afterUpdate } from 'svelte'
  import { wordings, wordingThatFits, lettersScale } from '@/modules/shortWords.js'

  export let text = ''
  export let smallest = 0.8
  export let need = 0
  export let fits = true

  $: variants = wordings(text)
  let box
  let shown = 0
  let scale = 1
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
    const small = pick.fits ? { scale: 1, fits: true } : lettersScale(widths[pick.index], room, smallest)
    const shortest = Math.ceil((widths[widths.length - 1] / zoom) * 10) / 10
    if (pick.index !== shown) shown = pick.index
    if (Math.abs(small.scale - scale) > 0.004) scale = small.scale
    if (small.fits !== fits) fits = small.fits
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

<span class="fit-words" bind:this={box} data-fit={fits ? shown : 'none'} data-letters={scale < 1 ? Math.round(scale * 100) : undefined}>{#each variants as words, i (i)}<span class="fit-wording" aria-hidden="true"><slot {words}>{words}</slot></span>{/each}<span class="fit-shown" style:font-size={scale < 1 ? `${Math.floor(scale * 1000) / 10}%` : null}><slot words={variants[shown]}>{variants[shown]}</slot></span></span>

<style>
  .fit-words {
    display: block;
    position: relative;
    min-width: 0;
    white-space: nowrap;
  }
  /* Every wording on one line at full size, unseen and out of the flow: what each would need. */
  .fit-wording {
    position: absolute;
    left: 0;
    top: 0;
    visibility: hidden;
    pointer-events: none;
  }
</style>
