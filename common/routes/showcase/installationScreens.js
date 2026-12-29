/**
 * The UI Kit's installation & first-run screens (R339: "the same code should be driving it").
 *
 * Every entry pairs a real app component (`FirstLaunchSetupModal`, `DownloadFolderDialog`, `ProfilesModal` +
 * `LocalListSignInWarning`, `ExtensionQuestions`, or `UpdateModal`) with made-up fixture inputs for its `kit` seam so every
 * installation, first-launch, folder, sign-in, extension-approval, and update-install state can be inspected full-stage or
 * fullscreen without touching real settings, accounts, or files.
 */
import { updateWindowKit } from './updateWindow.js'

const TEMP_FOLDER = 'C:\\Users\\Viewer\\AppData\\Local\\Temp\\shiru-downloads'
const CHOSEN_FOLDER = 'D:\\Anime\\Downloads'

const CLOSING = 'An extension can fetch anything from the network while it runs. Use it only if you trust where it comes from.'

/** Made-up extension install/update/changed-code prompts matching extensionPins.js wording. */
const EXTENSION_APPROVAL_QUESTIONS = [
  {
    id: 1,
    kind: 'loads',
    title: 'Sample Release Source loads more code',
    description: `Shiro read this extension's code. It loads more code from cdn.example.invalid and esm.example.invalid every time it runs. ${CLOSING}`,
    yes: 'Use it',
    no: "Don't use it"
  },
  {
    id: 2,
    kind: 'update',
    title: 'Update Sample Release Source?',
    description: '1.2.0 → 1.3.0',
    yes: 'Update',
    no: 'Not now'
  },
  {
    id: 3,
    kind: 'changed',
    title: 'Sample Mirror Extension changed',
    description: `Its code is no longer what you added, and no update was announced. Shiro does not run the new code unless you say so. ${CLOSING}`,
    yes: 'Use the new code',
    no: 'Keep it out'
  }
]

/**
 * @typedef {'first-launch' | 'download-folder' | 'sign-in' | 'extension-approval' | 'update'} InstallationComponentKind
 * @typedef {{
 *   id: string,
 *   label: string,
 *   group: string,
 *   title: string,
 *   when: string,
 *   component: InstallationComponentKind,
 *   kit: () => Record<string, any>
 * }} InstallationScreen
 */

/** @type {InstallationScreen[]} */
export const INSTALLATION_SCREENS = [
  {
    id: 'first-launch-fresh',
    label: 'First launch: fresh',
    group: 'First launch',
    title: 'First-launch setup: fresh desktop install',
    when: 'Shown once on a new desktop install before any folder or automatic-download choice is saved.',
    component: 'first-launch',
    kit: () => ({
      chosenFolder: '',
      chosenAutoGrab: false,
      temporaryFolder: TEMP_FOLDER,
      showFolderRow: true,
      showAutoGrabRow: true,
      pickingFolder: false
    })
  },
  {
    id: 'first-launch-configured',
    label: 'First launch: configured',
    group: 'First launch',
    title: 'First-launch setup: folder chosen & auto-download on',
    when: 'After picking a download folder and turning Automatic downloads on, ready to Save & continue.',
    component: 'first-launch',
    kit: () => ({
      chosenFolder: CHOSEN_FOLDER,
      chosenAutoGrab: true,
      chosenOpenAtLogin: true,
      chosenStartMinimized: true,
      temporaryFolder: TEMP_FOLDER,
      showFolderRow: true,
      showAutoGrabRow: true,
      pickingFolder: false,
      initialStep: 'extras'
    })
  },
  {
    id: 'first-launch-picking',
    label: 'First launch: picking',
    group: 'First launch',
    title: 'First-launch setup: folder picker open',
    when: 'While the system folder picker is open; folder and footer buttons stay disabled until it returns.',
    component: 'first-launch',
    kit: () => ({
      chosenFolder: '',
      chosenAutoGrab: false,
      temporaryFolder: TEMP_FOLDER,
      showFolderRow: true,
      showAutoGrabRow: true,
      pickingFolder: true,
      initialStep: 'downloads'
    })
  },
  {
    id: 'first-launch-folder-only',
    label: 'First launch: folder only',
    group: 'First launch',
    title: 'First-launch setup: download folder only',
    when: 'Desktop configuration when automatic-download records are unavailable; only the folder row is shown.',
    component: 'first-launch',
    kit: () => ({
      chosenFolder: '',
      chosenAutoGrab: false,
      temporaryFolder: TEMP_FOLDER,
      showFolderRow: true,
      showAutoGrabRow: false,
      pickingFolder: false,
      initialStep: 'downloads'
    })
  },
  {
    id: 'first-launch-android',
    label: 'First launch: Android',
    group: 'First launch',
    title: 'First-launch setup: Android build',
    when: 'Shown on Android installs, where file access is handled separately and only Automatic downloads is asked.',
    component: 'first-launch',
    kit: () => ({
      chosenFolder: '',
      chosenAutoGrab: false,
      temporaryFolder: null,
      showFolderRow: false,
      showAutoGrabRow: true,
      pickingFolder: false
    })
  },
  {
    id: 'folder-prompt',
    label: 'Download folder',
    group: 'Download folder',
    title: 'Where should downloads go?: with temp path',
    when: 'Shown before the first download if the viewer skipped first-launch setup or cleared their folder in Settings.',
    component: 'download-folder',
    kit: () => ({
      temporaryFolder: TEMP_FOLDER,
      busy: false
    })
  },
  {
    id: 'folder-prompt-no-path',
    label: 'Folder: no temp path',
    group: 'Download folder',
    title: 'Where should downloads go?: fallback copy',
    when: 'Fallback wording when the system temporary folder path has not resolved yet.',
    component: 'download-folder',
    kit: () => ({
      temporaryFolder: null,
      busy: false
    })
  },
  {
    id: 'folder-prompt-busy',
    label: 'Folder: picking',
    group: 'Download folder',
    title: 'Where should downloads go?: picker open',
    when: 'While the system folder picker is open; both actions are disabled until a folder is chosen or cancelled.',
    component: 'download-folder',
    kit: () => ({
      temporaryFolder: TEMP_FOLDER,
      busy: true
    })
  },
  {
    id: 'sign-in-fresh',
    label: 'Sign in: fresh',
    group: 'Account setup',
    title: 'Sign in: new install without accounts',
    when: 'Opened from the sidebar or settings on a new install when linking AniList or MyAnimeList for the first time.',
    component: 'sign-in',
    kit: () => ({
      currentProfile: null,
      profiles: [],
      sync: [],
      showSignInButtons: true,
      localListWarning: null
    })
  },
  {
    id: 'sign-in-local-warning',
    label: 'Sign in: local list',
    group: 'Account setup',
    title: 'Sign in: local list handoff warning',
    when: 'Shown when signing in to AniList or MyAnimeList after keeping a signed-out list on this PC.',
    component: 'sign-in',
    kit: () => ({
      currentProfile: null,
      profiles: [],
      sync: [],
      showSignInButtons: true,
      localListWarning: { service: 'AniList' }
    })
  },
  {
    id: 'extension-install',
    label: 'Extension approval',
    group: 'Extensions',
    title: 'Extension install, update & code-change approvals',
    when: 'Shown in Settings → Extensions whenever a newly added extension loads remote code, has an update, or changes unexpectedly.',
    component: 'extension-approval',
    kit: () => ({
      questions: EXTENSION_APPROVAL_QUESTIONS.map((q) => ({ ...q }))
    })
  },
  {
    id: 'update-ready',
    label: 'Update: ready',
    group: 'App updates',
    title: 'App update: downloaded and ready to install',
    when: 'Shown on desktop once an update installer has been downloaded and verified for installation on restart.',
    component: 'update',
    kit: () => updateWindowKit('stable')
  },
  {
    id: 'update-installing',
    label: 'Update: installing',
    group: 'App updates',
    title: 'App update: applying installer (65%)',
    when: 'Shown while the desktop update is actively installing before Shiro restarts.',
    component: 'update',
    kit: () => updateWindowKit('updating')
  },
  {
    id: 'update-manual',
    label: 'Update: manual',
    group: 'App updates',
    title: 'App update: manual download (Flatpak / macOS)',
    when: 'Shown on platforms that cannot self-update, guiding the user to download the installer from GitHub.',
    component: 'update',
    kit: () => updateWindowKit('flatpak')
  },
  {
    id: 'update-android',
    label: 'Update: Android APK',
    group: 'App updates',
    title: 'App update: Android APK download (40%)',
    when: 'Shown on Android while downloading the APK installer from GitHub releases.',
    component: 'update',
    kit: () => updateWindowKit('android-downloading')
  }
]

/**
 * Look up one installation screen definition (falling back to the first screen for unknown ids).
 * @param {string} id
 * @returns {InstallationScreen}
 */
export function installationScreen (id) {
  return INSTALLATION_SCREENS.find((s) => s.id === id) || INSTALLATION_SCREENS[0]
}
