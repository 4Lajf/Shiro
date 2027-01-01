<script>
  import { click } from '@/modules/lib/click.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { sections } from '@/modules/sections.js'
  import { homeRowTitle } from '@/modules/homeRowTitles.js'
  import { ArrowDownUp, Trash2 } from 'lucide-svelte'
  import CustomDropdown from '@/components/CustomDropdown.svelte'
  import SelectMenu from '@/components/SelectMenu.svelte'

  function getSortOptions (sectionTitle) {
    const base = [
      { value: 'N/A', label: '–', empty: true, hidden: true },
      { value: 'TRENDING_DESC', label: 'Trending' },
      { value: 'POPULARITY_DESC', label: 'Popularity' },
      { value: 'TITLE_ROMAJI', label: 'Title' },
      { value: 'SCORE_DESC', label: 'Score' },
      { value: 'START_DATE_DESC', label: 'Release Date' }
    ]
    if (sectionTitle?.match(/(Continue Watching|(?:Re)?watching List|Completed List|Paused List|Planning List|Dropped List)/i)) {
      if (sectionTitle.match(/Completed List/i)) base.push({ value: 'FINISHED_ON_DESC', label: 'Completed Date' })
      if (!sectionTitle.match(/Planning List/i)) base.push({ value: 'STARTED_ON_DESC', label: 'Start Date' })
      base.push({ value: 'UPDATED_TIME_DESC', label: 'Last Updated' })
      if (!sectionTitle.match(/(Completed|Planning) List/i)) base.push({ value: 'PROGRESS_DESC', label: 'Your Progress' })
      if (sectionTitle.match(/(Completed|Dropped) List/i)) base.push({ value: 'USER_SCORE_DESC', label: 'Your Score' })
    }
    return base
  }

  $: allowedHomeSections = $sections.map(({ title, sort, format }) => [title, sort, format])
  export let homeSections

  let touchStartY = null
  let isDraggingTouch = false
  let mouseYCoordinate = null
  let controlDragging = false
  let draggingItem = null
  let draggingItemIndex = null
  /** Where a row moved with the keys was picked up: Escape puts it back there. */
  let pickedUpIndex = null
  let hoveredItemIndex = null
  let lastProcessedHoverIndex = null
  let distanceTopGrabbedVsPointer = null

  $: {
    if (draggingItemIndex != null && hoveredItemIndex != null && draggingItemIndex !== hoveredItemIndex && lastProcessedHoverIndex !== hoveredItemIndex) {
      swapItem(draggingItemIndex, hoveredItemIndex)
      lastProcessedHoverIndex = hoveredItemIndex
      draggingItemIndex = hoveredItemIndex
    }
  }

  function swapItem(fromIndex, toIndex) {
    toIndex = Math.min(homeSections.length - 1, Math.max(0, toIndex))
    const [item] = homeSections.splice(fromIndex, 1)
    homeSections.splice(toIndex, 0, item)
    homeSections = [...homeSections]
  }

  function updateGhostPosition() {
    setTimeout(() => {
      const element = document.querySelector(`[data-drag-index='${draggingItemIndex}']`)
      if (element) {
        const rowElement = element.closest('.d-flex')
        if (rowElement) {
          distanceTopGrabbedVsPointer = rowElement.offsetTop
        }
      }
    })
  }

  function calculateHoverIndexFromY(clientY) {
    let closestIndex = null
    let closestDistance = Infinity
    document.querySelectorAll('[data-drag-index]').forEach((el) => {
      const rect = el.getBoundingClientRect()
      const distance = Math.abs(clientY - (rect.top + rect.height / 2))
      if (distance < closestDistance) {
        closestDistance = distance
        closestIndex = parseInt(el.getAttribute('data-drag-index'))
      }
    })
    return closestIndex
  }

  function handleKeyDown(event, index, item) {
    if (event.key === 'Escape' && controlDragging) {
      event.preventDefault()
      if (draggingItemIndex !== pickedUpIndex) {
        swapItem(draggingItemIndex, pickedUpIndex)
        const focusIndex = pickedUpIndex
        setTimeout(() => document.querySelector(`[data-drag-index='${focusIndex}']`)?.focus())
      }
      controlDragging = false
      draggingItem = null
      draggingItemIndex = null
      hoveredItemIndex = null
      lastProcessedHoverIndex = null
      return
    }

    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault()
      if (controlDragging && draggingItemIndex === index) {
        controlDragging = false
        draggingItem = null
        draggingItemIndex = null
        hoveredItemIndex = null
        lastProcessedHoverIndex = null
      } else {
        controlDragging = true
        mouseYCoordinate = null
        draggingItem = item
        draggingItemIndex = index
        pickedUpIndex = index
        updateGhostPosition()
      }
      return
    }

    if (controlDragging && draggingItemIndex === index) {
      if (event.key.startsWith('Arrow') || event.key === 'Tab' || event.key === 'Home' || event.key === 'End' || event.key === 'PageUp' || event.key === 'PageDown') {
        event.preventDefault()
        event.stopPropagation()
      }
      if (event.key === 'ArrowUp' && index > 0) {
        swapItem(index, index - 1)
        draggingItemIndex = index - 1
        updateGhostPosition()
        setTimeout(() => document.querySelector(`[data-drag-index='${draggingItemIndex}']`)?.focus())
      } else if (event.key === 'ArrowDown' && index < homeSections.length - 1) {
        swapItem(index, index + 1)
        draggingItemIndex = index + 1
        updateGhostPosition()
        setTimeout(() => document.querySelector(`[data-drag-index='${draggingItemIndex}']`)?.focus())
      }
    }
  }

  function handleTouchEnd() {
    if (!isDraggingTouch) return
    mouseYCoordinate = null
    draggingItem = null
    draggingItemIndex = null
    hoveredItemIndex = null
    lastProcessedHoverIndex = null
    isDraggingTouch = false
    touchStartY = null
  }

  function getListBounds() {
    const firstElement = document.querySelector('[data-drag-index="0"]')
    const lastElement = document.querySelector(`[data-drag-index="${homeSections.length - 1}"]`)
    if (!firstElement || !lastElement) return null
    const firstRow = firstElement.closest('.d-flex')
    const lastRow = lastElement.closest('.d-flex')
    if (!firstRow || !lastRow) return null
    return { top: firstRow.offsetTop, bottom: lastRow.offsetTop }
  }

  function clampYCoordinate(y) {
    if (distanceTopGrabbedVsPointer == null) return y
    const bounds = getListBounds()
    if (!bounds) return y
    return Math.max(bounds.top, Math.min(bounds.bottom, y + distanceTopGrabbedVsPointer)) - distanceTopGrabbedVsPointer
  }
</script>

{#if mouseYCoordinate || controlDragging}
  <div class='input-group mb-10 ghost w-full' style='top: {mouseYCoordinate + distanceTopGrabbedVsPointer}px;'>
    <div class='input-group-prepend'>
      <span class='input-group-text d-flex align-items-center px-5'><ArrowDownUp size='1.8rem' /></span>
    </div>
    <div class='form-control'></div>
    <div class='form-control'></div>
    <div class='form-control'></div>
    <div class='input-group-append'>
      <button type='button' class='ui-btn ui-btn-danger ui-btn-icon' aria-hidden='true' tabindex='-1'><Trash2 size='1.8rem' /></button>
    </div>
  </div>
{/if}
{#each homeSections as item, index}
  {#if index === 0}
    <div class='d-flex mb-5 w-509 mw-full hs-head'>
      <div class='flex-shrink-1 w-150 font-size-13 text-muted text-center font-weight-semi-bold' style='margin-left: 2.5rem'>Section</div>
      <div class='flex-shrink-1 w-150 font-size-13 text-muted text-center font-weight-semi-bold'>Sort</div>
      <div class='flex-shrink-1 w-150 ml-10 font-size-13 text-muted text-center font-weight-semi-bold'>Format</div>
      <div class='flex-shrink-1 font-size-13 text-muted text-center font-weight-semi-bold' style='width: 3rem'>&nbsp;</div>
    </div>
  {/if}
  {#if allowedHomeSections.some(([title]) => title === item[0])}
  <div class='d-flex mb-10 w-509 mw-full not-reactive hs-row' class:tp={draggingItem === item} role='menuitem' tabindex='-1'>
    <div class='input-group-prepend grab touch-none' class:tp={draggingItem === item} draggable='true' role='button' tabindex='0' data-drag-index={index} aria-label={controlDragging && draggingItemIndex === index ? 'Dragging. Use arrow keys to move, Space or Enter to drop, Escape to cancel' : 'Press Space or Enter to start dragging'}
         on:dragstart={({ clientY, target }) => { if (!SUPPORTS.isAndroid) { mouseYCoordinate = clientY; draggingItem = item; draggingItemIndex = index; distanceTopGrabbedVsPointer = target.offsetTop - clientY } }}
         on:drag={e => { if (e.clientY !== 0 && !SUPPORTS.isAndroid) { mouseYCoordinate = clampYCoordinate(e.clientY); hoveredItemIndex = calculateHoverIndexFromY(e.clientY) } }}
         on:dragend={() => { if (!SUPPORTS.isAndroid) { mouseYCoordinate = null; draggingItem = null; hoveredItemIndex = null; lastProcessedHoverIndex = null } }}
         on:touchstart={e => { const touch = e.touches[0]; touchStartY = touch.clientY; isDraggingTouch = true; mouseYCoordinate = touch.clientY; draggingItem = item; draggingItemIndex = index; distanceTopGrabbedVsPointer = e.currentTarget.offsetTop - touch.clientY }}
         on:touchmove={e => { if (!isDraggingTouch) return; const touch = e.touches[0]; mouseYCoordinate = clampYCoordinate(touch.clientY); hoveredItemIndex = calculateHoverIndexFromY(touch.clientY) }}
         on:touchend={handleTouchEnd}
         on:touchcancel={handleTouchEnd}
         on:keydown={e => handleKeyDown(e, index, item)}>
      <span class='input-group-text d-flex align-items-center px-5'>
        <ArrowDownUp size='1.8rem' />
      </span>
    </div>
    <div class='position-relative flex-shrink-1 w-170 mw-full hs-section'>
      <SelectMenu
        variant='control'
        class='flex-shrink-1 bg-dark fix-border w-full'
        label='Section'
        options={allowedHomeSections.filter((section) => !homeSections.some(([title]) => title === section[0]) || homeSections[index][0] === section[0]).map((section) => ({ value: section[0], label: homeRowTitle(section[0]) }))}
        value={homeSections[index][0]}
        on:change={(event) => { if (event.detail !== homeSections[index][0]) homeSections[index] = allowedHomeSections.find(([title]) => title === event.detail) }}
      />
    </div>
    <div class='position-relative flex-shrink-1 w-150 bg-dark mw-full hs-sort'>
      {(homeSections[index][1]?.includes('N/A') && homeSections[index][1] !== 'N/A') ? (homeSections[index][1] = 'N/A') : ''} <!-- hack because shit be weird sometimes -->
      <SelectMenu
        variant='control'
        class='bg-dark fix-border w-full'
        label='Sort'
        placeholder='–'
        options={getSortOptions(homeSections[index][0])}
        bind:value={homeSections[index][1]}
        disabled={homeSections[index][1]?.includes('N/A')}
      />
    </div>
    <div class='position-relative flex-shrink-1 w-150 bg-dark hs-format'>
      <CustomDropdown id={`format-hs-${index}`} label='Format' options={{ TV: 'TV Show', MOVIE: 'Movie', TV_SHORT: 'TV Short', SPECIAL: 'Special', OVA: 'OVA', ONA: 'ONA' }} placeholder='Any format' bind:value={homeSections[index][2]} disabled={homeSections[index][2]?.includes('N/A')}/>
    </div>
    <div class='input-group-append hs-del'>
      <button type='button' aria-label='Remove section' use:click={() => { homeSections.splice(index, 1); homeSections = homeSections }} class='ui-btn ui-btn-danger ui-btn-icon'><Trash2 size='1.8rem' /></button>
    </div>
  </div>
  {/if}
{/each}
<button type='button' class='ui-btn ui-btn-primary' disabled={allowedHomeSections.every(([title]) => homeSections.some(([existingTitle]) => existingTitle === title))} use:click={() => { const remainingSections = allowedHomeSections.filter(([title]) => !homeSections.some(([existingTitle]) => existingTitle === title)); if (remainingSections.length > 0) homeSections = [...homeSections, remainingSections[Math.floor(Math.random() * remainingSections.length)]] }}><span>Add Section</span></button>

<style>
  .w-509 {
    width: 50.9rem;
  }
  .hs-row :global(.fix-border) {
    border-radius: 0 !important;
  }
  .ghost {
    margin-bottom: 10px;
    pointer-events: none;
    z-index: 9999;
    position: absolute !important;
  }
  .tp {
    opacity: 0;
  }
  /* A phone: each section on two lines, the section and its delete button on the first, sort and format side by side on the second;
     the desktop's four columns ran past a 360-pixel screen and cut Format to one letter (look of 3 Dec). The column names go, each
     menu says what it is. */
  @media (max-width: 575px) {
    .hs-head {
      display: none !important;
    }
    .hs-row {
      flex-wrap: wrap;
      row-gap: 0.4rem;
    }
    /* The section menu claims most of the first line, so sort and format wrap together to the second instead of all four
       sharing one line and squeezing the section menu to nothing (review of 3 Dec). */
    .hs-section {
      order: 1;
      flex: 1 1 65%;
      width: auto !important;
      min-width: 0;
    }
    .hs-del {
      order: 2;
    }
    .hs-sort,
    .hs-format {
      order: 3;
      flex: 1 1 40%;
      width: auto !important;
      min-width: 0;
    }
  }
  /* A touch screen: the drag handle as wide as a button, a thumb missed the narrow one (review of 4 Dec). */
  @media (pointer: coarse) {
    .grab .input-group-text {
      min-width: var(--button-height);
      justify-content: center;
    }
  }
  /* A TV: the editor takes the pane's width and the section menu the room it gains, so the section names are not cut short while
     the right of the pane stays empty; the Section heading widens with it (review of 4 Dec). */
  :global(:root.tv) .w-509 {
    width: 100%;
    max-width: 72rem !important;
  }
  :global(:root.tv) .hs-section,
  :global(:root.tv) .hs-head > :first-child {
    flex: 1 1 24rem;
  }
  @media (hover: none) and (pointer: none) {
    .w-509 {
      width: 100%;
      max-width: 72rem !important;
    }
    .hs-section,
    .hs-head > :first-child {
      flex: 1 1 24rem;
    }
  }
</style>