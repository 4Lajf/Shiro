<script context='module'>
  import { version } from '@/routes/settings/SettingsPage.svelte'
  import { SUPPORTS } from '@/modules/support.js'
  import { COMMON } from '@/modules/bridge.js'
  import { writable } from 'simple-store-svelte'
  import { settings } from '@/modules/settings.js'
  import { uniqueStore } from '@/modules/util.js'
  import { createChangelogFetcher, mapLogs } from '@/modules/changelogFetch.js'
  import semver from 'semver'
  import Debug from 'debug'
  const debug = Debug('ui:changelog-view')

  const startedAt = Date.now()
  let changelogRetry = null
  const changelogFetcher = createChangelogFetcher({
    onTransientError: (error) => {
      debug('Failed to fetch changelog', error)
      // A failed read is tried again in ten minutes (it was kept as "no changes" until the connection dropped and came back).
      if (!changelogRetry) changelogRetry = setTimeout(() => { changelogRetry = null; changeLog.set(getChanges({ force: true })) }, 10 * 60_000)
    }
  })

  export let latestVersion
  export let updateChannel = writable(settings.value.updateChannel ?? 'stable')
  export let changeLog = writable(getChanges())

  uniqueStore(updateChannel).subscribe((channel) => {
    changeLog.set(getChanges())
    setTimeout(() => COMMON.setUpdateChannel(channel))
  })

  window.addEventListener('online', () => changeLog.set(getChanges({ afterFailure: true })))

  settings.subscribe(value => {
    const nextChannel = value.updateChannel ?? 'stable'
    if (nextChannel !== updateChannel.value) updateChannel.set(nextChannel)
  })

  if (SUPPORTS.isAndroid || COMMON.getPlatformInfo().manualInstall) COMMON.onUpdateAvailable((version) => setChangeLog(version))
  else COMMON.onUpdateDownloaded((version) => setChangeLog(version))

  /**
   * Updates the latest version and refreshes the changelog if the app has been running for at least 30 seconds.
   *
   * @param {string} version Latest available version string
   */
  function setChangeLog(version) {
    if (latestVersion !== version) {
      latestVersion = version
      if ((Date.now() - startedAt) >= 30_000) changeLog.set(getChanges({ force: true }))
    }
  }

  const releaseTagCache = new Map()
  const releaseTagInFlight = new Map()
  const RELEASE_TAG_TTL_MS = 15 * 60_000
  const RELEASE_TAG_MISS_TTL_MS = 10 * 60_000
  const RELEASE_TAG_CACHE_MAX = 50
  function cacheReleaseTag(tag, entry) {
    releaseTagCache.delete(tag)
    releaseTagCache.set(tag, { at: Date.now(), entry })
    if (releaseTagCache.size > RELEASE_TAG_CACHE_MAX) releaseTagCache.delete(releaseTagCache.keys().next().value)
  }

  /**
   * Fetches a single release entry directly by its version tag.
   * Used as a fallback when the releases feed has not yet reflected the latest release.
   *
   * @param {string} version Version string to fetch
   * @returns {Promise<Object|null>} Mapped release entry or null on failure
   */
  export async function getReleaseByTag(version) {
    const tag = `v${semver.valid(version)?.replace(/^v/, '') ?? version}`
    const hit = releaseTagCache.get(tag)
    if (hit && Date.now() - hit.at < (hit.entry ? RELEASE_TAG_TTL_MS : RELEASE_TAG_MISS_TTL_MS)) return hit.entry
    if (releaseTagInFlight.has(tag)) return releaseTagInFlight.get(tag)
    const job = (async () => {
      try {
        const response = await fetch(`https://api.github.com/repos/4Lajf/Shiro/releases/tags/${encodeURIComponent(tag)}`, { signal: AbortSignal.timeout(10_000) })
        if (response.status === 404) {
          cacheReleaseTag(tag, null)
          return null
        }
        if (!response.ok) return null
        const [entry] = mapLogs([await response.json()])
        cacheReleaseTag(tag, entry || null)
        return entry || null
      } catch (error) {
        debug('Failed to fetch release by tag', error)
        return null
      } finally {
        releaseTagInFlight.delete(tag)
      }
    })()
    releaseTagInFlight.set(tag, job)
    return job
  }

  /**
   * Fetches and filters GitHub releases based on current version and update channel.
   * Implements different filtering logic for stable/nightly channels and current version type.
   *
   * @returns {Promise<Array>} Filtered array of release entries
   */
  async function getChanges(opts = {}) {
    try {
      const mapJSON = await changelogFetcher.fetchReleases(opts)
      if (!mapJSON.length) return []
      const currentIndex = mapJSON.findIndex(entry => semver.valid(entry.version) === semver.valid(version))
      if (currentIndex === -1) return updateChannel.value === 'stable' ? mapJSON.filter(entry => !semver.prerelease(entry.version)) : mapJSON
      const isNightlyVersion = semver.prerelease(version)
      if (updateChannel.value === 'stable') {
        if (isNightlyVersion) {
          const nextStableIndex = mapJSON.findIndex((entry, index) => index > currentIndex && !semver.prerelease(entry.version))
          return mapJSON.filter((entry, index) => {
            if (!semver.prerelease(entry.version)) return true
            if (nextStableIndex !== -1 && index >= currentIndex && index < nextStableIndex) return true
            return nextStableIndex === -1 && index >= currentIndex
          })
        }
        return mapJSON.filter(entry => !semver.prerelease(entry.version))
      }
      if (isNightlyVersion) {
        const nextStableIndex = mapJSON.findIndex((entry, index) => index > currentIndex && !semver.prerelease(entry.version))
        return mapJSON.filter((entry, index) => {
          if (!semver.prerelease(entry.version)) return true
          if (nextStableIndex !== -1 && index >= currentIndex && index < nextStableIndex) return true
          if (nextStableIndex === -1 && index >= currentIndex) return true
          const baseVersion = `${semver.major(entry.version)}.${semver.minor(entry.version)}.${semver.patch(entry.version)}`
          if (mapJSON.some(entry => semver.valid(entry.version) === baseVersion)) return false
          return index < currentIndex
        })
      }
      return mapJSON.filter((entry, index) => {
        if (!semver.prerelease(entry.version)) return true
        const baseVersion = `${semver.major(entry.version)}.${semver.minor(entry.version)}.${semver.patch(entry.version)}`
        if (mapJSON.some(entry => semver.valid(entry.version) === baseVersion)) return false
        return index < currentIndex
      })
    } catch (error) {
      debug('Failed to fetch changelog', error)
      return []
    }
  }
</script>
<script>
  import { marked } from 'marked'
  import DOMPurify from 'dompurify'
  import { click } from '@/modules/lib/click.js'
  import { DESCRIPTION_TAGS, DESCRIPTION_ATTR, webLinksOnly } from '@/modules/descriptionHtml.js'
  export let body = ''

  // The notes' own cleaner, so its link rule does not reach the app's other cleaned texts.
  const notesCleaner = DOMPurify(window)
  notesCleaner.addHook('afterSanitizeAttributes', webLinksOnly)

  /**
   * Sanitizes markdown content by parsing and cleaning HTML.
   *
   * @param {string} body Raw markdown content
   * @returns {string} Sanitized HTML string
   */
  export function sanitize(body) {
    marked.setOptions({
      pedantic: false,
      breaks: true,
      gfm: true
    })
    // The same list as a show's description (descriptionHtml.js): text formatting and links. No pictures (one loaded from any
    // host tells that host the notes were opened), no form fields, none of the app's own styles; a link keeps only a web
    // address (security audit 2026-11-12).
    const tags = SUPPORTS.isTV ? DESCRIPTION_TAGS.filter((t) => t !== 'a') : DESCRIPTION_TAGS
    return notesCleaner.sanitize(marked.parse(body.trim()).trim(), { ALLOWED_TAGS: tags, ALLOWED_ATTR: DESCRIPTION_ATTR })
  }

  /**
   * Handles link clicks within changelog content by opening externally.
   *
   * @param {Event} event Click event
   */
  function hrefListener(event) {
    if (SUPPORTS.isTV) return
    const anchor = event.composedPath().find(element => element.tagName === 'A')
    if (!anchor?.href) return
    event.preventDefault()
    COMMON.openURI(anchor.href)
  }
</script>
<div class='changelog {$$restProps.class}' tabindex='-1' use:click={hrefListener}>{@html sanitize(body)}</div>

<style>
  .changelog {
    white-space: normal;
  }

  .changelog :global(a) {
    -webkit-user-drag: none;
    color: var(--tertiary-color);
    cursor: pointer;
  }

  @media (hover: hover) and (pointer: fine) {
    /* Plain highlight (owner 2026-11-02): hover is brighter text, never an underline. */
    .changelog :global(a):hover {
      color: var(--tertiary-color-light);
    }
  }

  .changelog :global(svg),
  .changelog :global(img),
  .changelog :global(video),
  .changelog :global(iframe) {
    -webkit-user-drag: none;
    max-width: 100%;
    height: auto;
    border-radius: var(--media-radius, 0px);
  }

  .changelog :global(p),
  .changelog :global(details) {
    margin-top: 0.8rem;
    margin-bottom: 0.8rem;
  }
</style>