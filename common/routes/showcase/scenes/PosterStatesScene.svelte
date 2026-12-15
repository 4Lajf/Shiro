<script>
  // Every state of a Home poster at six card widths, and its right-click menu (R339; the kit's plan, step 4; R343: the poster's three
  // lines of ours keep one line, with "Ep" and "subs" where the full words have no room). The posters are the app's own
  // MissedPosterCard in the app's own grid, fed made-up shows; their download records (the grab list), the files on disk (the disk
  // map) and the delays (the delay list) go into the app's own stores while the scene is open, are put back when the app refreshes
  // those stores, and are taken out again on leaving. The menu is the app's own: it shows what this profile gets (signed in or with
  // a list on this device, or neither); nothing here signs in or writes a list.
  import { onDestroy, onMount, tick } from 'svelte'
  import SceneShell from '../SceneShell.svelte'
  import MissedPosterGrid from '@/routes/seasonal/components/MissedPosterGrid.svelte'
  import { grabQueue } from '@/modules/seasonal/grab/client.js'
  import { localDiskMap } from '@/modules/seasonal/grab/localDisk.js'
  import { scheduleDelaysByMedia } from '@/modules/seasonal/delayNotice.js'
  import Helper from '@/modules/providers/helper.js'
  import { posterStates, FIRST_POSTER_ID } from '../posterStates.js'

  /** @type {string} */
  export let state = 'w19'

  const WIDTHS = [13, 15, 17, 19, 22, 25]
  const STATES = [
    ...WIDTHS.map((w) => ({ id: `w${w}`, label: `${w} rem${w === 19 ? ' (the app\'s)' : ''}` })),
    { id: 'menu-behind', label: 'Menu, behind' },
    { id: 'menu-caught-up', label: 'Menu, caught up' }
  ]

  const made = posterStates(Date.now())
  const { cards, events, disk, delays } = made
  const ours = (id) => Number(id) >= FIRST_POSTER_ID && Number(id) < FIRST_POSTER_ID + cards.length

  // The app replaces each of these stores whole when it refreshes them: the scene's entries are put back each time, while it is open.
  const stops = [
    grabQueue.subscribe((list) => {
      if (Array.isArray(list) && events.every((e) => list.some((ev) => ev?.anilistId === e.anilistId && ev.episode === e.episode))) return
      grabQueue.value = [...events, ...(list || []).filter((ev) => !ours(ev?.anilistId))]
    }),
    localDiskMap.subscribe((map) => {
      if (Object.keys(disk).every((k) => map?.[k])) return
      localDiskMap.value = { ...(map || {}), ...disk }
    }),
    scheduleDelaysByMedia.subscribe((map) => {
      if (Object.keys(delays).every((id) => map?.[id] === delays[id])) return
      scheduleDelaysByMedia.value = { ...(map || {}), ...delays }
    })
  ]
  onDestroy(() => {
    for (const stop of stops) stop()
    grabQueue.update((list) => (list || []).filter((ev) => !ours(ev?.anilistId)))
    localDiskMap.update((map) => Object.fromEntries(Object.entries(map || {}).filter(([k]) => !(k in disk))))
    scheduleDelaysByMedia.update((map) => Object.fromEntries(Object.entries(map || {}).filter(([id]) => !(id in delays))))
    closeMenu()
  })

  let hasList = false
  const readList = () => { try { hasList = !!Helper.hasList() } catch { hasList = false } }
  onMount(readList)

  $: width = state.startsWith('w') ? Number(state.slice(1)) : 19
  $: menuFor = state === 'menu-behind' ? 'behind-many' : state === 'menu-caught-up' ? 'caught-up' : null

  let area
  function closeMenu () {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  }
  // The menu opens as a right-click on that poster opens it: the poster's own contextmenu handler at the poster's place.
  async function openMenu (key) {
    closeMenu()
    readList()
    await tick()
    await new Promise((resolve) => setTimeout(resolve, 300))
    const poster = area?.querySelector(`[data-poster-state='${key}'] .poster-hitbox`)
    if (!poster) return
    const r = poster.getBoundingClientRect()
    poster.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 3 }))
  }
  $: if (menuFor) openMenu(menuFor)
  else if (area) closeMenu()
</script>

<SceneShell
  title='Poster states'
  hint={`The app's own Home posters, ${cards.length} states, the card drawn ${width} rem wide. The menu is this profile's: ${hasList ? 'it has a list (signed in, or a list on this device)' : 'no list (signed out, nothing on this device)'}.`}
  states={STATES}
  {state}
  onState={(id) => { state = id }}
>
  <div class='poster-widths h-full overflow-y-auto px-20 pt-10 pb-30' style:--card-w={`${width}rem`} bind:this={area}>
    <div class='d-flex flex-row flex-wrap'>
      {#each cards as card (card.key)}
        <div class='poster-state d-flex flex-column' data-poster-state={card.key}>
          <div class='poster-state-name px-10 pt-10'>{card.name}</div>
          <MissedPosterGrid cards={[card]} previewMode={card.previewMode || 'show'} />
        </div>
      {/each}
    </div>
  </div>
</SceneShell>

<style>
  /* The width the card is drawn at: the grid's own rule sets 19rem; this one is more specific, so it wins while the scene is open. */
  .poster-widths :global(.seasonal-gallery .item.small-card) {
    width: var(--card-w) !important;
  }
  .poster-state-name {
    max-width: calc(var(--card-w) + 2rem);
    font-size: 1.2rem;
    font-weight: 600;
    color: hsla(var(--white-color-hsl), 0.56);
  }
</style>
