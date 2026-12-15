<script>
  import { onDestroy } from 'svelte'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { registerBackOverlay } from '@/modules/navigation.js'
  import { profiles, settings, sync, getProfileKey } from '@/modules/settings.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { getMediaMaxEp } from '@/modules/anime/anime.js'
  import { plainStatusLine } from '@/modules/plainWords.js'
  import { click } from '@/modules/lib/click.js'
  import { toast } from 'svelte-sonner'
  import { escapePopover } from '@/modules/lib/popover.js'
  import { X, Bookmark, PencilLine, Star, Frown, Meh, Smile, Trash2, Check, Lock, Heart } from 'lucide-svelte'
  import NumberStepper from '@/components/NumberStepper.svelte'
  import CalendarPicker from '@/components/CalendarPicker.svelte'
  import SelectMenu from '@/components/SelectMenu.svelte'
  import Helper from '@/modules/providers/helper.js'
  import Debug from 'debug'
  const debug = Debug('ui:scoring')

  /** @type {import('@/modules/providers/anilist/al.d.ts').Media} */
  export let media
  export let viewAnime = false
  /** When true, render as a compact labeled "Edit" / "Add" button beside Watch Now. */
  export let labeled = false
  /** Controlled open state shared between the hero trigger button and the inline editor slot in DetailsModal. */
  export let open = false
  /** When true, renders the inline list editor panel directly (replacing Details metadata) instead of the trigger button. */
  export let inline = false
  /** Optional favourite toggle handler supplied by DetailsModal so local modal state stays in sync. */
  export let onFavourite = null

  /** @type {any} */
  let target = null

  let status = 'NOT IN LIST'
  let episode = 0
  /** The score on 100, whatever the viewer's scoring is: what AniList keeps. A list scored on 10 keeps ten times its score here. */
  let scoreRaw = 0
  let repeat = 0
  let startDate = ''
  let finishDate = ''
  let notes = ''
  let isPrivate = false
  /** @type {{ name: string, enabled: boolean }[]} */
  let customLists = []
  /** The viewer's scoring on AniList; a list on MyAnimeList or on this device is scored on 10. */
  let scoreFormat = 'POINT_10'
  let maxEpisodes = 0
  let totalEpisodes = '?'
  /** The star the pointer is on, so the stars up to it light before the press. */
  let hoverStar = 0

  /** The entry as it was when the editor opened (or was read fresh): what "no changes" is measured against. */
  let original = null
  /** What the viewer changed by hand: a fresh read of the entry arriving late never overwrites it. */
  let touched = new Set()
  /** Whether each optional detail (notes, private mark, custom lists) is known; unknown and untouched, it is not sent,
   * so a save never wipes what the editor could not read. */
  let notesKnown = false
  let privateKnown = false
  let listsKnown = false
  let openCount = 0

  const scoreName = {
    10: 'Masterpiece',
    9: 'Great',
    8: 'Very Good',
    7: 'Good',
    6: 'Fine',
    5: 'Average',
    4: 'Bad',
    3: 'Very Bad',
    2: 'Horrible',
    1: 'Appalling'
  }
  /** The lists a show can be on, as the status menu names them; a show on no list has none chosen. */
  const STATUSES = [
    { value: 'CURRENT', label: 'Watching' },
    { value: 'PLANNING', label: 'Planning' },
    { value: 'COMPLETED', label: 'Completed' },
    { value: 'REPEATING', label: 'Rewatching' },
    { value: 'PAUSED', label: 'Paused' },
    { value: 'DROPPED', label: 'Dropped' }
  ]
  /** AniList's own score on 100 for each star and each face. */
  const STAR_RAW = [0, 10, 30, 50, 70, 90]
  const FACE_RAW = [0, 35, 60, 85]
  const FACES = [{ value: 1, icon: Frown, name: 'Disliked it' }, { value: 2, icon: Meh, name: 'It was fine' }, { value: 3, icon: Smile, name: 'Liked it' }]

  const pad = (number) => String(number).padStart(2, '0')
  /** AniList's date as a date field's value; a date known only in part has no day to show. @param {any} date */
  const toField = (date) => date?.year && date.month && date.day ? `${date.year}-${pad(date.month)}-${pad(date.day)}` : ''
  /** A date field's value as AniList's date; an empty field is a date with nothing in it, which clears it. @param {string} value */
  function toFuzzy (value) {
    const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '')
    return parts ? { year: Number(parts[1]), month: Number(parts[2]), day: Number(parts[3]) } : { year: null, month: null, day: null }
  }
  function today () {
    const now = new Date()
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  }

  /** The score as the viewer scores: "85", "8.5", "8", "4 stars", a face's words. @param {number} raw */
  function scoreWords (raw) {
    if (!raw) return ''
    switch (scoreFormat) {
      case 'POINT_100': return String(raw)
      case 'POINT_10_DECIMAL': return String(raw / 10)
      case 'POINT_5': return `${raw >= 90 ? 5 : raw >= 70 ? 4 : raw >= 50 ? 3 : raw >= 30 ? 2 : 1} / 5`
      case 'POINT_3': return FACES[(raw >= 61 ? 3 : raw >= 31 ? 2 : 1) - 1].name
      default: return String(Math.floor(raw / 10))
    }
  }

  /** @param {string} field */
  function touch (field) {
    touched.add(field)
  }

  /** The custom lists the viewer has, each ticked or not for this entry. @param {any} entry */
  function listsOf (entry) {
    const out = []
    const add = (name, enabled) => {
      if (!name) return
      const kept = out.find((list) => list.name === name)
      if (kept) kept.enabled = kept.enabled || !!enabled
      else out.push({ name, enabled: !!enabled })
    }
    for (const list of Helper.getUser()?.mediaListOptions?.animeList?.customLists || []) add(typeof list === 'string' ? list : list?.name, false)
    for (const list of entry?.customLists || []) add(typeof list === 'string' ? list : list?.name, typeof list === 'string' ? true : list?.enabled)
    return out
  }
  /** @param {{ name: string, enabled: boolean }[]} lists */
  const ticked = (lists) => lists.filter((list) => list.enabled).map((list) => list.name)

  /**
   * Fills the editor from an entry, leaving alone what the viewer already changed, and takes it as the entry "as it was".
   * @param {any} entry the show's list entry, or null when it is on no list
   * @param {boolean} fresh read just now from AniList (its notes, private mark, lists and exact score are known)
   */
  function fill (entry, fresh) {
    const ani = !!Helper.isAniAuth()
    const from = {
      status: entry?.status || 'NOT IN LIST',
      episode: Number(entry?.progress) || 0,
      scoreRaw: Math.max(0, Math.min(100, entry?.scoreRaw != null ? Number(entry.scoreRaw) || 0 : Math.round((Number(entry?.score) || 0) * 10))),
      repeat: Number(entry?.repeat) || 0,
      startDate: toField(entry?.startedAt),
      finishDate: toField(entry?.completedAt),
      notes: entry?.notes || '',
      isPrivate: !!entry?.private,
      customLists: ani ? listsOf(entry) : []
    }
    if (!touched.has('status')) status = from.status
    if (!touched.has('episode')) episode = from.episode
    if (!touched.has('score')) scoreRaw = from.scoreRaw
    if (!touched.has('repeat')) repeat = from.repeat
    if (!touched.has('startDate')) startDate = from.startDate
    if (!touched.has('finishDate')) finishDate = from.finishDate
    if (!touched.has('notes')) notes = from.notes
    if (!touched.has('private')) isPrivate = from.isPrivate
    if (!touched.has('lists')) customLists = from.customLists
    notesKnown = fresh || !entry || entry.notes !== undefined
    privateKnown = fresh || !entry || typeof entry.private === 'boolean'
    listsKnown = fresh || !entry || Array.isArray(entry.customLists)
    original = { ...from, lists: ticked(from.customLists).join('\n') }
  }

  function closeEditor () {
    open = false
    if (SUPPORTS.isTV || (typeof document !== 'undefined' && document.documentElement?.classList?.contains('gamepad-nav'))) {
      requestAnimationFrame(() => {
        document.getElementById('list-btn')?.focus({ preventScroll: true })
      })
    }
  }

  async function toggleModal (state) {
    if (state.save || state.delete) {
      closeEditor()
      if (state.save) {
        await saveEntry()
      } else if (state.delete) {
        await deleteEntry()
      }
    } else if (open || state.toggle === false) {
      closeEditor()
    } else {
      open = true
    }
  }

  let initializedFor = null
  $: if (inline && open && media && initializedFor !== media.id) {
    initializedFor = media.id
    openEditor()
  } else if (inline && !open) {
    initializedFor = null
  }

  // Derived editor state MUST sit after `openEditor()` in Svelte 4 source order so initial inline mount
  // sees the populated `target`, `status`, `scoreRaw`, `notes`, and `customLists` immediately (Delete button,
  // "Edit List Entry" heading, and score word).
  $: stars = scoreRaw >= 90 ? 5 : scoreRaw >= 70 ? 4 : scoreRaw >= 50 ? 3 : scoreRaw >= 30 ? 2 : scoreRaw > 0 ? 1 : 0
  $: face = scoreRaw >= 61 ? 3 : scoreRaw >= 31 ? 2 : scoreRaw > 0 ? 1 : 0
  $: scoreWord = scoreRaw > 0 ? scoreName[Math.max(1, Math.min(10, Math.round(scoreRaw / 10)))] : 'Not Rated'
  $: datesWrong = !!(startDate && finishDate && startDate > finishDate)
  $: onList = !!target?.mediaListEntry
  $: canSave = status !== 'NOT IN LIST' && !datesWrong
  /** Beside the score's name: the score in the viewer's own words. */
  $: scoreNote = scoreFormat === 'POINT_5' ? (stars ? `${stars} of 5` : 'Not Rated') : scoreFormat === 'POINT_3' ? (face ? FACES[face - 1].name : 'Not Rated') : scoreWord
  $: isFavourite = Boolean(media?.isFavourite)

  function toggleFavourite () {
    if (typeof onFavourite === 'function') {
      onFavourite()
      return
    }
    const item = media ?? target
    if (!item?.id) return
    const next = anilistClient.favourite({ id: item.id, isFavourite: !item.isFavourite })
    if (media) media = { ...media, isFavourite: next }
    if (target) target = { ...target, isFavourite: next }
  }

  function openEditor () {
    target = media
    touched = new Set()
    scoreFormat = Helper.isAniAuth() ? (Helper.getUser()?.mediaListOptions?.scoreFormat || 'POINT_10') : 'POINT_10'
    maxEpisodes = getMediaMaxEp(media) || 0
    totalEpisodes = maxEpisodes ? `${maxEpisodes}` : '?'
    hoverStar = 0
    fill(media?.mediaListEntry, false)
    // The entry as AniList has it now: its notes, private mark, custom lists, dates and exact score (the app's own copy rounds
    // the score to 10 and, from the list fetch, has no notes).
    const opened = ++openCount
    if (Helper.isAniAuth() && media?.mediaListEntry && media.id) {
      Promise.resolve(anilistClient.listEntry({ id: media.id })).then((res) => {
        const entry = res?.data?.MediaList
        if (entry && open && opened === openCount) fill(entry, true)
      }).catch(() => {})
    }
  }

  function statusChanged () {
    touch('status')
    // As AniList's own editor does: watching starts today, a completed show was finished today and every episode was seen.
    if (['CURRENT', 'REPEATING'].includes(status) && !startDate) {
      touch('startDate')
      startDate = today()
    }
    if (status === 'COMPLETED') {
      if (!finishDate) {
        touch('finishDate')
        finishDate = today()
      }
      if (maxEpisodes && target?.status === 'FINISHED') {
        touch('episode')
        episode = maxEpisodes
      }
    }
  }

  function episodeChanged () {
    touch('episode')
    // An episode watched of a show on no list yet: it is being watched.
    if (episode > 0 && status === 'NOT IN LIST') {
      status = 'CURRENT'
      statusChanged()
    }
  }

  /** @param {number} raw */
  function setScore (raw) {
    touch('score')
    scoreRaw = Math.max(0, Math.min(100, Math.round(raw)))
  }

  /** @param {'startDate' | 'finishDate'} field @param {string} value a date field's value; '' clears the date */
  function setDate (field, value) {
    touch(field)
    if (field === 'startDate') startDate = value
    else finishDate = value
  }

  /** @param {{ name: string, enabled: boolean }} list */
  function toggleList (list) {
    touch('lists')
    list.enabled = !list.enabled
    customLists = customLists
  }

  function togglePrivate () {
    touch('private')
    isPrivate = !isPrivate
  }

  async function deleteEntry() {
    scoreRaw = 0
    episode = 0
    status = 'NOT IN LIST'
    const media = target
    if (media?.mediaListEntry) {
      const res = await Helper.delete(media, Helper.isAniAuth() ? {id: media.mediaListEntry.id, idAni: media.id} : {idMal: media.idMal})
      const description = `${anilistClient.title(media)} has been deleted from your list.`
      printToast(res, description, false, false)
      if (sync.value.length > 0) { // handle profile syncing
        for (const profile of profiles.value) {
          if (sync.value.includes(getProfileKey(profile))) {
            const anilist = profile.viewer?.data?.Viewer?.avatar
            const listId = (anilist ? { id: (await anilistClient.getUserLists({userID: profile.viewer.data.Viewer.id, token: profile.token}))?.data?.MediaListCollection?.lists?.flatMap(list => list.entries).find(({ media: listMedia }) => listMedia.id === media.id)?.media?.mediaListEntry?.id } : { idMal: media.idMal })
            if (listId?.id || listId?.idMal) {
              const res = await Helper.delete(media, {...listId, token: profile.token, refresh_in: profile.refresh_in, anilist})
              printToast(res, description, false, profile)
            }
          }
        }
      }
    }
  }

  async function saveEntry() {
    const media = target
    if (!status.includes('NOT IN LIST')) {
      const ani = !!Helper.isAniAuth()
      const score10 = Math.round(scoreRaw / 10)
      const lists = ticked(customLists)
      const variables = {
              id: media.id,
              idMal: media.idMal,
              status,
              episode,
              score: Helper.isAniAuth() ? scoreRaw : score10, // AniList score scale is out of 100, others use a scale of 10.
              repeat,
              lists
            }
      // A date is sent only when it was changed here: one left alone stays as the list site has it (a date AniList knows only
      // in part has no day to show, and must not be cleared by a save that never touched it).
      if (startDate !== original.startDate) variables.startedAt = toFuzzy(startDate)
      if (finishDate !== original.finishDate) variables.completedAt = toFuzzy(finishDate)
      // The notes are kept on every list (AniList, MyAnimeList, this device); the private mark and the custom lists are AniList's
      // own. Each is sent when it is known or was changed here.
      const sendNotes = Helper.keepsList() && (notesKnown || touched.has('notes'))
      const sendPrivate = ani && (privateKnown || touched.has('private'))
      const sendLists = ani && customLists.length > 0 && (listsKnown || touched.has('lists'))
      if (sendNotes) variables.notes = notes
      if (sendPrivate) variables.private = isPrivate
      if (sendLists) variables.customLists = lists
      const changed = !media?.mediaListEntry || status !== original.status || episode !== original.episode || scoreRaw !== original.scoreRaw || repeat !== original.repeat ||
        startDate !== original.startDate || finishDate !== original.finishDate ||
        (sendNotes && notes !== original.notes) || (sendPrivate && isPrivate !== original.isPrivate) || (sendLists && lists.join('\n') !== original.lists)
      const scoreText = scoreWords(scoreRaw)
      const description = `Title: ${anilistClient.title(media)}\nStatus: ${Helper.statusName[status]}\nEpisode: ${episode} / ${totalEpisodes}${scoreText ? `\nYour Score: ${scoreText}` : ''}`
      if (changed) {
        const res = await Helper.entry(media, variables)
        printToast(res, description, true, false)
        if (sync.value.length > 0) { // handle profile syncing
          for (const profile of profiles.value) {
            if (sync.value.includes(getProfileKey(profile))) {
              const anilist = profile.viewer?.data?.Viewer?.avatar
              const lists = anilist ? (await anilistClient.getUserLists({userID: profile.viewer.data.Viewer.id, token: profile.token}))?.data?.MediaListCollection?.lists?.flatMap(list => list.entries).find(({ media: listMedia }) => listMedia.id === media.id)?.media?.mediaListEntry?.customLists?.filter(list => list.enabled).map(list => list.name) : []
              // Another profile's notes, private mark and custom lists are its own: only the watching itself is carried over.
              const res = await Helper.entry(media, {
                ...variables,
                notes: undefined,
                private: undefined,
                customLists: undefined,
                lists,
                score: (anilist ? scoreRaw : score10),
                token: profile.token,
                refresh_in: profile.refresh_in,
                anilist
              })
              printToast(res, description, true, profile)
            }
          }
        }
      } else if (settings.value.toasts.includes('All') || settings.value.toasts.includes('Warnings')) {
        toast.warning('No Changes to List', {
          description,
          duration: 6000
        })
      }
    } else {
       await deleteEntry()
    }
  }

  function printToast(res, description, save, profile) {
    const who = (profile ? ' for ' + profile.viewer.data.Viewer.name + (profile.viewer?.data?.Viewer?.avatar ? ' (AniList)' : ' (MyAnimeList)')  : '')
    const isAniTarget = profile ? Boolean(profile.viewer?.data?.Viewer?.avatar) : Boolean(Helper.isAniAuth())
    const deleteOk = Boolean(res && !res.errors?.length && !res.error && (isAniTarget ? res?.data?.DeleteMediaListEntry?.deleted : true))
    if ((save && res?.data?.SaveMediaListEntry) || (!save && deleteOk)) {
      debug(`List Updated${who}: ${description.replace(/\n/g, ', ')}`)
      if (!profile) {
        if (save && (settings.value.toasts.includes('All') || settings.value.toasts.includes('Successes'))) {
          toast.success('List Updated', {
            description,
            duration: 6000
          })
        } else if (settings.value.toasts.includes('All') || settings.value.toasts.includes('Warnings')) {
          toast.warning('List Updated', {
            description,
            duration: 9000
          })
        }
      }
    } else {
      const error = '\n' + plainStatusLine({ status: 429 })
      debug(`Error: Failed to ${(save ? 'update' : 'delete title from')} user list${who} with: ${description.replace(/\n/g, ', ')} ${error}`)
      if (settings.value.toasts.includes('All') || settings.value.toasts.includes('Errors')) {
        toast.error((save ? 'Your list was not updated' : 'The show was not removed from your list') + who, {
          description: description + error,
          duration: 9000
        })
      }
    }
  }

  // Escape closes the inline editor before DetailsModal sees it; Android Back closes it first too.
  // With the calendar or the status menu open, Escape closes that and the editor stays. Ctrl + Enter saves from any field.
  let unregBack = null
  $: if (inline && open) {
    if (!unregBack) unregBack = registerBackOverlay(() => { if (!escapePopover()) closeEditor(); return true })
  } else if (unregBack) {
    unregBack()
    unregBack = null
  }
  onDestroy(() => { unregBack?.(); unregBack = null })

  function onKey (/** @type {KeyboardEvent} */ event) {
    if (!inline || !open) return
    if (event.key === 'Escape') {
      event.stopImmediatePropagation()
      event.preventDefault()
      if (!escapePopover()) closeEditor()
    } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && canSave) {
      event.stopImmediatePropagation()
      event.preventDefault()
      toggleModal({ save: true })
    }
  }
</script>

<svelte:window on:keydown|capture={onKey} />
{#if !inline}
  <div class='score-dropdown {viewAnime ? `z-10` : `z-1`} {$$restProps.class}' class:ml-10={!$$restProps.class} class:is-labeled={labeled}>
    {#if labeled}
      {@const st = media?.mediaListEntry?.status}
      <button type='button' id='list-btn' data-placement='top' title={st ? `Edit list entry (${Helper.statusName[st] || st})` : 'Add to your list'} aria-expanded={open} class='btn scoring-btn scoring-labeled shadow-none d-inline-flex align-items-center justify-content-center' class:is-open={open} use:click={() => toggleModal({ toggle: !open })} disabled={!Helper.keepsList()}>
        <PencilLine size='1.5rem' />
        <span>{st ? 'Edit' : 'Add'}</span>
      </button>
    {:else}
      <button type='button' id='list-btn' data-placement='top' title='Your list entry' aria-expanded={open} class='btn scoring-btn font-size-{viewAnime ? `20 btn-lg` : `16`} btn-square shadow-none border-0 d-flex align-items-center justify-content-center bg-dark-light' class:is-open={open} use:click={() => toggleModal({ toggle: !open })} disabled={!Helper.keepsList()}>
        {#if media?.mediaListEntry}
          <PencilLine size='1.7rem' />
        {:else}
          <Bookmark size='1.7rem' />
        {/if}
      </button>
    {/if}
  </div>
{:else if Helper.keepsList() && target}
  <section class='editor-card scoring bg-dark-light' class:closing={!open} aria-label='Your list entry'>
    <header class='editor-bar d-flex align-items-center'>
      <span class='editor-bar-title text-truncate'>{onList ? 'Edit List Entry' : 'Add to List'}</span>
      {#if Helper.isAniAuth()}
        <button
          type='button'
          class='favourite-btn not-reactive d-inline-flex align-items-center flex-shrink-0 pointer'
          class:on={isFavourite}
          aria-pressed={isFavourite}
          aria-label={isFavourite ? 'Unfavourite' : 'Favourite'}
          title={isFavourite ? 'Unfavourite' : 'Favourite'}
          on:click={toggleFavourite}
        >
          <span class='favourite fav-icon d-flex flex-shrink-0' aria-hidden='true'><Heart size='1.35rem' fill={isFavourite ? 'currentColor' : 'transparent'} /></span>
          <span class='fav-title'>Favourite</span>
        </button>
        <button type='button' class='private not-reactive d-inline-flex align-items-center flex-shrink-0 pointer' class:on={isPrivate} role='switch' aria-checked={isPrivate} title='Hide from public profile' on:click={togglePrivate}>
          <span class='private-icon d-flex flex-shrink-0' aria-hidden='true'><Lock size='1.3rem' /></span>
          <span class='private-title'>Private</span>
          <span class='switch flex-shrink-0' aria-hidden='true'></span>
        </button>
      {/if}
      <button type='button' class='editor-close not-reactive d-flex align-items-center justify-content-center flex-shrink-0 pointer' class:ml-auto={!Helper.isAniAuth()} aria-label='Close list editor' title='Close (Esc)' on:click={() => toggleModal({ toggle: false })}>
        <X size='1.45rem' strokeWidth='2.25' />
      </button>
    </header>

    <div class='editor-body split'>
      <div class='fields'>
        <div class='field'>
          <div class='label'><span>Status</span></div>
          <!-- Only auto-focus on TV/gamepad so D-pad lands inside the editor without painting a keyboard focus ring on mouse/touch. -->
          <SelectMenu id='le-status' label='Status' placeholder='Choose a status' options={STATUSES} value={status} autofocus={SUPPORTS.isTV || (typeof document !== 'undefined' && document.documentElement?.classList?.contains('gamepad-nav'))} on:change={(event) => { status = event.detail; statusChanged() }} />
        </div>
        <div class='field'>
          <div class='label d-flex align-items-center'>
            <label for='le-episode'>Episode Progress</label>
          </div>
          <NumberStepper id='le-episode' label='Episode' value={episode} min={0} max={maxEpisodes || null} suffix='/ {totalEpisodes}' on:change={(event) => { episode = event.detail; episodeChanged() }} />
        </div>
        <div class='field'>
          <div class='label d-flex align-items-center'>
            <label for={scoreFormat === 'POINT_5' || scoreFormat === 'POINT_3' ? undefined : 'le-score'}>Score</label>
            <span class='label-note ml-auto text-truncate' class:set={scoreRaw > 0}>{scoreNote}</span>
          </div>
          {#if scoreFormat === 'POINT_5'}
            <div class='marks d-flex align-items-center' role='group' aria-label='Score in stars'>
              {#each [1, 2, 3, 4, 5] as star (star)}
                <button type='button' class='mark not-reactive pointer' class:on={(hoverStar || stars) >= star} aria-label='{star} of 5 stars' aria-pressed={stars === star} on:click={() => setScore(stars === star ? 0 : STAR_RAW[star])} on:mouseenter={() => { hoverStar = star }} on:mouseleave={() => { if (hoverStar === star) hoverStar = 0 }}>
                  <Star size='1.7rem' fill={(hoverStar || stars) >= star ? 'currentColor' : 'transparent'} />
                </button>
              {/each}
            </div>
          {:else if scoreFormat === 'POINT_3'}
            <div class='marks d-flex align-items-center' role='group' aria-label='Score'>
              {#each FACES as item (item.value)}
                <button type='button' class='mark face not-reactive pointer' class:on={face === item.value} title={item.name} aria-label={item.name} aria-pressed={face === item.value} on:click={() => setScore(face === item.value ? 0 : FACE_RAW[item.value])}>
                  <svelte:component this={item.icon} size='1.7rem' />
                </button>
              {/each}
            </div>
          {:else if scoreFormat === 'POINT_100'}
            <NumberStepper id='le-score' label='Score' value={scoreRaw} min={0} max={100} step={1} suffix='/ 100' on:change={(event) => setScore(event.detail)} />
          {:else if scoreFormat === 'POINT_10_DECIMAL'}
            <NumberStepper id='le-score' label='Score' value={scoreRaw / 10} min={0} max={10} step={0.5} decimals={1} suffix='/ 10' on:change={(event) => setScore(event.detail * 10)} />
          {:else}
            <NumberStepper id='le-score' label='Score' value={Math.floor(scoreRaw / 10)} min={0} max={10} step={1} suffix='/ 10' on:change={(event) => setScore(event.detail * 10)} />
          {/if}
        </div>
        <div class='field'>
          <label class='label' for='le-repeat'>Total Rewatches</label>
          <NumberStepper id='le-repeat' label='Rewatches' value={repeat} min={0} max={999} on:change={(event) => { repeat = event.detail; touch('repeat') }} />
        </div>
        <div class='field'>
          <div class='label'><span>Start Date</span></div>
          <CalendarPicker id='le-start' label='Start date' value={startDate} on:change={(event) => setDate('startDate', event.detail)} />
        </div>
        <div class='field'>
          <div class='label'><span>Finish Date</span></div>
          <CalendarPicker id='le-finish' label='Finish date' value={finishDate} wrong={datesWrong} on:change={(event) => setDate('finishDate', event.detail)} />
          {#if datesWrong}
            <div class='field-hint text-truncate' role='alert'>Earlier than the start date</div>
          {/if}
        </div>
      </div>

      <div class='notes-col'>
        <div class='label d-flex align-items-center'>
          <label for='le-notes'>Notes</label>
        </div>
        <textarea class='control notes' id='le-notes' rows='2' placeholder='Add a note...' bind:value={notes} on:input={() => touch('notes')}></textarea>
      </div>
    </div>

    {#if Helper.isAniAuth() && customLists.length}
      <div class='editor-section split'>
        <div class='label d-flex align-items-center'>
          <span>Custom Lists</span>
        </div>
        <div class='lists' role='group' aria-label='Custom lists'>
          {#each customLists as list (list.name)}
            <button type='button' class='list-box not-reactive d-inline-flex align-items-center pointer' class:on={list.enabled} role='checkbox' aria-checked={list.enabled} on:click={() => toggleList(list)}>
              <span class='tick d-flex align-items-center justify-content-center flex-shrink-0' aria-hidden='true'>
                {#if list.enabled}<Check size='1.15rem' strokeWidth='3.5' />{/if}
              </span>
              <span class='text-truncate' title={list.name} data-tip-overflow>{list.name}</span>
            </button>
          {/each}
        </div>
      </div>
    {/if}

    <footer class='editor-foot split d-flex align-items-center'>
      {#if onList}
        <button type='button' class='ed-btn danger pointer' on:click={() => toggleModal({ delete: true })}><Trash2 size='1.35rem' /><span>Delete</span></button>
      {/if}
      <button type='button' class='ed-btn quiet pointer ml-auto' on:click={() => toggleModal({ toggle: false })}>Cancel</button>
      <button type='button' class='ed-btn primary pointer' disabled={!canSave} title={status === 'NOT IN LIST' ? 'Choose a status first' : datesWrong ? 'The finish date is earlier than the start date' : 'Save (Ctrl + Enter)'} on:click={() => toggleModal({ save: true })}>Save</button>
    </footer>
  </section>
{/if}

<style>
  .scoring-labeled {
    height: 4.4rem;
    padding: 0 1.6rem;
    gap: 0.7rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-light);
    color: hsl(var(--white-color-hsl));
    font-size: 1.45rem;
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
    transition: background-color 0.15s ease;
  }
  .scoring-labeled:not([disabled]):hover,
  .scoring-labeled:focus-visible {
    background: var(--dark-color-very-light);
  }
  .scoring-labeled.is-open {
    background: var(--gray-color-light);
  }
  :global(:root.phone) .scoring-labeled {
    height: 36px;
    min-height: 36px;
    padding: 0 12px;
    gap: 6px;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-light);
    font-size: 13px;
  }
  :global(:root.phone) .scoring-labeled.is-open {
    background: var(--gray-color-light);
  }
  :global(:root.tv) .scoring-labeled {
    border-radius: var(--base-border-radius, 0.4rem) !important;
    background: hsla(var(--white-color-hsl), 0.12) !important;
    border-color: transparent !important;
    color: #ffffff !important;
    transition: transform var(--tv-out, 120ms) var(--tv-ease-out, cubic-bezier(0.4, 0, 1, 1)), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .scoring-labeled.is-open {
    background: var(--tv-primary-rest-bg, hsla(var(--white-color-hsl), 0.2)) !important;
  }
  :global(:root.tv) .scoring-labeled:focus,
  :global(:root.gamepad-nav) .scoring-labeled:focus {
    outline: none !important;
    border-color: transparent !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    transition: transform var(--tv-in, 180ms) var(--tv-ease, cubic-bezier(0.22, 1, 0.36, 1)), background-color 110ms ease, color 110ms ease;
    transform: scale(var(--tv-scale-btn, 1.05)) !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.tv) .scoring-labeled:focus :global(svg),
  :global(:root.tv) .scoring-labeled:focus span,
  :global(:root.gamepad-nav) .scoring-labeled:focus :global(svg),
  :global(:root.gamepad-nav) .scoring-labeled:focus span {
    color: var(--tv-ink-focus, #0e1015) !important;
  }

  /* Compact inline list editor: recessed borderless controls, capped 3-column field grid alongside notes on wide screens, plain hover fills with zero hover zoom. */
  .editor-card {
    --field-height: 3.2rem;
    --field-radius: var(--base-border-radius, .4rem);
    --field-fill: var(--dark-color);
    --field-fill-hover: var(--dark-color-very-light);
    --field-edge: transparent;
    --field-edge-hover: transparent;
    --field-edge-focus: transparent;
    --danger-text: var(--danger-ink);
    container-type: inline-size;
    container-name: editor;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    border: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.06);
    border-radius: .6rem;
    color: hsla(var(--white-color-hsl), 0.9);
    text-align: left;
  }
  .editor-card.closing {
    pointer-events: none;
  }
  /* Beat the high-specificity global button:not(...):hover { scale: 1.04 } rule in common/css.css so form controls never zoom or clip. */
  .editor-card :global(button),
  .editor-card :global(button:hover),
  .editor-card :global(button:active) {
    scale: 1 !important;
  }
  .split {
    border-top: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.06);
  }

  /* Top header bar: title on left, compact Private toggle and close button on right. */
  .editor-bar {
    gap: .6rem;
    padding: .7rem 1.2rem;
  }
  .editor-bar-title {
    min-width: 0;
    font-size: 1.3rem;
    font-weight: 700;
    color: hsl(var(--white-color-hsl));
  }
  .editor-close {
    width: 2.6rem;
    height: 2.6rem;
    margin: -.2rem -.3rem -.2rem 0;
    padding: 0;
    border: 0;
    border-radius: var(--base-border-radius, .4rem);
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.5);
    transition: background-color .14s ease, color .14s ease;
  }
  .editor-close:hover, .editor-close:focus-visible {
    background: var(--dark-color-very-light);
    color: hsl(var(--white-color-hsl));
  }

  /* Main body: stacked by default, split into capped 3x2 fields + side-by-side notes on wide desktop containers so controls never stretch across empty space. */
  .editor-body {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 1.1rem;
    padding: 1.05rem 1.2rem 1.15rem;
  }
  .fields {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: .95rem 1rem;
    align-self: start;
  }
  .notes-col {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  @container editor (min-width: 84rem) {
    .editor-body {
      grid-template-columns: minmax(0, 60rem) minmax(21rem, 1fr);
      gap: 1.35rem;
    }
    .notes-col .control.notes {
      flex: 1 1 auto;
      min-height: 9rem;
    }
  }
  @media (max-width: 576px) {
    .fields {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  @media (max-width: 375px) {
    .fields {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  @container editor (max-width: 54rem) {
    .fields {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  @container editor (max-width: 30rem) {
    .fields {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .field {
    min-width: 0;
  }
  .editor-section {
    padding: .9rem 1.2rem 1rem;
  }

  /* Micro uppercase labels locked to one height so adjacent columns stay flush. */
  .label {
    display: flex;
    align-items: center;
    height: 1.4rem;
    margin: 0 0 .4rem;
    font-size: 1.05rem;
    font-weight: 600;
    letter-spacing: .06em;
    line-height: 1;
    text-transform: uppercase;
    white-space: nowrap;
    color: hsla(var(--white-color-hsl), 0.48);
  }
  .label label, .label > span:first-child {
    min-width: 0;
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .label-note {
    min-width: 0;
    padding-left: .6rem;
    font-size: 1.05rem;
    font-weight: 500;
    letter-spacing: 0;
    line-height: 1;
    text-transform: none;
    color: hsla(var(--white-color-hsl), 0.44);
    transition: color .14s ease;
  }
  .label-note.set {
    color: hsla(var(--white-color-hsl), 0.88);
  }
  .field-hint {
    margin-top: .35rem;
    font-size: 1.15rem;
    line-height: 1.3;
    color: var(--danger-text);
  }

  /* Compact recessed borderless controls inside the editor grid. */
  .editor-card :global(.menu-main) {
    width: 100%;
    margin: 0;
    padding: 0 .85rem 0 1rem;
    border: 0;
    font-size: 1.3rem;
    font-weight: 600;
  }
  .editor-card :global(.menu-main.empty) {
    font-weight: 500;
    color: hsla(var(--white-color-hsl), 0.44);
  }
  .editor-card :global(.stepper) {
    padding: 0 .3rem;
    border: 0;
  }
  .editor-card :global(.stepper .step) {
    width: 2.5rem;
    height: 2.5rem;
    min-height: 0;
    border-radius: .3rem;
    background: hsla(var(--white-color-hsl), 0.08);
    color: hsla(var(--white-color-hsl), 0.84);
  }
  .editor-card :global(.stepper .step svg) {
    width: 1.35rem;
    height: 1.35rem;
  }
  .editor-card :global(.stepper .step:not([disabled]):hover),
  .editor-card :global(.stepper .step:focus-visible) {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .editor-card :global(.stepper .step[disabled]) {
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.22);
  }
  .editor-card :global(.stepper .readout) {
    gap: .35rem;
    padding: 0 .3rem;
  }
  .editor-card :global(.stepper .sizer::after),
  .editor-card :global(.stepper .number) {
    font-size: 1.35rem;
    font-weight: 600;
  }
  .editor-card :global(.stepper .suffix) {
    font-size: 1.2rem;
    color: hsla(var(--white-color-hsl), 0.44);
  }
  .editor-card :global(.cal-main) {
    gap: .65rem;
    width: 100%;
    margin: 0;
    padding: 0 3.1rem 0 .9rem;
    border: 0;
    font-size: 1.3rem;
    font-weight: 600;
  }
  .editor-card :global(.cal-icon svg) {
    width: 1.4rem;
    height: 1.4rem;
  }
  .editor-card :global(.cal-main.empty) {
    padding-right: 5.8rem;
    font-weight: 500;
    color: hsla(var(--white-color-hsl), 0.44);
  }
  .editor-card :global(.cal-today) {
    right: .35rem;
    height: 2.4rem;
    padding: 0 .75rem;
    border-radius: .3rem;
    background: hsla(var(--white-color-hsl), 0.08);
    color: hsla(var(--white-color-hsl), 0.84);
    font-size: 1.15rem;
    font-weight: 600;
  }
  .editor-card :global(.cal-today:hover),
  .editor-card :global(.cal-today:focus-visible) {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .editor-card :global(.cal-clear) {
    right: .3rem;
    width: 2.5rem;
    height: 2.5rem;
    border-radius: .3rem;
  }

  .control, .marks, .list-box, .private, .favourite-btn {
    border: 0;
    border-radius: var(--field-radius);
    background-color: var(--dark-color);
    transition: background-color .14s ease, color .14s ease;
  }
  .control:hover, .list-box:hover {
    background-color: var(--dark-color-very-light);
  }
  .control:focus-visible {
    background-color: var(--dark-color-very-light);
  }
  .control {
    display: block;
    width: 100%;
    margin: 0;
    outline: none;
    appearance: none;
    color: hsl(var(--white-color-hsl));
    font-family: inherit;
    font-size: 1.3rem;
    color-scheme: dark;
  }
  .control::placeholder {
    color: hsla(var(--white-color-hsl), 0.36);
  }
  .control.notes {
    min-height: 5.4rem;
    max-height: 20rem;
    padding: .75rem .95rem;
    line-height: 1.45;
    resize: vertical;
  }
  .control.notes::-webkit-resizer {
    background: linear-gradient(135deg, transparent 0 52%, hsla(var(--white-color-hsl), 0.22) 52% 60%, transparent 60% 72%, hsla(var(--white-color-hsl), 0.22) 72% 80%, transparent 80%);
  }

  .marks {
    height: var(--field-height);
    gap: .15rem;
    padding: 0 .25rem;
  }
  .mark {
    display: inline-flex;
    flex: 1 1 0;
    align-items: center;
    justify-content: center;
    min-width: 0;
    height: 2.6rem;
    padding: 0;
    border: 0;
    border-radius: .3rem;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.34);
    transition: background-color .12s ease, color .12s ease;
  }
  .mark:hover, .mark:focus-visible {
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.85);
  }
  .mark.on {
    color: var(--tertiary-color);
  }
  .mark.face.on {
    background: var(--dark-color-very-light);
  }

  .lists {
    display: flex;
    flex-wrap: wrap;
    gap: .55rem;
    margin-top: .1rem;
  }
  .list-box {
    flex: 0 1 auto;
    max-width: 100%;
    gap: .65rem;
    min-width: 0;
    height: 2.9rem;
    padding: 0 .95rem 0 .7rem;
    color: hsla(var(--white-color-hsl), 0.76);
    font-family: inherit;
    font-size: 1.25rem;
    font-weight: 500;
    line-height: 1.25;
    text-align: left;
  }
  .list-box:hover {
    color: hsl(var(--white-color-hsl));
  }
  .list-box.on {
    background-color: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .tick {
    width: 1.45rem;
    height: 1.45rem;
    border: 0;
    border-radius: .3rem;
    background: hsla(var(--white-color-hsl), 0.12);
    color: var(--dm-checkbox-checkmark-color, hsl(var(--white-color-hsl)));
    transition: background-color .12s ease;
  }
  .list-box:hover .tick {
    background: hsla(var(--white-color-hsl), 0.2);
  }
  .list-box.on .tick {
    background: var(--tertiary-color);
  }

  /* Compact Favourite toggle and Private switch in the header bar: never stretch full width and never zoom on hover. */
  .favourite-btn {
    margin-left: auto;
    gap: .5rem;
    height: 2.6rem;
    padding: 0 .75rem;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.65);
    font-family: inherit;
    text-align: left;
  }
  .favourite-btn:hover, .favourite-btn:focus-visible {
    background-color: var(--dark-color-very-light);
    color: hsl(var(--white-color-hsl));
  }
  .favourite-btn.on {
    color: hsl(var(--white-color-hsl));
  }
  .fav-icon {
    color: hsla(var(--white-color-hsl), 0.48);
    transition: color .14s ease;
  }
  .favourite-btn:hover .fav-icon {
    color: hsl(var(--white-color-hsl));
  }
  .favourite-btn.on .fav-icon {
    color: var(--tertiary-color);
  }
  .fav-title {
    font-size: 1.2rem;
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
  }
  @container editor (max-width: 38rem) {
    .favourite-btn {
      width: 2.6rem;
      justify-content: center;
      padding: 0;
      gap: 0;
    }
    .fav-title {
      display: none;
    }
  }

  .private {
    gap: .55rem;
    height: 2.6rem;
    padding: 0 .75rem;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.65);
    font-family: inherit;
    text-align: left;
  }
  .private:hover, .private:focus-visible {
    background-color: var(--dark-color-very-light);
    color: hsl(var(--white-color-hsl));
  }
  .private.on {
    color: hsl(var(--white-color-hsl));
  }
  .private-icon {
    color: hsla(var(--white-color-hsl), 0.48);
    transition: color .14s ease;
  }
  .private:hover .private-icon,
  .private.on .private-icon {
    color: hsl(var(--white-color-hsl));
  }
  .private-title {
    font-size: 1.2rem;
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
  }
  .switch {
    position: relative;
    width: 2.7rem;
    height: 1.55rem;
    border-radius: 999px;
    background: var(--dark-color);
    box-shadow: inset 0 0 0 1px hsla(var(--white-color-hsl), 0.16);
    transition: background-color .16s ease, box-shadow .16s ease;
  }
  .switch::after {
    content: '';
    position: absolute;
    top: .22rem;
    left: .24rem;
    width: 1.1rem;
    height: 1.1rem;
    border-radius: 50%;
    background: hsla(var(--white-color-hsl), 0.5);
    transition: transform .16s ease, background-color .16s ease;
  }
  .private.on .switch {
    background: var(--tertiary-color);
    box-shadow: none;
  }
  .private.on .switch::after {
    transform: translateX(1.12rem);
    background: var(--dm-switch-slider-bg-color-checked, hsl(var(--white-color-hsl)));
  }

  .editor-foot {
    gap: .65rem;
    padding: .75rem 1.2rem;
  }
  .ed-btn {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    gap: .5rem;
    height: 3rem;
    padding: 0 1.25rem;
    border: 0;
    border-radius: var(--base-border-radius, .4rem);
    font-size: 1.25rem;
    font-weight: 600;
    line-height: 1;
    transition: background-color .14s ease, color .14s ease;
  }
  .ed-btn.primary {
    min-width: 7.2rem;
    background: hsl(var(--white-color-hsl));
    color: hsl(var(--dark-color-hsl));
  }
  .ed-btn.primary:not([disabled]):hover, .ed-btn.primary:not([disabled]):focus-visible {
    background: hsla(var(--white-color-hsl), 0.88);
  }
  .ed-btn.primary[disabled] {
    background: var(--dark-color);
    color: hsla(var(--white-color-hsl), 0.32);
    cursor: not-allowed;
  }
  .ed-btn.quiet {
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.86);
  }
  .ed-btn.quiet:hover, .ed-btn.quiet:focus-visible {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .ed-btn.danger {
    padding: 0 1.05rem 0 .95rem;
    background: hsla(var(--danger-fill-hsl), 0.16);
    color: var(--danger-text);
  }
  .ed-btn.danger:hover, .ed-btn.danger:focus-visible {
    background: var(--danger-fill);
    color: hsl(var(--white-color-hsl));
  }

  /* Android Phone (:root.phone): touch-friendly >= 36px controls, 2-col grid above 375px and 1-col at <= 375px. */
  :global(:root.phone) .editor-card {
    --field-height: 36px;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
  }
  :global(:root.phone) .editor-bar {
    padding: 8px 10px;
    gap: 6px;
  }
  :global(:root.phone) .editor-bar-title {
    font-size: 13px;
  }
  :global(:root.phone) .favourite-btn {
    width: 36px;
    height: 36px;
    justify-content: center;
    padding: 0;
    gap: 0;
  }
  :global(:root.phone) .fav-title {
    display: none;
  }
  :global(:root.phone) .private {
    height: 36px;
    padding: 0 8px;
    gap: 6px;
  }
  :global(:root.phone) .private-title {
    font-size: 12px;
  }
  :global(:root.phone) .switch {
    width: 28px;
    height: 16px;
  }
  :global(:root.phone) .switch::after {
    top: 2px;
    left: 2px;
    width: 12px;
    height: 12px;
  }
  :global(:root.phone) .private.on .switch::after {
    transform: translateX(12px);
  }
  :global(:root.phone) .editor-close {
    width: 36px;
    height: 36px;
    margin: -2px -2px -2px 0;
  }
  :global(:root.phone) .editor-body {
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
    padding: 10px 10px 12px;
  }
  :global(:root.phone) .fields {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px 9px;
  }
  @media (max-width: 375px) {
    :global(:root.phone) .fields {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  :global(:root.phone) .editor-section {
    padding: 9px 10px 10px;
  }
  :global(:root.phone) .label {
    height: 14px;
    margin: 0 0 4px;
    font-size: 10px;
  }
  :global(:root.phone) .label-note {
    font-size: 10.5px;
  }
  :global(:root.phone) .field-hint {
    font-size: 11px;
  }
  :global(:root.phone) .editor-card :global(.menu-main) {
    width: 100%;
    margin: 0;
    padding: 0 10px;
    font-size: 13px;
  }
  :global(:root.phone) .editor-card :global(.stepper) {
    min-height: 36px;
    padding: 0 3px;
  }
  :global(:root.phone) .editor-card :global(.stepper .step) {
    position: relative;
    width: 32px;
    height: 32px;
    min-height: 32px;
  }
  :global(:root.phone) .editor-card :global(.stepper .step::after) {
    content: '';
    position: absolute;
    top: -4px;
    right: -4px;
    bottom: -4px;
    left: -4px;
  }
  :global(:root.phone) .editor-card :global(.stepper .sizer::after),
  :global(:root.phone) .editor-card :global(.stepper .number) {
    font-size: 13px;
  }
  :global(:root.phone) .editor-card :global(.stepper .suffix) {
    font-size: 11.5px;
  }
  :global(:root.phone) .editor-card :global(.cal-main) {
    width: 100%;
    margin: 0;
    padding: 0 32px 0 10px;
    font-size: 12.5px;
    gap: 5px;
  }
  :global(:root.phone) .editor-card :global(.cal-main.empty) {
    padding-right: 58px;
  }
  :global(:root.phone) .editor-card :global(.cal-today) {
    right: 3px;
    height: 28px;
    padding: 0 8px;
    font-size: 11px;
  }
  :global(:root.phone) .editor-card :global(.cal-today::after) {
    content: '';
    position: absolute;
    top: -6px;
    right: -4px;
    bottom: -6px;
    left: -4px;
  }
  :global(:root.phone) .editor-card :global(.cal-clear) {
    right: 3px;
    width: 30px;
    height: 30px;
  }
  :global(:root.phone) .editor-card :global(.cal-clear::after) {
    content: '';
    position: absolute;
    top: -4px;
    right: -4px;
    bottom: -4px;
    left: -4px;
  }
  :global(:root.phone) .control {
    font-size: 13px;
  }
  :global(:root.phone) .control.notes {
    min-height: 52px;
    padding: 8px 10px;
    resize: none;
  }
  :global(:root.phone) .mark {
    min-height: 36px;
    min-width: 36px;
  }
  :global(:root.phone) .list-box {
    min-height: 36px;
    height: auto;
    padding: 4px 10px 4px 8px;
    font-size: 12.5px;
  }
  :global(:root.phone) .editor-foot {
    gap: 8px;
    padding: 8px 10px;
  }
  :global(:root.phone) .ed-btn {
    height: 36px;
    min-height: 36px;
    padding: 0 13px;
    font-size: 13px;
  }
  :global(:root.phone) .ed-btn.primary {
    min-width: 74px;
  }

  /* Real touch devices: keep inline controls comfortable to tap while staying compact and aligned. */
  @media (pointer: coarse) {
    .editor-card { --field-height: 3.4rem; }
    .editor-card :global(.stepper) { min-height: 3.4rem; padding: 0 .3rem; }
    .editor-card :global(.stepper .step) { width: 2.8rem; height: 2.8rem; min-height: 2.8rem; }
    .control.notes { resize: none; }
    .ed-btn {
      height: 3.4rem;
      min-height: 3.4rem;
    }
  }

  /* On a TV: readable sofa sizing + native focus treatments. */
  :global(:root.tv) .label, :global(:root.tv) .label-note, :global(:root.tv) .field-hint {
    font-size: 1.35rem;
  }
  :global(:root.tv) .label {
    height: auto;
  }
  @media (hover: none) and (pointer: none) {
    .label, .label-note, .field-hint {
      font-size: 1.35rem;
    }
    .label {
      height: auto;
    }
  }
  :global(:root.tv) .editor-close,
  :global(:root.tv) .ed-btn {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), opacity 140ms ease, background-color 120ms ease, color 120ms ease;
  }
  :global(:root.tv) .editor-close:focus,
  :global(:root.gamepad-nav) .editor-close:focus {
    outline: none !important;
    border-radius: 0.4rem !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-icon, 1.1));
  }
  :global(:root.tv) .ed-btn.primary {
    background: var(--tv-primary-rest-bg, rgba(255, 255, 255, 0.22)) !important;
    color: #ffffff !important;
    opacity: 1 !important;
  }
  :global(:root.tv) .ed-btn.primary[disabled] {
    opacity: 0.4 !important;
  }
  :global(:root.tv) .ed-btn:not(.primary):not(.danger):focus,
  :global(:root.gamepad-nav) .ed-btn:not(.primary):not(.danger):focus {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.05));
  }
  :global(:root.tv) .ed-btn.danger:focus,
  :global(:root.gamepad-nav) .ed-btn.danger:focus {
    outline: none !important;
    background: #e53953 !important;
    color: #ffffff !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.05));
  }
  :global(:root.tv) .ed-btn.danger:focus :global(svg),
  :global(:root.tv) .ed-btn.danger:focus span,
  :global(:root.gamepad-nav) .ed-btn.danger:focus :global(svg),
  :global(:root.gamepad-nav) .ed-btn.danger:focus span {
    color: #ffffff !important;
  }
  :global(:root.tv) .ed-btn.primary:focus,
  :global(:root.gamepad-nav) .ed-btn.primary:focus {
    outline: none !important;
    opacity: 1 !important;
    background: #ffffff !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-cta, 1.07));
  }
  :global(:root.tv) .list-box:focus,
  :global(:root.tv) .private:focus,
  :global(:root.tv) .favourite-btn:focus,
  :global(:root.tv) .mark:focus,
  :global(:root.gamepad-nav) .list-box:focus,
  :global(:root.gamepad-nav) .private:focus,
  :global(:root.gamepad-nav) .favourite-btn:focus,
  :global(:root.gamepad-nav) .mark:focus {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.tv) .list-box:focus *,
  :global(:root.tv) .private:focus *,
  :global(:root.tv) .favourite-btn:focus *,
  :global(:root.tv) .mark:focus *,
  :global(:root.gamepad-nav) .list-box:focus *,
  :global(:root.gamepad-nav) .private:focus *,
  :global(:root.gamepad-nav) .favourite-btn:focus *,
  :global(:root.gamepad-nav) .mark:focus * {
    color: var(--tv-ink-focus, #0e1015) !important;
  }
</style>
