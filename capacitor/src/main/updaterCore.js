import semver from 'semver'

/**
 * Extract a clean semver version string from a GitHub release tag (e.g. `v6.8.1` -> `6.8.1`).
 * @param {unknown} tag
 * @returns {string | null}
 */
export function parseVersionFromTag (tag) {
  const cleaned = String(tag || '').trim().replace(/^v/i, '')
  return semver.valid(cleaned) || null
}

/**
 * Pick the best downloadable `.apk` asset from a GitHub Release's `assets` list for `abi`.
 * Preference order:
 * 1. Release APK matching the device ABI (`arm64-v8a`, `armeabi-v7a`, `x86`, `x86_64`)
 * 2. Universal release APK
 * 3. Any non-debug `.apk` asset
 * 4. Any `.apk` asset as a final fallback
 *
 * @param {Array<{ name?: string, browser_download_url?: string }>} assets
 * @param {string} [abi='universal']
 */
export function pickAndroidApkAsset (assets = [], abi = 'universal') {
  const apkAssets = (Array.isArray(assets) ? assets : []).filter((a) => {
    const url = String(a?.browser_download_url || '')
    const name = String(a?.name || url)
    return /\.apk($|\?)/i.test(name) && /^https?:\/\//i.test(url)
  })
  if (!apkAssets.length) return null

  const nonDebug = apkAssets.filter((a) => !/\bdebug\b|-debug\.apk/i.test(String(a.name || a.browser_download_url || '')))
  const pool = nonDebug.length ? nonDebug : apkAssets
  const normAbi = String(abi || 'universal').toLowerCase()

  if (normAbi && normAbi !== 'universal') {
    const exactAbi = pool.find((a) => String(a.name || a.browser_download_url || '').toLowerCase().includes(normAbi))
    if (exactAbi) return exactAbi
  }
  const universal = pool.find((a) => /universal|all-abi|fat/i.test(String(a.name || a.browser_download_url || '')))
  if (universal) return universal
  return pool[0]
}

/**
 * Choose the latest eligible GitHub release for Android based on `channel` (`'stable' | 'nightly'`)
 * that actually contains at least one `.apk` asset.
 *
 * @param {Array<any>} releases
 * @param {{ channel?: 'stable' | 'nightly', abi?: string }} [opts]
 * @returns {{ version: string, tagName: string, assetUrl: string, htmlUrl: string } | null}
 */
export function selectLatestGithubRelease (releases = [], { channel = 'stable', abi = 'universal' } = {}) {
  const candidates = []
  for (const rel of Array.isArray(releases) ? releases : []) {
    if (!rel || rel.draft) continue
    const version = parseVersionFromTag(rel.tag_name)
    if (!version) continue
    const isPre = Boolean(rel.prerelease || semver.prerelease(version))
    if (channel !== 'nightly' && isPre) continue
    const asset = pickAndroidApkAsset(rel.assets, abi)
    if (!asset) continue
    candidates.push({
      version,
      tagName: String(rel.tag_name || `v${version}`),
      assetUrl: String(asset.browser_download_url),
      htmlUrl: String(rel.html_url || '')
    })
  }
  if (!candidates.length) return null
  candidates.sort((a, b) => semver.rcompare(a.version, b.version))
  return candidates[0]
}
