<script>
  import { tick } from 'svelte'
  import { Check, ChevronDown, Search, X } from 'lucide-svelte'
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
  export let searchable = false
  export let disabled = false
  export let placeholder = 'Any'
  export let label = ''
  let className = ''
  export { className as class }

  /** @type {HTMLElement} */
  let field
  /** @type {HTMLButtonElement} */
  let triggerEl
  /** @type {HTMLInputElement | null} */
  let searchEl = null
  /** @type {HTMLElement | null} */
  let listEl = null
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

  async function openMenu () {
    if (disabled || open) return
    open = true
    searchTextInput = ''
    await tick()
    activeIndex = flatOptions.length ? 0 : -1
    if (searchable && !hasNoHover()) {
      searchEl?.focus({ preventScroll: true })
    } else {
      listEl?.focus({ preventScroll: true })
    }
    scrollActiveIntoView()
  }

  function close ({ outside = false } = {}) {
    if (!open) return
    open = false
    searchTextInput = ''
    activeIndex = -1
    if (!outside) triggerEl?.focus({ preventScroll: true })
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

  /** Pick the active row (as exclusion when Shift is held or search starts with "!"). */
  async function pickActive ({ exclude = false } = {}) {
    const option = flatOptions[activeIndex]
    if (option === undefined) return
    if ((exclude || searchTextInput.startsWith('!')) && altValue != null) toggleAltOption(option)
    else selectOption(option)
    if (!open) return
    // The chosen rows move to the top of the list: the arrow keys stay on the row just taken.
    await tick()
    const idx = flatOptions.indexOf(option)
    activeIndex = idx !== -1 ? idx : (flatOptions.length ? 0 : -1)
    scrollActiveIntoView()
  }

  function toggleOnClick () {
    if (disabled) return
    if (open) close()
    else openMenu()
  }

  function notifyForm () {
    setTimeout(() => form?.dispatchEvent(new Event('input', { bubbles: true })))
  }

  /** Keyboard navigation inside the non-searchable listbox (matches SelectMenu.svelte). @param {KeyboardEvent} event */
  function onListKeyDown (event) {
    if (disabled || event.altKey || event.ctrlKey || event.metaKey) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close()
      return
    }
    if (!flatOptions.length) return
    const last = flatOptions.length - 1
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      event.preventDefault()
      event.stopPropagation()
      activeIndex = activeIndex < 0 ? 0 : Math.min(last, activeIndex + 1)
      scrollActiveIntoView()
      return
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'ArrowUp' && activeIndex <= 0 && searchable && searchEl) {
        searchEl.focus({ preventScroll: true })
        return
      }
      activeIndex = activeIndex < 0 ? last : Math.max(0, activeIndex - 1)
      scrollActiveIntoView()
      return
    }
    if (event.key === 'Home' || event.key === 'PageUp') {
      event.preventDefault()
      event.stopPropagation()
      activeIndex = 0
      scrollActiveIntoView()
      return
    }
    if (event.key === 'End' || event.key === 'PageDown') {
      event.preventDefault()
      event.stopPropagation()
      activeIndex = last
      scrollActiveIntoView()
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      event.stopPropagation()
      if (activeIndex < 0) activeIndex = 0
      pickActive({ exclude: event.shiftKey })
      return
    }
    if (event.key.length === 1 && !searchable) {
      const letter = event.key.toLowerCase()
      const start = Math.max(0, activeIndex)
      for (let i = 1; i <= flatOptions.length; i++) {
        const idx = (start + i) % flatOptions.length
        if (String(getOptionDisplay(flatOptions[idx]) || '').toLowerCase().startsWith(letter)) {
          event.preventDefault()
          event.stopPropagation()
          activeIndex = idx
          scrollActiveIntoView()
          break
        }
      }
    }
  }

  /** Keyboard handling inside the optional popover filter box (only rendered when `searchable` is true). @param {KeyboardEvent} event */
  function onSearchKeyDown (event) {
    if (disabled) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close()
      return
    }
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && flatOptions.length) {
      event.preventDefault()
      event.stopPropagation()
      const last = flatOptions.length - 1
      if (event.key === 'ArrowDown') activeIndex = activeIndex < 0 ? 0 : Math.min(last, activeIndex + 1)
      else activeIndex = activeIndex < 0 ? last : Math.max(0, activeIndex - 1)
      scrollActiveIntoView()
      return
    }
    if (event.key === 'Enter' && flatOptions.length) {
      event.preventDefault()
      event.stopPropagation()
      if (activeIndex >= 0 && activeIndex < flatOptions.length) {
        pickActive({ exclude: event.shiftKey })
        return
      }
      const isAlt = searchTextInput.startsWith('!')
      const inputValue = (isAlt ? searchTextInput.slice(1) : searchTextInput).trim().toLowerCase()
      if (!inputValue) return
      const match =
        flatOptions.find(item => String(getOptionDisplay(item) || '').toLowerCase() === inputValue) ||
        flatOptions.find(item => String(getOptionDisplay(item) || '').toLowerCase().startsWith(inputValue)) ||
        flatOptions[0]
      if (match !== undefined) {
        if ((isAlt || event.shiftKey) && altValue != null) toggleAltOption(match)
        else selectOption(match)
      }
    }
  }

  function onSearchInput () {
    activeIndex = flatOptions.length ? 0 : -1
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

  function getDisplayedSections (searchInput, currentValue, currentAltValue, sourceOptions, currentHeaderSections, isSearchable) {
    const list = getOptions(sourceOptions)
    const sections = currentHeaderSections.length ? currentHeaderSections : [{ header: null, start: 0, end: list?.length || 1 }]
    const maxItems = (!isSearchable || currentHeaderSections.length) ? Infinity : Math.max(displaySize, 40)
    let displayedOptions = 0
    return sections.map(({ header, start, end }) => {
      const query = searchInput ? (searchInput.startsWith('!') ? searchInput.slice(1) : searchInput) : ''
      const seen = new Set()
      let sectionOptions = list
        .slice(start, end)
        .filter((val) => {
          const dedupeKey = String(val)
          if (seen.has(dedupeKey)) return false
          seen.add(dedupeKey)
          return !query || matchesSearch(getOptionDisplay(val, sourceOptions), query)
        })
        .sort((a, b) => ((hasValue(currentValue, a) ? -1 : 1) - (hasValue(currentValue, b) ? -1 : 1)) || ((hasValue(currentAltValue, a) ? 0 : 1) - (hasValue(currentAltValue, b) ? 0 : 1)))
      if (Number.isFinite(maxItems)) {
        sectionOptions = sectionOptions.slice(0, Math.max(0, maxItems - displayedOptions))
      }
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
  $: ariaLabelText = `${label || placeholder}: ${selectedDisplay || placeholder}`
  $: sections = open ? getDisplayedSections(searchTextInput ? searchTextInput.toLowerCase() : null, value, altValue, options, headerSections, searchable) : []
  $: hasResults = sections.some((s) => s.options.length > 0)
  // Every row shown, in order, for the arrow keys; and where each group's rows start in it.
  $: flatOptions = sections.flatMap((s) => s.options)
  $: sectionOffsets = sections.map((_, i) => sections.slice(0, i).reduce((sum, s) => sum + s.options.length, 0))
</script>

<div class='custom-dropdown position-relative w-full' class:open bind:this={field}>
  <button
    bind:this={triggerEl}
    id='search-{id}'
    type='button'
    class='form-control custom-dropdown-trigger custom-menu-{id} d-flex align-items-center text-left no-bubbles {className}'
    class:fix-border={!form}
    class:bg-dark={!form}
    class:bg-dark-light={form}
    class:has-value={hasSelection}
    class:empty={!hasSelection}
    class:not-reactive={disabled}
    {disabled}
    aria-haspopup='listbox'
    aria-expanded={open}
    aria-label={ariaLabelText}
    on:click={toggleOnClick}
    on:focusout={focusLeft}
    data-option='search'
  >
    <span class='dropdown-value text-truncate'>{selectedDisplay || placeholder}</span>
    <span class='dropdown-chevron d-flex align-items-center flex-shrink-0 pointer-events-none' class:open class:disabled aria-hidden='true'>
      <ChevronDown size='1.5rem' />
    </span>
  </button>
  {#if open}
    <div bind:this={panel} class='menu-panel custom-menu-{id}' out:popoverPop|global={{ duration: 110, out: true }} use:popover={{ anchor: field, close, matchWidth: true, overlap: false }} on:focusout={focusLeft}>
      {#if searchable}
        <div class='menu-search-wrap'>
          <Search size='1.4rem' class='menu-search-icon' aria-hidden='true' />
          <input
            bind:this={searchEl}
            type='search'
            class='menu-search no-bubbles'
            autocomplete='off'
            spellcheck='false'
            placeholder={altValue != null ? 'Filter… (! to exclude)' : 'Filter…'}
            bind:value={searchTextInput}
            on:keydown={onSearchKeyDown}
            on:input={onSearchInput}
          />
          {#if searchTextInput}
            <button type='button' class='menu-search-clear not-reactive' aria-label='Clear filter' on:click={() => { searchTextInput = ''; onSearchInput(); searchEl?.focus({ preventScroll: true }) }}>
              <X size='1.4rem' strokeWidth='2.4' />
            </button>
          {/if}
        </div>
      {/if}
      <div bind:this={listEl} class='menu-list not-reactive' role='listbox' aria-multiselectable={arrayValue} tabindex='0' on:keydown={onListKeyDown} on:mousedown|preventDefault>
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
  .custom-dropdown-trigger {
    width: 100%;
    gap: .8rem;
    padding-right: .8rem;
    cursor: pointer;
    user-select: none;
    color: var(--dm-input-text-color, hsl(var(--white-color-hsl)));
    transition: box-shadow .15s ease;
  }
  .custom-dropdown-trigger.empty {
    color: hsla(var(--white-color-hsl), 0.48);
  }
  .custom-dropdown-trigger:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .custom-dropdown-trigger:not(:disabled):hover {
    box-shadow: inset 0 0 0 1px hsla(var(--white-color-hsl), 0.14);
  }
  .custom-dropdown.open .custom-dropdown-trigger {
    box-shadow: inset 0 0 0 1px hsla(var(--white-color-hsl), 0.28);
  }
  .dropdown-value {
    flex: 1 1 0;
    min-width: 0;
  }
  .fix-border {
    border-radius: 0 !important;
  }
  .dropdown-chevron {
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
    display: flex;
    flex-direction: column;
    padding: .5rem;
    overflow: hidden;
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
  .menu-search-wrap {
    position: relative;
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    padding: .15rem .15rem .45rem;
  }
  .menu-search-wrap :global(.menu-search-icon) {
    position: absolute;
    left: 1rem;
    color: hsla(var(--white-color-hsl), 0.45);
    pointer-events: none;
  }
  .menu-search {
    width: 100%;
    height: 3.1rem;
    padding: 0 3rem 0 3rem;
    border: 1px solid hsla(var(--white-color-hsl), 0.1);
    border-radius: .45rem;
    background: hsla(var(--white-color-hsl), 0.05);
    color: hsl(var(--white-color-hsl));
    font-family: inherit;
    font-size: 1.35rem;
    outline: none;
  }
  .menu-search::-webkit-search-cancel-button {
    -webkit-appearance: none;
    appearance: none;
  }
  .menu-search::placeholder {
    color: hsla(var(--white-color-hsl), 0.45);
  }
  .menu-search:focus {
    border-color: hsla(var(--white-color-hsl), 0.25);
    background: hsla(var(--white-color-hsl), 0.08);
  }
  .menu-search-clear {
    position: absolute;
    right: .45rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2.4rem;
    height: 2.4rem;
    padding: 0;
    border: 0;
    border-radius: .35rem;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.56);
    cursor: pointer;
    scale: 1 !important;
  }
  .menu-search-clear:active {
    background: hsla(var(--white-color-hsl), 0.12);
    color: hsl(var(--white-color-hsl));
  }
  :global(:root.phone) .menu-panel {
    border: 0;
    border-radius: 0.4rem;
    background: var(--phone-surface-2, var(--dark-color-very-light));
    box-shadow: inset 0 0 0 1px var(--phone-hairline, hsla(var(--white-color-hsl), 0.07)), 0 8px 24px rgba(0, 0, 0, 0.55);
  }
  :global(:root.phone) .menu-list {
    scrollbar-width: none;
  }
  :global(:root.phone) .menu-list::-webkit-scrollbar {
    display: none;
  }
  :global(:root.phone) .menu-search-wrap {
    padding: 2px 2px 6px;
  }
  :global(:root.phone) .menu-search-wrap :global(.menu-search-icon) {
    left: 12px;
    width: 15px;
    height: 15px;
  }
  :global(:root.phone) .menu-search {
    height: 36px;
    padding: 0 36px 0 34px;
    border-radius: 0.4rem;
    background: var(--phone-surface-1, var(--dark-color-light));
    border-color: hsla(var(--white-color-hsl), 0.1);
    font-size: 13px;
  }
  :global(:root.phone) .menu-search-clear {
    right: 4px;
    width: 32px;
    height: 32px;
  }
  :global(:root.phone) .menu-search-clear :global(svg) {
    width: 15px;
    height: 15px;
  }
  :global(:root.phone) .menu-item {
    height: auto;
    min-height: 44px;
    padding: 8px 12px;
    border-radius: 0.4rem;
    font-size: 14px;
    line-height: 20px;
  }
  :global(:root.phone) .menu-empty {
    padding: 12px;
    font-size: 13px;
  }
  .menu-list {
    flex: 1 1 auto;
    overflow-y: auto;
    overscroll-behavior: contain;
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
  :global(:root.tv) .custom-dropdown-trigger {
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
