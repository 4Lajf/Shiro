<script context='module'>
  const badgeKeys = ['title', 'search', 'genre', 'genre_not', 'tag', 'tag_not', 'season', 'year', 'format', 'format_not', 'status', 'status_not', 'sort', 'hideSubs', 'hideMyAnime', 'hideStatus', 'showMyAnime', 'showStatus']
  const badgeDisplayNames = { title: BookUser, search: Type, genre: Hash, genre_not: Hash, tag: Hash, tag_not: Hash, season: CalendarRange, year: Leaf, format: Tv, format_not: MonitorUp, status: MonitorPlay, status_not: MonitorX, sort: ArrowDownWideNarrow, hideMyAnime: EyeOff, showMyAnime: Hourglass, hideSubs: AudioLines }
  const sortOptions = { TITLE_ROMAJI: 'Title', SEARCH_MATCH: 'Relevance', START_DATE_DESC: 'Release Date', SCORE_DESC: 'Score', POPULARITY_DESC: 'Popularity', UPDATED_AT_DESC: 'Date Updated', UPDATED_TIME_DESC: 'Last Updated', STARTED_ON_DESC: 'Start Date', FINISHED_ON_DESC: 'Completed Date', PROGRESS_DESC: 'Your Progress', USER_SCORE_DESC: 'Your Score' }
  const formatOptions = { TV: 'TV Show', MOVIE: 'Movie', TV_SHORT: 'TV Short', SPECIAL: 'Special', OVA: 'OVA', ONA: 'ONA' }

  export function searchCleanup(search, badge) {
    return Object.fromEntries(Object.entries(search).map((entry) => (!badge || badgeKeys.includes(entry[0])) && entry).filter(a => a?.[1]&& (!Array.isArray(a[1]) || a[1].length > 0)))
  }
</script>

<script>
  import { genreIcons, genreList, tagList } from '@/modules/anime/anime.js'
  import { currentYear } from '@/modules/providers/anilist/anilist.js'
  import { page } from '@/modules/navigation.js'
  import { settings } from '@/modules/settings.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { ANDROID } from '@/modules/bridge.js'
  import { click } from '@/modules/lib/click.js'
  import { toast } from 'svelte-sonner'
  import Helper from '@/modules/providers/helper.js'
  import CustomDropdown from '@/components/CustomDropdown.svelte'
  import SelectMenu from '@/components/SelectMenu.svelte'
  import BottomSheet from '@/components/BottomSheet.svelte'
  import { BookUser, Type, Leaf, CalendarRange, MonitorPlay, MonitorUp, MonitorX, Tv, ArrowDownWideNarrow, Filter, FilterX, X, Tags, Hash, SlidersHorizontal, Eye, EyeOff, Hourglass, Mic, AudioLines, Search, Grid3X3, Grid2X2, ChevronDown } from 'lucide-svelte'

  const MY_ANIME_STATUSES = ['CURRENT', 'COMPLETED', 'DROPPED', 'PAUSED', 'REPEATING']
  const SEASON_OPTIONS = [
    { value: '', label: 'Any', empty: true },
    { value: 'WINTER', label: 'Winter' },
    { value: 'SPRING', label: 'Spring' },
    { value: 'SUMMER', label: 'Summer' },
    { value: 'FALL', label: 'Fall' }
  ]
  const YEAR_OPTIONS = [
    { value: '', label: 'Any', empty: true },
    ...Array.from({ length: currentYear - 1940 + 2 }, (_, i) => {
      const y = currentYear + 1 - i
      return { value: String(y), label: String(y) }
    })
  ]

  export let clearNow
  export let search

  let form
  let searchTextInput = search.search || null
  let searchTags = getTags()
  $: if (clearNow) searchTags = getTags()

  function getTags() {
    delete search.clearNow
    return {
      headers: {
        [genreList[0]]: 'Genres',
        [tagList[0]]: 'Tags'
      },
      tags: [...toArray(search?.genre), ...toArray(search?.tag)],
      tags_not: [...toArray(search?.genre_not), ...toArray(search?.tag_not)]
    }
  }

  $: {
    for (const [key, val] of Object.entries({
      genre: searchTags.tags.filter(val => genreList.includes(val)),
      tag: searchTags.tags.filter(val => tagList.includes(val)),
      genre_not: searchTags.tags_not.filter(val => genreList.includes(val)),
      tag_not: searchTags.tags_not.filter(val => tagList.includes(val))
    })) {
      const current = Array.isArray(search[key]) ? search[key] : []
      if (current.length !== val.length || current.join() !== val.join()) search[key] = val
    }
  }

  $: sanitisedSearch = Object.entries(searchCleanup(search, true)).flatMap(
    ([key, value]) => {
      if (Array.isArray(value)) return value.map((item) => ({ key, value: item }))
      else return [{ key, value }]
    }
  )

  function searchClear() {
    search = {
      scheduleList: ($page === page.SCHEDULE),
      genre: [],
      genre_not: [],
      tag: [],
      tag_not: [],
      format: [],
      format_not: [],
      status: [],
      status_not: [],
      ...(search.fileEdit ? { fileEdit: search.fileEdit } : {}),
      ...(($page === page.SCHEDULE) ? { load: search.load } : { season: '', sort: ''}),
      ...(($page === page.SCHEDULE) && Helper.hasList()
        ? { showMyAnime: true, showStatus: MY_ANIME_STATUSES }
        : {})
    }
    searchTags.tags = []
    searchTags.tags_not = []
    if (!$phoneLayout) searchTextInput?.focus?.()
    form?.dispatchEvent(new Event('input', { bubbles: true }))
  }

  let phoneFilterOpen = false
  $: phoneFilteredBadges = sanitisedSearch.filter(b => b.key !== 'search' && b.key !== 'hideStatus' && b.key !== 'showStatus' && (search.userList || b.key !== 'title') && !(b.key === 'sort' && b.value === 'TRENDING_DESC'))
  $: phoneActiveFilterCount = phoneFilteredBadges.length

  function phoneBadgeLabel (badge) {
    if (badge.key === 'sort') return getSortDisplayName(badge.value)
    if (badge.key === 'format' || badge.key === 'format_not') return getFormatDisplayName(badge.value)
    if (badge.key === 'hideMyAnime') return 'Hide my anime'
    if (badge.key === 'showMyAnime') return 'My anime only'
    if (badge.key === 'hideSubs') return 'Dubbed'
    return String(badge.value).replace(/_/g, ' ')
  }

  function triggerSearchInput () {
    form?.dispatchEvent(new Event('input', { bubbles: true }))
  }

  function clearPhoneQuery () {
    search.search = ''
    triggerSearchInput()
  }

  function cyclePhoneGenre (genre) {
    const inc = searchTags.tags.includes(genre)
    const exc = searchTags.tags_not.includes(genre)
    if (!inc && !exc) {
      searchTags.tags = [...searchTags.tags, genre]
    } else if (inc) {
      searchTags.tags = searchTags.tags.filter(g => g !== genre)
      searchTags.tags_not = [...searchTags.tags_not, genre]
    } else {
      searchTags.tags_not = searchTags.tags_not.filter(g => g !== genre)
    }
    searchTags = searchTags
    triggerSearchInput()
  }

  const PHONE_FORMAT_CHIPS = Object.entries(formatOptions).map(([value, label]) => ({ value, label }))
  const PHONE_STATUS_CHIPS = [
    { value: 'RELEASING', label: 'Releasing' },
    { value: 'FINISHED', label: 'Finished' },
    { value: 'NOT_YET_RELEASED', label: 'Not yet released' },
    { value: 'CANCELLED', label: 'Cancelled' }
  ]

  /** Cycle a multi-select include/exclude filter chip (matching PC CustomDropdown include/exclude parity). */
  function cyclePhoneListFilter (key, val) {
    const incKey = key
    const excKey = `${key}_not`
    const inc = Array.isArray(search[incKey]) ? search[incKey] : []
    const exc = Array.isArray(search[excKey]) ? search[excKey] : []
    if (!inc.includes(val) && !exc.includes(val)) {
      search[incKey] = [...inc, val]
    } else if (inc.includes(val)) {
      search[incKey] = inc.filter(v => v !== val)
      search[excKey] = [...exc, val]
    } else {
      search[excKey] = exc.filter(v => v !== val)
    }
    triggerSearchInput()
  }

  let phoneGenresOpen = false
  let phoneAllTagsOpen = false
  let phoneGenreQuery = ''
  // Genres as they are, with an expandable full Tags list below; typing searches every genre and tag.
  $: phoneGenreNeedle = phoneGenreQuery.trim().toLowerCase()
  $: phoneSearchMatches = phoneGenreNeedle
    ? [...genreList, ...tagList].filter(name => name.toLowerCase().includes(phoneGenreNeedle))
    : []
  $: phoneGenresLocked = !!search.disableSearch || (!Helper.isAniAuth() && Helper.isUserSort(search))
  $: phonePickedGenres = [
    ...searchTags.tags.map(name => ({ name, excluded: false })),
    ...searchTags.tags_not.map(name => ({ name, excluded: true }))
  ]
  function dropPhoneGenre (name) {
    searchTags.tags = searchTags.tags.filter(g => g !== name)
    searchTags.tags_not = searchTags.tags_not.filter(g => g !== name)
    searchTags = searchTags
    triggerSearchInput()
  }
  function setMyAnimeMode (mode) {
    if (search.disableHide || search.disableSearch || !Helper.hasList() || mode === myAnimeMode) return
    search.hideMyAnime = mode === 'hide'
    search.hideStatus = mode === 'hide' ? MY_ANIME_STATUSES : ''
    search.showMyAnime = mode === 'show'
    search.showStatus = mode === 'show' ? MY_ANIME_STATUSES : ''
    triggerSearchInput()
  }

  function getSortDisplayName(value) {
    return sortOptions[value] || value
  }

  function getFormatDisplayName(value) {
    return formatOptions[value] || value
  }

  function removeBadge(badge) {
    if (badge.key === 'title') {
      delete search.load
      delete search.disableHide
      delete search.userList
      delete search.continueWatching
      delete search.completedList
      if (Helper.isUserSort(search)) {
        search.sort = ''
      }
    } else if ((badge.key.startsWith('genre') || badge.key.startsWith('tag')) && !search.userList) delete search.title
    else if (badge.key === 'hideMyAnime') delete search.hideStatus
    else if (badge.key === 'showMyAnime') delete search.showStatus
    if (Array.isArray(search[badge.key])) {
      search[badge.key] = search[badge.key].filter((item) => item !== badge.value)
      if (badge.key.startsWith('tag') || badge.key.startsWith('genre')) {
        searchTags.tags = searchTags.tags.filter((item) => item !== badge.value)
        searchTags.tags_not = searchTags.tags_not.filter((item) => item !== badge.value)
      }
      if (search[badge.key].length === 0) search[badge.key] = badge.key.includes('status') || badge.key.includes('format') ? [] : ''
    } else search[badge.key] = ''
    form.dispatchEvent(new Event('input', { bubbles: true }))
  }

  function toggleHideMyAnime() {
    if (search.disableHide || search.disableSearch || !Helper.hasList()) return
    search.hideMyAnime = !search.hideMyAnime
    search.hideStatus = search.hideMyAnime ? MY_ANIME_STATUSES : ''
    search.showMyAnime = false
    search.showStatus = ''
    form.dispatchEvent(new Event('input', { bubbles: true }))
  }

  function toggleShowMyAnime() {
    if (search.disableHide || search.disableSearch || !Helper.hasList()) return
    search.showMyAnime = !search.showMyAnime
    search.showStatus = search.showMyAnime ? MY_ANIME_STATUSES : ''
    search.hideMyAnime = false
    search.hideStatus = ''
    form.dispatchEvent(new Event('input', { bubbles: true }))
  }

  /**
   * Schedule list filter: cycle Show All → Hide My Anime → Show My Anime.
   */
  function cycleMyAnimeMode () {
    if (search.disableHide || search.disableSearch || !Helper.hasList()) return
    if (!search.hideMyAnime && !search.showMyAnime) {
      search.hideMyAnime = true
      search.hideStatus = MY_ANIME_STATUSES
      search.showMyAnime = false
      search.showStatus = ''
    } else if (search.hideMyAnime) {
      search.hideMyAnime = false
      search.hideStatus = ''
      search.showMyAnime = true
      search.showStatus = MY_ANIME_STATUSES
    } else {
      search.hideMyAnime = false
      search.hideStatus = ''
      search.showMyAnime = false
      search.showStatus = ''
    }
    form.dispatchEvent(new Event('input', { bubbles: true }))
  }

  $: useMyAnimeCycle = !!search.scheduleList
  $: myAnimeMode = search.showMyAnime ? 'show' : search.hideMyAnime ? 'hide' : 'all'
  $: myAnimeTooltip = myAnimeMode === 'show' ? 'Show my anime' : myAnimeMode === 'hide' ? 'Hide my anime' : 'Show all'
  $: myAnimeIcon = myAnimeMode === 'show' ? Hourglass : myAnimeMode === 'hide' ? EyeOff : Eye

  function toggleSubs() {
    search.hideSubs = !search.hideSubs
    form.dispatchEvent(new Event('input', { bubbles: true }))
  }

  function clearTags() { // cannot specify genre and tag filtering with user specific sorting options when using alternative authentication.
    if (!Helper.isAniAuth() && Helper.isUserSort(search)) {
      search.genre = []
      search.genre_not = []
      search.tag = []
      search.tag_not = []
      searchTags.tags = []
      searchTags.tags_not = []
    }
  }

  let voiceSearching = false
  async function handleVoiceSearch () {
    if (voiceSearching || search.disableSearch) return
    voiceSearching = true
    try {
      const res = await ANDROID.startVoiceSearch('Search anime by voice')
      if (res?.ok && res?.query) {
        search.search = res.query
        form?.dispatchEvent(new Event('input', { bubbles: true }))
      } else if (res?.unavailable) {
        toast.info('Voice search unavailable', { description: 'Install Google Speech Services on this device to use voice search.' })
      }
    } finally {
      voiceSearching = false
    }
  }

  function changeCardMode(type) {
    $settings.cards = type
    form.dispatchEvent(new Event('input', { bubbles: true }))
  }

  let advancedSearch = 'd-advanced-search'
  function toggleAdvancedSearch() {
    if (!advancedSearch?.length) advancedSearch = 'd-advanced-search'
    else advancedSearch = ''
  }

  function toArray(value) {
    return Array.isArray(value) ? value : value ? [value] : []
  }

  $: sortMenuOptions = [
    { value: search.sort === 'TRENDING_DESC' ? 'TRENDING_DESC' : '', label: 'Trending' },
    { value: 'POPULARITY_DESC', label: 'Popularity' },
    { value: 'TITLE_ROMAJI', label: 'Title' },
    { value: 'SCORE_DESC', label: 'Score' },
    { value: 'SEARCH_MATCH', label: 'Relevance' },
    { value: 'START_DATE_DESC', label: 'Release Date' },
    ...(search.userList && search.title && !search.missedList
      ? [
          ...(search.completedList ? [{ value: 'FINISHED_ON_DESC', label: 'Completed Date' }] : []),
          ...(!search.planningList ? [{ value: 'STARTED_ON_DESC', label: 'Start Date' }] : []),
          { value: 'UPDATED_TIME_DESC', label: 'Last Updated' },
          ...(!search.completedList && !search.planningList ? [{ value: 'PROGRESS_DESC', label: 'Your Progress' }] : []),
          ...(search.completedList || search.droppedList ? [{ value: 'USER_SCORE_DESC', label: 'Your Score' }] : [])
        ]
      : [])
  ]
</script>

{#if $phoneLayout}
  <form class='phone-search-shell position-sticky top-0 z-40 w-full' class:bg-very-dark={search.fileEdit} on:input on:submit|preventDefault={() => searchTextInput?.blur?.()} bind:this={form}>
    <div class='phone-search-row'>
      <div class='phone-search-box'>
        <Search size='18' strokeWidth='2.4' class='phone-search-icon' />
        <input
          bind:this={searchTextInput}
          type='search'
          enterkeyhint='search'
          inputmode='search'
          class='phone-search-input'
          autocomplete='off'
          spellcheck='false'
          bind:value={search.search}
          data-option='search'
          disabled={search.disableSearch}
          placeholder='Search anime…'
        />
        {#if search.search}
          <button type='button' class='phone-search-inline-btn' aria-label='Clear search' on:click={clearPhoneQuery}>
            <X size='17' strokeWidth='2.5' />
          </button>
        {/if}
        {#if !search.disableSearch}
          <button type='button' class='phone-search-inline-btn' aria-label='Voice search' disabled={voiceSearching} on:click={handleVoiceSearch}>
            <Mic size='18' class={voiceSearching ? 'voice-active' : ''} />
          </button>
        {/if}
      </div>
      <button
        type='button'
        class='phone-filter-btn'
        class:has-active={phoneActiveFilterCount > 0}
        aria-label='Filters'
        on:click={() => { searchTextInput?.blur?.(); phoneFilterOpen = true }}
      >
        <SlidersHorizontal size='17' />
        {#if phoneActiveFilterCount > 0}
          <span class='phone-filter-count'>{phoneActiveFilterCount}</span>
        {/if}
      </button>
      {#if phoneActiveFilterCount > 0 || search.search}
        <button
          type='button'
          class='phone-filter-btn phone-reset-btn'
          aria-label='Reset filters'
          on:click={searchClear}
        >
          <FilterX size='17' />
        </button>
      {/if}
    </div>
    {#if phoneFilteredBadges.length > 0}
      <div class='phone-active-chips' role='list' aria-label='Active filters'>
        {#each phoneFilteredBadges as badge (`${badge.key}:${badge.value}`)}
          <button
            type='button'
            class='phone-active-chip'
            class:excluded={badge.key.includes('_not')}
            on:click={() => removeBadge(badge)}
          >
            <span class='text-truncate'>{phoneBadgeLabel(badge)}</span>
            <X size='13' strokeWidth='2.5' />
          </button>
        {/each}
      </div>
    {/if}
  </form>

  <BottomSheet open={phoneFilterOpen} title='Filters' maxHeight='82dvh' onClose={() => { phoneFilterOpen = false; phoneGenreQuery = ''; phoneAllTagsOpen = false }}>
    <div class='phone-fs-stack'>
      <div class='phone-fs-grid'>
        {#if !search.scheduleList}
          <div class='phone-fs-field'>
            <span class='phone-fs-label'>Sort</span>
            <SelectMenu
              variant='control'
              class='phone-fs-menu'
              label='Sort'
              options={sortMenuOptions}
              value={sortMenuOptions.some(o => o.value === (search.sort || '')) ? (search.sort || '') : ''}
              disabled={search.disableSearch}
              on:change={(e) => { search.sort = e.detail; clearTags(); triggerSearchInput() }}
            />
          </div>
          <div class='phone-fs-field'>
            <span class='phone-fs-label'>Season</span>
            <SelectMenu
              variant='control'
              class='phone-fs-menu'
              label='Season'
              placeholder='Any'
              options={SEASON_OPTIONS}
              value={search.season || ''}
              disabled={search.disableSearch}
              on:change={(e) => { search.season = e.detail; triggerSearchInput() }}
            />
          </div>
          <div class='phone-fs-field'>
            <span class='phone-fs-label'>Year</span>
            <SelectMenu
              variant='control'
              class='phone-fs-menu'
              label='Year'
              placeholder='Any'
              searchable
              searchPlaceholder='Search years…'
              options={YEAR_OPTIONS}
              value={search.year ? String(search.year) : ''}
              disabled={search.disableSearch}
              on:change={(e) => { search.year = e.detail ? Number(e.detail) : ''; triggerSearchInput() }}
            />
          </div>
        {/if}
        <div class='phone-fs-field'>
          <span class='phone-fs-label'>Audio</span>
          <div class='phone-fs-toggle-box'>
            <label class='phone-fs-toggle-text' for='phone-fs-dubbed'>Dubbed only</label>
            <div class='custom-switch phone-fs-switch'>
              <input type='checkbox' id='phone-fs-dubbed' checked={!!search.hideSubs} disabled={search.disableSearch} on:change={toggleSubs} />
              <label for='phone-fs-dubbed' aria-label='Dubbed only'></label>
            </div>
          </div>
        </div>
      </div>

      <div class='phone-fs-block'>
        <button type='button' class='phone-fs-row phone-fs-row-btn' aria-expanded={phoneGenresOpen} disabled={phoneGenresLocked} on:click={() => { phoneGenresOpen = !phoneGenresOpen }}>
          <span class='phone-fs-row-label'>Genres &amp; Tags</span>
          <span class='phone-fs-row-value'>{phonePickedGenres.length ? `${phonePickedGenres.length} chosen` : 'Any'}</span>
          <ChevronDown size='16' class={phoneGenresOpen ? 'phone-fs-chev open' : 'phone-fs-chev'} />
        </button>
        {#if phonePickedGenres.length && !phoneGenresOpen}
          <div class='phone-fs-picked'>
            {#each phonePickedGenres as picked (picked.name)}
              <button type='button' class='phone-fs-chip' class:excluded={picked.excluded} aria-label={`Remove ${picked.name}`} on:click={() => dropPhoneGenre(picked.name)}>
                <span>{picked.name}</span><X size='12' strokeWidth='2.6' />
              </button>
            {/each}
          </div>
        {/if}
        {#if phoneGenresOpen && !phoneGenresLocked}
          <div class='phone-fs-genres'>
            <input type='search' class='phone-fs-find no-bubbles' autocomplete='off' spellcheck='false' placeholder='Find a genre or tag' bind:value={phoneGenreQuery} />
            {#if phoneGenreNeedle}
              <div class='phone-fs-tag-scroll'>
                <div class='phone-fs-tag-grid'>
                  {#each phoneSearchMatches as item (item)}
                    <button
                      type='button'
                      class='phone-fs-chip phone-fs-cell'
                      class:selected={searchTags.tags.includes(item)}
                      class:excluded={searchTags.tags_not.includes(item)}
                      on:click={() => cyclePhoneGenre(item)}
                    ><span>{item}</span></button>
                  {:else}
                    <div class='phone-fs-none'>Nothing by that name.</div>
                  {/each}
                </div>
              </div>
            {:else}
              <div class='phone-fs-genre-grid'>
                {#each genreList as genre (genre)}
                  <button
                    type='button'
                    class='phone-fs-chip phone-fs-cell'
                    class:selected={searchTags.tags.includes(genre)}
                    class:excluded={searchTags.tags_not.includes(genre)}
                    on:click={() => cyclePhoneGenre(genre)}
                  ><span>{genre}</span></button>
                {/each}
              </div>
              {#if tagList.length}
                <button
                  type='button'
                  class='phone-fs-tags-toggle'
                  aria-expanded={phoneAllTagsOpen}
                  on:click={() => { phoneAllTagsOpen = !phoneAllTagsOpen }}
                >
                  <span>{phoneAllTagsOpen ? 'Hide tags' : `Show all tags (${tagList.length})`}</span>
                  <ChevronDown size='15' class={phoneAllTagsOpen ? 'phone-fs-chev open' : 'phone-fs-chev'} />
                </button>
                {#if phoneAllTagsOpen}
                  <div class='phone-fs-tag-scroll'>
                    <div class='phone-fs-tag-grid'>
                      {#each tagList as tag (tag)}
                        <button
                          type='button'
                          class='phone-fs-chip phone-fs-cell'
                          class:selected={searchTags.tags.includes(tag)}
                          class:excluded={searchTags.tags_not.includes(tag)}
                          on:click={() => cyclePhoneGenre(tag)}
                        ><span>{tag}</span></button>
                      {/each}
                    </div>
                  </div>
                {/if}
              {/if}
            {/if}
            <div class='phone-fs-hint'>Tap to include, again to exclude, once more to clear.</div>
          </div>
        {/if}
      </div>

      <div class='phone-fs-block phone-fs-chips-block'>
        <div class='phone-fs-chips-section'>
          <span class='phone-fs-label'>Format</span>
          <div class='phone-fs-chip-wrap'>
            {#each PHONE_FORMAT_CHIPS as opt (opt.value)}
              {@const inc = Array.isArray(search.format) && search.format.includes(opt.value)}
              {@const exc = Array.isArray(search.format_not) && search.format_not.includes(opt.value)}
              <button
                type='button'
                class='phone-fs-chip'
                class:selected={inc}
                class:excluded={exc}
                disabled={search.disableSearch}
                on:click={() => cyclePhoneListFilter('format', opt.value)}
              >
                <span>{opt.label}</span>
              </button>
            {/each}
          </div>
        </div>
        {#if !search.scheduleList}
          <div class='phone-fs-chips-section'>
            <span class='phone-fs-label'>Status</span>
            <div class='phone-fs-chip-wrap'>
              {#each PHONE_STATUS_CHIPS as opt (opt.value)}
                {@const inc = Array.isArray(search.status) && search.status.includes(opt.value)}
                {@const exc = Array.isArray(search.status_not) && search.status_not.includes(opt.value)}
                <button
                  type='button'
                  class='phone-fs-chip'
                  class:selected={inc}
                  class:excluded={exc}
                  disabled={search.disableSearch}
                  on:click={() => cyclePhoneListFilter('status', opt.value)}
                >
                  <span>{opt.label}</span>
                </button>
              {/each}
            </div>
          </div>
        {/if}
      </div>

      <div class='phone-fs-block'>
        {#if Helper.hasList()}
          <div class='phone-fs-row'>
            <span class='phone-fs-row-label'>My anime</span>
            <div class='phone-fs-seg' role='radiogroup' aria-label='My anime'>
              {#each [['all', 'All'], ['hide', 'Hide'], ['show', 'Only']] as [mode, label] (mode)}
                <button type='button' role='radio' class='phone-fs-seg-opt' class:active={myAnimeMode === mode} aria-checked={myAnimeMode === mode} disabled={search.disableHide || search.disableSearch} on:click={() => setMyAnimeMode(mode)}>{label}</button>
              {/each}
            </div>
          </div>
        {/if}
        <div class='phone-fs-row'>
          <span class='phone-fs-row-label'>Card size</span>
          <div class='phone-fs-seg' role='radiogroup' aria-label='Card size'>
            <button type='button' role='radio' class='phone-fs-seg-opt' class:active={$settings.cards === 'small'} aria-checked={$settings.cards === 'small'} on:click={() => { if ($settings.cards !== 'small') changeCardMode('small') }}>Compact</button>
            <button type='button' role='radio' class='phone-fs-seg-opt' class:active={$settings.cards === 'full'} aria-checked={$settings.cards === 'full'} on:click={() => { if ($settings.cards !== 'full') changeCardMode('full') }}>Large</button>
          </div>
        </div>
      </div>
    </div>

    <svelte:fragment slot='footer' let:close>
      <div class='phone-fs-footer'>
        <button type='button' class='phone-fs-btn-secondary' on:click={() => { phoneGenreQuery = ''; phoneAllTagsOpen = false; searchClear() }}>Reset all</button>
        <button type='button' class='phone-fs-btn-primary' on:click={close}>Show results</button>
      </div>
    </svelte:fragment>
  </BottomSheet>
{:else}
<form class='container-fluid px-md-10 bg-dark position-sticky top-0 search-container z-40' class:px-10={search.fileEdit} class:px-md-50={!search.fileEdit} class:search-desktop-top={!SUPPORTS.isAndroid && !search.fileEdit} class:pt-10={SUPPORTS.isAndroid && !search.fileEdit} class:bg-very-dark={search.fileEdit} on:input bind:this={form}>
  <div class='row align-items-end'>
    <div class='col-lg col-sm-4 col-6 p-10 d-flex flex-column justify-content-end' class:d-advanced-title={advancedSearch}>
      <div class='pb-10 font-weight-semi-bold d-flex align-items-center {advancedSearch} font-scale-24'>
        <Type class='mr-10 block-scale-30'/>
        <div>Title</div>
      </div>
      <div class='input-group'>
        <Search size='2.6rem' strokeWidth='2.5' class='position-absolute z-10 text-dark-light h-full pl-10 pointer-events-none'/>
        <input
          bind:this={searchTextInput}
          type='search'
          class='form-control bg-dark-light text-capitalize pl-35 rounded-1 text-truncate title-input'
          autocomplete='off'
          spellcheck='false'
          bind:value={search.search}
          data-option='search'
          disabled={search.disableSearch}
          placeholder='Search anime…'/>
        {#if SUPPORTS.isAndroid && !search.disableSearch}
          <div class='input-group-append'>
            <button
              type='button'
              class='btn btn-square bg-dark-light border-0 d-flex align-items-center justify-content-center'
              title='Voice search'
              aria-label='Voice search'
              disabled={voiceSearching}
              on:click={handleVoiceSearch}
            >
              <Mic size='1.8rem' class={voiceSearching ? 'voice-active' : ''} />
            </button>
          </div>
        {/if}
      </div>
    </div>
    <div class='col-lg col-sm-4 col-6 p-10 z-4 d-flex {advancedSearch} flex-column justify-content-end'>
      <div class='pb-10 font-weight-semi-bold d-flex align-items-center font-scale-24'>
        <Hash class='mr-10 block-scale-30'/>
        <div>Genres</div>
      </div>
      <div class='input-group' title={(!Helper.isAniAuth() && Helper.isUserSort(search)) ? 'Cannot use with sort: ' + sortOptions[search.sort] : ''}>
        <CustomDropdown id={`tags-input`} label='Genres' searchable bind:form headers={searchTags.headers} options={[...toArray(genreList), ...toArray(tagList)]} bind:value={searchTags.tags} bind:altValue={searchTags.tags_not} constrainAlt={false} placeholder='Any genre' disabled={search.disableSearch || (!Helper.isAniAuth() && Helper.isUserSort(search))}/>
      </div>
    </div>
    <div class='col-lg col-sm-4 col-6 p-10 z-4 d-none {advancedSearch} flex-column justify-content-end' class:d-flex={!search.scheduleList}>
      <div class='pb-10 font-weight-semi-bold d-flex align-items-center font-scale-24'>
        <CalendarRange class='mr-10 block-scale-30'/>
        <div>Season</div>
      </div>
      <div class='input-group'>
        <SelectMenu
          variant='control'
          class='bg-dark-light'
          label='Season'
          placeholder='Any season'
          options={SEASON_OPTIONS}
          value={search.season || ''}
          disabled={search.disableSearch}
          on:change={(event) => {
            search.season = event.detail
            form?.dispatchEvent(new Event('input', { bubbles: true }))
          }}
        />
      </div>
    </div>
    <div class='col-lg col-sm-4 col-6 p-10 z-4 d-none {advancedSearch} flex-column justify-content-end' class:d-flex={!search.scheduleList}>
      <div class='pb-10 font-weight-semi-bold d-flex align-items-center font-scale-24'>
        <Leaf class='mr-10 block-scale-30'/>
        <div>Year</div>
      </div>
      <div class='input-group'>
        <SelectMenu
          id='search-year-input'
          variant='control'
          class='bg-dark-light'
          label='Year'
          placeholder='Any year'
          searchable
          searchPlaceholder='Search years…'
          options={YEAR_OPTIONS}
          value={search.year ? String(search.year) : ''}
          disabled={search.disableSearch}
          on:change={(event) => {
            search.year = event.detail ? Number(event.detail) : ''
            form?.dispatchEvent(new Event('input', { bubbles: true }))
          }}
        />
      </div>
    </div>
    <div class='col-sm col-6 p-10 z-3 d-flex {advancedSearch} flex-column justify-content-end'>
      <div class='pb-10 font-weight-semi-bold d-flex align-items-center font-scale-24'>
        <Tv class='mr-10 block-scale-30'/>
        <div>Format</div>
      </div>
      <div class='input-group'>
        <CustomDropdown id={`format-input`} label='Format' bind:form options={{ TV: 'TV Show', MOVIE: 'Movie', TV_SHORT: 'TV Short', SPECIAL: 'Special', OVA: 'OVA', ONA: 'ONA' }} bind:value={search.format} bind:altValue={search.format_not} placeholder='Any format' bind:disabled={search.disableSearch}/>
      </div>
    </div>
    <div class='col-sm col-6 p-10 z-2 d-none {advancedSearch} flex-column justify-content-end' class:d-flex={!search.scheduleList}>
      <div class='pb-10 font-weight-semi-bold d-flex align-items-center font-scale-24'>
        <MonitorPlay class='mr-10 block-scale-30'/>
        <div>Status</div>
      </div>
      <div class='input-group'>
        <CustomDropdown id={`status-input`} label='Status' bind:form options={{ RELEASING: 'Releasing', FINISHED: 'Finished', NOT_YET_RELEASED: 'Not Yet Released', CANCELLED: 'Cancelled' }} bind:value={search.status} bind:altValue={search.status_not} placeholder='Any status' bind:disabled={search.disableSearch}/>
      </div>
    </div>
    <div class='col-sm col-6 p-10 d-none {advancedSearch} flex-column justify-content-end' class:d-flex={!search.scheduleList}>
      <div class='pb-10 font-weight-semi-bold d-flex align-items-center font-scale-24'>
        <ArrowDownWideNarrow class='mr-10 block-scale-30'/>
        <div>Sort</div>
      </div>
      <div class='input-group'>
        <SelectMenu
          variant='control'
          class='bg-dark-light'
          label='Sort'
          options={sortMenuOptions}
          value={search.sort || ''}
          disabled={search.disableSearch}
          on:change={(event) => {
            search.sort = event.detail
            clearTags()
            form?.dispatchEvent(new Event('input', { bubbles: true }))
          }}
        />
      </div>
    </div>
    <div class='col-auto p-10 d-flex align-items-end search-action-group'>
      <div class='d-none d-advanced-search-toggle'>
        <button class='btn btn-square bg-dark-light px-5 border-0 z-1' type='button' title='Advanced Search' use:click={toggleAdvancedSearch} disabled={search.disableHide || search.disableSearch} class:search-toggle-on={!advancedSearch?.length}>
          <label for='d-advanced-search-toggle' class='pointer mb-0 d-flex align-items-center justify-content-center'>
            <SlidersHorizontal size='1.625rem' />
          </label>
        </button>
      </div>
      {#if !search.fileEdit}
        <button
          class='btn btn-square bg-dark-light px-5 border-0 z-1'
          type='button'
          title={useMyAnimeCycle ? myAnimeTooltip : (search.showMyAnime ? 'Show My Anime' : 'Hide My Anime')}
          use:click={useMyAnimeCycle ? cycleMyAnimeMode : toggleHideMyAnime}
          on:contextmenu|preventDefault={useMyAnimeCycle ? cycleMyAnimeMode : toggleShowMyAnime}
          disabled={search.disableHide || search.disableSearch || !Helper.hasList()}
          class:search-toggle-on={search.hideMyAnime}
          class:text-octonary={search.showMyAnime}
          class:text-muted={useMyAnimeCycle && myAnimeMode === 'all'}
        >
          <label for='hide-my-anime' class='pointer mb-0 d-flex align-items-center justify-content-center'>
            <svelte:component this={useMyAnimeCycle ? myAnimeIcon : (search.showMyAnime ? badgeDisplayNames['showMyAnime'] : badgeDisplayNames['hideMyAnime'])} size='1.625rem' />
          </label>
        </button>
        <button class='btn btn-square bg-dark-light px-5 border-0 z-1' type='button' title='Dubbed Audio' use:click={toggleSubs} disabled={search.disableSearch} class:search-toggle-on={search.hideSubs}>
          <label for='hide-subs' class='pointer mb-0 d-flex align-items-center justify-content-center'>
            <AudioLines size='1.625rem' />
          </label>
        </button>
      {/if}
      <button class='btn btn-square bg-dark-light d-flex align-items-center justify-content-center px-5 border-0 z-1' type='button' title='Reset Filters' use:click={searchClear} disabled={(sanitisedSearch.length <= 0) && !search.clearNext} class:text-danger={!!sanitisedSearch?.length || search.disableSearch || search.clearNext}>
        {#if !!sanitisedSearch?.length || search.disableSearch || search.clearNext}
          <FilterX size='1.625rem' />
        {:else}
          <Filter size='1.625rem' />
        {/if}
      </button>
    </div>
  </div>
  <!-- One fixed-height row for the filter tags and the card-size toggles: no tall empty band above the grid, and no
       jump when the first tag appears (owner 2026-11-02). -->
  <div class='w-full px-10 d-flex align-items-center search-tags-row'>
    <form class='min-w-0'>
      <!-- Not a stop for the remote: this wrapper does nothing itself, and Left from a filter tag landed on it (review of 3 Dec). -->
      <div class='not-reactive'>
        {#if sanitisedSearch?.length}
          {@const filteredBadges = sanitisedSearch.filter(badge => badge.key !== 'hideStatus' && badge.key !== 'showStatus' && (search.userList || badge.key !== 'title'))}
          <div class='d-flex flex-wrap flex-row align-items-center'>
            {#if filteredBadges.length > 0}
              <span class='row-icon text-dark-light mr-10'><Tags size='1.625rem'/></span>
            {/if}
          {#each badgeKeys as key}
            {@const matchingBadges = filteredBadges.filter(badge => badge.key === key)}
            {#each matchingBadges as badge}
              {#if badge.key === key && (badge.key !== 'hideStatus' && badge.key !== 'showStatus' && (search.userList || badge.key !== 'title')) && !(badge.key === 'sort' && badge.value === 'TRENDING_DESC')}
                <div use:click={() => removeBadge(badge)} title='Remove Filter' class='badge border-0 py-5 px-10 text-capitalize mr-10 text-white text-nowrap d-flex align-items-center my-2' style='max-width: 60vw' class:bg-dark-light={!badge.key.includes('_not')} class:bg-danger-very-dim={badge.key.includes('_not')}>
                  <svelte:component this={badge.key === 'genre' ? genreIcons[badge.value] || badgeDisplayNames[badge.key] : badgeDisplayNames[badge.key]} class='mr-5 square-scale-18'/>
                  <span class='text-truncate'>{badge.key === 'sort' ? getSortDisplayName(badge.value) : (badge.key === 'format' || badge.key === 'format_not') ? getFormatDisplayName(badge.value) : (badge.key === 'hideMyAnime' ? 'Hide My Anime' : badge.key === 'showMyAnime' ? 'Show My Anime' : badge.key === 'hideSubs' ? 'Dubbed' : ('' + badge.value).replace(/_/g, ' ').toLowerCase())}</span>
                  <button on:click={() => removeBadge(badge)} class='pointer bg-transparent border-0 icon text-white position-relative pl-0 pr-0 pt-0 x-filter d-flex align-items-center z-1' type='button' tabindex='-1'><X size='1.3rem' strokeWidth='3'/></button>
                </div>
              {/if}
            {/each}
          {/each}
          </div>
        {/if}
      </div>
    </form>
    <span class='row-icon mr-20 filled ml-auto icon text-dark-light pointer' class:d-advanced-search={!advancedSearch?.length} class:d-none={!(!search.disableSearch && !search.clearNext)} title='Small Cards' class:text-muted={$settings.cards === 'small'} use:click={() => { if ($settings.cards !== 'small') changeCardMode('small') }}><Grid3X3 size='1.625rem' /></span>
    <span class='row-icon icon text-dark-light pointer' class:d-advanced-search={!advancedSearch?.length} class:d-none={!(!search.disableSearch && !search.clearNext)} title='Large Cards' class:text-muted={$settings.cards === 'full'} use:click={() => { if ($settings.cards !== 'full') changeCardMode('full') }}><Grid2X2 size='1.625rem' /></span>
  </div>
</form>
{/if}

<style>
  /* Clear the native Windows caption overlay at every desktop width (including <=768px narrow windows). */
  .search-desktop-top {
    padding-top: var(--titlebar-clearance, 32px);
  }
  :global(:root.phone) .search-desktop-top,
  :global(:root.tv) .search-desktop-top {
    padding-top: 8px;
  }
  .search-action-group {
    gap: 0.6rem;
    margin-left: auto;
  }
  .phone-search-shell {
    background: var(--dark-color);
    padding: max(8px, var(--safe-area-top, 0px)) 14px 8px;
  }
  .phone-search-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .phone-search-box {
    flex: 1 1 auto;
    min-width: 0;
    height: 36px;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 4px 0 10px;
    border: 0;
    border-radius: 0.4rem;
    background: var(--dark-color-light);
  }
  :global(.phone-search-icon) {
    color: hsla(var(--white-color-hsl), 0.5);
    flex-shrink: 0;
  }
  .phone-search-input {
    flex: 1 1 auto;
    min-width: 0;
    height: 100%;
    border: 0;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.94);
    font-size: 13px;
    outline: none;
    box-shadow: none !important;
  }
  .phone-search-input::placeholder {
    color: hsla(var(--white-color-hsl), 0.45);
  }
  .phone-search-input::-webkit-search-cancel-button {
    display: none;
  }
  .phone-search-inline-btn {
    position: relative;
    width: 36px;
    height: 36px;
    border: 0;
    border-radius: 0.4rem;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.68);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .phone-active-chips {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 8px;
    overflow-x: auto;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
  }
  .phone-active-chips::-webkit-scrollbar {
    display: none;
  }
  .phone-active-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: var(--phone-touch-min, 36px);
    max-width: 65vw;
    padding: 0 10px;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-light);
    color: hsla(var(--white-color-hsl), 0.9);
    font-size: 12px;
    font-weight: 600;
    text-transform: capitalize;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .phone-active-chip.excluded {
    background: hsla(var(--danger-fill-hsl), 0.24);
    color: var(--danger-ink);
    text-decoration: line-through;
  }
  .phone-filter-btn {
    position: relative;
    width: 36px;
    height: 36px;
    border: 0;
    border-radius: 0.4rem;
    background: var(--dark-color-light);
    color: hsla(var(--white-color-hsl), 0.85);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .phone-filter-btn.has-active {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .phone-reset-btn {
    color: var(--danger-ink);
  }
  .phone-filter-count {
    position: absolute;
    top: -4px;
    right: -4px;
    min-width: 16px;
    height: 16px;
    padding: 0 4px;
    border-radius: 0.4rem;
    background: hsl(var(--white-color-hsl));
    color: var(--dark-color);
    font-size: 10px;
    font-weight: 800;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  /* The filter sheet: the app's own borderless controls on the sheet's surface, a lighter fill for what is picked (R6). */
  .phone-fs-stack {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .phone-fs-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  .phone-fs-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
    margin: 0;
  }
  .phone-fs-label {
    font-size: 11.5px;
    font-weight: 600;
    color: hsla(var(--white-color-hsl), 0.56);
  }
  .phone-fs-field :global(.phone-fs-menu) {
    width: 100%;
    height: 36px !important;
    padding: 0 10px !important;
    border: 0 !important;
    border-radius: 0.4rem !important;
    background-color: var(--dark-color-very-light) !important;
    color: hsla(var(--white-color-hsl), 0.92) !important;
    font-size: 13px !important;
    font-weight: 600 !important;
  }
  .phone-fs-field :global(.phone-fs-menu.empty) {
    color: hsla(var(--white-color-hsl), 0.62) !important;
  }
  .phone-fs-chips-block {
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .phone-fs-chips-section {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .phone-fs-chip-wrap {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .phone-fs-toggle-box {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    height: 36px;
    padding: 0 8px 0 10px;
    margin: 0;
    border-radius: 0.4rem;
    background: var(--dark-color-very-light);
    cursor: pointer;
  }
  .phone-fs-toggle-text {
    flex: 1 1 auto;
    margin: 0;
    cursor: pointer;
    font-size: 13px;
    font-weight: 600;
    color: hsla(var(--white-color-hsl), 0.9);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .phone-fs-block {
    border-radius: 0.4rem;
    background: var(--dark-color-very-light);
    overflow: hidden;
  }
  .phone-fs-row {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 42px;
    padding: 4px 8px 4px 12px;
  }
  .phone-fs-row-btn {
    border: 0;
    background: transparent;
    color: inherit;
    text-align: left;
    padding-right: 12px;
  }
  .phone-fs-row-btn:disabled {
    opacity: 0.5;
  }
  .phone-fs-row-label {
    flex: 1 1 auto;
    min-width: 0;
    margin: 0;
    font-size: 13.5px;
    font-weight: 600;
    color: hsla(var(--white-color-hsl), 0.92);
  }
  .phone-fs-row-value {
    font-size: 12.5px;
    color: hsla(var(--white-color-hsl), 0.56);
    white-space: nowrap;
  }
  .phone-fs-block :global(.phone-fs-chev) {
    color: hsla(var(--white-color-hsl), 0.5);
    flex-shrink: 0;
    transition: transform 0.15s ease;
  }
  .phone-fs-block :global(.phone-fs-chev.open) {
    transform: rotate(180deg);
  }
  .phone-fs-switch {
    flex-shrink: 0;
    display: flex;
    align-items: center;
  }
  .phone-fs-switch label {
    font-size: 0;
    padding-left: 36px !important;
    min-height: 20px !important;
    margin: 0;
  }
  .phone-fs-picked {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 0 12px 10px;
  }
  .phone-fs-genres {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 0 12px 10px;
  }
  .phone-fs-find {
    width: 100%;
    height: 36px;
    padding: 0 10px;
    border: 0;
    border-radius: 0.4rem;
    background: var(--dark-color);
    color: hsla(var(--white-color-hsl), 0.92);
    font-size: 13px;
    outline: none;
    box-shadow: none !important;
  }
  .phone-fs-find::placeholder {
    color: hsla(var(--white-color-hsl), 0.42);
  }
  .phone-fs-genre-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
  }
  @media (max-width: 360px) {
    .phone-fs-genre-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  .phone-fs-tags-toggle {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    min-height: 36px;
    padding: 0 10px;
    border: 0;
    border-radius: 0.4rem;
    background: var(--dark-color);
    color: hsla(var(--white-color-hsl), 0.78);
    font-size: 12.5px;
    font-weight: 600;
  }
  .phone-fs-tag-scroll {
    max-height: 220px;
    overflow-y: auto;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
  }
  .phone-fs-tag-scroll::-webkit-scrollbar {
    display: none;
  }
  .phone-fs-tag-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
  }
  .phone-fs-chip {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    min-width: 0;
    min-height: 36px;
    padding: 0 10px;
    border: 0;
    border-radius: 0.4rem;
    background: var(--dark-color);
    color: hsla(var(--white-color-hsl), 0.82);
    font-size: 12px;
    font-weight: 600;
  }
  .phone-fs-chip > span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .phone-fs-cell {
    width: 100%;
  }
  .phone-fs-picked .phone-fs-chip,
  .phone-fs-chip.selected {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .phone-fs-chip.excluded {
    background: hsla(var(--danger-fill-hsl), 0.26);
    color: var(--danger-ink);
    text-decoration: line-through;
  }
  .phone-fs-hint,
  .phone-fs-none {
    font-size: 11.5px;
    line-height: 15px;
    color: hsla(var(--white-color-hsl), 0.46);
  }
  .phone-fs-none {
    grid-column: 1 / -1;
    padding: 6px 0;
  }
  .phone-fs-seg {
    display: inline-grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(56px, 1fr);
    align-items: center;
    gap: 2px;
    padding: 2px;
    border-radius: 0.4rem;
    background: var(--dark-color);
    flex-shrink: 0;
  }
  .phone-fs-seg-opt {
    min-height: 36px;
    padding: 0 10px;
    border: 0;
    border-radius: 0.4rem;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.62);
    font-size: 12.5px;
    font-weight: 600;
    white-space: nowrap;
    text-align: center;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .phone-fs-seg-opt.active {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .phone-fs-footer {
    display: flex;
    gap: 8px;
  }
  .phone-fs-btn-secondary {
    flex: 1 1 0;
    height: 36px;
    border: 0;
    border-radius: 0.4rem;
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.88);
    font-size: 13px;
    font-weight: 700;
  }
  .phone-fs-btn-primary {
    flex: 1.5 1 0;
    height: 36px;
    border: 0;
    border-radius: 0.4rem;
    background: hsl(var(--white-color-hsl));
    color: var(--dark-color);
    font-size: 13px;
    font-weight: 700;
  }
  .search-tags-row {
    min-height: 4rem;
  }
  .search-toggle-on:not(:focus) {
    background-color: var(--gray-color-light) !important;
    color: hsl(var(--white-color-hsl)) !important;
  }
  :global(.voice-active) {
    color: var(--current-color);
  }
  /* The tag and card-size icons sit in the same square as the icon buttons above, centred on the row (owner 2026-11-03).
     Not d-flex: that utility is !important and would beat the d-none toggles on the card-size icons. */
  .row-icon {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    width: var(--button-height);
    height: var(--button-height);
  }
  .pl-35 {
    padding-left: 3.5rem;
  }

  .badge .x-filter {
    opacity: 0;
    max-width: 0;
    transition: opacity 0.2s ease-in-out, max-width 0.2s, margin-left 0.2s ease-in-out;
  }
  .badge:hover .x-filter {
    opacity: 1;
    max-width: 2rem;
    margin-left: 1.5rem;
  }
  /* A touch screen: a filter tag is a finger's height and always shows its remove cross, as a finger has no hover to
     reveal it (they were 21 px tall on a phone with no visible way to remove them; review of 3 Dec). */
  @media (pointer: coarse) {
    .badge {
      min-height: 4rem;
      /* The filter tag text was 10 pixels on a phone (review of 4 Dec). */
      font-size: 1.3rem;
    }
    .badge .x-filter {
      opacity: 0.85;
      max-width: 2rem;
      margin-left: 0.8rem;
    }
  }
  /* A TV: the same finger-sized filter tag, a step larger, with its remove cross always shown, as a remote has no hover
     to reveal it (the tag text was 11 pixels and the cross hidden; review of 4 Dec). */
  :global(:root.tv) .badge {
    min-height: 4rem;
    font-size: 1.4rem;
  }
  :global(:root.tv) .badge .x-filter {
    opacity: 0.85;
    max-width: 2rem;
    margin-left: 0.8rem;
  }
  @media (hover: none) and (pointer: none) {
    .badge {
      min-height: 4rem;
      font-size: 1.4rem;
    }
    .badge .x-filter {
      opacity: 0.85;
      max-width: 2rem;
      margin-left: 0.8rem;
    }
  }

  .title-input::placeholder {
    text-transform: none;
  }

  input:not(:focus):invalid {
    box-shadow: 0 0 0 0.2rem var(--danger-fill) !important;
  }

  @media (max-width: 768px), (max-height: 450px), (max-width: 1000px) and (max-height: 540px) {
    .d-advanced-title {
      flex-basis: 0;
      flex-grow: 1;
      max-width: 100%;
      min-width: 20rem !important;
    }
    .d-advanced-search {
      display: none !important;
    }
    .d-advanced-search-toggle {
      display: flex !important;
    }
  }
  /* At 0.64vw (156rem wide), Android TVs show the full PC desktop search bar (Title, Genres, Season, Format, Status, Sort)
     on one clean row, even at 960x540 CSS viewport (< 992px lg breakpoint and <= 540px height). */
  :global(:root.tv) .search-container { position: static !important; }
  :global(:root.tv) .d-advanced-search.d-flex { display: flex !important; }
  :global(:root.tv) .d-advanced-search-toggle { display: none !important; }
  :global(:root.tv) .search-container > .row > .col-lg,
  :global(:root.tv) .search-container > .row > .col-sm {
    flex: 1 1 0 !important;
    max-width: none !important;
    min-width: 0 !important;
  }
  :global(:root.tv) .search-container > .row > .col-lg:first-child {
    flex: 1.75 1 0 !important;
  }
  @media (hover: none) and (pointer: none) {
    .search-container { position: static !important; }
    .d-advanced-search.d-flex { display: flex !important; }
    .d-advanced-search-toggle { display: none !important; }
    .search-container > .row > .col-lg,
    .search-container > .row > .col-sm {
      flex: 1 1 0 !important;
      max-width: none !important;
      min-width: 0 !important;
    }
    .search-container > .row > .col-lg:first-child {
      flex: 1.75 1 0 !important;
    }
  }
  /* A phone: the field and its five buttons stay on one row (the last button went to a row of its own at a phone's text size). */
  @media (max-width: 575px) {
    .col-auto {
      padding-left: 0.2rem !important;
      padding-right: 0.2rem !important;
    }
    /* The row keeps the page's side margin: its last button touched the screen's edge. */
    .search-container > .row {
      margin-left: 0;
      margin-right: 0;
    }
    /* The last button ends as far from the right edge as the field starts from the left (it was 2 pixels; review of 4 Dec). */
    .search-container > .row > .col-auto:last-child {
      padding-right: 1rem !important;
    }
    .d-advanced-title {
      min-width: 14rem !important;
    }
  }
  /* Unified TV & desktop gamepad Search bar focus: Title input, all dropdowns, icon toggles, filter badges,
     and small/large card grid buttons share the exact same border-free solid-white highlight (zero focus rings, zero field zoom). */
  :global(:root.tv) .title-input:focus,
  :global(:root.gamepad-nav) .title-input:focus {
    outline: none !important;
    background-color: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    caret-color: var(--tv-ink-focus, #0e1015) !important;
    border-color: transparent !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: none !important;
  }
  :global(:root.tv) .title-input:focus::placeholder,
  :global(:root.gamepad-nav) .title-input:focus::placeholder {
    color: rgba(14, 16, 21, 0.56) !important;
    opacity: 1 !important;
  }
  :global(:root.tv) .input-group:focus-within > :global(svg),
  :global(:root.gamepad-nav) .input-group:focus-within > :global(svg) {
    color: var(--tv-ink-focus, #0e1015) !important;
  }
  :global(:root.tv) .badge:focus,
  :global(:root.gamepad-nav) .badge:focus {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.tv) .badge:focus :global(svg),
  :global(:root.tv) .badge:focus :global(span),
  :global(:root.tv) .badge:focus .x-filter,
  :global(:root.gamepad-nav) .badge:focus :global(svg),
  :global(:root.gamepad-nav) .badge:focus :global(span),
  :global(:root.gamepad-nav) .badge:focus .x-filter {
    color: var(--tv-ink-focus, #0e1015) !important;
  }
  :global(:root.tv) .row-icon.pointer,
  :global(:root.gamepad-nav) .row-icon.pointer {
    border-radius: var(--base-border-radius, 0.4rem) !important;
    transition: transform var(--tv-in, 160ms) var(--tv-ease, ease), background-color var(--tv-color-dur, 110ms) ease, color var(--tv-color-dur, 110ms) ease;
  }
  :global(:root.tv) .row-icon.pointer:focus,
  :global(:root.gamepad-nav) .row-icon.pointer:focus {
    outline: none !important;
    border-radius: var(--base-border-radius, 0.4rem) !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: none !important;
  }
  :global(:root.tv) .row-icon.pointer:focus :global(svg),
  :global(:root.gamepad-nav) .row-icon.pointer:focus :global(svg) {
    color: var(--tv-ink-focus, #0e1015) !important;
  }
</style>