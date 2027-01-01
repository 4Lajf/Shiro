import { COMMON, ELECTRON, ANDROID } from '@/modules/bridge.js'
import { SUPPORTS } from '@/modules/support.js'
import { rememberContentFocus, focusPageEntry } from '@/modules/lib/dpadNavigate.js'
import { settings } from '@/modules/settings.js'
import { writable } from 'simple-store-svelte'
import Debug from 'debug'
const debug = Debug('ui:history')

/** @type {import('simple-store-svelte').Writable<Array<object>>} */
export const files = writable([])
/** @type {import('simple-store-svelte').Writable<boolean>} */
export const drawerOpen = writable(false)
/** @type {import('simple-store-svelte').Writable<boolean>} */
export const quickSettingsOpen = writable(false)
/** The close of a page's own side panel (Library's show panel on a phone or a TV), set by the page while the panel is open: Android's
 * Back closes it before it leaves the page, as it closes the More menu (look of 3 Dec).
 * @type {import('simple-store-svelte').Writable<null | (() => void)>} */
export const sidePanelClose = writable(null)

/** Overlay close handlers checked on Android Back before leaving the current screen (e.g., Quick Actions, TV Remote).
 * Each handler returns true if it closed an open overlay and consumed the Back press. */
const backOverlayHandlers = new Set()
/** @param {() => boolean} handler */
export function registerBackOverlay (handler) {
  if (typeof handler !== 'function') return () => {}
  backOverlayHandlers.add(handler)
  return () => backOverlayHandlers.delete(handler)
}

function runBackOverlayHandlers () {
  for (const closeOverlay of [...backOverlayHandlers].reverse()) {
    try {
      if (closeOverlay()) return true
    } catch {}
  }
  return false
}

/** Callbacks returning true when the player route should remain reachable even without an open video (e.g. Syncplay / Watch Together). */
const playerKeepAlives = new Set()
/** @param {() => boolean} predicate */
export function registerPlayerKeepAlive (predicate) {
  playerKeepAlives.add(predicate)
}
function hasActivePlayerSession () {
  if (files?.value?.length > 0) return true
  for (const fn of playerKeepAlives) {
    try { if (fn()) return true } catch {}
  }
  return false
}

/** The settings tab to open next (its name, e.g. 'Seasonal'); the settings page selects it and clears this. */
export const requestedSettingsTab = writable('')
/** True while Home is scrolled near the top so the desktop left sidebar goes transparent over the full-bleed hero. */
export const homeHeroOverlay = writable(false)

/**
 * @typedef {Object} PageStore
 * @property {function(function): function} subscribe Subscribe to page changes
 * @property {function(string): void} set Set page value
 * @property {function(string): void} navigateTo Navigate to a page (clears modals and logs history)
 * @property {string} value Current page value
 * @property {string} HOME
 * @property {string} SEARCH
 * @property {string} SCHEDULE
 * @property {string} SETTINGS
 * @property {string} PLAYER
 * @property {string} TORRENT_MANAGER
 * @property {string} WATCH_TOGETHER
 */

/**
 * @typedef {Object} ModalStore
 * @property {function(function): function} subscribe Subscribe to modal changes
 * @property {function(Object): void} set Set modal state
 * @property {function(string, any): void} open Open a modal (closes conflicting modals)
 * @property {function(string): void} close Close a specific modal
 * @property {function(string, any): void} toggle Toggle a modal open/closed
 * @property {function(): void} clear Clear all modals
 * @property {function(string): boolean} exists Check if modal exists
 * @property {string|null} focused Get the highest priority open modal
 * @property {number} length Number of open modals
 * @property {Object} value Current modal state object
 * @property {string} MINIMIZE_PROMPT
 * @property {string} UPDATE_PROMPT
 * @property {string} FILE_EDITOR
 * @property {string} FILE_MANAGER
 * @property {string} NOTIFICATIONS
 * @property {string} PROFILE
 * @property {string} TORRENT_MENU
 * @property {string} TRAILER
 * @property {string} DELETE_FILES
 * @property {string} CONFIRM_DIALOG
 * @property {string} EPISODE_PICKER
 * @property {string} ANIME_DETAILS
 */

/** @type {import('simple-store-svelte').Writable<boolean>} */
export const playPage = writable(settings.value.disableMiniplayer || false)
playPage.subscribe((value) => {
  const currentSettings = settings.value
  currentSettings.disableMiniplayer = value
  settings.value = currentSettings
})

/** @type {PageStore} */
export const page = (() => {
  const store = writable('home')
  const { subscribe, set } = store
  const PAGES = {
    HOME: 'home',
    SEARCH: 'search',
    SCHEDULE: 'schedule',
    SETTINGS: 'settings',
    PLAYER: 'player',
    TORRENT_MANAGER: 'torrent_manager',
    WATCH_TOGETHER: 'watch_together',
    UI_SHOWCASE: 'ui_showcase'
  }
  return {
    set,
    subscribe,
    ...Object.fromEntries(Object.entries(PAGES).map(([key, value]) => [key, value])),
    /**
     * Navigate to a page (clears modals and logs history)
     * @param {string} pageValue Page value to navigate to
     */
    navigateTo: (pageValue) => {
      if (historyManager.initialized) historyManager.navigatePage(pageValue)
      else set(pageValue)
    },
    /**
     * Whether an open video has a place on the screen: its page, or the small player beside another page.
     * @param {string | null} at the page @param {boolean} isMiniOff `playPage` @param {Record<string, any>} modals the open ones
     */
    showsPlayer: (at, isMiniOff, modals) => !(isMiniOff && modals[modal.ANIME_DETAILS]) && (at === PAGES.PLAYER || (!SUPPORTS.isTV && !isMiniOff &&
      ![modal.TORRENT_MENU, modal.NOTIFICATIONS, modal.PROFILE, modal.MINIMIZE_PROMPT, modal.TRAILER].some((one) => modals[one]))),
    /**
     * Get the current page value
     * @returns {string} Current page value
     */
    get value() {
      return store.value
    }
  }
})()

/** @type {ModalStore} */
export const modal = (() => {
  const store = writable({})
  const { subscribe, update, set } = store
  const MODALS = {
    MINIMIZE_PROMPT: {
      id: 'minimize_prompt',
      priority: 1,
      get siblings() {
        return [MODALS.UPDATE_PROMPT, MODALS.FILE_EDITOR, MODALS.FILE_MANAGER, MODALS.NOTIFICATIONS, MODALS.PROFILE, MODALS.TORRENT_MENU, MODALS.TRAILER, MODALS.ANIME_DETAILS]
      }
    },
    UPDATE_PROMPT: {
      id: 'update_prompt',
      priority: 2,
      get siblings() {
        return [MODALS.MINIMIZE_PROMPT, MODALS.FILE_EDITOR, MODALS.FILE_MANAGER, MODALS.NOTIFICATIONS, MODALS.PROFILE, MODALS.TORRENT_MENU, MODALS.TRAILER, MODALS.ANIME_DETAILS]
      }
    },
    FILE_EDITOR: {
      id: 'file_editor',
      priority: 3,
      get siblings() {
        return [MODALS.FILE_MANAGER]
      }
    },
    FILE_MANAGER: {
      id: 'file_manager',
      priority: 4,
      get siblings() {
        return [MODALS.FILE_EDITOR]
      }
    },
    NOTIFICATIONS: {
      id: 'notifications',
      priority: 5,
      get siblings() {
        return [MODALS.ANIME_DETAILS, MODALS.TORRENT_MENU]
      }
    },
    PROFILE: {
      id: 'profiles',
      priority: 6,
      get siblings() {
        return [MODALS.ANIME_DETAILS, MODALS.TORRENT_MENU]
      }
    },
    TORRENT_MENU: {
      id: 'torrent_menu',
      priority: 7,
      get siblings() {
        return [MODALS.NOTIFICATIONS, MODALS.PROFILE, MODALS.ANIME_DETAILS]
      }
    },
    TRAILER: {
      id: 'trailer',
      priority: 8,
      get siblings() {
        return [MODALS.ANIME_DETAILS]
      }
    },
    /**
     * "Which episode is this file, really?"
     *
     * Opened from a download's per-episode row when the name was parsed wrong or the pack
     * fell back to fetching everything. No siblings: it is a small correction on top of
     * whatever is already open, and closing the list behind it would lose the user's place.
     */
    /**
     * The Library's "Delete files?" question (LibraryPage.svelte). In the store so Android's Back cancels it, as it closes every
     * other dialog (TV-remote audit 2026-11-10: Back left the Library instead). Its data stays in the page; the store holds only that
     * it is open.
     */
    DELETE_FILES: {
      id: 'delete_files',
      priority: 8,
      get siblings () {
        return []
      }
    },
    /** App-wide confirmation dialog (`common/components/ConfirmDialog.svelte`). Keeps underlying modals open while confirming. */
    CONFIRM_DIALOG: {
      id: 'confirm_dialog',
      priority: 1,
      get siblings () {
        return [MODALS.MINIMIZE_PROMPT, MODALS.UPDATE_PROMPT, MODALS.FILE_EDITOR, MODALS.FILE_MANAGER, MODALS.NOTIFICATIONS, MODALS.PROFILE, MODALS.TORRENT_MENU, MODALS.TRAILER, MODALS.DELETE_FILES, MODALS.EPISODE_PICKER, MODALS.ANIME_DETAILS]
      }
    },
    EPISODE_PICKER: {
      id: 'episode_picker',
      priority: 8,
      get siblings() {
        return []
      }
    },
    ANIME_DETAILS: {
      id: 'anime_details',
      priority: 9,
      get siblings() {
        return []
      }
    }
  }
  return {
    set,
    subscribe,
    ...Object.fromEntries(Object.entries(MODALS).map(([key, value]) => [key, value.id])),
    /**
     * Opens a modal and closes conflicting modals based on siblings list
     * @param {string} type Modal ID to open
     * @param {any} data Data to pass to the modal
     */
    open: (type, data) => {
      update(modals => {
        const siblings = Object.values(MODALS).find(modal => modal.id === type)?.siblings.map(modal => modal.id) || []
        return { ...Object.fromEntries(Object.entries(modals).filter(([key]) => siblings.includes(key))), [type]: { type, data, openedAt: Date.now() } }
      })
    },
    /**
     * Closes a specific modal
     * @param {string} type Modal ID to close
     */
    close: (type) => {
      update(modals => {
        const { [type]: _, ...rest } = modals
        return rest
      })
    },
    /**
     * Toggles a modal open or closed
     * @param {string} type Modal ID to toggle
     * @param {any} data Data to pass if opening
     */
    toggle: (type, data) => {
      update(modals => {
        if (type in modals) {
          const { [type]: _, ...rest } = modals
          return rest
        }
        const siblings = Object.values(MODALS).find(modal => modal.id === type)?.siblings.map(modal => modal.id) || []
        return { ...Object.fromEntries(Object.entries(modals).filter(([key]) => siblings.includes(key))), [type]: { type, data, openedAt: Date.now() } }
      })
    },
    /**
     * Get the highest priority modal currently open
     * @returns {string|null} Modal ID with the highest priority (lowest number), or null if none open
     */
    get focused() {
      const keys = Object.keys(store.value)
      if (keys.length === 0) return null
      return keys.reduce((highest, current) => (Object.values(MODALS).find(modal => modal.id === current)?.priority || 100) < (Object.values(MODALS).find(modal => modal.id === highest)?.priority || 100) ? current : highest)
    },
    /**
     * Get the number of currently open modals
     * @returns {number} Number of open modals
     */
    get length() {
      return Object.keys(store.value).length
    },
    /**
     * Get the current modal state object
     * @returns {Object} Current modal state
     */
    get value() {
      return store.value
    },
    /**
     * Check if a modal is currently open
     * @param {string} type Modal ID to check
     * @returns {boolean}
     */
    exists: (type) => type in store.value,
    /** Closes all modals */
    clear: () => update(() => ({}))
  }
})()

const validPages = Object.values(page).filter(value => typeof value === 'string')
COMMON.onRequestPage((pageName) => {
  if (validPages.includes(pageName)) {
    ELECTRON.showAndFocus()
    page.navigateTo(pageName)
  } else debug(`onRequestPage: unknown page "${pageName}"`)
})

const validModals = Object.values(modal).filter(value => typeof value === 'string')
COMMON.onRequestModal(async (modalName, opts) => {
  if (validModals.includes(modalName)) {
    if (modalName === modal.ANIME_DETAILS && Object.keys(opts)?.length) {
      ELECTRON.showAndFocus()
      const { showToOpen } = await import('@/modules/anime/openShow.js')
      const foundMedia = await showToOpen(opts.id, opts.isMal)
      if (foundMedia) modal.open(modal.ANIME_DETAILS, foundMedia)
    } else {
      ELECTRON.showAndFocus()
      modal.open(modalName)
    }
  } else debug(`onRequestModal: unknown modal "${modalName}" ${JSON.stringify(opts)}`)
})

/**
 * Manages navigation history for back/forward movement.
 * * TODO: Change the settings tabs have page routes to support history navigation.
 */
class HistoryManager {
  /** @type {Array<{ type: string, value: any, timestamp: number, parentPage?: string, isTemp?: boolean}>} */
  history = []
  /** @type {number} */
  currentIndex = -1
  /** @type {boolean} */
  ignoreNext = false
  /** @type {boolean} */
  initialized = false
  /** @type {Array<() => void>} */
  unsubscribers = []
  /** @type {boolean} */
  isNavigating = false
  /** @type {boolean} */
  navigationLocked = false
  /** @type {Writable<boolean>} */
  canGoBack = writable(false)
  /** @type {Writable<boolean>} */
  canGoForward = writable(false)

  /** @type {ReturnType<typeof setTimeout> | null} */
  minimizeAppTimer = null

  constructor() {
    ANDROID.onBackButton(() => {
      this.handleAndroidBack({ allowMinimize: true })
    })
    window.addEventListener('mouseup', (event) => {
      if (event.button === 3) {
        debug('Mouse back button pressed')
        event.preventDefault()
        this.goBack()
      } else if (event.button === 4) {
        debug('Mouse forward button pressed')
        event.preventDefault()
        this.goForward()
      }
    })
    window.addEventListener('keydown', (event) => {
      if (event.key === 'BrowserBack' || (event.altKey && !event.ctrlKey && !event.shiftKey && !event.metaKey && event.key === 'ArrowLeft')) {
        event.preventDefault()
        debug('Back navigation key pressed', event.key)
        this.goBack()
      } else if (event.key === 'BrowserForward' || (event.altKey && !event.ctrlKey && !event.shiftKey && !event.metaKey && event.key === 'ArrowRight')) {
        event.preventDefault()
        debug('Forward navigation key pressed', event.key)
        this.goForward()
      }
    })
  }

  /** Return a shallow copy of modal state excluding fixed system prompts. */
  filteredModals(value = modal.value) {
    const out = { ...(value || {}) }
    delete out[modal.MINIMIZE_PROMPT]
    delete out[modal.UPDATE_PROMPT]
    return out
  }

  /**
   * Shared Android / TV remote Back handler (hardware Back button and Phone-as-Remote Back).
   * @param {{ allowMinimize?: boolean }} [opts]
   */
  handleAndroidBack({ allowMinimize = true } = {}) {
    debug('Android back button pressed', JSON.stringify({ canGoBack: canGoBack.value, minimizeApp: !!this.minimizeAppTimer, currentIndex: this.currentIndex, historyLength: this.history.length }))
    if (modal.exists(modal.UPDATE_PROMPT) || modal.exists(modal.MINIMIZE_PROMPT)) {
      debug('Android back ignored, fixed modal prompts are open')
      return true
    }
    if (runBackOverlayHandlers()) return true
    if (quickSettingsOpen.value) {
      quickSettingsOpen.set(false)
      return true
    }
    if (drawerOpen.value) {
      drawerOpen.set(false)
      return true
    } else if (sidePanelClose.value && !modal.length) {
      // Back closes Library's side panel before leaving the page; a window open over it (Delete files?) is closed first, by goBack.
      sidePanelClose.value()
      return true
    }
    if (document.fullscreenElement && !modal.length) {
      debug('Back was pressed while in fullscreen, skipping navigation and exiting fullscreen...')
      document.exitFullscreen?.()?.catch?.(() => {})
      return true
    }
    const openModals = this.filteredModals(modal.value)
    const hasOpenModal = Object.keys(openModals).length > 0
    if (hasOpenModal && !canGoBack.value) {
      if (modal.focused) modal.close(modal.focused)
      else modal.clear()
      return true
    }
    // Native Android TV Back ergonomics: when deep inside non-player page content (no modal, no history to pop),
    // pressing Back remembers focus and returns cleanly to the left navigation rail instead of immediately threatening to exit.
    const isTv = typeof document !== 'undefined' && !!document.documentElement?.classList?.contains('tv')
    if (isTv && !hasOpenModal && !canGoBack.value && page.value !== page.PLAYER) {
      const active = document.activeElement
      if (active && active.closest?.('.router-slot')) {
        rememberContentFocus(active)
        const activeNav = /** @type {HTMLElement | null} */ (
          document.querySelector('.sidebar [data-dpad-active]') ??
          document.querySelector('.sidebar .nav-link')
        )
        if (activeNav) {
          activeNav.focus({ preventScroll: true })
          return true
        }
      }
    }

    // Native Android Phone Back ergonomics: on a non-Home root tab with no modals/overlays open,
    // pressing Back returns cleanly to Home instead of replaying every historical tab hop.
    if (SUPPORTS.isPhone && !hasOpenModal && page.value !== page.HOME && page.value !== page.PLAYER) {
      page.navigateTo(page.HOME)
      return true
    }

    // On a phone Home is the last page: Back there leaves the app. The pages visited before it stay in the history, and going
    // through them again led from Home to the last one and back, without end.
    const atPhoneHome = SUPPORTS.isPhone && !hasOpenModal && page.value === page.HOME
    if (canGoBack.value && !atPhoneHome) {
      this.goBack()
      return true
    }
    else if (!allowMinimize) return false
    else if (this.minimizeAppTimer) {
      debug('Second back press detected, minimizing app')
      clearTimeout(this.minimizeAppTimer)
      this.minimizeAppTimer = null
      ANDROID.minimize()
      return true
    } else {
      debug('First back press, setting minimize timeout')
      ANDROID.toast('Press back again to exit')
      this.minimizeAppTimer = setTimeout(() => {
        debug('Resetting minimize timeout it has been 2000ms')
        this.minimizeAppTimer = null
      }, 2_000)
      this.minimizeAppTimer?.unref?.()
      return true
    }
  }

  /**
   * Initializes the HistoryManager, subscribing to stores and adding the initial page entry.
   */
  initialize() {
    if (this.initialized) return
    this.initialized = true
    debug('Initializing HistoryManager')
    const storeMap = { page, modal }
    for (const [type, store] of Object.entries(storeMap)) {
      this.unsubscribers.push(
        store.subscribe(value => {
          debug('Store change detected', type, JSON.stringify(value))
          this.handleChange(type, value)
        })
      )
    }
    this.addHistoryEntry('page', 'home')
    this.syncState()
  }

  /**
   * Navigate to a page (clears modals and sets page)
   * @param {string} pageValue The page to navigate to
   */
  navigatePage(pageValue) {
    debug('navigatePage called', pageValue)
    const tempIndex = this.history.findIndex(state => state.isTemp)
    if (tempIndex !== -1) {
      this.history.splice(tempIndex, 1)
      debug('Removed temp entry before navigation', JSON.stringify(tempIndex))
    }
    const filteredModals = { ...modal.value }
    delete filteredModals[modal.MINIMIZE_PROMPT]
    delete filteredModals[modal.UPDATE_PROMPT]
    if (Object.keys(filteredModals).length > 0) {
      debug('Page navigation with open modals, logging modal state first', JSON.stringify(filteredModals))
      this.addHistoryEntry('modal', filteredModals)
    }
    if (modal.length) this.setIgnoreNext(() => modal.clear())
    if (page.value === pageValue) this.addHistoryEntry('page', pageValue)
    page.set(pageValue)
  }

  /**
   * Moves back one step in history if possible.
   * @param {boolean} [skipLock=false] Ignores navigation lock and skips locking navigation
   */
  goBack(skipLock = false) {
    debug('goBack called', JSON.stringify({ currentIndex: this.currentIndex }))
    if (modal.exists(modal.UPDATE_PROMPT) || modal.exists(modal.MINIMIZE_PROMPT)) {
      debug('goBack ignored, fixed modal prompts are open')
      return true
    }
    if (!skipLock) {
      if (runBackOverlayHandlers()) return true
      if (quickSettingsOpen.value) {
        quickSettingsOpen.set(false)
        debug('Called goBack but quick settings is open, closing...')
        return true
      }
      if (drawerOpen.value) {
        drawerOpen.set(false)
        debug('Called goBack but navigation drawer is open, closing...')
        return true
      }
      if (sidePanelClose.value && !modal.length) {
        sidePanelClose.value()
        debug('Called goBack but side panel is open, closing...')
        return true
      }
      if (document.fullscreenElement && !modal.length) {
        document.exitFullscreen?.()?.catch?.(() => {})
        debug('Called goBack while fullscreen, exiting fullscreen')
        return true
      }
      if (this.navigationLocked) {
        debug('goBack ignored, navigation cooldown active')
        return true
      }
      this.lockNavigation()
    }
    const current = this.history[this.currentIndex]
    const liveModals = this.filteredModals(modal.value)
    const hasOpenModal = Object.keys(liveModals).length > 0
    let skipNavigation = false
    if (current && current.type === 'modal') {
      const currentModals = this.filteredModals(current.value)
      const differs = JSON.stringify(liveModals) !== JSON.stringify(currentModals)
      if (differs && hasOpenModal && this.currentIndex === this.history.length - 1 && !current.isTemp) {
        const tempState = { type: 'modal', value: liveModals, timestamp: Date.now(), isTemp: true }
        this.history.splice(this.currentIndex + 1, 0, tempState)
        debug('Temp entry added for forward navigation', JSON.stringify(tempState))
        this.setIgnoreNext(() => modal.set(current.value))
        skipNavigation = true
        debug('Modal restored without moving history', current.value)
        this.syncState()
        return true
      }
    }
    if (this.currentIndex > 0 && !skipNavigation) {
      let targetIndex = this.currentIndex - 1
      while (targetIndex > 0 && this.history[targetIndex]?.type === 'modal' && Object.keys(this.filteredModals(this.history[targetIndex].value)).length === 0) {
        targetIndex--
      }
      if (!hasOpenModal && page.value !== page.PLAYER && this.history[targetIndex]?.type === 'modal') {
        while (targetIndex > 0 && this.history[targetIndex]?.type === 'modal') {
          targetIndex--
        }
      }
      this.navigateTo(targetIndex, true)
      this.syncState()
      debug('goBack finished', JSON.stringify({ currentIndex: this.currentIndex, historyLength: this.history.length }))
      return true
    }
    return false
  }

  /**
   * Moves forward one step in history if possible.
   * @param {boolean} [skipLock=false] Ignores navigation lock and skips locking navigation
   */
  goForward(skipLock = false) {
    debug('goForward called', JSON.stringify({ currentIndex: this.currentIndex }))
    if (modal.exists(modal.UPDATE_PROMPT) || modal.exists(modal.MINIMIZE_PROMPT)) {
      debug('goForward ignored, fixed modal prompts are open')
      return
    }
    if (!skipLock) {
      if (this.navigationLocked) {
        debug('goForward ignored, navigation cooldown active')
        return
      }
      this.lockNavigation()
    }
    if (this.currentIndex < this.history.length - 1) {
      drawerOpen.set(false)
      quickSettingsOpen.set(false)
      let next = this.history[this.currentIndex + 1]
      if (next?.isTemp) {
        debug('Navigating to temp forward entry', JSON.stringify(next))
        if (next.type === 'modal') {
          if (JSON.stringify(modal.value) !== JSON.stringify(next.value)) this.navigateTo(this.currentIndex + 1)
          else this.currentIndex++
        }
        return
      }
      if (next) {
        debug('Navigating forward to next history entry', JSON.stringify(next))
        this.navigateTo(this.currentIndex + 1)
      }
    }
  }

  /**
   * Navigates to a specific history index and restores state.
   * @param {number} index Index to navigate to
   * @param {boolean} [back=false] If navigating backward
   */
  navigateTo(index, back = false) {
    debug('navigateTo called', JSON.stringify({ index, back }))
    if (index < 0 || index >= this.history.length) return
    const prevIndex = this.currentIndex
    this.isNavigating = true
    this.currentIndex = index
    const state = this.history[index]
    // Closing a window over the full-screen player leaves the player as it is: one step at a time.
    if (document.fullscreenElement && (state.type === 'page' ? state.value : state.parentPage) !== page.value) document.exitFullscreen?.()?.catch?.(() => {})
    this.ignoreNext = true
    try {
      switch (state.type) {
        case 'page':
          this.restorePage(state.value, back, prevIndex)
          break
        case 'modal':
          this.restoreModal(state.value)
          break
      }
    } finally {
      this.ignoreNext = false
      this.isNavigating = false
    }
    this.syncState()
    debug('Navigated to index', index, 'state', JSON.stringify(state))
  }

  /**
   * Adds a new history entry for the given type and value.
   * @param {string} type The type of history entry (e.g., 'page', 'modal')
   * @param {any} value The value to store for this entry
   */
  addHistoryEntry(type, value) {
    if (this.ignoreNext || this.isNavigating) {
      debug(`Skipping addHistoryEntry due to ${this.ignoreNext ? 'ignoreNext' : 'isNavigating'}`, type, JSON.stringify(value))
      this.ignoreNext = false
      return
    }
    const previousEntry = this.history[this.currentIndex]
    if (previousEntry && previousEntry.type === type && JSON.stringify(previousEntry.value) === JSON.stringify(value)) {
      debug('Duplicate consecutive entry ignored', type, JSON.stringify(value))
      return
    }
    const state = { type, value, timestamp: Date.now() }
    if (type === 'modal') state.parentPage = page.value
    this.history = this.history.slice(0, this.currentIndex + 1)
    this.history.push(state)
    this.currentIndex = this.history.length - 1
    debug('History added', JSON.stringify(state), 'currentIndex', this.currentIndex, 'historyLength', this.history.length)
    this.syncState()
  }

  /**
   * Handles store changes and determines whether to add them to history.
   * @param {string} type Store type
   * @param {any} value New store value
   */
  handleChange(type, value) {
    if (type === 'page') {
      debug('Page change detected, adding history entry', JSON.stringify(value))
      this.addHistoryEntry(type, value)
    } else if (type === 'modal') {
      const filteredValue = this.filteredModals(value)
      if (this.ignoreNext || this.isNavigating) {
        debug(`Skipping modal history change due to ${this.ignoreNext ? 'ignoreNext' : 'isNavigating'}`, JSON.stringify(filteredValue))
        this.ignoreNext = false
        return
      }
      const previousEntry = this.history[this.currentIndex]
      const previousValue = previousEntry?.type === 'modal' ? this.filteredModals(previousEntry.value) : {}
      const filteredJson = JSON.stringify(filteredValue)
      if (previousEntry?.type === 'modal' && filteredJson === JSON.stringify(previousValue)) {
        debug('Modal state unchanged after filtering (minimize/update prompt), skipping')
        return
      }
      // Closing all modals (via Close button, Escape, backdrop, or picking an item) rewinds past
      // trailing modal entries instead of pushing an empty `{}` entry that makes Back re-open the modal.
      if (Object.keys(filteredValue).length === 0) {
        let targetIndex = this.currentIndex
        while (targetIndex > 0 && this.history[targetIndex]?.type === 'modal') {
          targetIndex--
        }
        if (targetIndex !== this.currentIndex) {
          this.history = this.history.slice(0, targetIndex + 1)
          this.currentIndex = targetIndex
          this.syncState()
          debug('Closed modals rewound history to index', this.currentIndex)
        }
        return
      }
      // Closing a child modal back to an already-recorded parent modal state rewinds instead of
      // pushing a duplicate entry, so Back closes the parent instead of re-opening the closed child.
      for (let i = this.currentIndex - 1; i >= 0; i--) {
        const entry = this.history[i]
        if (entry?.type !== 'modal') break
        if (JSON.stringify(this.filteredModals(entry.value)) === filteredJson) {
          this.history = this.history.slice(0, i + 1)
          this.currentIndex = i
          this.syncState()
          debug('Closed stacked modal rewound history to index', this.currentIndex)
          return
        }
      }
      debug('Modal state changed, adding history entry', filteredJson)
      this.addHistoryEntry('modal', filteredValue)
    }
  }

  /**
   * Restores parent page for modals.
   * @param {{parentPage?: string}} state Object containing optional parentPage to restore
   */
  restoreParents(state) {
    if (state.parentPage && page.value !== state.parentPage && !(state.parentPage === 'player' && !hasActivePlayerSession())) {
      this.setIgnoreNext(() => page.set(state.parentPage))
      debug('Restoring parent page', state.parentPage)
    }
  }

  /**
   * Resets modals.
   */
  resetModals() {
    if (!modal.length) return
    this.setIgnoreNext(() => modal.clear())
    debug('Modals reset')
  }

  /**
   * Restores a page state.
   * @param {string} value The page name to restore
   * @param {boolean} [back=false] Whether this restore is triggered by backward navigation
   */
  restorePage(value, back = false, prevIndex = -1) {
    debug('restorePage called', value, back)
    if (value === 'player' && !hasActivePlayerSession()) {
      const atIdx = this.currentIndex
      if (back) {
        this.goBack(true)
      } else {
        this.goForward(true)
      }
      if (this.currentIndex === atIdx && prevIndex >= 0 && prevIndex < this.history.length) {
        this.currentIndex = prevIndex
      }
    } else {
      this.resetModals()
      this.setIgnoreNext(() => page.set(value))
      if (SUPPORTS.isTV && value !== 'player') {
        requestAnimationFrame(() => {
          setTimeout(() => {
            if (!modal.length && (!document.activeElement || document.activeElement === document.body)) {
              focusPageEntry()
            }
          }, 80)
        })
      }
    }
  }

  /**
   * Restores the entire modal state
   * @param {any} value The complete modal state object
   */
  restoreModal(value) {
    debug('restoreModal called', JSON.stringify(value))
    const state = this.history[this.currentIndex]
    this.restoreParents(state)
    this.setIgnoreNext(() => modal.set(value))
  }

  /**
   * Updates the writable states for canGoBack and canGoForward.
   */
  syncState() {
    this.canGoBack.set(this.currentIndex > 0)
    this.canGoForward.set(this.currentIndex < this.history.length - 1)
    debug('Navigation state updated', JSON.stringify({ canGoBack: this.currentIndex > 0, canGoForward: this.currentIndex < this.history.length - 1 }))
  }

  /**
   * Temporarily locks navigation actions (back/forward) to prevent rapid repeated input.
   * This helps avoid inconsistent state updates caused by users spamming navigation.
   */
  lockNavigation() {
    this.navigationLocked = true
    setTimeout(() => this.navigationLocked = false, 150).unref?.()
  }

  /**
   * Executes a callback while ignoring the next history addition.
   * @param {() => void} cb The callback function to execute
   */
  setIgnoreNext(cb) {
    this.ignoreNext = true
    cb()
  }

  /**
   * Returns debug information about current history and navigation state.
   * @returns {{currentIndex: number, historyLength: number, canGoBack: boolean, canGoForward: boolean, history: Array}}
   */
  getDebugInfo() {
    return {
      currentIndex: this.currentIndex,
      historyLength: this.history.length,
      canGoBack: this.currentIndex > 0,
      canGoForward: this.currentIndex < this.history.length - 1,
      history: this.history
    }
  }

  /**
   * Destroys the history manager, unsubscribing from all stores.
   */
  destroy() {
    this.unsubscribers.forEach(unsubscribe => unsubscribe())
    this.unsubscribers = []
    this.initialized = false
    debug('HistoryManager destroyed')
  }
}

/** @type {HistoryManager} */
const historyManager = new HistoryManager()
/** @type {import('simple-store-svelte').Writable<boolean>} */
export const canGoBack = historyManager.canGoBack
/** @type {import('simple-store-svelte').Writable<boolean>} */
export const canGoForward = historyManager.canGoForward
/** @type {() => void} Initializes history management and sets up store subscriptions. */
export const enableHistory = () => historyManager.initialize()
/** @type {() => void} Cleans up history manager and unsubscribes from all stores. */
export const destroyHistory = () => historyManager.destroy()
/** @type {() => void} Navigates back one step in history. */
export const goBack = () => historyManager.goBack()
/** @type {() => void} Runs the full Android/TV Back behavior (overlays, fullscreen, sidebar focus, history). */
export const triggerBackButton = () => historyManager.handleAndroidBack({ allowMinimize: false })
/** @type {() => void} Navigates forward one step in history. */
export const goForward = () => historyManager.goForward()