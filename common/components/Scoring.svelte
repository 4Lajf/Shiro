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
  import { X, Bookmark, PencilLine, Star, Frown, Meh, Smile, Trash2, Check, Lock } from 'lucide-svelte'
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
  /** When true, render as a compact labeled "Edit" / "Add" button beside Watch Now. */
  export let labeled = false
  /** Controlled open state shared between the hero trigger button and the inline editor slot in DetailsModal. */
  export let open = false
  /** When true, renders the inline list editor panel directly (replacing Details metadata) instead of the trigger button. */
  export let inline = false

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
  /** How many notes used before are offered above the notes, one press each. */
  const NOTE_CHIPS = 6
  /** The notes used most on the viewer's shows (animeNotes.js), read when the editor opens.
   * @type {Array<{ label: string, key: string, hue: { hex: string } }>} */
  let noteChips = []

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
    if (SUPPORTS.isTV) {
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
  // "Edit List Entry" heading, score word, and highlighted note chip).
  /** The note's first line: the chip that names it is lit. */
  $: noteKey = parseAnimeNote(notes).key
  $: stars = scoreRaw >= 90 ? 5 : scoreRaw >= 70 ? 4 : scoreRaw >= 50 ? 3 : scoreRaw >= 30 ? 2 : scoreRaw > 0 ? 1 : 0
  $: face = scoreRaw >= 61 ? 3 : scoreRaw >= 31 ? 2 : scoreRaw > 0 ? 1 : 0
  $: scoreWord = scoreRaw > 0 ? scoreName[Math.max(1, Math.min(10, Math.round(scoreRaw / 10)))] : 'Not Rated'
  $: datesWrong = !!(startDate && finishDate && startDate > finishDate)
  $: onList = !!target?.mediaListEntry
  $: canSave = status !== 'NOT IN LIST' && !datesWrong
  /** Beside the score's name: the score in the viewer's own words. */
  $: scoreNote = scoreFormat === 'POINT_5' ? (stars ? `${stars} of 5` : 'Not Rated') : scoreFormat === 'POINT_3' ? (face ? FACES[face - 1].name : 'Not Rated') : scoreWord
  $: listCount = customLists.filter((list) => list.enabled).length
  /** Differentiate the list-entry notes field from the quick in-app Note button based on active list provider. */
  $: notesProvider = (open, target, Helper.isAniAuth() ? 'anilist' : Helper.isMalAuth() ? 'mal' : 'local')
  $: notesLabel = notesProvider === 'anilist' ? 'AniList Notes' : notesProvider === 'mal' ? 'MyAnimeList Notes' : 'List Entry Notes'
  $: notesHint = notesProvider === 'anilist' ? 'Synced to AniList' : notesProvider === 'mal' ? 'Synced to MyAnimeList' : 'Saved with list entry'
  $: notesPlaceholder = notesProvider === 'anilist' ? 'Add an AniList note...' : notesProvider === 'mal' ? 'Add a MyAnimeList note...' : 'Add a list entry note...'

  function openEditor () {
    target = media
    touched = new Set()
    scoreFormat = Helper.isAniAuth() ? (Helper.getUser()?.mediaListOptions?.scoreFormat || 'POINT_10') : 'POINT_10'
    maxEpisodes = getMediaMaxEp(media) || 0
    totalEpisodes = maxEpisodes ? `${maxEpisodes}` : '?'
    hoverStar = 0
    try { noteChips = getKnownNoteLabels([], { limit: NOTE_CHIPS }) } catch { noteChips = [] }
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

  /** A note used before becomes the notes' first line; the lines under it stay. @param {string} label */
  function useNote (label) {
    touch('notes')
    notes = composeAnimeNote(label, parseAnimeNote(notes).details)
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
        {#if st}
          <span class='list-status-dot' class:dot-done={st === 'COMPLETED'} class:dot-watching={st === 'CURRENT' || st === 'REPEATING'} class:dot-plan={st === 'PLANNING'} aria-hidden='true'></span>
        {/if}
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
{:else if Helper.keepsList() && open && target}
  <section class='editor-card scoring bg-dark-light' aria-label='Your list entry'>
    <header class='editor-bar d-flex align-items-center'>
      <span class='editor-bar-title'>{onList ? 'Edit List Entry' : 'Add to List'}</span>
      <button type='button' class='editor-close not-reactive d-flex align-items-center justify-content-center ml-auto pointer' aria-label='Close list editor' title='Close (Esc)' on:click={() => toggleModal({ toggle: false })}>
        <X size='1.45rem' strokeWidth='2.25' />
      </button>
    </header>

    <div class='fields-clip split'>
      <div class='fields'>
        <div class='field'>
          <div class='label'><span>Status</span></div>
          <!-- Only auto-focus on TV so D-pad lands inside the editor without painting a keyboard focus ring on mouse/touch. -->
          <SelectMenu id='le-status' label='Status' placeholder='Choose a status' options={STATUSES} value={status} autofocus={SUPPORTS.isTV} on:change={(event) => { status = event.detail; statusChanged() }} />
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
                  <Star size='1.85rem' fill={(hoverStar || stars) >= star ? 'currentColor' : 'transparent'} />
                </button>
              {/each}
            </div>
          {:else if scoreFormat === 'POINT_3'}
            <div class='marks d-flex align-items-center' role='group' aria-label='Score'>
              {#each FACES as item (item.value)}
                <button type='button' class='mark face not-reactive pointer' class:on={face === item.value} title={item.name} aria-label={item.name} aria-pressed={face === item.value} on:click={() => setScore(face === item.value ? 0 : FACE_RAW[item.value])}>
                  <svelte:component this={item.icon} size='1.85rem' />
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
          </div>
          <NumberStepper id='le-episode' label='Episode' value={episode} min={0} max={maxEpisodes || null} suffix='/ {totalEpisodes}' on:change={(event) => { episode = event.detail; episodeChanged() }} />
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
    </div>

    <div class='editor-section split'>
      <div class='label d-flex align-items-center'>
        <label for='le-notes'>{notesLabel}</label>
        <span class='label-note ml-auto text-truncate'>{notesHint}</span>
      </div>
      {#if noteChips.length}
        <div class='note-chips d-flex flex-wrap' role='group' aria-label='Notes used before'>
          {#each noteChips as item (item.key)}
            <button type='button' class='note-chip not-reactive pointer' class:on={item.key === noteKey} style:--note-hue={item.hue.hex} aria-pressed={item.key === noteKey} on:click={() => useNote(item.label)}>
              <span class='text-truncate'>{item.label}</span>
            </button>
          {/each}
        </div>
      {/if}
      <textarea class='control notes' id='le-notes' rows='2' placeholder={notesPlaceholder} bind:value={notes} on:input={() => touch('notes')}></textarea>
    </div>

    {#if Helper.isAniAuth()}
      {#if customLists.length}
        <div class='editor-section split'>
          <div class='label d-flex align-items-center'>
            <span>Custom Lists</span>
            {#if listCount}<span class='label-note ml-auto text-truncate set'>{listCount} selected</span>{/if}
          </div>
          <div class='lists' role='group' aria-label='Custom lists'>
            {#each customLists as list (list.name)}
              <button type='button' class='list-box not-reactive d-flex align-items-center pointer' class:on={list.enabled} role='checkbox' aria-checked={list.enabled} on:click={() => toggleList(list)}>
                <span class='tick d-flex align-items-center justify-content-center flex-shrink-0' aria-hidden='true'>
                  {#if list.enabled}<Check size='1.2rem' strokeWidth='3.5' />{/if}
                </span>
                <span class='text-truncate' title={list.name} data-tip-overflow>{list.name}</span>
              </button>
            {/each}
          </div>
        </div>
      {/if}
      <div class='editor-section split'>
        <button type='button' class='private not-reactive d-flex align-items-center pointer' class:on={isPrivate} role='switch' aria-checked={isPrivate} on:click={togglePrivate}>
          <span class='private-icon d-flex flex-shrink-0' aria-hidden='true'><Lock size='1.45rem' /></span>
          <span class='private-text d-flex align-items-baseline'>
            <span class='private-title flex-shrink-0'>Private</span>
          </span>
          <span class='switch flex-shrink-0' aria-hidden='true'></span>
        </button>
      </div>
    {/if}

    <footer class='editor-foot split d-flex align-items-center'>
      {#if onList}
        <button type='button' class='ed-btn danger pointer' on:click={() => toggleModal({ delete: true })}><Trash2 size='1.4rem' /><span>Delete</span></button>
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
  .list-status-dot {
    width: 0.7rem;
    height: 0.7rem;
    border-radius: 50%;
    background: hsla(var(--white-color-hsl), 0.5);
    flex-shrink: 0;
  }
  .list-status-dot.dot-watching { background: var(--current-color, #3db4f2); }
  .list-status-dot.dot-done { background: var(--completed-color, #67d453); }
  .list-status-dot.dot-plan { background: var(--planning-color, #f79a63); }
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
    background: rgba(255, 255, 255, 0.12) !important;
    border-color: transparent !important;
    color: #ffffff !important;
    transition: transform var(--tv-out, 120ms) var(--tv-ease-out, cubic-bezier(0.4, 0, 1, 1)), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .scoring-labeled.is-open {
    background: rgba(255, 255, 255, 0.22) !important;
  }
  :global(:root.tv) .scoring-labeled:focus {
    outline: none !important;
    border-color: transparent !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    transition: transform var(--tv-in, 180ms) var(--tv-ease, cubic-bezier(0.22, 1, 0.36, 1)), background-color 110ms ease, color 110ms ease;
    transform: scale(var(--tv-scale-btn, 1.05)) !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.tv) .scoring-labeled:focus :global(svg),
  :global(:root.tv) .scoring-labeled:focus span:not(.list-status-dot) {
    color: var(--tv-ink-focus, #0e1015) !important;
  }

  /* Inline list editor styled directly like Details.svelte (.about): hairline-divided cells, borderless flat controls, shared surfaces. */
  .editor-card {
    --field-height: 3.2rem;
    --field-radius: var(--base-border-radius, .4rem);
    --field-fill: transparent;
    --field-fill-hover: hsla(var(--white-color-hsl), 0.05);
    --field-edge: transparent;
    --field-edge-hover: transparent;
    --field-edge-focus: transparent;
    --danger-fill: hsl(352, 68%, 42%);
    --danger-text: hsl(352, 90%, 74%);
    container-type: inline-size;
    container-name: editor;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    border: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.06);
    border-radius: var(--base-border-radius, .4rem);
    color: hsla(var(--white-color-hsl), 0.9);
    text-align: left;
    animation: editor-in .15s cubic-bezier(.2, .8, .2, 1);
  }
  :global(:root.tv) .editor-card {
    animation: none !important;
  }
  @keyframes editor-in {
    from { opacity: 0; transform: translateY(.3rem); }
    to { opacity: 1; transform: none; }
  }
  .editor-card button:hover {
    scale: 1;
  }
  .split {
    border-top: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.06);
  }

  /* Top header bar: same compact density as Details.svelte's .stats row. */
  .editor-bar {
    gap: .8rem;
    padding: .8rem 1.4rem;
  }
  .editor-bar-title {
    font-size: 1.3rem;
    font-weight: 700;
    color: hsl(var(--white-color-hsl));
  }
  .editor-close {
    width: 2.6rem;
    height: 2.6rem;
    margin: -.3rem -.4rem -.3rem auto;
    padding: 0;
    border: 0;
    border-radius: var(--base-border-radius, .4rem);
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.5);
    transition: background-color .15s ease, color .15s ease;
  }
  .editor-close:hover, .editor-close:focus-visible {
    background: var(--dark-color-very-light);
    color: hsl(var(--white-color-hsl));
  }

  /* Hairline-divided 2-column cell grid matching Details.svelte's .facts-clip / .facts / .fact. */
  .fields-clip {
    overflow: hidden;
  }
  .fields {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    margin: 0 0 calc(var(--base-border-width, 1px) * -1) calc(var(--base-border-width, 1px) * -1);
  }
  @container editor (max-width: 34rem) {
    .fields {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .field {
    min-width: 0;
    padding: .85rem 1.3rem .95rem;
    border-left: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.06);
    border-bottom: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.06);
  }
  .editor-section {
    padding: .95rem 1.3rem 1.05rem;
  }

  /* Micro uppercase labels matching .fact dt, locked to one height so paired columns never drift vertically. */
  .label {
    display: flex;
    align-items: center;
    height: 1.5rem;
    margin: 0 0 .35rem;
    font-size: 1.05rem;
    font-weight: 600;
    letter-spacing: .07em;
    line-height: 1;
    text-transform: uppercase;
    white-space: nowrap;
    color: hsla(var(--white-color-hsl), 0.45);
  }
  .label label, .label > span:first-child {
    min-width: 0;
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .label-note {
    min-width: 0;
    padding-left: .8rem;
    font-size: 1.1rem;
    font-weight: 500;
    letter-spacing: 0;
    line-height: 1;
    text-transform: none;
    color: hsla(var(--white-color-hsl), 0.42);
    transition: color .15s ease;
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

  /* Scoped flat/borderless treatment for child controls inside metadata-style cells. */
  .editor-card :global(.menu-main) {
    width: calc(100% + 1rem);
    margin: 0 -.5rem;
    padding: 0 .5rem;
    border: 0;
    font-size: 1.38rem;
    font-weight: 600;
  }
  .editor-card :global(.menu-main.empty) {
    font-weight: 500;
    color: hsla(var(--white-color-hsl), 0.44);
  }
  .editor-card :global(.stepper) {
    padding: 0;
    border: 0;
    background: transparent !important;
  }
  .editor-card :global(.stepper .step) {
    width: 2.8rem;
    height: 2.8rem;
    min-height: 0;
    border-radius: var(--base-border-radius, .4rem);
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.84);
  }
  .editor-card :global(.stepper .step:not([disabled]):hover),
  .editor-card :global(.stepper .step:focus-visible) {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .editor-card :global(.stepper .step[disabled]) {
    background: var(--dark-color);
    color: hsla(var(--white-color-hsl), 0.22);
  }
  .editor-card :global(.stepper .sizer::after),
  .editor-card :global(.stepper .number) {
    font-size: 1.4rem;
    font-weight: 600;
  }
  .editor-card :global(.stepper .suffix) {
    font-size: 1.25rem;
    color: hsla(var(--white-color-hsl), 0.44);
  }
  .editor-card :global(.cal-main) {
    width: calc(100% + 1rem);
    margin: 0 -.5rem;
    padding: 0 3.2rem 0 .5rem;
    border: 0;
    font-size: 1.35rem;
    font-weight: 600;
  }
  .editor-card :global(.cal-main.empty) {
    padding-right: 6.2rem;
    font-weight: 500;
    color: hsla(var(--white-color-hsl), 0.44);
  }
  .editor-card :global(.cal-today) {
    right: 0;
    height: 2.5rem;
    padding: 0 .85rem;
    border-radius: var(--base-border-radius, .4rem);
    background: var(--dark-color-very-light);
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
    right: 0;
    width: 2.6rem;
    height: 2.6rem;
    border-radius: var(--base-border-radius, .4rem);
  }

  .control, .marks, .list-box, .private {
    border: 0;
    border-radius: var(--field-radius);
    background-color: var(--dark-color);
    transition: background-color .15s ease, color .15s ease;
  }
  .control:hover, .list-box:hover, .private:hover {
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
    min-height: 5.8rem;
    max-height: 20rem;
    margin-top: .25rem;
    padding: .8rem 1rem;
    line-height: 1.45;
    resize: vertical;
  }
  .control.notes::-webkit-resizer {
    background: linear-gradient(135deg, transparent 0 52%, hsla(var(--white-color-hsl), 0.22) 52% 60%, transparent 60% 72%, hsla(var(--white-color-hsl), 0.22) 72% 80%, transparent 80%);
  }

  .note-chips {
    gap: .5rem;
    margin: .2rem 0 .65rem;
  }
  .note-chip {
    --note-hue: #919eb0;
    display: inline-flex;
    align-items: center;
    min-width: 0;
    max-width: 100%;
    height: 2.5rem;
    padding: 0 .85rem;
    border: 0;
    border-radius: var(--field-radius);
    background: rgba(148, 163, 184, 0.2);
    background: color-mix(in srgb, var(--note-hue) 20%, transparent);
    color: #e2e8f0;
    color: color-mix(in srgb, var(--note-hue) 55%, #ffffff);
    font-family: inherit;
    font-size: 1.2rem;
    font-weight: 600;
    line-height: 1;
    transition: background-color .15s ease, color .15s ease;
  }
  .note-chip:hover, .note-chip:focus-visible, .note-chip.on {
    background: rgba(148, 163, 184, 0.34);
    background: color-mix(in srgb, var(--note-hue) 34%, transparent);
    color: #f8fafc;
    color: color-mix(in srgb, var(--note-hue) 30%, #ffffff);
  }

  .marks {
    height: var(--field-height);
    gap: .2rem;
    padding: 0;
    background: transparent;
  }
  .mark {
    display: inline-flex;
    flex: 1 1 0;
    align-items: center;
    justify-content: center;
    min-width: 0;
    height: 2.8rem;
    padding: 0;
    border: 0;
    border-radius: var(--base-border-radius, .4rem);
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
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(18rem, 100%), 1fr));
    gap: .55rem;
    margin-top: .25rem;
  }
  .list-box {
    gap: .9rem;
    min-width: 0;
    height: 3.2rem;
    padding: 0 1rem;
    color: hsla(var(--white-color-hsl), 0.72);
    font-family: inherit;
    font-size: 1.25rem;
    font-weight: 500;
    line-height: 1.3;
    text-align: left;
  }
  .list-box:hover {
    color: hsl(var(--white-color-hsl));
  }
  .list-box.on {
    background-color: var(--dark-color-very-light);
    color: hsl(var(--white-color-hsl));
  }
  .tick {
    width: 1.6rem;
    height: 1.6rem;
    border: .15rem solid hsla(var(--white-color-hsl), 0.26);
    border-radius: .35rem;
    background: transparent;
    color: var(--dm-checkbox-checkmark-color, #fff);
    transition: background-color .12s ease, border-color .12s ease;
  }
  .list-box:hover .tick {
    border-color: hsla(var(--white-color-hsl), 0.48);
  }
  .list-box.on .tick {
    border-color: var(--tertiary-color);
    background: var(--tertiary-color);
  }

  .private {
    gap: 1rem;
    width: 100%;
    min-height: 3.4rem;
    padding: 0 .6rem;
    background: transparent;
    color: inherit;
    font-family: inherit;
    text-align: left;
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
  }
  .private-title {
    font-size: 1.3rem;
    font-weight: 600;
    line-height: 1.3;
    color: hsl(var(--white-color-hsl));
  }
  .switch {
    position: relative;
    width: 3rem;
    height: 1.7rem;
    border-radius: 1.7rem;
    background: var(--dark-color);
    box-shadow: inset 0 0 0 1px hsla(var(--white-color-hsl), 0.16);
    transition: background-color .16s ease, box-shadow .16s ease;
  }
  .switch::after {
    content: '';
    position: absolute;
    top: .25rem;
    left: .3rem;
    width: 1.2rem;
    height: 1.2rem;
    border-radius: 50%;
    background: hsla(var(--white-color-hsl), 0.45);
    transition: translate .16s ease, background-color .16s ease;
  }
  .private.on .switch {
    background: var(--tertiary-color);
    box-shadow: none;
  }
  .private.on .switch::after {
    translate: 1.2rem 0;
    background: var(--dm-switch-slider-bg-color-checked, #fff);
  }

  .editor-foot {
    gap: .8rem;
    padding: .85rem 1.3rem;
  }
  .ed-btn {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    gap: .55rem;
    height: 3.2rem;
    padding: 0 1.4rem;
    border: 0;
    border-radius: var(--base-border-radius, .4rem);
    font-size: 1.3rem;
    font-weight: 600;
    line-height: 1;
    transition: background-color .15s ease, color .15s ease;
  }
  .ed-btn.primary {
    min-width: 8.6rem;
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
    padding: 0 1.2rem 0 1rem;
    background: hsla(352, 68%, 42%, 0.16);
    color: var(--danger-text);
  }
  .ed-btn.danger:hover, .ed-btn.danger:focus-visible {
    background: var(--danger-fill);
    color: #fff;
  }

  @media (prefers-reduced-motion: reduce) {
    .editor-card {
      animation: none;
    }
  }

  /* Android Phone (:root.phone): exact same proportions and borderless flat cells as Details.svelte (.about). */
  :global(:root.phone) .editor-card {
    --field-height: 28px;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
  }
  :global(:root.phone) .editor-bar {
    padding: 8px 11px;
  }
  :global(:root.phone) .editor-bar-title {
    font-size: 12.5px;
  }
  :global(:root.phone) .editor-close {
    width: 24px;
    height: 24px;
    margin: -2px -3px -2px auto;
  }
  :global(:root.phone) .field {
    padding: 7px 11px 8px;
  }
  :global(:root.phone) .editor-section {
    padding: 8px 11px 9px;
  }
  :global(:root.phone) .label {
    height: 13px;
    margin: 0 0 4px;
    font-size: 9.5px;
  }
  :global(:root.phone) .label-note {
    font-size: 10.5px;
  }
  :global(:root.phone) .field-hint {
    font-size: 10.5px;
  }
  :global(:root.phone) .editor-card :global(.menu-main) {
    width: calc(100% + 8px);
    margin: 0 -4px;
    padding: 0 4px;
    font-size: 12.5px;
  }
  :global(:root.phone) .editor-card :global(.stepper) {
    min-height: 28px;
    padding: 0;
  }
  :global(:root.phone) .editor-card :global(.stepper .step) {
    width: 26px;
    height: 26px;
    min-height: 26px;
  }
  :global(:root.phone) .editor-card :global(.stepper .sizer::after),
  :global(:root.phone) .editor-card :global(.stepper .number) {
    font-size: 12.5px;
  }
  :global(:root.phone) .editor-card :global(.stepper .suffix) {
    font-size: 11.5px;
  }
  :global(:root.phone) .editor-card :global(.cal-main) {
    width: calc(100% + 8px);
    margin: 0 -4px;
    padding: 0 28px 0 4px;
    font-size: 12.5px;
    gap: 6px;
  }
  :global(:root.phone) .editor-card :global(.cal-main.empty) {
    padding-right: 54px;
  }
  :global(:root.phone) .editor-card :global(.cal-today) {
    height: 24px;
    padding: 0 8px;
    font-size: 11px;
  }
  :global(:root.phone) .editor-card :global(.cal-clear) {
    width: 24px;
    height: 24px;
  }
  :global(:root.phone) .control {
    font-size: 12.5px;
  }
  :global(:root.phone) .control.notes {
    min-height: 52px;
    padding: 7px 9px;
    resize: none;
  }
  :global(:root.phone) .editor-foot {
    gap: 6px;
    padding: 8px 11px;
  }
  :global(:root.phone) .ed-btn {
    height: 30px;
    min-height: 30px;
    padding: 0 12px;
    font-size: 12px;
  }
  :global(:root.phone) .ed-btn.primary {
    min-width: 72px;
  }

  /* Real touch devices: keep inline controls comfortable to tap while staying compact and aligned. */
  @media (pointer: coarse) {
    .editor-card { --field-height: 3.4rem; }
    .editor-card :global(.stepper) { min-height: 3.4rem; padding: 0; }
    .editor-card :global(.stepper .step) { width: 3.2rem; height: 3.2rem; min-height: 3.2rem; }
    .control.notes { resize: none; }
    .note-chip {
      height: 3rem;
      font-size: 1.25rem;
    }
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
  :global(:root.tv) .note-chip {
    font-size: 1.45rem;
  }
  @media (hover: none) and (pointer: none) {
    .label, .label-note, .field-hint {
      font-size: 1.35rem;
    }
    .label {
      height: auto;
    }
    .note-chip {
      font-size: 1.45rem;
    }
  }
  :global(:root.tv) .editor-close,
  :global(:root.tv) .ed-btn,
  :global(:root.tv) .note-chip {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), opacity 140ms ease, background-color 120ms ease, color 120ms ease;
  }
  :global(:root.tv) .editor-close:focus {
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
  :global(:root.tv) .note-chip:focus {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.05));
  }
  :global(:root.tv) .ed-btn.danger:focus {
    outline: none !important;
    background: #e53953 !important;
    color: #ffffff !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.05));
  }
  :global(:root.tv) .ed-btn.danger:focus :global(svg),
  :global(:root.tv) .ed-btn.danger:focus span {
    color: #ffffff !important;
  }
  :global(:root.tv) .ed-btn.primary:focus {
    outline: none !important;
    opacity: 1 !important;
    background: #ffffff !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-cta, 1.07));
  }
  :global(:root.tv) .list-box:focus,
  :global(:root.tv) .private:focus,
  :global(:root.tv) .mark:focus {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.tv) .list-box:focus *,
  :global(:root.tv) .private:focus *,
  :global(:root.tv) .mark:focus * {
    color: var(--tv-ink-focus, #0e1015) !important;
  }
</style>
