<script>
  import { onDestroy } from 'svelte'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { registerBackOverlay } from '@/modules/navigation.js'
  import { profiles, settings, sync, getProfileKey } from '@/modules/settings.js'
  import { getMediaMaxEp } from '@/modules/anime/anime.js'
  import { mediaCache } from '@/modules/cache.js'
  import { plainStatusLine } from '@/modules/plainWords.js'
  import { click } from '@/modules/lib/click.js'
  import { toast } from 'svelte-sonner'
  import { escapePopover, closedPopover } from '@/modules/lib/popover.js'
  import { X, Bookmark, PencilLine, Heart, Star, Frown, Meh, Smile, Trash2, Check, Lock, CheckCheck } from 'lucide-svelte'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import NumberStepper from '@/components/NumberStepper.svelte'
  import CalendarPicker from '@/components/CalendarPicker.svelte'
  import SelectMenu from '@/components/SelectMenu.svelte'
  import Helper from '@/modules/providers/helper.js'
  import { notesVersion, getKnownNoteLabels, parseAnimeNote, composeAnimeNote } from '@/modules/animeNotes.js'
  import Debug from 'debug'
  const debug = Debug('ui:scoring')

  /** @type {import('@/modules/providers/anilist/al.d.ts').Media} */
  export let media
  export let viewAnime = false
  export let previewAnime = false
  /** When true, render as a compact labeled "Edit" / "Add" button beside Watch Now (lycoris-cafe-v2 hero style). */
  export let labeled = false
  // Real disable, not just a CSS pointer-events wrapper: sets the native `disabled` attribute on
  // the trigger button so it can't be opened by click OR keyboard (Enter/Space) — a disabled
  // native <button> is inert to both, and unfocusable, so no separate keydown guard is needed.
  export let disabled = false

  // The list editor: one window in the middle of the app, over whatever page the button is on (the show's page, Home's banner).
  // It edits the show the button was on when it was pressed (`target`), so a banner that moves on to its next show does not
  // change what is being edited.
  let open = false
  /** @type {any} */
  let target = null
  let favourite = false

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
  /** The episode "all of them" means: the last one of a show that has ended, the last one out of a show still airing; 0 when unknown. */
  let allEpisodes = 0
  /** The star the pointer is on, so the stars up to it light before the press. */
  let hoverStar = 0
  /** The heart was pressed in this editor: it answers with a small bounce. */
  let favouritePressed = false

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
  /** How many notes used before are offered above the notes, one press each. */
  const NOTE_CHIPS = 6
  /** The notes used most on the viewer's shows (animeNotes.js), read when the editor opens.
   * @type {Array<{ label: string, key: string, hue: { hex: string } }>} */
  let noteChips = []
  /** The note's first line: the chip that names it is lit. */
  $: noteKey = parseAnimeNote(notes).key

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

  $: stars = scoreRaw >= 90 ? 5 : scoreRaw >= 70 ? 4 : scoreRaw >= 50 ? 3 : scoreRaw >= 30 ? 2 : scoreRaw > 0 ? 1 : 0
  $: face = scoreRaw >= 61 ? 3 : scoreRaw >= 31 ? 2 : scoreRaw > 0 ? 1 : 0
  $: scoreWord = scoreRaw > 0 ? scoreName[Math.max(1, Math.min(10, Math.round(scoreRaw / 10)))] : 'Not Rated'
  $: datesWrong = !!(startDate && finishDate && startDate > finishDate)
  $: onList = !!target?.mediaListEntry
  $: canSave = status !== 'NOT IN LIST' && !datesWrong
  /** Beside the score's name: the score in the viewer's own words. */
  $: scoreNote = scoreFormat === 'POINT_5' ? (stars ? `${stars} of 5` : 'Not Rated') : scoreFormat === 'POINT_3' ? (face ? FACES[face - 1].name : 'Not Rated') : scoreWord
  $: listCount = customLists.filter((list) => list.enabled).length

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

  async function toggleModal (state) {
    if (state.save || state.delete) {
      open = false
      if (state.save) {
        await saveEntry()
      } else if (state.delete) {
        await deleteEntry()
      }
    } else if (open || state.toggle === false) {
      open = false
    } else {
      openEditor()
    }
  }

  function openEditor () {
    target = media
    favourite = !!media?.isFavourite
    touched = new Set()
    scoreFormat = Helper.isAniAuth() ? (Helper.getUser()?.mediaListOptions?.scoreFormat || 'POINT_10') : 'POINT_10'
    maxEpisodes = getMediaMaxEp(media) || 0
    totalEpisodes = maxEpisodes ? `${maxEpisodes}` : '?'
    const out = media?.status === 'RELEASING' ? (Number(media.nextAiringEpisode?.episode) - 1 || 0) : maxEpisodes
    allEpisodes = Math.max(0, maxEpisodes ? Math.min(out, maxEpisodes) : out)
    hoverStar = 0
    favouritePressed = false
    try { noteChips = getKnownNoteLabels([], { limit: NOTE_CHIPS }) } catch { noteChips = [] }
    fill(media?.mediaListEntry, false)
    open = true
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
    if (['CURRENT', 'REPEATING'].includes(status) && !startDate) startDate = today()
    if (status === 'COMPLETED') {
      if (!finishDate) finishDate = today()
      if (maxEpisodes && target?.status === 'FINISHED') episode = maxEpisodes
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

  /** Every episode there is to watch so far, in one press. */
  function watchedAll () {
    episode = allEpisodes
    episodeChanged()
  }

  /** @param {{ name: string, enabled: boolean }} list */
  function toggleList (list) {
    touch('lists')
    list.enabled = !list.enabled
    customLists = customLists
  }

  /** A note used before becomes the notes' first line; the lines under it stay. @param {string} label */
  function useNote (label) {
    touch('notes')
    notes = composeAnimeNote(label, parseAnimeNote(notes).details)
  }

  function togglePrivate () {
    touch('private')
    isPrivate = !isPrivate
  }

  function toggleFavourite () {
    favouritePressed = true
    favourite = anilistClient.favourite({ id: target.id, isFavourite: !favourite })
    mediaCache.update((shows) => shows?.[target.id] ? ({ ...shows, [target.id]: { ...shows[target.id], isFavourite: favourite } }) : shows)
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
        // A note changed here shows at once on every card of the show.
        if (sendNotes && notes !== original.notes && res?.data?.SaveMediaListEntry) notesVersion.update((n) => n + 1)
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
    if ((save && res?.data?.SaveMediaListEntry) || (!save && res)) {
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

  /** @type {HTMLElement | null} */
  let previousFocus = null
  /** The editor is drawn at the top of the page, over every other window, wherever its button sits. */
  function portal (node) {
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    document.body.appendChild(node)
    return {
      destroy () {
        node.parentNode?.removeChild(node)
        if (previousFocus && document.contains(previousFocus)) {
          try { previousFocus.focus() } catch (_) {}
        }
        previousFocus = null
      }
    }
  }
  /** A press on the dimmed page closes the editor, unless that press only closed the calendar or the status menu. @param {MouseEvent} event */
  function scrimPressed (event) {
    if (!closedPopover(event)) toggleModal({ toggle: false })
  }

  // Escape closes the editor only: caught in the capture phase, before the show's page or any other window under it hears it.
  // With the calendar or the status menu open, Escape closes that and the editor stays. Ctrl + Enter saves from any field.
  let unregBack = null
  $: if (open) {
    if (!unregBack) unregBack = registerBackOverlay(() => { if (!escapePopover()) open = false; return true })
  } else if (unregBack) {
    unregBack()
    unregBack = null
  }
  onDestroy(() => { unregBack?.(); unregBack = null })

  function onKey (/** @type {KeyboardEvent} */ event) {
    if (!open) return
    if (event.key === 'Escape') {
      event.stopImmediatePropagation()
      event.preventDefault()
      if (!escapePopover()) open = false
    } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && canSave) {
      event.stopImmediatePropagation()
      event.preventDefault()
      toggleModal({ save: true })
    }
  }
</script>

<svelte:window on:keydown|capture={onKey} />
<div class='score-dropdown {viewAnime ? `z-10` : `z-1`} {$$restProps.class}' class:ml-10={!$$restProps.class} class:is-labeled={labeled}>
  {#if labeled}
    {@const st = media?.mediaListEntry?.status}
    <button type='button' id='list-btn' data-placement='top' title={st ? `Edit list entry (${Helper.statusName[st] || st})` : 'Add to your list'} class='btn scoring-btn scoring-labeled shadow-none d-inline-flex align-items-center justify-content-center' use:click={() => toggleModal({ toggle: !open })} disabled={disabled || !Helper.keepsList()}>
      {#if st}
        <span class='list-status-dot' class:dot-done={st === 'COMPLETED'} class:dot-watching={st === 'CURRENT' || st === 'REPEATING'} class:dot-plan={st === 'PLANNING'} aria-hidden='true'></span>
      {/if}
      <PencilLine size='1.5rem' />
      <span>{st ? 'Edit' : 'Add'}</span>
    </button>
  {:else}
    <button type='button' id='list-btn' data-placement={previewAnime ? 'top-right' : 'top'} title='Your list entry' class='btn scoring-btn font-size-{viewAnime ? `20 btn-lg` : `16`} btn-square shadow-none border-0 d-flex align-items-center justify-content-center' class:bg-dark-light={!previewAnime} use:click={() => toggleModal({ toggle: !open })} disabled={disabled || !Helper.keepsList()}>
      {#if media?.mediaListEntry}
        <PencilLine size='1.7rem' />
      {:else}
        <Bookmark size='1.7rem' />
      {/if}
    </button>
  {/if}
  {#if Helper.keepsList() && open && target}
    <!-- 'modal show': keeps TV-remote / keyboard arrow focus inside the editor (click.js). -->
    <div class='editor-layer modal show' use:portal>
      <button type='button' class='editor-scrim not-reactive' tabindex='-1' aria-label='Cancel' on:click={scrimPressed}></button>
      <div class='editor scoring' role='dialog' aria-modal='true' aria-label='Your list entry'>
        <header class='editor-head position-relative d-flex align-items-end'>
          <div class='head-art position-absolute' aria-hidden='true'>
            <SmartImage class='head-banner w-full h-full' images={[target.bannerImage, target.coverImage?.extraLarge, target.coverImage?.medium]} />
          </div>
          <button type='button' class='head-close position-absolute d-flex align-items-center justify-content-center pointer' aria-label='Close' title='Close' on:click={() => toggleModal({ toggle: false })}><X size='1.7rem' strokeWidth='2.5' /></button>
          <div class='head-poster position-relative flex-shrink-0 overflow-hidden'>
            <SmartImage class='w-full h-full cover-img' images={[target.coverImage?.extraLarge, target.coverImage?.medium, './no_image_cover.jpg']} />
          </div>
          <div class='head-text position-relative mw-0'>
            <div class='head-title text-white' title={anilistClient.title(target)} data-tip-overflow>{anilistClient.title(target)}</div>
          </div>
          {#if Helper.isAniAuth()}
            <button type='button' class='head-fav position-relative d-flex align-items-center justify-content-center flex-shrink-0 pointer' class:on={favourite} class:pressed={favouritePressed} title={favourite ? 'Remove from favourites' : 'Add to favourites'} aria-label='Favourite' aria-pressed={favourite} on:click={toggleFavourite}>
              <Heart size='1.8rem' color={favourite ? 'var(--tertiary-color)' : 'currentColor'} fill={favourite ? 'var(--tertiary-color)' : 'transparent'} />
            </button>
          {/if}
        </header>
        <div class='editor-body'>
          <div class='fields'>
            <div class='field'>
              <div class='label'><span>Status</span></div>
              <!-- The keyboard and the TV remote start in the editor, on its first field, not on the page behind. -->
              <SelectMenu id='le-status' label='Status' placeholder='Choose a status' options={STATUSES} value={status} autofocus on:change={(event) => { status = event.detail; statusChanged() }} />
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
                      <Star size='2.1rem' fill={(hoverStar || stars) >= star ? 'currentColor' : 'transparent'} />
                    </button>
                  {/each}
                </div>
              {:else if scoreFormat === 'POINT_3'}
                <div class='marks d-flex align-items-center' role='group' aria-label='Score'>
                  {#each FACES as item (item.value)}
                    <button type='button' class='mark face not-reactive pointer' class:on={face === item.value} title={item.name} aria-label={item.name} aria-pressed={face === item.value} on:click={() => setScore(face === item.value ? 0 : FACE_RAW[item.value])}>
                      <svelte:component this={item.icon} size='2.1rem' />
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
              <div class='label d-flex align-items-center'>
                <label for='le-episode'>Episode Progress</label>
                {#if allEpisodes > 0 && episode < allEpisodes}
                  <button type='button' class='label-action not-reactive d-inline-flex align-items-center pointer' title='Mark all {allEpisodes} episodes as watched' aria-label='Mark all {allEpisodes} episodes as watched' on:click={watchedAll}>
                    <CheckCheck size='1.4rem' /><span>All {allEpisodes}</span>
                  </button>
                {/if}
              </div>
              <NumberStepper id='le-episode' label='Episode' value={episode} min={0} max={maxEpisodes || null} suffix='/ {totalEpisodes}' on:change={(event) => { episode = event.detail; episodeChanged() }} />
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
            <div class='field'>
              <label class='label' for='le-repeat'>Total Rewatches</label>
              <NumberStepper id='le-repeat' label='Rewatches' value={repeat} min={0} max={999} on:change={(event) => { repeat = event.detail; touch('repeat') }} />
            </div>
            <div class='field whole'>
              <label class='label' for='le-notes'>Notes</label>
              {#if noteChips.length}
                <div class='note-chips d-flex flex-wrap' role='group' aria-label='Notes used before'>
                  {#each noteChips as item (item.key)}
                    <button type='button' class='note-chip not-reactive pointer' class:on={item.key === noteKey} style:--note-hue={item.hue.hex} aria-pressed={item.key === noteKey} on:click={() => useNote(item.label)}>
                      <span class='text-truncate'>{item.label}</span>
                    </button>
                  {/each}
                </div>
              {/if}
              <textarea class='control notes' id='le-notes' rows='2' bind:value={notes} on:input={() => touch('notes')}></textarea>
            </div>
            {#if Helper.isAniAuth()}
              {#if customLists.length}
                <div class='field whole'>
                  <div class='label d-flex align-items-center'>
                    <span>Custom Lists</span>
                    {#if listCount}<span class='label-note ml-auto text-truncate'>{listCount} selected</span>{/if}
                  </div>
                  <div class='lists' role='group' aria-label='Custom lists'>
                    {#each customLists as list (list.name)}
                      <button type='button' class='list-box not-reactive d-flex align-items-center pointer' class:on={list.enabled} role='checkbox' aria-checked={list.enabled} on:click={() => toggleList(list)}>
                        <span class='tick d-flex align-items-center justify-content-center flex-shrink-0' aria-hidden='true'>
                          {#if list.enabled}<Check size='1.3rem' strokeWidth='3.5' />{/if}
                        </span>
                        <span class='text-truncate' title={list.name} data-tip-overflow>{list.name}</span>
                      </button>
                    {/each}
                  </div>
                </div>
              {/if}
              <div class='field whole'>
                <button type='button' class='private not-reactive d-flex align-items-center pointer' class:on={isPrivate} role='switch' aria-checked={isPrivate} on:click={togglePrivate}>
                  <span class='private-icon d-flex flex-shrink-0' aria-hidden='true'><Lock size='1.6rem' /></span>
                  <span class='private-text d-flex align-items-baseline'>
                    <span class='private-title flex-shrink-0'>Private</span>
                  </span>
                  <span class='switch flex-shrink-0' aria-hidden='true'></span>
                </button>
              </div>
            {/if}
          </div>
        </div>
        <footer class='editor-foot d-flex align-items-center'>
          {#if onList}
            <button type='button' class='ed-btn danger pointer' on:click={() => toggleModal({ delete: true })}><Trash2 size='1.5rem' /><span>Delete</span></button>
          {/if}
          <button type='button' class='ed-btn quiet pointer ml-auto' on:click={() => toggleModal({ toggle: false })}>Cancel</button>
          <button type='button' class='ed-btn primary pointer' disabled={!canSave} title={status === 'NOT IN LIST' ? 'Choose a status first' : datesWrong ? 'The finish date is earlier than the start date' : 'Save (Ctrl + Enter)'} on:click={() => toggleModal({ save: true })}>Save</button>
        </footer>
      </div>
    </div>
  {/if}
</div>

<style>
  /* The editor's own layer over the whole app: a dimmed, blurred backdrop and the window in its middle. */
  .editor-layer.modal.show {
    background: none;
    transition: none;
    overflow: visible;
  }
  .scoring-labeled {
    height: 4.4rem;
    padding: 0 1.6rem;
    gap: 0.7rem;
    border: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.14);
    border-radius: 0.6rem;
    background: hsla(var(--white-color-hsl), 0.1);
    color: hsl(var(--white-color-hsl));
    font-size: 1.45rem;
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }
  .scoring-labeled:not([disabled]):hover,
  .scoring-labeled:focus-visible {
    background: hsla(var(--white-color-hsl), 0.18);
    border-color: hsla(var(--white-color-hsl), 0.24);
  }
  .list-status-dot {
    width: 0.7rem;
    height: 0.7rem;
    border-radius: 50%;
    background: hsla(var(--white-color-hsl), 0.5);
    flex-shrink: 0;
  }
  .list-status-dot.dot-watching { background: #4e84eb; }
  .list-status-dot.dot-done { background: var(--success-color, #4ade80); }
  .list-status-dot.dot-plan { background: #f5b942; }
  :global(:root.phone) .scoring-labeled {
    height: 36px;
    min-height: 36px;
    padding: 0 12px;
    gap: 6px;
    border: 0;
    border-radius: 0.4rem;
    background: var(--dark-color-light);
    font-size: 13px;
  }
  .editor-layer {
    position: fixed;
    inset: 0;
    z-index: 100000;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 4.4rem 1.6rem 1.6rem;
    cursor: auto;
  }
  .editor-scrim {
    position: absolute;
    inset: 0;
    padding: 0;
    border: 0;
    background: hsla(var(--black-color-hsl), 0.68);
    backdrop-filter: blur(.6rem);
    cursor: default;
    animation: scrim-in .15s ease;
  }
  .editor-scrim:hover {
    scale: 1;
  }
  /* One surface for every field: the same fill, hairline edge, corner and height, lighter under the pointer and brighter still
     with the keyboard on it. The number, date and status fields (NumberStepper, CalendarPicker, SelectMenu) take the same values
     from here. Corners are the app's own: the confirm dialog's .5rem on every field and button, .75rem on the window. The reds
     are the confirm dialog's too. */
  .editor {
    --surface-hsl: var(--dark-color-light-hsl);
    --field-height: 4.2rem;
    --field-radius: .5rem;
    --field-fill: hsla(var(--white-color-hsl), 0.05);
    --field-fill-hover: hsla(var(--white-color-hsl), 0.08);
    --field-edge: hsla(var(--white-color-hsl), 0.1);
    --field-edge-hover: hsla(var(--white-color-hsl), 0.18);
    --field-edge-focus: hsla(var(--white-color-hsl), 0.38);
    --danger-fill: hsl(352, 68%, 42%);
    --danger-edge: hsla(352, 85%, 64%, 0.34);
    --danger-text: hsl(352, 90%, 74%);
    position: relative;
    display: flex;
    flex-direction: column;
    width: min(84rem, 100%);
    max-height: 100%;
    overflow: hidden;
    border: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.1);
    border-radius: .75rem;
    background: hsl(var(--surface-hsl));
    box-shadow: 0 1.4rem 4rem hsla(var(--black-color-hsl), 0.62);
    color: hsla(var(--white-color-hsl), 0.9);
    text-align: left;
    animation: editor-in .18s cubic-bezier(.2, .8, .2, 1);
  }
  @keyframes scrim-in {
    from { opacity: 0; }
    to { opacity: 1; }
  }
  @keyframes editor-in {
    from { opacity: 0; transform: translateY(.8rem) scale(.98); }
    to { opacity: 1; transform: none; }
  }
  /* No button of the editor grows under the pointer: each answers with its own fill. */
  .editor button:hover {
    scale: 1;
  }

  /* The show's banner melts into the window: at full strength along its top and gone at its foot, where the poster and the name
     stand, so the head has no edge of its own on the dark theme or on pure black. */
  .editor-head {
    flex: none;
    gap: 2rem;
    min-height: 19.5rem;
    padding: 3rem 2.4rem .4rem;
  }
  .head-art {
    inset: 0;
    overflow: hidden;
    pointer-events: none;
    opacity: .78;
    -webkit-mask-image: linear-gradient(to bottom, #000 0%, #000 18%, rgba(0, 0, 0, .5) 62%, transparent 100%);
    mask-image: linear-gradient(to bottom, #000 0%, #000 18%, rgba(0, 0, 0, .5) 62%, transparent 100%);
  }
  .head-art :global(.head-banner) {
    display: block;
    object-fit: cover;
    object-position: center 30%;
  }
  .head-art::after {
    content: '';
    position: absolute;
    inset: 0;
    background:
      linear-gradient(to top, hsla(var(--surface-hsl), 0.72) 0%, hsla(var(--surface-hsl), 0.34) 55%, hsla(var(--surface-hsl), 0.12) 100%),
      linear-gradient(90deg, hsla(var(--surface-hsl), 0.5) 0%, transparent 65%);
  }
  .head-close {
    top: 1.2rem;
    right: 1.2rem;
    width: 3.4rem;
    height: 3.4rem;
    padding: 0;
    border: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.12);
    border-radius: .5rem;
    background: hsla(var(--black-color-hsl), 0.55);
    color: hsla(var(--white-color-hsl), 0.82);
    transition: background-color .15s ease, border-color .15s ease, color .15s ease;
  }
  .head-close:hover, .head-close:focus-visible {
    border-color: hsla(var(--white-color-hsl), 0.24);
    background: hsla(var(--black-color-hsl), 0.78);
    color: hsl(var(--white-color-hsl));
  }
  .head-fav {
    width: 4rem;
    height: 4rem;
    margin-bottom: .6rem;
    padding: 0;
    border: var(--base-border-width, 1px) solid transparent;
    border-radius: .5rem;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.84);
    transition: background-color .15s ease, border-color .15s ease, color .15s ease;
  }
  .head-fav:hover, .head-fav:focus-visible {
    background: hsla(var(--white-color-hsl), 0.08);
    color: hsl(var(--white-color-hsl));
  }
  .head-fav:focus-visible {
    border-color: hsla(var(--white-color-hsl), 0.24);
  }
  .head-fav :global(svg) {
    filter: drop-shadow(0 .1rem .6rem hsla(var(--black-color-hsl), 0.55));
  }
  .head-fav.on.pressed :global(svg) {
    animation: heart-in .32s cubic-bezier(.3, 1.6, .5, 1);
  }
  @keyframes heart-in {
    from { transform: scale(.7); }
    to { transform: none; }
  }
  /* The poster stands on the backdrop at a size the cover can be read at: a hairline edge that still shows on pure black, and
     a shadow under it. */
  .head-poster {
    width: 10.5rem;
    aspect-ratio: 7 / 10;
    border-radius: .5rem;
    background: hsla(var(--white-color-hsl), 0.05);
    box-shadow: 0 0 0 var(--base-border-width, 1px) hsla(var(--white-color-hsl), 0.16), 0 1.6rem 3.2rem -1.2rem hsla(var(--black-color-hsl), 0.9);
  }
  .head-poster :global(img) {
    display: block;
    object-fit: cover;
  }
  .head-text {
    flex: 1 1 0;
    padding-bottom: 1rem;
  }
  .head-title {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
    overflow-wrap: anywhere;
    font-size: 2.4rem;
    font-weight: 700;
    line-height: 1.26;
    text-shadow: 0 .1rem 1.4rem hsla(var(--surface-hsl), 0.8);
  }

  .editor-body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 2.4rem 2.4rem 2.6rem;
  }
  /* Three fields a row; two, then one, as the window narrows or the app's text grows: as many as fit at a field's least width.
     The row gap holds a field's one-line hint. */
  .fields {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(19.5rem, 100%), 1fr));
    gap: 2.4rem 1.8rem;
  }
  .field {
    position: relative;
    min-width: 0;
  }
  .field.whole {
    grid-column: 1 / -1;
  }
  .label {
    display: flex;
    align-items: center;
    height: 1.6rem;
    margin: 0 0 .9rem;
    font-size: 1.15rem;
    font-weight: 600;
    letter-spacing: .07em;
    line-height: 1.6rem;
    text-transform: uppercase;
    white-space: nowrap;
    color: hsla(var(--white-color-hsl), 0.52);
  }
  .label label, .label > span:first-child {
    min-width: 0;
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .label-note {
    min-width: 0;
    padding-left: 1rem;
    font-size: 1.2rem;
    font-weight: 500;
    letter-spacing: 0;
    text-transform: none;
    color: hsla(var(--white-color-hsl), 0.42);
    transition: color .15s ease;
  }
  .label-note.set {
    color: hsla(var(--white-color-hsl), 0.9);
  }
  /* A quick press beside a field's name ("All 13"): a small button of the editor's own, as a date's "Today" is. */
  .label-action {
    flex: none;
    gap: .4rem;
    height: 2.4rem;
    margin: -.4rem 0 -.4rem auto;
    padding: 0 .8rem;
    border: 0;
    border-radius: .35rem;
    background: hsla(var(--white-color-hsl), 0.07);
    color: hsla(var(--white-color-hsl), 0.72);
    font-size: 1.2rem;
    font-weight: 600;
    letter-spacing: 0;
    line-height: 1;
    text-transform: none;
    font-variant-numeric: tabular-nums;
    transition: background-color .15s ease, color .15s ease;
  }
  .label-action:hover, .label-action:focus-visible {
    background: hsla(var(--white-color-hsl), 0.14);
    color: hsl(var(--white-color-hsl));
  }
  .field-hint {
    position: absolute;
    top: 100%;
    left: 0;
    right: 0;
    margin-top: .3rem;
    font-size: 1.2rem;
    line-height: 1.4;
    color: var(--danger-text);
  }

  .control, .marks, .list-box, .private {
    border: var(--base-border-width, 1px) solid var(--field-edge);
    border-radius: var(--field-radius);
    background-color: var(--field-fill);
    transition: background-color .15s ease, border-color .15s ease, color .15s ease;
  }
  .control:hover, .list-box:hover, .private:hover {
    border-color: var(--field-edge-hover);
    background-color: var(--field-fill-hover);
  }
  .control:focus-visible {
    border-color: var(--field-edge-focus);
    background-color: var(--field-fill-hover);
  }
  .control {
    display: block;
    width: 100%;
    margin: 0;
    outline: none;
    appearance: none;
    color: hsl(var(--white-color-hsl));
    font-family: inherit;
    font-size: 1.4rem;
    color-scheme: dark;
  }
  .control::placeholder {
    color: hsla(var(--white-color-hsl), 0.38);
  }
  .control.notes {
    min-height: 7.6rem;
    max-height: 26rem;
    padding: 1rem 1.3rem;
    line-height: 1.5;
    resize: vertical;
  }
  /* The notes used before, each in the colour its chip has on the show's cards (AnimeNoteBadge, the note editor). */
  .note-chips {
    gap: .6rem;
    margin-bottom: .9rem;
  }
  .note-chip {
    --note-hue: #94a3b8;
    display: inline-flex;
    align-items: center;
    min-width: 0;
    max-width: 100%;
    height: 2.8rem;
    padding: 0 1rem;
    border: 0;
    border-radius: var(--field-radius);
    background: color-mix(in srgb, var(--note-hue) 20%, transparent);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--note-hue) 34%, transparent);
    color: color-mix(in srgb, var(--note-hue) 55%, #ffffff);
    font-family: inherit;
    font-size: 1.3rem;
    font-weight: 600;
    line-height: 1.3;
    transition: background-color .15s ease, box-shadow .15s ease, color .15s ease;
  }
  .note-chip:hover, .note-chip:focus-visible, .note-chip.on {
    background: color-mix(in srgb, var(--note-hue) 34%, transparent);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--note-hue) 66%, transparent);
    color: color-mix(in srgb, var(--note-hue) 30%, #ffffff);
  }
  @media (pointer: coarse) {
    .note-chip {
      height: 3.8rem;
      font-size: 1.4rem;
    }
  }
  :global(:root.tv) .note-chip {
    font-size: 1.45rem;
  }
  @media (hover: none) and (pointer: none) {
    .note-chip {
      font-size: 1.45rem;
    }
  }
  /* The corner the notes are pulled taller by: two faint strokes instead of the system's grip. */
  .control.notes::-webkit-resizer {
    background: linear-gradient(135deg, transparent 0 52%, hsla(var(--white-color-hsl), 0.28) 52% 60%, transparent 60% 72%, hsla(var(--white-color-hsl), 0.28) 72% 80%, transparent 80%);
  }

  /* Stars and faces sit in the same field as a number would, so the row stays level. */
  .marks {
    height: var(--field-height);
    gap: .2rem;
    padding: 0 .5rem;
  }
  .mark {
    display: inline-flex;
    flex: 1 1 0;
    align-items: center;
    justify-content: center;
    min-width: 0;
    height: 3.2rem;
    padding: 0;
    border: 0;
    border-radius: .35rem;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.36);
    transition: background-color .12s ease, color .12s ease;
  }
  .mark:hover, .mark:focus-visible {
    background: hsla(var(--white-color-hsl), 0.08);
    color: hsla(var(--white-color-hsl), 0.8);
  }
  .mark.on {
    color: var(--tertiary-color);
  }
  .mark.face.on {
    background: hsla(var(--white-color-hsl), 0.13);
  }

  /* The custom lists: a box each, in even columns, with the app's own check box at its start: empty while the show is not on
     that list, filled and ticked while it is. */
  .lists {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(22rem, 100%), 1fr));
    gap: .8rem;
  }
  .list-box {
    gap: 1.1rem;
    min-width: 0;
    height: 4rem;
    padding: 0 1.3rem 0 1.2rem;
    color: hsla(var(--white-color-hsl), 0.72);
    font-family: inherit;
    font-size: 1.35rem;
    font-weight: 500;
    line-height: 1.4;
    text-align: left;
  }
  .list-box:hover {
    color: hsl(var(--white-color-hsl));
  }
  .list-box.on {
    border-color: hsla(var(--white-color-hsl), 0.24);
    background-color: hsla(var(--white-color-hsl), 0.1);
    color: hsl(var(--white-color-hsl));
  }
  .tick {
    width: 1.8rem;
    height: 1.8rem;
    border: .15rem solid hsla(var(--white-color-hsl), 0.28);
    border-radius: .4rem;
    background: transparent;
    color: var(--dm-checkbox-checkmark-color, #fff);
    transition: background-color .12s ease, border-color .12s ease;
  }
  .list-box:hover .tick {
    border-color: hsla(var(--white-color-hsl), 0.5);
  }
  .list-box.on .tick {
    border-color: var(--dm-checkbox-bg-color-checked, var(--primary-color));
    background: var(--dm-checkbox-bg-color-checked, var(--primary-color));
  }

  /* The private mark: a row of its own, pressed anywhere, with the app's switch at its end. */
  .private {
    gap: 1.2rem;
    width: 100%;
    min-height: 4.6rem;
    padding: 0 1.4rem 0 1.3rem;
    color: inherit;
    font-family: inherit;
    text-align: left;
  }
  .private.on {
    border-color: hsla(var(--white-color-hsl), 0.24);
  }
  .private-icon {
    color: hsla(var(--white-color-hsl), 0.45);
    transition: color .15s ease;
  }
  .private.on .private-icon {
    color: hsl(var(--white-color-hsl));
  }
  .private-text {
    flex: 1 1 0;
    min-width: 0;
    gap: 1rem;
  }
  .private-title {
    font-size: 1.4rem;
    font-weight: 600;
    line-height: 1.4;
    color: hsl(var(--white-color-hsl));
  }
  /* The app's switch, at its own size and in its own colours (the switches of Settings). */
  .switch {
    position: relative;
    width: 3.2rem;
    height: 1.8rem;
    border-radius: 1.8rem;
    background: transparent;
    box-shadow: inset 0 0 0 var(--base-border-width, 1px) hsla(var(--white-color-hsl), 0.22);
    transition: background-color .16s ease, box-shadow .16s ease;
  }
  .switch::after {
    content: '';
    position: absolute;
    top: .3rem;
    left: .4rem;
    width: 1.2rem;
    height: 1.2rem;
    border-radius: 50%;
    background: hsla(var(--white-color-hsl), 0.45);
    transition: translate .16s ease, background-color .16s ease;
  }
  .private.on .switch {
    background: var(--dm-switch-bg-color-checked, var(--primary-color));
    box-shadow: none;
  }
  .private.on .switch::after {
    translate: 1.2rem 0;
    background: var(--dm-switch-slider-bg-color-checked, #fff);
  }

  .editor-foot {
    flex: none;
    gap: 1rem;
    padding: 1.6rem 2.4rem 1.8rem;
    border-top: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.07);
  }
  .ed-btn {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    gap: .7rem;
    height: 3.8rem;
    padding: 0 1.8rem;
    border: var(--base-border-width, 1px) solid transparent;
    border-radius: .5rem;
    font-size: 1.4rem;
    font-weight: 600;
    line-height: 1;
    transition: background-color .15s ease, border-color .15s ease, color .15s ease, opacity .15s ease;
  }
  .ed-btn[disabled] {
    opacity: .4;
    cursor: default;
  }
  .ed-btn.primary {
    min-width: 11rem;
    background: hsl(var(--white-color-hsl));
    color: hsl(var(--dark-color-hsl));
  }
  .ed-btn.primary:not([disabled]):hover, .ed-btn.primary:not([disabled]):focus-visible {
    background: hsla(var(--white-color-hsl), 0.86);
  }
  .ed-btn.quiet {
    border-color: hsla(var(--white-color-hsl), 0.08);
    background: hsla(var(--white-color-hsl), 0.07);
    color: hsla(var(--white-color-hsl), 0.9);
  }
  .ed-btn.quiet:hover, .ed-btn.quiet:focus-visible {
    border-color: hsla(var(--white-color-hsl), 0.15);
    background: hsla(var(--white-color-hsl), 0.13);
    color: hsl(var(--white-color-hsl));
  }
  .ed-btn.danger {
    padding: 0 1.6rem 0 1.4rem;
    border-color: var(--danger-edge);
    background: hsla(352, 68%, 42%, 0.14);
    color: var(--danger-text);
  }
  .ed-btn.danger:hover, .ed-btn.danger:focus-visible {
    border-color: hsla(352, 88%, 70%, 0.5);
    background: var(--danger-fill);
    color: #fff;
  }

  @media (max-width: 460px) {
    .editor-layer {
      padding: 4.4rem 1rem 1rem;
    }
    .fields {
      column-gap: 1.2rem;
    }
    .editor-head {
      gap: 1.4rem;
      min-height: 15.5rem;
      padding: 2.2rem 1.4rem .4rem;
    }
    .head-poster {
      width: 8rem;
    }
    .head-title {
      font-size: 1.9rem;
    }
    .editor-body {
      padding: 1.8rem 1.4rem 2rem;
    }
    .editor-foot {
      padding: 1.2rem 1.4rem 1.4rem;
    }
    .ed-btn {
      padding: 0 1.4rem;
    }
    .ed-btn.primary {
      min-width: 8.8rem;
    }
    .private-note {
      display: none;
    }
  }
  /* A phone held sideways: a lower head and tighter edges leave the fields room to be seen and scrolled (the head and foot took
     all but 105 pixels of a 390-pixel-tall screen); the name keeps one line, its full text on a press (review of 4 Dec). */
  @media (max-height: 520px) and (pointer: coarse) {
    .editor-layer {
      padding: 1rem 1.6rem;
    }
    .editor-head {
      gap: 1.4rem;
      min-height: 9rem;
      padding: 1.2rem 1.6rem .4rem;
    }
    .head-poster {
      width: 5.6rem;
    }
    .head-title {
      -webkit-line-clamp: 1;
      font-size: 1.8rem;
    }
    .editor-body {
      padding: 1.2rem 1.6rem 1.4rem;
    }
    .editor-foot {
      padding: .8rem 1.6rem;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .editor, .editor-scrim, .head-fav.on.pressed :global(svg) {
      animation: none;
    }
  }
  @media (pointer: coarse) {
    .editor { --field-height: 5rem; }
  }
  /* On a phone the close, Cancel and Save are a finger's size, "All 13" takes a finger's press past its edges without growing
     its row, and the field names and notes are at the phone's reading size (review of 4 Dec). */
  @media (pointer: coarse) {
    .head-close {
      width: var(--button-height, 3.4rem);
      height: var(--button-height, 3.4rem);
    }
    .ed-btn {
      height: max(3.8rem, var(--button-height, 3.8rem));
    }
    .label {
      height: auto;
      font-size: 1.3rem;
    }
    .label-note, .field-hint, .label-action {
      font-size: 1.3rem;
    }
    .label-action {
      position: relative;
    }
    .label-action::after {
      content: '';
      position: absolute;
      inset: -.8rem -.4rem;
    }
  }
  /* On a TV the field names, their notes, "All 13" and a field's warning are at the TV's reading size (review of 4 Dec). */
  :global(:root.tv) .label, :global(:root.tv) .label-note, :global(:root.tv) .label-action, :global(:root.tv) .field-hint {
    font-size: 1.35rem;
  }
  :global(:root.tv) .label {
    height: auto;
  }
  @media (hover: none) and (pointer: none) {
    .label, .label-note, .label-action, .field-hint {
      font-size: 1.35rem;
    }
    .label {
      height: auto;
    }
  }
</style>
