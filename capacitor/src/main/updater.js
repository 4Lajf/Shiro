import ApkUpdater from 'cordova-plugin-apkupdater'
import { Browser } from '@capacitor/browser'
import { development } from './util.js'
import { SUPPORTS } from './support.js'
import { ipcWire } from './ipc.js'
import { App as Capacitor } from '@capacitor/app'
import semver from 'semver'
import YAML from 'yaml'
import Debug from 'debug'
import { isTrustedApkDownloadUrl, pickAndroidApkAsset, selectLatestGithubRelease, makeAndroidUpdateGate, NOTE_LIMIT, UPDATE_LATER, UPDATE_REFUSED } from './updaterCore.js'
import { FileManager } from './plugin.js'
import { UPDATE_KEYS } from '../../../electron/src/main/updateKeys.js'
import { fetchWithin, withinTime } from '../../../common/modules/timeLimit.js'

const debug = Debug('android:updater')

const ASK_MS = 30_000
/** A download that brings nothing for this long has stopped: the plugin itself waits without an end. */
const STALL_MS = 90_000

const versionCodes = { 'arm64-v8a': 1, 'armeabi-v7a': 2, 'x86_64': 3, 'universal': 4 }

/**
 * Manages application updates for Capacitor/Android using APK downloads from GitHub.
 * Supports both stable and nightly release channels with architecture-specific builds.
 */
export default class Updater {
  hasUpdate = false
  updateAvailable = false
  availableInterval

  repoOwner
  repoName

  build
  currentVersion
  versionCode
  latestRelease
  latestAssetUrl = null
  latestHtmlUrl = null
  updateChannel = 'stable'

  /**
   * Creates an updater instance and sets up listeners.
   * @param {string} repoOwner GitHub repository owner
   * @param {string} repoName GitHub repository name
   */
  constructor(repoOwner, repoName) {
    this.repoOwner = repoOwner
    this.repoName = repoName
    this.infoReady = this.getInfo().catch(() => {})
    ipcWire.on('common:checkForUpdates', (event, channel) => this.checkForUpdates(channel))
    ipcWire.on('common:setUpdateChannel', (event, channel) => this.setUpdateChannel(channel))
  }

  /** Retrieves and stores app version information and device architecture. */
  async getInfo() {
    const appInfo = await Capacitor.getInfo()
    this.build = appInfo.build
    this.currentVersion = appInfo.version
    this.versionCode = await this.parseABI()
  }

  /**
   * Determines device architecture from build string.
   * @returns {Promise<string>} Architecture identifier (arm64-v8a, armeabi-v7a, x86, or universal)
   */
  async parseABI() {
    if (this.build?.length === 7) {
      const versionCode = parseInt(this.build.substring(0, 1))
      if (versionCode < 5) {
        for (const [arch, code] of Object.entries(versionCodes)) {
          if (code === versionCode) return arch
        }
      } else if (versionCode === 5) return 'arm64-v8a'
    }
    return 'universal'
  }

  /**
   * Checks for available updates based on current update channel.
   *
   * @param channel Optionally update the current update channel.
   * */
  async checkForUpdates(channel) {
    if (channel) this.updateChannel = channel
    if (!development) {
      try {
        await this.infoReady
        const asked = this.updateChannel
        const version = asked === 'nightly' ? await this.getNightlyUpdate() : await this.getStableRelease()
        const gh = version ? null : await this.getGithubApiRelease(asked)
        const found = semver.valid(version || gh?.version)
        // A check that failed, or found nothing newer, leaves the release on offer as it is.
        if (found && asked === this.updateChannel && (!this.latestRelease || semver.gt(found, this.latestRelease))) {
          this.latestRelease = found
          this.latestAssetUrl = gh?.assetUrl || null
          this.latestHtmlUrl = gh?.htmlUrl || null
        }
        if (this.isOutdated() && !this.updateAvailable && !this.hasUpdate) {
          this.startUpdatePolling()
        }
      } catch (error) {
        debug('Failed to check for updates', error)
      }
    } else {
      debug('Skip checkForUpdates because application is not packed and dev update config is not forced')
    }
  }

  /**
   * Fallback to GitHub Releases API so any standard GitHub Release containing a signed `.apk`
   * works automatically without requiring a separate `latest-android.yml` file.
   * @param {'stable' | 'nightly'} channel
   */
  async getGithubApiRelease(channel = 'stable') {
    try {
      const response = await fetchWithin(ASK_MS, `https://api.github.com/repos/${this.repoOwner}/${this.repoName}/releases?per_page=15`, {
        headers: { Accept: 'application/vnd.github+json' }
      })
      if (!response.ok) return null
      const releases = await response.json()
      return selectLatestGithubRelease(releases, { channel, abi: this.versionCode || 'universal' })
    } catch (error) {
      debug('Failed to fetch GitHub Releases API', error)
      return null
    }
  }

  /**
   * Fetches the latest nightly or stable version from GitHub tags.
   * @returns {Promise<string|null>} Latest version string or null on error
   */
  async getNightlyUpdate() {
    try {
      const response = await fetchWithin(ASK_MS, `https://api.github.com/repos/${this.repoOwner}/${this.repoName}/git/refs/tags/`)
      if (!response.ok) {
        debug('Failed to fetch tags', response.status, response.statusText)
        return this.getStableRelease()
      }
      const tags = await response.json()
      if (!Array.isArray(tags)) {
        debug('Tags response is not an array', tags)
        return this.getStableRelease()
      }
      if (tags.length === 0) {
        debug('No tags found in repository')
        return this.getStableRelease()
      }
      const tagNames = tags.map(tag => tag.ref?.replace('refs/tags/v', '')).filter(tag => tag && semver.valid(tag))
      if (tagNames.length === 0) {
        debug('No valid semver tags found')
        return this.getStableRelease()
      }

      let candidateVersion = null
      const latestStable = this.getLatestTag(tagNames.filter(tag => !semver.prerelease(tag)))
      const latestNightly = this.getLatestTag(tagNames.filter(tag => semver.prerelease(tag)))
      if (!latestStable && !latestNightly) {
        return this.getStableRelease()
      } else if (!latestStable) {
        candidateVersion = latestNightly
      } else if (!latestNightly) {
        candidateVersion = latestStable
      } else if (semver.gt(latestStable, latestNightly)) {
        candidateVersion = latestStable
      } else {
        candidateVersion = latestNightly
      }

      try {
        const yamlResponse = await fetchWithin(ASK_MS, `https://github.com/${this.repoOwner}/${this.repoName}/releases/download/v${candidateVersion}/latest-android.yml`)
        if (!yamlResponse.ok) throw new Error(`YAML fetch failed: ${yamlResponse.status}`)
        return YAML.parse(await yamlResponse.text()).version
      } catch (error) {
        debug('Failed to verify version with YAML', candidateVersion, error)
        return this.getStableRelease()
      }
    } catch (error) {
      debug('Failed to get nightly update', error)
      return this.getStableRelease()
    }
  }

  /**
   * Fetches the latest stable release version.
   * @returns {Promise<string|null>} Stable version string or null on error
   */
  async getStableRelease() {
    try {
      const response = await fetchWithin(ASK_MS, `https://github.com/${this.repoOwner}/${this.repoName}/releases/latest/download/latest-android.yml`)
      if (!response.ok) {
        debug('Failed to fetch stable release', response.status)
        return null
      }
      return YAML.parse(await response.text()).version
    } catch (error) {
      debug('Failed to get stable release', error)
      return null
    }
  }

  /**
   * Finds the latest version from a list of tags using semver comparison.
   * @param {string[]} tags Array of version tag strings
   * @returns {string|null} Latest version tag or null if empty
   */
  getLatestTag(tags) {
    if (!tags || tags.length === 0) return null
    return tags.sort((tagA, tagB) => semver.rcompare(tagA, tagB))[0]
  }

  /**
   * Determines if an update is available based on version comparison and channel.
   * @returns {boolean} True if update should be applied
   */
  isOutdated() {
    if (!this.latestRelease || !this.currentVersion) return false
    const current = semver.valid(this.currentVersion)
    const latest = semver.valid(this.latestRelease)
    if (!current || !latest) return false
    if (semver.lt(latest, current)) return false
    if (this.updateChannel !== 'nightly' && semver.prerelease(this.latestRelease)) return false
    if (semver.gt(latest, current)) return true
    return semver.eq(latest, current) && semver.prerelease(this.currentVersion) && !semver.prerelease(this.latestRelease)
  }

  /**
   * Changes the update channel and triggers a new update check.
   * @param {string} [channel='stable'] Update channel ('stable' or 'nightly')
   */
  setUpdateChannel(channel = 'stable') {
    this.updateChannel = channel
    this.hasUpdate = false
    this.updateAvailable = false
    this.latestRelease = null
    this.latestAssetUrl = null
    this.latestHtmlUrl = null
    clearInterval(this.availableInterval)
    this.checkForUpdates()
  }

  /** Starts periodic polling to notify renderer of available update. */
  startUpdatePolling() {
    this.updateAvailable = true
    clearInterval(this.availableInterval)
    this.availableInterval = setInterval(() => {
      if (!this.hasUpdate) ipcWire.emit('common:onUpdateAvailable', this.latestRelease)
    }, 1_000)
    this.availableInterval.unref?.()
  }

  /**
   * Downloads and installs the update APK for the device architecture.
   * @param {boolean} forceRequestInstall Whether to force installation
   * @returns {Promise<boolean>} True if installation started, false otherwise
   */
  async install(forceRequestInstall = false) {
    if (!this.hasUpdate && forceRequestInstall) {
      try {
        await this.infoReady
        clearInterval(this.availableInterval)
        this.updateAvailable = false
        this.hasUpdate = true
        const version = this.latestRelease // a later check can find the next one while this one downloads
        let downloadUrl = this.latestAssetUrl
        let htmlUrl = this.latestHtmlUrl || `https://github.com/${this.repoOwner}/${this.repoName}/releases/tag/v${version}`
        if (!downloadUrl) {
          const releaseInfo = await (await fetchWithin(ASK_MS, `https://api.github.com/repos/${this.repoOwner}/${this.repoName}/releases/tags/v${version}`)).json()
          const asset = pickAndroidApkAsset(releaseInfo?.assets, this.versionCode || 'universal')
          downloadUrl = asset?.browser_download_url || null
          if (releaseInfo?.html_url) htmlUrl = releaseInfo.html_url
        }
        if (!downloadUrl || !isTrustedApkDownloadUrl(downloadUrl)) {
          debug('Update file not found for version and architecture', version, this.versionCode)
          this.updateAborted()
          return false
        }
        const fileName = (() => {
          try {
            const p = new URL(downloadUrl).pathname
            return decodeURIComponent(p.substring(p.lastIndexOf('/') + 1))
          } catch {
            return ''
          }
        })()
        const resetApk = () => new Promise((resolve) => {
          try { ApkUpdater.reset(resolve, resolve) } catch { resolve() }
        })
        const fetchNote = (address) => withinTime(ASK_MS, async (signal) => {
          const answered = (why) => Object.assign(new Error(why), { answered: true })
          const res = await fetch(address, { redirect: 'follow', signal })
          if (res.status === 404 || res.status === 410) throw answered(`no note (${res.status})`)
          if (!res.ok) throw new Error(`no note (${res.status})`)
          const len = Number(res.headers.get('content-length'))
          if (len > NOTE_LIMIT) throw answered('not a note: too long')
          const txt = await res.text()
          if (new TextEncoder().encode(txt).byteLength > NOTE_LIMIT) throw answered('not a note: too long')
          return txt
        })
        const gate = makeAndroidUpdateGate({
          keys: UPDATE_KEYS,
          fetchNote,
          hashApk: () => FileManager.hashDownloadedUpdate(),
          removeApk: resetApk,
          log: debug
        })
        /** @returns {Promise<boolean>} whether that settled it; false: there is no such file any more, it has to be downloaded */
        const checkAndInstall = async ({ isKept = false } = {}) => {
          const check = await gate.verifyDownloaded({ version, fileName })
          if (!check.ok && isKept && !check.later) return false // it was removed: an unfinished download, most likely
          if (!check.ok) {
            this.hasUpdate = false
            this.updateAvailable = false
            ipcWire.emit('common:onUpdateRefused', check.later ? UPDATE_LATER : UPDATE_REFUSED)
            return true
          }
          const listenerPromise = Capacitor.addListener('appStateChange', (state) => {
            if (state.isActive) {
              listenerPromise.then((h) => h?.remove?.()).catch(() => {})
              setTimeout(() => this.updateAborted(true), 1_500).unref?.()
            }
          })
          const removeListener = () => { listenerPromise.then((h) => h?.remove?.()).catch(() => {}) }
          ApkUpdater.install(
            () => {},
            (installErr) => {
              console.error('ApkUpdater.install failed:', installErr)
              removeListener()
              if (!SUPPORTS.isTV) Browser.open({ url: htmlUrl }).catch(() => {})
              this.updateAborted(false)
            }
          )
          return true
        }
        // Downloaded before, and not checked then: checked now, and not downloaded again.
        const kept = gate.active ? await FileManager.hashDownloadedUpdate().catch(() => null) : null
        if (kept?.ok && kept.name === fileName && await checkAndInstall({ isKept: true })) return true
        await this.download(downloadUrl)
        await checkAndInstall()
        return true
      } catch (error) {
        debug('Failed to download update', error)
        this.updateAborted(false)
      }
    }
    return false
  }

  /**
   * Downloads the APK into the plugin's folder.
   * @param {string} url
   * @returns {Promise<void>} rejects when it failed, or brought nothing for `STALL_MS`
   */
  download(url) {
    return new Promise((resolve, reject) => {
      let stallTimer
      let isOver = false
      const waitOn = () => {
        clearTimeout(stallTimer)
        if (isOver) return
        stallTimer = setTimeout(() => {
          isOver = true
          try { ApkUpdater.stop(() => {}, () => {}) } catch {}
          reject(new Error('The download stopped'))
        }, STALL_MS)
      }
      const end = (settle) => (value) => {
        isOver = true
        clearTimeout(stallTimer)
        settle(value)
      }
      waitOn()
      ApkUpdater.download(url, {
        onDownloadProgress: (progress) => {
          waitOn()
          ipcWire.emit('common:onUpdateProgress', progress.progress ?? 0)
        }
      }, end(resolve), end(reject))
    })
  }

  /**
   * Handles update abortion and restarts availability polling.
   * @param {boolean} aborted Whether update was user-aborted vs error
   */
  updateAborted(aborted = false) {
    this.hasUpdate = false
    this.startUpdatePolling()
    ipcWire.emit('common:onUpdateAborted', aborted)
  }
}