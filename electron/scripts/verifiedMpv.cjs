// Pinned, SHA-256 verified libmpv runtime fetcher for Shiru Desktop (mirrors scripts/verifiedElectron.cjs).
// Never trusts an unpinned archive; extracts libmpv-2.dll into resources/mpv/<platform>-<arch>/ for both dev and packaging.
const { createHash } = require('node:crypto')
const { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, copyFileSync } = require('node:fs')
const { spawnSync } = require('node:child_process')
const path = require('node:path')
const { Readable } = require('node:stream')
const { pipeline } = require('node:stream/promises')

const PINS = require('../mpv-checksums.json')

/** @param {string} file @returns {Promise<string>} */
async function sha256Of (file) {
  const hash = createHash('sha256')
  await pipeline(createReadStream(file), hash)
  return hash.digest('hex')
}

function findSevenZip () {
  const candidates = [
    process.env.SEVENZIP_PATH,
    'C:\\Program Files\\7-Zip\\7z.exe',
    'C:\\Program Files (x86)\\7-Zip\\7z.exe',
    '7z',
    '7za'
  ].filter(Boolean)
  for (const bin of candidates) {
    const res = spawnSync(bin, ['--help'], { stdio: 'ignore', windowsHide: true })
    if (!res.error && res.status === 0) return bin
  }
  return null
}

/**
 * Extracts `library` from a verified `.7z` archive into `outDir`.
 * Uses 7z if available, falling back to Windows bsdtar (`tar -xf`).
 */
function extractLibraryFromArchive (archivePath, libraryName, outDir, extractImpl) {
  mkdirSync(outDir, { recursive: true })
  const destPath = path.join(outDir, libraryName)
  if (typeof extractImpl === 'function') {
    extractImpl({ archivePath, libraryName, outDir, destPath })
    return destPath
  }
  const sevenZip = findSevenZip()
  if (sevenZip) {
    const res = spawnSync(sevenZip, ['e', '-y', `-o${outDir}`, archivePath, libraryName], { stdio: 'pipe', windowsHide: true })
    if (!res.error && res.status === 0 && existsSync(destPath)) return destPath
  }
  // Windows 11 tar (bsdtar/libarchive) supports .7z extraction natively.
  const tarRes = spawnSync('tar', ['-xf', archivePath, '-C', outDir, libraryName], { stdio: 'pipe', windowsHide: true })
  if (!tarRes.error && tarRes.status === 0 && existsSync(destPath)) return destPath
  throw new Error(`Could not extract ${libraryName} from ${archivePath}. Install 7-Zip or ensure bsdtar supports .7z.`)
}

/**
 * Ensures the SHA-256 verified libmpv runtime for `<platformName>-<arch>` exists in `outDir`.
 * @param {{ platformName: string, arch: string, cacheDir: string, outDir: string, pins?: typeof PINS, fetchImpl?: typeof fetch, extractImpl?: Function }} o
 * @returns {Promise<{ libraryPath: string, key: string } | null>}
 */
async function ensureVerifiedMpv ({ platformName, arch, cacheDir, outDir, pins = PINS, fetchImpl = fetch, extractImpl }) {
  const key = `${platformName}-${arch}`
  const entry = pins?.files?.[key]
  if (!entry) {
    if (platformName === 'win32') {
      throw new Error(`No pinned SHA-256 for ${key} in electron/mpv-checksums.json: refusing unverified libmpv binary`)
    }
    return null
  }
  const targetDir = path.join(outDir, key)
  const targetLib = path.join(targetDir, entry.library)
  const releaseCacheDir = path.join(cacheDir, String(pins.release || 'default'))
  const archiveFile = path.join(releaseCacheDir, entry.filename)
  const cachedLib = path.join(releaseCacheDir, key, entry.library)

  mkdirSync(releaseCacheDir, { recursive: true })
  mkdirSync(targetDir, { recursive: true })

  let archiveVerified = false
  if (existsSync(archiveFile)) {
    if (await sha256Of(archiveFile) === entry.sha256) archiveVerified = true
    else rmSync(archiveFile, { force: true })
  }

  if (!archiveVerified) {
    const res = await fetchImpl(entry.url, { headers: { 'user-agent': 'shiru-build' } })
    if (!res.ok || !res.body) throw new Error(`${entry.url} answered ${res.status}`)
    const part = `${archiveFile}.part`
    await pipeline(Readable.fromWeb(res.body), createWriteStream(part))
    const got = await sha256Of(part)
    if (got !== entry.sha256) {
      rmSync(part, { force: true })
      throw new Error(`${entry.filename} from ${entry.url} is not the pinned file: SHA-256 ${got}, pinned ${entry.sha256}`)
    }
    renameSync(part, archiveFile)
  }

  if (!existsSync(cachedLib)) {
    extractLibraryFromArchive(archiveFile, entry.library, path.dirname(cachedLib), extractImpl)
  }
  if (!existsSync(targetLib)) {
    copyFileSync(cachedLib, targetLib)
  }
  return { libraryPath: targetLib, key }
}

const ARCH = ['ia32', 'x64', 'armv7l', 'arm64', 'universal']

async function beforePack (context) {
  const arch = typeof context.arch === 'number' ? ARCH[context.arch] : String(context.arch)
  const projectDir = context.packager.projectDir
  const cacheDir = path.join(projectDir, 'node_modules', '.cache', 'shiru-mpv')
  const outDir = path.join(projectDir, 'resources', 'mpv')
  for (const one of arch === 'universal' ? ['x64', 'arm64'] : [arch]) {
    await ensureVerifiedMpv({ platformName: context.electronPlatformName, arch: one, cacheDir, outDir })
  }
}

if (require.main === module) {
  const projectDir = path.resolve(__dirname, '..')
  const cacheDir = path.join(projectDir, 'node_modules', '.cache', 'shiru-mpv')
  const outDir = path.join(projectDir, 'resources', 'mpv')
  ensureVerifiedMpv({ platformName: process.platform, arch: process.arch, cacheDir, outDir })
    .then((res) => {
      if (res) console.log(`verifiedMpv: ready at ${res.libraryPath}`)
      else console.log(`verifiedMpv: no pinned binary for ${process.platform}-${process.arch} (using system libmpv)`)
    })
    .catch((err) => {
      console.error('verifiedMpv failed:', err)
      process.exit(1)
    })
}

module.exports = beforePack
module.exports.beforePack = beforePack
module.exports.ensureVerifiedMpv = ensureVerifiedMpv
module.exports.sha256Of = sha256Of
