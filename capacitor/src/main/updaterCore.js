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

const TRUSTED_APK_HOSTS = new Set(['github.com', 'objects.githubusercontent.com'])
const KNOWN_ABI_TAG = /(arm64-v8a|armeabi-v7a|x86_64|(?<![a-z0-9])x86(?![a-z0-9_]))/i

export function isTrustedApkDownloadUrl (rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ''))
    if (parsed.protocol !== 'https:') return false
    return TRUSTED_APK_HOSTS.has(parsed.hostname.toLowerCase())
  } catch {
    return false
  }
}

/**
 * Pick the best downloadable `.apk` asset from a GitHub Release's `assets` list for `abi`.
 * Preference order:
 * 1. Release APK matching the device ABI (`arm64-v8a`, `armeabi-v7a`, `x86`, `x86_64`)
 * 2. Universal release APK
 * 3. Generic release APK without a conflicting ABI tag
 * Never falls back to debug APKs, non-GitHub/HTTP URLs, or mismatched-ABI APKs.
 *
 * @param {Array<{ name?: string, browser_download_url?: string }>} assets
 * @param {string} [abi='universal']
 */
export function pickAndroidApkAsset (assets = [], abi = 'universal') {
  const apkAssets = (Array.isArray(assets) ? assets : []).filter((a) => {
    const url = String(a?.browser_download_url || '')
    const name = String(a?.name || url)
    return /\.apk($|\?)/i.test(name) && isTrustedApkDownloadUrl(url)
  })
  if (!apkAssets.length) return null

  const pool = apkAssets.filter((a) => !/\bdebug\b|-debug\.apk/i.test(String(a.name || a.browser_download_url || '')))
  if (!pool.length) return null
  const normAbi = String(abi || 'universal').toLowerCase()

  if (normAbi && normAbi !== 'universal') {
    const exactAbi = pool.find((a) => String(a.name || a.browser_download_url || '').toLowerCase().includes(normAbi))
    if (exactAbi) return exactAbi
  }
  const universal = pool.find((a) => /universal|all-abi|fat/i.test(String(a.name || a.browser_download_url || '')))
  if (universal) return universal
  const genericNoAbi = pool.find((a) => !KNOWN_ABI_TAG.test(String(a.name || a.browser_download_url || '')))
  return genericNoAbi || null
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

// ---------------------------------------------------------------------------
// Ed25519 + SHA-512 update verification (matching electron/src/main/updateCheck.js)
// Works on every Android WebView (API 24+) and Node 18+ with zero external deps.
// ---------------------------------------------------------------------------

export const UPDATE_REFUSED = 'This update could not be checked and was not installed.'
/** The check itself could not be made now: the download stays, and the update is offered again (the hourly look for updates). */
export const UPDATE_LATER = 'The update could not be checked right now. It stays on this device, and Shiro will offer it again later.'
export const NOTE_LIMIT = 4096
const NOTE_HEAD = 'shiro-update 1'
const RELEASES = 'https://github.com/4Lajf/Shiro/releases/download'

export function noteLines ({ version, file, size, sha512 }) {
  return `${NOTE_HEAD}\nversion ${version}\nfile ${file}\nsize ${size}\nsha512 ${sha512}\n`
}

export function noteAddress (version, file) {
  return `${RELEASES}/v${encodeURIComponent(version)}/${encodeURIComponent(file)}.sig`
}

function base64ToUint8 (b64) {
  if (typeof b64 !== 'string') return null
  try {
    const bin = atob(b64)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  } catch {
    return null
  }
}

function uint8ToBase64 (bytes) {
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin)
}

export function parseUpdateNote (text) {
  if (typeof text !== 'string' || !text) return null
  const encoded = new TextEncoder().encode(text)
  if (encoded.byteLength > NOTE_LIMIT) return null
  const m = /^shiro-update 1\nversion ([0-9A-Za-z.+-]{1,100})\nfile ([^\x00-\x1f\x7f/\\]{1,300})\nsize (0|[1-9][0-9]{0,15})\nsha512 ([0-9a-f]{128})\n---\n([A-Za-z0-9+/]{86}==)\n?$/.exec(text)
  if (!m) return null
  const [, version, file, size, sha512, sigB64] = m
  if (file.includes('/') || file.includes('\\') || file === '.' || file === '..') return null
  const signature = base64ToUint8(sigB64)
  if (!signature || signature.length !== 64) return null
  const fields = { version, file, size: Number(size), sha512 }
  return { ...fields, signed: new TextEncoder().encode(noteLines(fields)), signature }
}

// RFC 8032 Ed25519 pure BigInt verifier (uses WebCrypto SHA-512)
const ED_P = (1n << 255n) - 19n
const ED_L = (1n << 252n) + 27742317777372353535851937790883648493n
const ED_D = 37095705934669439343138083508754565189542113879843219016388785533085940283555n
const ED_I = 19681161376707505956807079304988542015446066515923890162744021073123829784752n
const ED_BX = 15112221349535400772501151409588531511454012693041857206046113283949847762202n
const ED_BY = 46316835694926478169428394003475163141307993866256225615783033603165251855960n

function edMod (a, m = ED_P) {
  const r = a % m
  return r >= 0n ? r : r + m
}

function edPow (base, exp, m = ED_P) {
  let result = 1n
  let b = edMod(base, m)
  let e = exp
  while (e > 0n) {
    if (e & 1n) result = (result * b) % m
    b = (b * b) % m
    e >>= 1n
  }
  return result
}

function edInv (a) {
  return edPow(a, ED_P - 2n, ED_P)
}

function edBytesToLE (bytes) {
  let out = 0n
  for (let i = bytes.length - 1; i >= 0; i--) {
    out = (out << 8n) | BigInt(bytes[i])
  }
  return out
}

function edPointDecode (bytes) {
  if (!bytes || bytes.length !== 32) return null
  const copy = new Uint8Array(bytes)
  const xSign = (copy[31] & 0x80) !== 0
  copy[31] &= 0x7f
  const y = edBytesToLE(copy)
  if (y >= ED_P) return null
  const y2 = edMod(y * y)
  const u = edMod(y2 - 1n)
  const v = edMod(ED_D * y2 + 1n)
  const uv3 = edMod(u * edPow(v, 3n))
  const uv7 = edMod(u * edPow(v, 7n))
  let x = edMod(uv3 * edPow(uv7, (ED_P - 5n) / 8n))
  const vx2 = edMod(v * x * x)
  if (vx2 === edMod(-u)) {
    x = edMod(x * ED_I)
  } else if (vx2 !== u) {
    return null
  }
  if (x === 0n && xSign) return null
  if (((x & 1n) === 1n) !== xSign) x = edMod(-x)
  return [x, y, 1n, edMod(x * y)]
}

function edPointAdd (P, Q) {
  const [X1, Y1, Z1, T1] = P
  const [X2, Y2, Z2, T2] = Q
  const A = edMod((Y1 - X1) * (Y2 - X2))
  const B = edMod((Y1 + X1) * (Y2 + X2))
  const C = edMod(2n * ED_D * T1 * T2)
  const D = edMod(2n * Z1 * Z2)
  const E = edMod(B - A)
  const F = edMod(D - C)
  const G = edMod(D + C)
  const H = edMod(B + A)
  return [edMod(E * F), edMod(G * H), edMod(F * G), edMod(E * H)]
}

function edPointMul (P, s) {
  let R = [0n, 1n, 1n, 0n]
  let Q = P
  let k = s
  while (k > 0n) {
    if (k & 1n) R = edPointAdd(R, Q)
    Q = edPointAdd(Q, Q)
    k >>= 1n
  }
  return R
}

function edPointEqual (P, Q) {
  return edMod(P[0] * Q[2]) === edMod(Q[0] * P[2]) && edMod(P[1] * Q[2]) === edMod(Q[1] * P[2])
}

async function sha512Bytes (data) {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new Error('WebCrypto SHA-512 unavailable')
  const buf = await subtle.digest('SHA-512', data)
  return new Uint8Array(buf)
}

export async function verifyEd25519 (messageBytes, signatureBytes, publicKeyBytes) {
  if (!messageBytes || !signatureBytes || !publicKeyBytes) return false
  if (signatureBytes.length !== 64 || publicKeyBytes.length !== 32) return false
  const Rbytes = signatureBytes.subarray(0, 32)
  const Sbytes = signatureBytes.subarray(32, 64)
  const S = edBytesToLE(Sbytes)
  if (S >= ED_L) return false
  const A = edPointDecode(publicKeyBytes)
  const R = edPointDecode(Rbytes)
  if (!A || !R) return false
  const hInput = new Uint8Array(64 + messageBytes.length)
  hInput.set(Rbytes, 0)
  hInput.set(publicKeyBytes, 32)
  hInput.set(messageBytes, 64)
  const hDigest = await sha512Bytes(hInput)
  const h = edMod(edBytesToLE(hDigest), ED_L)
  const B = [ED_BX, ED_BY, 1n, edMod(ED_BX * ED_BY)]
  const lhs = edPointMul(B, S)
  const rhs = edPointAdd(R, edPointMul(A, h))
  return edPointEqual(lhs, rhs)
}

export async function verifyUpdateNote (text, keys = []) {
  const note = parseUpdateNote(text)
  if (!note) return null
  for (const key of keys) {
    const raw = base64ToUint8(String(key || ''))
    if (!raw || raw.length !== 32 || uint8ToBase64(raw) !== String(key)) continue
    try {
      if (await verifyEd25519(note.signed, note.signature, raw)) {
        return { version: note.version, file: note.file, size: note.size, sha512: note.sha512 }
      }
    } catch {}
  }
  return null
}

/**
 * Android update verification gate matching electron/src/main/updateCheck.js.
 * Active whenever UPDATE_KEYS holds at least one Ed25519 public key. `answered` on `fetchNote`'s error: the release page did answer
 * and there is no note; without it nothing is known (no connection, a busy server).
 */
export function makeAndroidUpdateGate ({ keys = [], fetchNote, hashApk, removeApk = async () => {}, log = () => {} } = {}) {
  const active = Array.isArray(keys) && keys.length > 0
  async function refuse (why) {
    log('update refused:', why)
    await removeApk().catch(() => {})
    return { ok: false, checked: true, why }
  }
  return {
    active,
    /** `later`: not ok, and not refused either: its note could not be read now. The file stays, and is not installed before a check. */
    async verifyDownloaded ({ version, fileName }) {
      if (!active) return { ok: true, checked: false }
      if (!version || !fileName) return refuse('the update names no file or version')
      let text
      try {
        text = await fetchNote(noteAddress(version, fileName))
      } catch (err) {
        const why = `its note could not be read: ${err?.message || err}`
        if (err?.answered) return refuse(why)
        log('update not checked:', why)
        return { ok: false, checked: false, later: true, why }
      }
      const note = await verifyUpdateNote(text, keys)
      if (!note) return refuse('its note is not signed by a key of ours')
      if (note.version !== version) return refuse(`its note is for version ${note.version}, not ${version}`)
      if (note.file !== fileName) return refuse(`its note is for the file ${note.file}`)
      let onDisk
      try {
        onDisk = await hashApk()
      } catch (err) {
        return refuse(`the file could not be read: ${err?.message || err}`)
      }
      if (!onDisk?.ok || onDisk.size !== note.size || String(onDisk.sha512 || '').toLowerCase() !== note.sha512) {
        return refuse('the file is not the one its note describes')
      }
      return { ok: true, checked: true }
    }
  }
}
