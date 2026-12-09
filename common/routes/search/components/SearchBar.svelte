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
  import { traceAnime, genreIcons, genreList, tagList } from '@/modules/anime/anime.js'
  import { currentYear } from '@/modules/providers/anilist/anilist.js'
  import { page } from '@/modules/navigation.js'
  import { settings } from '@/modules/settings.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { ANDROID } from '@/modules/bridge.js'
  import { click } from '@/modules/lib/click.js'
  import { toast } from 'svelte-sonner'
  import Helper from '@/modules/providers/helper.js'
  import CustomDropdown from '@/components/CustomDropdown.svelte'
  import SelectMenu from '@/components/SelectMenu.svelte'
  import BottomSheet from '@/components/BottomSheet.svelte'
  import { popoverPop } from '@/modules/motion.js'
  import { BookUser, Type, Leaf, CalendarRange, MonitorPlay, MonitorUp, MonitorX, Tv, ArrowDownWideNarrow, Filter, FilterX, X, Tags, Hash, SlidersHorizontal, Eye, EyeOff, Hourglass, Mic, AudioLines, ImageUp, Search, Grid3X3, Grid2X2 } from 'lucide-svelte'

  const MY_ANIME_STATUSES = ['CURRENT', 'COMPLETED', 'DROPPED', 'PAUSED', 'REPEATING']
  const SEASON_OPTIONS = [
    { value: '', label: 'Any', empty: true },
    { value: 'WINTER', label: 'Winter' },
    { value: 'SPRING', label: 'Spring' },
    { value: 'SUMMER', label: 'Summer' },
    { value: 'FALL', label: 'Fall' }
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
    if (!SUPPORTS.isPhone) searchTextInput?.focus?.()
    form?.dispatchEvent(new Event('input', { bubbles: true }))
  }

  let phoneFilterOpen = false
  $: phoneActiveFilterCount = sanitisedSearch.filter(b => b.key !== 'search' && b.key !== 'hideStatus' && b.key !== 'showStatus' && (search.userList || b.key !== 'title') && !(b.key === 'sort' && b.value === 'TRENDING_DESC')).length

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

  function togglePhoneArrayFilter (key, val) {
    const arr = Array.isArray(search[key]) ? search[key] : []
    search[key] = arr.includes(val) ? arr.filter(v => v !== val) : [...arr, val]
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
  $: myAnimeTooltip = myAnimeMode === 'show' ? 'Show My Anime' : myAnimeMode === 'hide' ? 'Hide My Anime' : 'Show All'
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

  function handleFile({ target }) {
    const { files } = target
    if (files?.[0]) {
      toast.promise(traceAnime(files[0]), {
        description: 'You can also paste an URL to an image.',
        loading: 'Looking up anime for image...',
        success: 'Found anime for image!',
        error:
          'Couldn\'t find anime for specified image! Try to remove black bars, or use a more detailed image.'
      })
      target.value = null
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

{#if SUPPORTS.isPhone && !search.fileEdit}
  <form class='phone-search-shell position-sticky top-0 z-40 w-full' on:input on:submit|preventDefault={() => searchTextInput?.blur?.()} bind:this={form}>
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
          <button
            type='button'
            class='phone-search-inline-btn'
            aria-label='Clear search'
            in:popoverPop|global={{ duration: 130, y: 0, startScale: 0.78 }}
            out:popoverPop|global={{ duration: 100, y: 0, startScale: 0.78, out: true }}
            on:click={clearPhoneQuery}
          >
            <X size='17' strokeWidth='2.5' />
          </button>
        {/if}
        {#if !search.disableSearch}
          <button type='button' class='phone-search-inline-btn' aria-label='Voice search' disabled={voiceSearching} on:click={handleVoiceSearch}>
            <Mic size='18' class={voiceSearching ? 'text-primary' : ''} />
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
        <SlidersHorizontal size='19' />
        {#if phoneActiveFilterCount > 0}
          <span
            class='phone-filter-count'
            in:popoverPop|global={{ duration: 150, y: 0, startScale: 0.65 }}
            out:popoverPop|global={{ duration: 110, y: 0, startScale: 0.65, out: true }}
          >{phoneActiveFilterCount}</span>
        {/if}
      </button>
    </div>

    <input type='file' class='d-none' id='search-image' accept='image/*' on:input|preventDefault|stopPropagation={handleFile} />
    <div class='phone-chip-strip'>
      <button type='button' class='phone-chip' class:active={phoneActiveFilterCount > 0} on:click={() => { searchTextInput?.blur?.(); phoneFilterOpen = true }}>
        <SlidersHorizontal size='14' />
        <span>Filters{phoneActiveFilterCount ? ` (${phoneActiveFilterCount})` : ''}</span>
      </button>
      <button type='button' class='phone-chip' class:active={!!search.hideSubs} on:click={toggleSubs} disabled={search.disableSearch}>
        <AudioLines size='14' />
        <span>Dubbed</span>
      </button>
      {#if Helper.hasList()}
        <button type='button' class='phone-chip' class:active={!!(search.hideMyAnime || search.showMyAnime)} on:click={useMyAnimeCycle ? cycleMyAnimeMode : toggleHideMyAnime} disabled={search.disableHide || search.disableSearch}>
          <svelte:component this={useMyAnimeCycle ? myAnimeIcon : (search.showMyAnime ? badgeDisplayNames['showMyAnime'] : badgeDisplayNames['hideMyAnime'])} size='14' />
          <span>{search.hideMyAnime ? 'Hidden mine' : search.showMyAnime ? 'My anime' : 'Hide mine'}</span>
        </button>
      {/if}
      {#if !search.scheduleList}
        <label for='search-image' class='phone-chip mb-0'>
          <ImageUp size='14' />
          <span>Image</span>
        </label>
      {/if}
      {#if phoneActiveFilterCount > 0 || search.search}
        <button
          type='button'
          class='phone-chip phone-chip-reset'
          in:popoverPop|global={{ duration: 150, y: 0, startScale: 0.88 }}
          out:popoverPop|global={{ duration: 110, y: 0, startScale: 0.88, out: true }}
          on:click={searchClear}
        >
          <FilterX size='14' />
          <span>Reset</span>
        </button>
      {/if}
    </div>
  </form>

  <BottomSheet open={phoneFilterOpen} title='Filters & Sort' maxHeight='82dvh' onClose={() => { phoneFilterOpen = false }}>
    <div class='phone-fs-stack'>
      {#if !search.scheduleList}
        <div class='phone-fs-section'>
          <div class='phone-fs-label'>Sort by</div>
          <div class='phone-fs-pills'>
            {#each sortMenuOptions.filter(o => o.value) as opt (opt.value)}
              <button
                type='button'
                class='phone-fs-pill'
                class:selected={(search.sort || 'TRENDING_DESC') === opt.value}
                on:click={() => { search.sort = opt.value; clearTags(); triggerSearchInput() }}
              >{opt.label}</button>
            {/each}
          </div>
        </div>
      {/if}

      <div class='phone-fs-section'>
        <div class='phone-fs-label'>Format</div>
        <div class='phone-fs-pills'>
          {#each Object.entries(formatOptions) as [key, label] (key)}
            <button
              type='button'
              class='phone-fs-pill'
              class:selected={Array.isArray(search.format) && search.format.includes(key)}
              on:click={() => togglePhoneArrayFilter('format', key)}
            >{label}</button>
          {/each}
        </div>
      </div>

      {#if !search.scheduleList}
        <div class='phone-fs-section'>
          <div class='phone-fs-label'>Status</div>
          <div class='phone-fs-pills'>
            {#each [['RELEASING', 'Releasing'], ['FINISHED', 'Finished'], ['NOT_YET_RELEASED', 'Not Yet Released']] as [key, label] (key)}
              <button
                type='button'
                class='phone-fs-pill'
                class:selected={Array.isArray(search.status) && search.status.includes(key)}
                on:click={() => togglePhoneArrayFilter('status', key)}
              >{label}</button>
            {/each}
          </div>
        </div>

        <div class='phone-fs-section'>
          <div class='phone-fs-label'>Season &amp; Year</div>
          <div class='phone-fs-pills mb-10'>
            {#each SEASON_OPTIONS as opt (opt.value)}
              <button
                type='button'
                class='phone-fs-pill'
                class:selected={(search.season || '') === opt.value}
                on:click={() => { search.season = opt.value; triggerSearchInput() }}
              >{opt.label}</button>
            {/each}
          </div>
          <select
            class='phone-fs-select'
            aria-label='Year'
            value={search.year || ''}
            on:change={(e) => { search.year = e.currentTarget.value ? Number(e.currentTarget.value) : ''; triggerSearchInput() }}
          >
            <option value=''>Any year</option>
            {#each Array.from({ length: currentYear - 1940 + 2 }, (_, i) => currentYear + 1 - i) as yr (yr)}
              <option value={yr}>{yr}</option>
            {/each}
          </select>
        </div>
      {/if}

      <div class='phone-fs-section'>
        <div class='phone-fs-label'>Genres <span class='phone-fs-hint'>(tap once to include, twice to exclude)</span></div>
        <div class='phone-fs-pills'>
          {#each genreList as genre (genre)}
            {@const isInc = searchTags.tags.includes(genre)}
            {@const isExc = searchTags.tags_not.includes(genre)}
            <button
              type='button'
              class='phone-fs-pill'
              class:selected={isInc}
              class:excluded={isExc}
              on:click={() => cyclePhoneGenre(genre)}
            >{genre}</button>
          {/each}
        </div>
      </div>

      <div class='phone-fs-section'>
        <div class='phone-fs-label'>Card size</div>
        <div class='phone-fs-pills'>
          <button type='button' class='phone-fs-pill' class:selected={$settings.cards === 'small'} on:click={() => changeCardMode('small')}>Compact grid</button>
          <button type='button' class='phone-fs-pill' class:selected={$settings.cards === 'full'} on:click={() => changeCardMode('full')}>Large cards</button>
        </div>
      </div>
    </div>

    <svelte:fragment slot='footer' let:close>
      <div class='phone-fs-footer'>
        <button type='button' class='phone-fs-btn-secondary' on:click={() => { searchClear() }}>Reset all</button>
        <button type='button' class='phone-fs-btn-primary' on:click={close}>Show results</button>
      </div>
    </svelte:fragment>
  </BottomSheet>
{:else}
<form class='container-fluid px-md-10 bg-dark position-sticky top-0 search-container z-40' class:adv-open={!advancedSearch?.length} class:px-10={search.fileEdit} class:px-md-50={!search.fileEdit} class:pt-28px={!SUPPORTS.isAndroid && !search.fileEdit} class:pt-20={SUPPORTS.isAndroid && !search.fileEdit} class:mt-20={!SUPPORTS.isAndroid && !search.fileEdit} class:mt-md-0={!SUPPORTS.isAndroid && !search.fileEdit} class:bg-very-dark={search.fileEdit} style:--container-color={search.fileEdit ? 'var(--dark-color-dim)' : 'var(--dark-color)'} on:input bind:this={form}>
  <div class='row'>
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
              <Mic size='1.8rem' class={voiceSearching ? 'text-primary' : ''} />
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
        <CustomDropdown id={`tags-input`} bind:form headers={searchTags.headers} options={[...toArray(genreList), ...toArray(tagList)]} bind:value={searchTags.tags} bind:altValue={searchTags.tags_not} constrainAlt={false} placeholder='Any genre' disabled={search.disableSearch || (!Helper.isAniAuth() && Helper.isUserSort(search))}/>
      </div>
    </div>
    <div class='col-lg col-sm-4 col-12 p-10 z-4 d-none {advancedSearch} flex-column justify-content-end' class:d-flex={!search.scheduleList}>
      <div class='pb-10 font-weight-semi-bold d-flex align-items-center font-scale-24'>
        <CalendarRange class='mr-10 block-scale-30'/>
        <div>Season</div>
      </div>
      <div class='d-flex align-items-center'>
        <div class='input-group'>
          <SelectMenu
            variant='control'
            class='bg-dark-light border-right-dark radius-right-0'
            label='Season'
            placeholder='Season'
            options={SEASON_OPTIONS}
            value={search.season || ''}
            disabled={search.disableSearch}
            on:change={(event) => {
              search.season = event.detail
              form?.dispatchEvent(new Event('input', { bubbles: true }))
            }}
          />
        </div>
        <div class='input-group'>
          <CustomDropdown id={`year-input`} class='radius-left-0' bind:form options={Array.from({ length: currentYear - 1940 + 2 }, (_, i) => currentYear + 1 - i)} bind:value={search.year} arrayValue={false} displaySize={40} placeholder='Year' bind:disabled={search.disableSearch}/>
        </div>
      </div>
    </div>
    <div class='col-sm col-6 p-10 z-3 d-flex {advancedSearch} flex-column justify-content-end'>
      <div class='pb-10 font-weight-semi-bold d-flex align-items-center font-scale-24'>
        <Tv class='mr-10 block-scale-30'/>
        <div>Format</div>
      </div>
      <div class='input-group'>
        <CustomDropdown id={`format-input`} bind:form options={{ TV: 'TV Show', MOVIE: 'Movie', TV_SHORT: 'TV Short', SPECIAL: 'Special', OVA: 'OVA', ONA: 'ONA' }} bind:value={search.format} bind:altValue={search.format_not} placeholder='Any format' bind:disabled={search.disableSearch}/>
      </div>
    </div>
    <div class='col-sm col-6 p-10 z-2 d-none {advancedSearch} flex-column justify-content-end' class:d-flex={!search.scheduleList}>
      <div class='pb-10 font-weight-semi-bold d-flex align-items-center font-scale-24'>
        <MonitorPlay class='mr-10 block-scale-30'/>
        <div>Status</div>
      </div>
      <div class='input-group'>
        <CustomDropdown id={`status-input`} bind:form options={{ RELEASING: 'Releasing', FINISHED: 'Finished', NOT_YET_RELEASED: 'Not Yet Released', CANCELLED: 'Cancelled' }} bind:value={search.status} bind:altValue={search.status_not} placeholder='Any status' bind:disabled={search.disableSearch}/>
      </div>
    </div>
    <div class='col-sm col-12 p-10 d-none {advancedSearch} flex-column justify-content-end' class:d-flex={!search.scheduleList}>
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
    <div class='col-auto p-10 d-none d-advanced-search-toggle'>
      <div class='align-self-end'>
        <button class='btn btn-square bg-dark-light px-5 align-self-end border-0 z-1' type='button' title='Advanced Search' use:click={toggleAdvancedSearch} disabled={search.disableHide || search.disableSearch} class:text-primary={!advancedSearch?.length}>
          <label for='d-advanced-search-toggle' class='pointer mb-0 d-flex align-items-center justify-content-center'>
            <SlidersHorizontal size='1.625rem' />
          </label>
        </button>
      </div>
    </div>
    {#if !search.fileEdit}
      <div class='col-auto p-10 d-flex'>
        <div class='align-self-end'>
          <button
            class='btn btn-square bg-dark-light px-5 align-self-end border-0 z-1'
            type='button'
            title={useMyAnimeCycle ? myAnimeTooltip : (search.showMyAnime ? 'Show My Anime' : 'Hide My Anime')}
            use:click={useMyAnimeCycle ? cycleMyAnimeMode : toggleHideMyAnime}
            on:contextmenu|preventDefault={useMyAnimeCycle ? cycleMyAnimeMode : toggleShowMyAnime}
            disabled={search.disableHide || search.disableSearch || !Helper.hasList()}
            class:text-primary={search.hideMyAnime}
            class:text-octonary={search.showMyAnime}
            class:text-muted={useMyAnimeCycle && myAnimeMode === 'all'}
          >
            <label for='hide-my-anime' class='pointer mb-0 d-flex align-items-center justify-content-center'>
              <svelte:component this={useMyAnimeCycle ? myAnimeIcon : (search.showMyAnime ? badgeDisplayNames['showMyAnime'] : badgeDisplayNames['hideMyAnime'])} size='1.625rem' />
            </label>
          </button>
        </div>
      </div>
      <div class='col-auto p-10 d-flex'>
        <div class='align-self-end'>
          <button class='btn btn-square bg-dark-light px-5 align-self-end border-0 z-1' type='button' title='Dubbed Audio' use:click={toggleSubs} disabled={search.disableSearch} class:text-primary={search.hideSubs}>
            <label for='hide-subs' class='pointer mb-0 d-flex align-items-center justify-content-center'>
              <AudioLines size='1.625rem' />
            </label>
          </button>
        </div>
      </div>
      <input type='file' class='d-none' id='search-image' accept='image/*' on:input|preventDefault|stopPropagation={handleFile} />
      <div class='col-auto p-10 d-none' class:d-flex={!search.scheduleList}>
        <div class='align-self-end'>
          <button class='btn btn-square bg-dark-light px-5 align-self-end border-0 z-1' type='button' title='Image Search'>
            <label for='search-image' class='pointer mb-0 d-flex align-items-center justify-content-center'>
              <ImageUp size='1.625rem' />
            </label>
          </button>
        </div>
      </div>
    {/if}
    <div class='col-auto p-10 d-flex'>
      <div class='align-self-end'>
        <button class='btn btn-square bg-dark-light d-flex align-items-center justify-content-center px-5 align-self-end border-0 z-1' type='button' title='Reset Filters' use:click={searchClear} disabled={(sanitisedSearch.length <= 0) && !search.clearNext} class:text-danger={!!sanitisedSearch?.length || search.disableSearch || search.clearNext}>
          {#if !!sanitisedSearch?.length || search.disableSearch || search.clearNext}
            <FilterX size='1.625rem' />
          {:else}
            <Filter size='1.625rem' />
          {/if}
        </button>
      </div>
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
                <div
                  use:click={() => removeBadge(badge)}
                  title='Remove Filter'
                  class='badge border-0 py-5 px-10 text-capitalize mr-10 text-white text-nowrap d-flex align-items-center my-2'
                  style:max-width='60vw'
                  class:bg-dark-light={!badge.key.includes('_not')}
                  class:bg-danger-very-dim={badge.key.includes('_not')}
                  in:popoverPop|global={{ duration: 150, y: 0, startScale: 0.9 }}
                  out:popoverPop|global={{ duration: 110, y: 0, startScale: 0.9, out: true }}
                >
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
  .phone-search-shell {
    background: var(--phone-glass, hsla(220, 12%, 7%, 0.88));
    backdrop-filter: blur(20px) saturate(160%);
    -webkit-backdrop-filter: blur(20px) saturate(160%);
    padding: calc(max(12px, var(--safe-area-top, 0px)) + 4px) 16px 10px;
    border-bottom: 1px solid var(--phone-hairline, hsla(0, 0%, 100%, 0.06));
  }
  .phone-search-row {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .phone-search-box {
    flex: 1 1 auto;
    min-width: 0;
    height: 42px;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 6px 0 12px;
    border-radius: 8px;
    background: var(--phone-surface-2, hsl(220, 10%, 16%));
  }
  :global(.phone-search-icon) {
    color: hsla(0, 0%, 100%, 0.52);
    flex-shrink: 0;
  }
  .phone-search-input {
    flex: 1 1 auto;
    min-width: 0;
    height: 100%;
    border: 0;
    background: transparent;
    color: hsla(0, 0%, 100%, 0.94);
    font-size: 14px;
    outline: none;
  }
  .phone-search-input::placeholder {
    color: hsla(0, 0%, 100%, 0.45);
  }
  .phone-search-inline-btn {
    width: 34px;
    height: 34px;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: hsla(0, 0%, 100%, 0.72);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    transition: background-color 0.12s ease, color 0.12s ease;
  }
  .phone-search-inline-btn:active {
    background: hsla(0, 0%, 100%, 0.1);
  }
  .phone-filter-btn {
    position: relative;
    width: 42px;
    height: 42px;
    border: 0;
    border-radius: 8px;
    background: var(--phone-surface-2, hsl(220, 10%, 16%));
    color: hsla(0, 0%, 100%, 0.88);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    transition: background-color 0.16s ease, color 0.16s ease, transform var(--phone-tap, 95ms) ease;
  }
  .phone-filter-btn.has-active {
    background: #ffffff;
    color: hsl(220, 12%, 7%);
  }
  .phone-filter-count {
    position: absolute;
    top: -4px;
    right: -4px;
    min-width: 18px;
    height: 18px;
    padding: 0 5px;
    border-radius: 999px;
    background: var(--accent-color, #e5204c);
    color: #fff;
    font-size: 11px;
    font-weight: 800;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .phone-chip-strip {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 10px;
    overflow-x: auto;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior-x: contain;
  }
  .phone-chip-strip::-webkit-scrollbar {
    display: none;
  }
  .phone-chip {
    height: 32px;
    padding: 0 11px;
    border: 0;
    border-radius: 8px;
    background: var(--phone-surface-1, hsl(220, 10%, 11%));
    color: hsla(0, 0%, 100%, 0.82);
    font-size: 12.5px;
    font-weight: 600;
    white-space: nowrap;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
    transition: background-color 0.15s ease, color 0.15s ease, transform var(--phone-tap, 95ms) ease;
  }
  .phone-chip.active {
    background: #ffffff;
    color: hsl(220, 12%, 7%);
  }
  .phone-chip-reset {
    color: #ff8e8e;
  }
  .phone-fs-stack {
    display: flex;
    flex-direction: column;
    gap: 18px;
  }
  .phone-fs-label {
    font-size: 13px;
    font-weight: 700;
    color: hsla(0, 0%, 100%, 0.68);
    margin-bottom: 8px;
  }
  .phone-fs-hint {
    font-weight: 500;
    color: hsla(0, 0%, 100%, 0.45);
  }
  .phone-fs-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .phone-fs-pill {
    min-height: 34px;
    padding: 0 12px;
    border: 0;
    border-radius: 8px;
    background: var(--phone-surface-2, hsl(220, 10%, 16%));
    color: hsla(0, 0%, 100%, 0.86);
    font-size: 13px;
    font-weight: 600;
    transition: background-color 0.15s ease, color 0.15s ease, transform var(--phone-tap, 95ms) ease;
  }
  .phone-fs-pill.selected {
    background: #ffffff;
    color: hsl(220, 12%, 7%);
  }
  .phone-fs-pill.excluded {
    background: hsla(0, 72%, 34%, 0.45);
    color: #ffb4b4;
    text-decoration: line-through;
  }
  .phone-fs-select {
    width: 100%;
    height: 40px;
    padding: 0 12px;
    border: 0;
    border-radius: 8px;
    background: var(--phone-surface-2, hsl(220, 10%, 16%));
    color: hsla(0, 0%, 100%, 0.92);
    font-size: 14px;
  }
  .phone-fs-footer {
    display: flex;
    gap: 10px;
  }
  .phone-fs-btn-secondary {
    flex: 1 1 0;
    height: 42px;
    border: 0;
    border-radius: 8px;
    background: var(--phone-surface-2, hsl(220, 10%, 16%));
    color: hsla(0, 0%, 100%, 0.88);
    font-size: 14px;
    font-weight: 700;
    transition: background-color 0.14s ease, opacity 0.14s ease, transform var(--phone-tap, 95ms) ease;
  }
  .phone-fs-btn-primary {
    flex: 1.5 1 0;
    height: 42px;
    border: 0;
    border-radius: 8px;
    background: #ffffff;
    color: hsl(220, 12%, 7%);
    font-size: 14px;
    font-weight: 700;
    transition: background-color 0.14s ease, opacity 0.14s ease, transform var(--phone-tap, 95ms) ease;
  }
  .search-tags-row {
    min-height: 4rem;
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

  form.search-container::after {
    content: '';
    position: absolute;
    bottom: -1.2rem;
    left: 0;
    right: 0;
    height: 1.2rem;
    background: linear-gradient(to bottom, var(--container-color), transparent);
    pointer-events: none;
    z-index: 1;
  }

  .title-input::placeholder {
    text-transform: none;
  }

  input:not(:focus):invalid {
    box-shadow: 0 0 0 0.2rem var(--danger-color) !important;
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
    .search-container.adv-open > .row > .col-lg:not(:first-child),
    .search-container.adv-open > .row > .col-sm {
      animation: adv-filter-reveal 190ms cubic-bezier(0.22, 1, 0.36, 1);
    }
  }
  @keyframes adv-filter-reveal {
    from {
      opacity: 0;
      transform: translate3d(0, -6px, 0);
    }
    to {
      opacity: 1;
      transform: none;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .search-container.adv-open > .row > .col-lg:not(:first-child),
    .search-container.adv-open > .row > .col-sm {
      animation: none !important;
    }
  }
  /* At 0.64vw (156rem wide), Android TVs show the full PC desktop search bar (Title, Genres, Season, Format, Status, Sort)
     on one clean row, even at 960x540 CSS viewport (< 992px lg breakpoint and <= 540px height). */
  :global(:root.tv) .search-container { position: static !important; }
  :global(:root.tv) form.search-container::after { display: none; }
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
    form.search-container::after { display: none; }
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
  /* Native Android TV Tier 2/3 focus for Search filter badges & card-size toggles. */
  :global(:root.tv) .badge:focus {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.tv) .badge:focus :global(svg),
  :global(:root.tv) .badge:focus :global(span),
  :global(:root.tv) .badge:focus .x-filter {
    color: var(--tv-ink-focus, #0e1015) !important;
  }
  :global(:root.tv) .row-icon.pointer {
    border-radius: var(--base-border-radius, 0.4rem) !important;
    padding: 0.45rem;
    margin: -0.45rem;
    transition: transform var(--tv-in, 170ms) var(--tv-ease, ease), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .row-icon.pointer:focus {
    outline: none !important;
    border-radius: var(--base-border-radius, 0.4rem) !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-icon, 1.12));
  }
</style>