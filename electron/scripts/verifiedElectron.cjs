// The Electron the packaged app is built on, fetched and checked before electron-builder may use it (security audit 2026-11-11,
// row 8; owner: "yeah fix that for our fork"). The app ships the original app's own Electron build (it plays audio the official
// build cannot: DTS, TrueHD, MLP and more), which comes from the original's own server. Before, the build took whatever that
// server sent, with checking switched off. Now every file the build may fetch is pinned by its SHA-256 in
// electron/electron-checksums.json, and a file that differs, or one with no pin, stops the build.
//
// electron-builder runs this before every packaging (`beforePack` in electron-builder.yml) and takes the zip only from the
// folder this fills (`electronDist` there). It never downloads Electron by itself.
const { createHash } = require('node:crypto')
const { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync } = require('node:fs')
const path = require('node:path')
const { Readable } = require('node:stream')
const { pipeline } = require('node:stream/promises')

const PINS = require('../electron-checksums.json')

/** @param {string} file @returns {Promise<string>} */
async function sha256Of (file) {
  const hash = createHash('sha256')
  await pipeline(createReadStream(file), hash)
  return hash.digest('hex')
}

/**
 * The folder holding the checked zip for one platform, fetching it when it is not there yet.
 * @param {{ version: string, platformName: string, arch: string, cacheDir: string, pins?: typeof PINS, fetchImpl?: typeof fetch }} o
 * @returns {Promise<string>}
 */
async function verifiedElectronDir ({ version, platformName, arch, cacheDir, pins = PINS, fetchImpl = fetch }) {
  const name = `electron-v${version}-${platformName}-${arch}.zip`
  const pinned = pins.files[name]
  if (!pinned) throw new Error(`No pinned SHA-256 for ${name} in electron/electron-checksums.json: the build does not use a file it cannot check`)
  const dir = path.join(cacheDir, pins.dir)
  const file = path.join(dir, name)
  mkdirSync(dir, { recursive: true })
  if (existsSync(file)) {
    if (await sha256Of(file) === pinned) return dir
    rmSync(file) // a kept copy that no longer matches is fetched again, and checked again
  }
  const url = `${pins.mirror.replace(/\/+$/, '')}/${pins.dir}/${name}`
  const res = await fetchImpl(url)
  if (!res.ok || !res.body) throw new Error(`${url} answered ${res.status}`)
  const part = `${file}.part`
  await pipeline(Readable.fromWeb(res.body), createWriteStream(part))
  const got = await sha256Of(part)
  if (got !== pinned) {
    rmSync(part)
    throw new Error(`${name} from ${url} is not the pinned file: SHA-256 ${got}, pinned ${pinned}`)
  }
  renameSync(part, file)
  return dir
}

const ARCH = ['ia32', 'x64', 'armv7l', 'arm64', 'universal'] // builder-util's Arch numbers

/**
 * electron-builder's `beforePack` hook: runs before every packaging, and a failure here fails the build. It leaves the checked zip
 * in the folder the config's `electronDist` names, where electron-builder takes it from; nothing else is ever put there.
 * @param {{ arch: number | string, electronPlatformName: string, packager: any }} context
 */
async function beforePack (context) {
  const arch = typeof context.arch === 'number' ? ARCH[context.arch] : String(context.arch)
  const cacheDir = path.join(context.packager.projectDir, 'node_modules', '.cache', 'shiru-electron')
  for (const one of arch === 'universal' ? ['x64', 'arm64'] : [arch]) {
    await verifiedElectronDir({ version: PINS.dir, platformName: context.electronPlatformName, arch: one, cacheDir })
  }
}

module.exports = beforePack
module.exports.beforePack = beforePack
module.exports.verifiedElectronDir = verifiedElectronDir
