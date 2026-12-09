<script>
  import { tick } from 'svelte'
  import { Check, ChevronDown, X } from 'lucide-svelte'
  import { popover } from '@/modules/lib/popover.js'
  import { hasNoHover } from '@/modules/lib/noHover.js'
  import { popoverPop } from '@/modules/motion.js'

  export let id
  export let form = null
  export let value
  export let altValue = null
  export let constrainAlt = true
  export let headers = null
  export let options
  export let arrayValue = true
  export let displaySize = 20
  export let disabled = false
  export let placeholder = 'Any'
  let className = ''
  export { className as class }

  /** @type {HTMLElement} */
  let field
  /** @type {HTMLInputElement} */
  let inputEl
  let open = false
  let searchTextInput = ''
  /** @type {HTMLElement} */
  let panel
  /** The row the arrow keys are on (index into `flatOptions`), -1 while they have not moved into the list. */
  let activeIndex = -1

  function getOptions (source = options) {
    if (Array.isArray(source) && source.every(item => typeof item === 'string' || typeof item === 'number')) return source
    else if (typeof source === 'object' && source != null) return Object.keys(source)
    return []
  }

  function getOptionDisplay (option, source = options) {
    if (Array.isArray(source) && source.every(item => typeof item === 'string' || typeof item === 'number')) return String(option)
    else if (typeof source === 'object' && source != null) return Object.prototype.hasOwnProperty.call(source, option) ? source[option] : null
    return null
  }

  function hasValue (target, option) {
    if (arrayValue) return Array.isArray(target) && target.includes(option)
    return target != null && target !== '' && String(target) === String(option)
  }

  function matchesSearch (text, query) {
    return String(text || '').toLowerCase().includes(query.toLowerCase())
  }

  function openMenu () {
    if (disabled || open) return
    activeIndex = -1
    open = true
  }

  function close ({ outside = false } = {}) {
    if (!open) return
    open = false
    searchTextInput = ''
    activeIndex = -1
    if (!outside) inputEl?.focus({ preventScroll: true })
  }

  /** The list closes when the keyboard or a TV remote moves on to another control, so no list is left open behind it (look of 3 Dec). @param {FocusEvent} event */
  function focusLeft (event) {
    const to = /** @type {Node | null} */ (event.relatedTarget)
    if (to && !field?.contains(to) && !panel?.contains(to)) close({ outside: true })
  }

  /** The row the arrow keys are on is kept in sight in a long list. */
  async function scrollActiveIntoView () {
    await tick()
    panel?.querySelector('.menu-item.active')?.scrollIntoView({ block: 'nearest' })
  }

  /** Enter takes the row the arrow keys are on, as a click on it does (as an exclusion while the text starts with "!"). */
  async function pickActive () {
    const option = flatOptions[activeIndex]
    if (searchTextInput.startsWith('!') && altValue != null) toggleAltOption(option)
    else selectOption(option)
    if (!open) return
    // The chosen rows move to the top of the list: the arrow keys stay on the row just taken.
    await tick()
    activeIndex = flatOptions.indexOf(option)
    scrollActiveIntoView()
  }

  function toggleOnClick () {
    if (disabled) return
    if (open && !searchTextInput) close()
    else openMenu()
  }

  function notifyForm () {
    setTimeout(() => form?.dispatchEvent(new Event('input', { bubbles: true })))
  }

  function filterTags (event, trigger) {
    if (disabled) return
    if (trigger === 'keydown' && event.key === 'Escape') {
      if (open) {
        event.preventDefault()
        event.stopPropagation()
        close()
      }
      return
    }
    // Up and Down walk the open list and Enter takes the row they are on, so the filters work from a keyboard or a TV remote;
    // only the keys the list uses are kept from the page's own arrow moves (look of 3 Dec).
    if (trigger === 'keydown' && open && (event.key === 'ArrowDown' || event.key === 'ArrowUp') && flatOptions.length) {
      event.preventDefault()
      event.stopPropagation()
      const last = flatOptions.length - 1
      if (event.key === 'ArrowDown') activeIndex = activeIndex < 0 ? 0 : Math.min(last, activeIndex + 1)
      else activeIndex = activeIndex < 0 ? last : Math.max(0, activeIndex - 1)
      scrollActiveIntoView()
      return
    }
    if (trigger === 'keydown' && open && event.key === 'Enter' && activeIndex >= 0 && activeIndex < flatOptions.length) {
      event.preventDefault()
      event.stopPropagation()
      pickActive()
      return
    }
    // A TV remote's OK (or Enter on a touch screen) on the closed, empty field opens the list instead of taking its first row unseen
    // (look of 3 Dec); a PC keeps its Enter as it was.
    if (trigger === 'keydown' && !open && event.key === 'Enter' && !event.target.value && hasNoHover()) {
      event.preventDefault()
      openMenu()
      return
    }
    // Typing starts the arrow keys over at the top of what is now shown.
    if (trigger === 'input') activeIndex = -1
    const textValue = event.target.value
    const isAlt = textValue.startsWith('!')
    const inputValue = isAlt ? textValue.slice(1) : textValue
    const allOptions = getOptions()
    let bestMatch = allOptions.find(item => getOptionDisplay(item)?.toLowerCase() === inputValue.toLowerCase())
    let found = false
    if ((trigger === 'keydown' && (event.key === 'Enter' || event.code === 'Enter')) || (trigger === 'input' && bestMatch)) {
      if (!bestMatch || inputValue.endsWith('*')) {
        bestMatch = (inputValue.endsWith('*') && inputValue.slice(0, -1)) ||
          allOptions.find(item => getOptionDisplay(item)?.toLowerCase().startsWith(inputValue.toLowerCase())) ||
          allOptions.find(item => getOptionDisplay(item)?.toLowerCase().endsWith(inputValue.toLowerCase()))
      }
      const targetValue = isAlt ? altValue : value
      const oppositeValue = isAlt ? value : altValue
      if (bestMatch != null && bestMatch !== '' && !hasValue(targetValue, bestMatch)) {
        if (isAlt && altValue != null) altValue = arrayValue ? [...(Array.isArray(targetValue) ? targetValue : []), bestMatch] : bestMatch
        else if (!isAlt) value = arrayValue ? [...(Array.isArray(targetValue) ? targetValue : []), bestMatch] : bestMatch
        if (oppositeValue && constrainAlt) {
          if (isAlt) value = arrayValue ? [] : null
          else altValue = arrayValue ? [] : null
        } else if (hasValue(oppositeValue, bestMatch)) {
          if (isAlt) value = arrayValue ? oppositeValue.filter(item => item !== bestMatch) : null
          else altValue = arrayValue ? oppositeValue.filter(item => item !== bestMatch) : null
        }
        searchTextInput = ''
        found = true
        notifyForm()
        if (!arrayValue) close()
      } else if (bestMatch != null && bestMatch !== '') {
        if (arrayValue && Array.isArray(targetValue)) {
          const tagIndex = targetValue.indexOf(bestMatch)
          if (tagIndex > -1) {
            if (isAlt) altValue = [...targetValue.slice(0, tagIndex), ...targetValue.slice(tagIndex + 1)]
            else value = [...targetValue.slice(0, tagIndex), ...targetValue.slice(tagIndex + 1)]
            searchTextInput = ''
            found = true
            notifyForm()
          }
        } else {
          if (isAlt) altValue = bestMatch
          else value = bestMatch
          searchTextInput = ''
          found = true
          notifyForm()
          close()
        }
      }
    }
    // The arrows on the closed field move on to the next control (a TV remote's only way on) rather than opening the list (look of 3 Dec).
    if (!found && !(event.key === 'Tab' || event.code === 'Tab') && !(trigger === 'keydown' && event.key.startsWith('Arrow')) && !open) {
      openMenu()
    }
  }

  $: headerSections = (() => {
    const entries = Object.entries(headers || {})
    const list = getOptions(options)
    const out = []
    for (let i = 0; i < entries.length; i++) {
      const [startValue, headerLabel] = entries[i]
      const startIndex = list.indexOf(startValue)
      const endIndex = i + 1 < entries.length ? list.indexOf(entries[i + 1][0]) : list.length
      if (startIndex !== -1) out.push({ header: headerLabel, start: startIndex, end: endIndex })
    }
    return out
  })()

  function getDisplayedSections (searchInput, currentValue, currentAltValue, sourceOptions, currentHeaderSections) {
    const list = getOptions(sourceOptions)
    const sections = currentHeaderSections.length ? currentHeaderSections : [{ header: null, start: 0, end: list?.length || 1 }]
    let displayedOptions = 0
    return sections.map(({ header, start, end }) => {
      const query = searchInput ? (searchInput.startsWith('!') ? searchInput.slice(1) : searchInput) : ''
      const seen = new Set()
      const sectionOptions = list
        .slice(start, end)
        .filter((val) => {
          const dedupeKey = String(val)
          if (seen.has(dedupeKey)) return false
          seen.add(dedupeKey)
          return !query || matchesSearch(getOptionDisplay(val, sourceOptions), query)
        })
        .sort((a, b) => ((hasValue(currentValue, a) ? -1 : 1) - (hasValue(currentValue, b) ? -1 : 1)) || ((hasValue(currentAltValue, a) ? 0 : 1) - (hasValue(currentAltValue, b) ? 0 : 1)))
        .slice(0, Math.max(0, (currentHeaderSections.length ? end : displaySize) - displayedOptions))
      displayedOptions += sectionOptions.length
      return { header, start, options: sectionOptions }
    })
  }

  function selectOption (option) {
    if (hasValue(value, option)) {
      value = arrayValue ? value.filter(item => item !== option) : null
    } else {
      value = arrayValue ? [...(Array.isArray(value) ? value : value ? [value] : []), option] : option
      if (altValue && constrainAlt) altValue = arrayValue ? [] : null
      else if (hasValue(altValue, option)) altValue = arrayValue ? altValue.filter(item => item !== option) : null
    }
    searchTextInput = ''
    notifyForm()
    if (!arrayValue) close()
  }

  function toggleAltOption (option) {
    if (altValue == null) return
    if (hasValue(altValue, option)) {
      altValue = arrayValue ? altValue.filter(item => item !== option) : null
    } else {
      altValue = arrayValue ? [...(Array.isArray(altValue) ? altValue : altValue ? [altValue] : []), option] : option
      if (constrainAlt) value = arrayValue ? [] : null
      else if (hasValue(value, option)) value = arrayValue ? value.filter(item => item !== option) : null
    }
    searchTextInput = ''
    notifyForm()
  }

  $: selectedDisplay = (
    Array.isArray(value) && value.length
      ? value.map((v) => getOptionDisplay(v) || v)
      : []
  ).concat(
    Array.isArray(altValue) && altValue.length
      ? altValue.map((v) => '!' + (getOptionDisplay(v) || v))
      : []
  ).join(', ') || (
    !arrayValue
      ? [
          value != null && value !== '' ? (getOptionDisplay(value) || value) : '',
          altValue != null && altValue !== '' ? '!' + (getOptionDisplay(altValue) || altValue) : ''
        ].filter(Boolean).join(', ')
      : ''
  )
  $: hasSelection = Boolean(selectedDisplay)
  $: sections = open ? getDisplayedSections(searchTextInput ? searchTextInput.toLowerCase() : null, value, altValue, options, headerSections) : []
  $: hasResults = sections.some((s) => s.options.length > 0)
  // Every row shown, in order, for the arrow keys; and where each group's rows start in it.
  $: flatOptions = sections.flatMap((s) => s.options)
  $: sectionOffsets = sections.map((_, i) => sections.slice(0, i).reduce((sum, s) => sum + s.options.length, 0))
</script>

<div class='custom-dropdown position-relative w-full' class:open bind:this={field}>
  <input
    bind:this={inputEl}
    id='search-{id}'
    type='text'
    class='form-control custom-dropdown-input custom-menu-{id} no-bubbles text-truncate {className}'
    class:fix-border={!form}
    class:bg-dark={!form}
    class:bg-dark-light={form}
    class:has-value={hasSelection}
    class:not-reactive={disabled}
    {disabled}
    autocomplete='off'
    spellcheck='false'
    bind:value={searchTextInput}
    on:keydown={(event) => filterTags(event, 'keydown')}
    on:input={(event) => filterTags(event, 'input')}
    on:click={toggleOnClick}
    on:focusout={focusLeft}
    data-option='search'
    placeholder={selectedDisplay || placeholder}
  />
  <span class='dropdown-chevron d-flex align-items-center pointer-events-none' class:open class:disabled aria-hidden='true'>
    <ChevronDown size='1.5rem' />
  </span>
  {#if open}
    <!-- The list never lies over the field: the text typed in it to filter the list stays in sight. -->
    <div bind:this={panel} class='menu-panel custom-menu-{id}' out:popoverPop|global={{ duration: 110, out: true }} use:popover={{ anchor: field, close, matchWidth: true, overlap: false }} on:focusout={focusLeft}>
      <div class='menu-list not-reactive' role='listbox' tabindex='-1' on:mousedown|preventDefault>
        {#if hasResults}
          {#each sections as { header, start, options: sectionOptions }, sectionIndex (`${start}:${sectionIndex}`)}
            {#if sectionOptions.length > 0}
              {#if header}<div class='menu-group text-truncate' role='presentation'>{header}</div>{/if}
              {#each sectionOptions as option, optionIndex (`${option}:${optionIndex}`)}
                {@const isSelected = hasValue(value, option)}
                {@const isAltSelected = hasValue(altValue, option)}
                {@const flatIndex = sectionOffsets[sectionIndex] + optionIndex}
                <button
                  type='button'
                  tabindex='-1'
                  role='option'
                  aria-selected={isSelected || isAltSelected}
                  class='menu-item not-reactive d-flex align-items-center pointer custom-menu-{id}'
                  class:chosen={isSelected}
                  class:alt-chosen={isAltSelected}
                  class:active={flatIndex === activeIndex}
                  on:click={() => selectOption(option)}
                  on:contextmenu|preventDefault={() => toggleAltOption(option)}
                >
                  <span class='menu-text text-truncate'>{getOptionDisplay(option)}</span>
                  <span class='menu-check d-flex flex-shrink-0' aria-hidden='true'>
                    {#if isSelected}
                      <Check size='1.5rem' strokeWidth='2.75' />
                    {:else if isAltSelected}
                      <X size='1.5rem' strokeWidth='2.75' />
                    {/if}
                  </span>
                </button>
              {/each}
            {/if}
          {/each}
        {:else}
          <div class='menu-empty'>No matches</div>
        {/if}
      </div>
    </div>
  {/if}
</div>

<style>
  .custom-dropdown-input {
    padding-right: 2.8rem;
    cursor: pointer;
    transition: box-shadow .15s ease;
  }
  .custom-dropdown-input:focus {
    cursor: text;
  }
  .custom-dropdown-input:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .custom-dropdown-input:not(:disabled):hover {
    box-shadow: inset 0 0 0 1px hsla(var(--white-color-hsl), 0.14);
  }
  .custom-dropdown.open .custom-dropdown-input {
    box-shadow: inset 0 0 0 1px hsla(var(--white-color-hsl), 0.28);
  }
  .custom-dropdown-input.has-value::placeholder {
    color: var(--dm-input-text-color, hsl(var(--white-color-hsl)));
    opacity: 1;
  }
  .fix-border {
    border-radius: 0 !important;
  }
  .dropdown-chevron {
    position: absolute;
    top: 0;
    right: .8rem;
    bottom: 0;
    color: hsla(var(--white-color-hsl), 0.48);
    transition: color .15s ease, rotate .15s ease;
  }
  .custom-dropdown:hover .dropdown-chevron:not(.disabled),
  .dropdown-chevron.open {
    color: hsla(var(--white-color-hsl), 0.9);
  }
  .dropdown-chevron.open {
    rotate: 180deg;
  }
  .dropdown-chevron.disabled {
    opacity: 0.35;
  }

  /* Same app menu panel as SelectMenu.svelte, portaled via popover so nothing clips it. */
  .menu-panel {
    position: fixed;
    top: 0;
    left: 0;
    z-index: 100002;
    max-width: min(40rem, calc(100vw - 1.6rem));
    max-height: min(32rem, calc(100vh - 3.2rem));
    padding: .5rem;
    overflow-y: auto;
    overscroll-behavior: contain;
    border: var(--tip-border);
    border-color: hsla(var(--white-color-hsl), 0.1);
    border-radius: .75rem;
    background: var(--tip-bg);
    box-shadow: var(--tip-shadow);
    cursor: auto;
    user-select: none;
    transform-origin: top left;
    animation: menu-in .14s cubic-bezier(.2, .8, .2, 1);
  }
  .menu-panel:global([data-side='top']) {
    transform-origin: bottom left;
    animation-name: menu-in-up;
  }
  :global(:root.tv) .menu-panel {
    animation: none !important;
  }
  @keyframes menu-in {
    from { opacity: 0; transform: translateY(-.4rem) scale(.98); }
    to { opacity: 1; transform: none; }
  }
  @keyframes menu-in-up {
    from { opacity: 0; transform: translateY(.4rem) scale(.98); }
    to { opacity: 1; transform: none; }
  }
  .menu-list {
    outline: none;
  }
  .menu-group {
    padding: .7rem 1.1rem .3rem;
    font-size: 1.1rem;
    font-weight: 700;
    letter-spacing: .05em;
    text-transform: uppercase;
    color: hsla(var(--white-color-hsl), 0.45);
  }
  .menu-group:first-child {
    padding-top: .35rem;
  }
  .menu-item {
    gap: 1.2rem;
    width: 100%;
    height: 3.4rem;
    margin: 0;
    padding: 0 1rem 0 1.1rem;
    border: 0;
    border-radius: .45rem;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.82);
    font-family: inherit;
    font-size: 1.4rem;
    line-height: 1.4;
    text-align: left;
    transition: background-color .1s ease, color .1s ease;
  }
  .menu-item:hover {
    scale: 1;
    background: hsla(var(--white-color-hsl), 0.08);
    color: hsl(var(--white-color-hsl));
  }
  .menu-item.chosen {
    background: hsla(var(--white-color-hsl), 0.1);
    color: hsl(var(--white-color-hsl));
    font-weight: 600;
  }
  .menu-item.chosen:hover {
    background: hsla(var(--white-color-hsl), 0.15);
  }
  .menu-item.alt-chosen {
    background: hsla(352, 68%, 42%, 0.22);
    color: hsl(352, 90%, 78%);
    font-weight: 600;
  }
  .menu-item.alt-chosen:hover {
    background: hsla(352, 68%, 42%, 0.32);
  }
  /* The row the arrow keys are on: the same lighter fill as a row under the pointer (look of 3 Dec). */
  .menu-item.active {
    background: hsla(var(--white-color-hsl), 0.08);
    color: hsl(var(--white-color-hsl));
  }
  .menu-item.chosen.active {
    background: hsla(var(--white-color-hsl), 0.15);
  }
  .menu-item.alt-chosen.active {
    background: hsla(352, 68%, 42%, 0.32);
    color: hsl(352, 90%, 78%);
  }
  /* Native Android TV Tier 5 dropdown row focus: crisp solid white inverted row (replaces legacy 0.4rem blue ring). */
  :global(:root.tv) .custom-dropdown-input {
    transition: background-color 120ms ease, border-color 120ms ease;
  }
  :global(:root.tv) .menu-item.active {
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: none !important;
    outline: none !important;
  }
  :global(:root.tv) .menu-item.alt-chosen.active {
    background: #e53953 !important;
    color: #ffffff !important;
  }
  .menu-text {
    flex: 1 1 0;
    min-width: 0;
  }
  .menu-check {
    width: 1.5rem;
    color: currentColor;
  }
  .menu-empty {
    padding: .8rem 1.1rem;
    font-size: 1.3rem;
    color: hsla(var(--white-color-hsl), 0.45);
    text-align: center;
  }

  @media (prefers-reduced-motion: reduce) {
    .menu-panel {
      animation: none;
    }
  }
</style>
