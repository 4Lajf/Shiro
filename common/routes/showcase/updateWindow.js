/**
 * The UI Kit's update window (R339: "the same code should be driving it"): the states the app's own update window
 * (UpdateModal.svelte, its `kit` input) is shown in. The window, its notes, notices and buttons are the app's own; only the update
 * it is about is made up here: made-up versions and release notes, no real release.
 */

const RELEASES = 'https://github.com/4Lajf/Shiro/releases'
const day = (daysAgo) => new Date(Date.now() - daysAgo * 86400_000).toISOString()

/** A made-up release as the changelog lists it. @param {string} version @param {string} body */
const release = (version, body) => ({ version, date: day(2), body, url: RELEASES })

const NOTES = [
  '## Features',
  '- Showcase feature one, made up for the UI Kit',
  '- Showcase feature two, made up for the UI Kit',
  '',
  '## Fixes',
  '- Showcase fix, made up for the UI Kit'
].join('\n')

const LONG_NOTES = [
  '## Features',
  '- Faster episode search and release ranking on startup',
  '- Redesigned poster reason pop-ups with viewport clamping',
  '- Danger action buttons on file deletion confirmations',
  '- Live scene filter and grouped navigation in the UI Kit',
  '- Improved Watch Together host transfer handling',
  '',
  '## Fixes',
  '- Fixed sidebar navigation items stretching to full height',
  '- Fixed release card headers wrapping on narrow viewports',
  '- Fixed keyboard focus rings showing on mouse clicks',
  '- Fixed stale download badges lingering after watching',
  '- Fixed temporary folder warning spacing on compact screens',
  '- Fixed episode list scroll position on long-running shows',
  '',
  '## New Contributors',
  '- @example made their first contribution in #999',
  '',
  '**Full Changelog**: https://github.com/4Lajf/Shiro/compare/v9.0.0...v9.1.0'
].join('\n')

/** The release notes of one made-up update. @param {string} version @param {Record<string, any>} [o] */
const notes = (version, o = {}) => ({ entry: release(version, NOTES), preVersion: null, nightlies: [], ...o })

/** A promise that never settles: the notes are still loading while the scene is open. */
const never = () => new Promise(() => {})

/**
 * Each state: `kit` is what UpdateModal.svelte shows in place of the app's own update state (see its `kit` input).
 * @type {Array<{ id: string, label: string, kit: () => Record<string, any> }>}
 */
export const UPDATE_WINDOW_STATES = [
  { id: 'stable', label: 'Stable update', kit: () => ({ version: '9.1.0', current: '9.0.0', changelog: notes('9.1.0') }) },
  { id: 'long-notes', label: 'Long release notes', kit: () => ({ version: '9.1.0', current: '9.0.0', changelog: { entry: release('9.1.0', LONG_NOTES), preVersion: null, nightlies: [] } }) },
  {
    id: 'nightly',
    label: 'Nightly from stable',
    kit: () => ({
      version: '9.1.0-nightly.3',
      current: '9.0.0',
      changelog: notes('9.1.0-nightly.3', {
        preVersion: '9.0.0',
        nightlies: [release('9.1.0-nightly.2', '- Showcase nightly change two'), release('9.1.0-nightly.1', '- Showcase nightly change one')]
      })
    })
  },
  { id: 'skipped', label: 'Skipped versions', kit: () => ({ version: '9.1.0', current: '8.9.0', changelog: notes('9.1.0', { preVersion: '9.0.0' }) }) },
  { id: 'flatpak', label: 'Flatpak', kit: () => ({ version: '9.1.0', current: '9.0.0', manualInstall: true, platform: { flatpak: true, platform: 'linux' }, changelog: notes('9.1.0') }) },
  { id: 'macos', label: 'macOS', kit: () => ({ version: '9.1.0', current: '9.0.0', manualInstall: true, platform: { platform: 'darwin' }, changelog: notes('9.1.0') }) },
  { id: 'android', label: 'Android', kit: () => ({ version: '9.1.0', current: '9.0.0', android: true, changelog: notes('9.1.0') }) },
  { id: 'android-downloading', label: 'Android downloading', kit: () => ({ version: '9.1.0', current: '9.0.0', android: true, updating: true, progress: 40, changelog: notes('9.1.0') }) },
  { id: 'android-aborted', label: 'Android stopped', kit: () => ({ version: '9.1.0', current: '9.0.0', android: true, state: 'aborted', changelog: notes('9.1.0') }) },
  { id: 'updating', label: 'Updating', kit: () => ({ version: '9.1.0', current: '9.0.0', updating: true, progress: 65, changelog: notes('9.1.0') }) },
  { id: 'no-notes', label: 'No release notes', kit: () => ({ version: '9.1.0', current: '9.0.0', changelog: { entry: release('9.1.0', ''), preVersion: null, nightlies: [] } }) },
  { id: 'loading', label: 'Notes loading', kit: () => ({ version: '9.1.0', current: '9.0.0', changelog: never() }) }
]

/** The `kit` input for one state (the first state for an unknown one). @param {string} id */
export function updateWindowKit (id) {
  return (UPDATE_WINDOW_STATES.find((s) => s.id === id) || UPDATE_WINDOW_STATES[0]).kit()
}
