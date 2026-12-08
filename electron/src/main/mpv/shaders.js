import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import zlib from 'node:zlib'
import {
  ANIME4K_RELEASE,
  BUILTIN_GLSL_SHADERS,
  resolveShaderPresetSpec,
  parseGlslDescription,
  isValidGlslShaderText
} from '../../../../common/modules/player/shaders.js'

const MAX_SHADER_BYTES = 4 * 1024 * 1024
const MAX_ZIP_ENTRIES = 128

function sanitizeShaderFilename (rawName) {
  const base = path.basename(String(rawName || '')).replace(/[^\w.\-() ]+/g, '_').trim()
  if (!base || base === '.' || base === '..') return ''
  const ext = path.extname(base).toLowerCase()
  if (ext !== '.glsl' && ext !== '.hook') return ''
  return base.slice(0, 120)
}

/**
 * Pure-Node ZIP reader that extracts only safe, top-level `.glsl` / `.hook` text entries.
 * Supports STORED (0) and DEFLATE (8) compression with strict bounds checks.
 * @param {Buffer} buf
 * @returns {Array<{ name: string, content: Buffer }>}
 */
export function extractGlslFilesFromZip (buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) {
    throw new Error('Archive is empty or truncated')
  }
  // Locate End of Central Directory (EOCD) signature 0x06054b50 from the end of the buffer.
  const minOffset = Math.max(0, buf.length - 65557)
  let eocdOffset = -1
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i
      break
    }
  }
  if (eocdOffset < 0) throw new Error('Invalid ZIP archive (missing EOCD)')

  const totalEntries = buf.readUInt16LE(eocdOffset + 10)
  const cdSize = buf.readUInt32LE(eocdOffset + 12)
  const cdOffset = buf.readUInt32LE(eocdOffset + 16)
  if (totalEntries > MAX_ZIP_ENTRIES || cdOffset + cdSize > buf.length) {
    throw new Error('ZIP central directory is invalid or too large')
  }

  const out = []
  let ptr = cdOffset
  for (let i = 0; i < totalEntries; i++) {
    if (ptr + 46 > buf.length || buf.readUInt32LE(ptr) !== 0x02014b50) {
      throw new Error('Corrupt ZIP central directory entry')
    }
    const compression = buf.readUInt16LE(ptr + 10)
    const compressedSize = buf.readUInt32LE(ptr + 20)
    const uncompressedSize = buf.readUInt32LE(ptr + 24)
    const nameLen = buf.readUInt16LE(ptr + 28)
    const extraLen = buf.readUInt16LE(ptr + 30)
    const commentLen = buf.readUInt16LE(ptr + 32)
    const localHeaderOffset = buf.readUInt32LE(ptr + 42)
    const rawEntryName = buf.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8')
    ptr += 46 + nameLen + extraLen + commentLen

    // Skip directories and non-GLSL files.
    if (rawEntryName.endsWith('/')) continue
    const safeName = sanitizeShaderFilename(rawEntryName)
    if (!safeName) continue
    if (uncompressedSize <= 0 || uncompressedSize > MAX_SHADER_BYTES) continue

    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`Corrupt local header for ${safeName}`)
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26)
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28)
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen
    const dataEnd = dataStart + compressedSize
    if (dataEnd > buf.length) throw new Error(`Truncated data for ${safeName}`)

    const rawData = buf.subarray(dataStart, dataEnd)
    let content
    if (compression === 0) {
      content = Buffer.from(rawData)
    } else if (compression === 8) {
      content = zlib.inflateRawSync(rawData, { maxOutputLength: MAX_SHADER_BYTES })
    } else {
      continue
    }
    out.push({ name: safeName, content })
  }
  return out
}

/**
 * Manage Shiru's built-in, Anime4K v4.0.1, and custom user `.glsl` shaders in a single directory.
 * @param {string} rootDir
 * @param {{ bundledAnime4kDir?: string }} [opts]
 */
export function createShaderManager (rootDir, { bundledAnime4kDir = '' } = {}) {
  const shaderRoot = path.resolve(rootDir)
  const builtinDir = path.join(shaderRoot, 'builtin')
  const anime4kDir = path.join(shaderRoot, 'anime4k')
  const customDir = path.join(shaderRoot, 'custom')
  const bundledDir = bundledAnime4kDir ? path.resolve(bundledAnime4kDir) : ''
  let bundledSynced = false
  let userRemovedBundled = false

  function ensureDirs () {
    fs.mkdirSync(builtinDir, { recursive: true })
    fs.mkdirSync(anime4kDir, { recursive: true })
    fs.mkdirSync(customDir, { recursive: true })
  }

  function hasBundledAnime4K () {
    return Boolean(bundledDir && fs.existsSync(path.join(bundledDir, 'Anime4K_Clamp_Highlights.glsl')))
  }

  function ensureBundledAnime4K () {
    if (!bundledDir || userRemovedBundled) return
    if (bundledSynced && fs.existsSync(path.join(anime4kDir, 'Anime4K_Clamp_Highlights.glsl'))) return
    try {
      if (!fs.existsSync(bundledDir)) return
      const entries = listGlslInDir(bundledDir)
      if (!entries.length) return
      fs.mkdirSync(anime4kDir, { recursive: true })
      for (const name of entries) {
        const dest = path.join(anime4kDir, name)
        if (!fs.existsSync(dest)) {
          fs.copyFileSync(path.join(bundledDir, name), dest)
        }
      }
      bundledSynced = true
    } catch {}
  }

  function ensureBuiltinShader (filename) {
    const source = BUILTIN_GLSL_SHADERS[filename]
    if (!source) return ''
    try {
      fs.mkdirSync(builtinDir, { recursive: true })
      const filePath = path.join(builtinDir, filename)
      let current = ''
      try {
        if (fs.existsSync(filePath)) current = fs.readFileSync(filePath, 'utf8')
      } catch {}
      if (current !== source) fs.writeFileSync(filePath, source, 'utf8')
      return filePath
    } catch {
      return ''
    }
  }

  function listGlslInDir (dir) {
    try {
      if (!fs.existsSync(dir)) return []
      return fs.readdirSync(dir)
        .filter((f) => /\.(glsl|hook)$/i.test(f))
        .sort((a, b) => a.localeCompare(b))
    } catch {
      return []
    }
  }

  function listShaders () {
    ensureDirs()
    ensureBundledAnime4K()
    const a4kFiles = listGlslInDir(anime4kDir)
    const customFiles = listGlslInDir(customDir).map((name) => {
      const fullPath = path.join(customDir, name)
      let size = 0
      let desc = ''
      try {
        const st = fs.statSync(fullPath)
        size = st.size
        const head = fs.readFileSync(fullPath, 'utf8').slice(0, 2048)
        desc = parseGlslDescription(head)
      } catch {}
      return { name, size, desc }
    })

    // Consider Anime4K installed when the core Mode A/B/C shaders are present.
    const anime4kInstalled = a4kFiles.includes('Anime4K_Clamp_Highlights.glsl') &&
      a4kFiles.includes('Anime4K_Restore_CNN_M.glsl') &&
      a4kFiles.includes('Anime4K_Upscale_CNN_x2_M.glsl')

    return {
      ok: true,
      supported: true,
      shaderDir: shaderRoot,
      anime4kInstalled,
      anime4kBundled: hasBundledAnime4K(),
      anime4kCount: a4kFiles.length,
      anime4kVersion: ANIME4K_RELEASE.version,
      anime4kFiles: a4kFiles,
      customShaders: customFiles
    }
  }

  /**
   * Download (or verify provided buffer of) the official Anime4K v4.0.1 zip and install its `.glsl` shaders.
   * @param {{ fetchImpl?: typeof fetch, archiveBuffer?: Buffer }} [opts]
   */
  async function installAnime4K ({ fetchImpl = globalThis.fetch, archiveBuffer = null } = {}) {
    ensureDirs()
    let zipBuf = archiveBuffer
    if (!zipBuf) {
      if (typeof fetchImpl !== 'function') {
        return { ok: false, error: 'Fetch is unavailable in this environment' }
      }
      const fetchOpts = {
        headers: { 'User-Agent': 'Shiru-ShaderManager' },
        redirect: 'follow'
      }
      if (typeof AbortSignal?.timeout === 'function') fetchOpts.signal = AbortSignal.timeout(25000)
      const res = await fetchImpl(ANIME4K_RELEASE.url, fetchOpts)
      if (!res.ok) {
        return { ok: false, error: `Could not download Anime4K (HTTP ${res.status})` }
      }
      zipBuf = Buffer.from(await res.arrayBuffer())
    }

    const actualSha = crypto.createHash('sha256').update(zipBuf).digest('hex')
    if (actualSha !== ANIME4K_RELEASE.sha256) {
      return {
        ok: false,
        error: `Anime4K checksum mismatch (expected ${ANIME4K_RELEASE.sha256.slice(0, 12)}…, got ${actualSha.slice(0, 12)}…)`
      }
    }

    const entries = extractGlslFilesFromZip(zipBuf)
    if (!entries.length) {
      return { ok: false, error: 'Downloaded archive contained no .glsl shaders' }
    }
    let written = 0
    for (const entry of entries) {
      const text = entry.content.toString('utf8')
      if (!isValidGlslShaderText(text)) continue
      fs.writeFileSync(path.join(anime4kDir, entry.name), entry.content)
      written++
    }
    if (!written) {
      return { ok: false, error: 'No valid mpv GLSL hooks were found in the Anime4K archive' }
    }
    return { ...listShaders(), installedCount: written }
  }

  function removeAnime4K () {
    userRemovedBundled = true
    bundledSynced = false
    try {
      fs.rmSync(anime4kDir, { recursive: true, force: true })
    } catch {}
    ensureDirs()
    return listShaders()
  }

  /**
   * Import one or more `.glsl`/`.hook` files from disk into Shiru's custom shader directory.
   * @param {string[]} filePaths
   */
  function importShaderFiles (filePaths = []) {
    ensureDirs()
    const imported = []
    const rejected = []
    for (const srcPath of filePaths || []) {
      const safeName = sanitizeShaderFilename(srcPath)
      if (!safeName) {
        rejected.push({ file: path.basename(String(srcPath || '')), reason: 'Not a .glsl or .hook file' })
        continue
      }
      try {
        const st = fs.statSync(srcPath)
        if (!st.isFile() || st.size > MAX_SHADER_BYTES) {
          rejected.push({ file: safeName, reason: 'File is empty or larger than 4 MB' })
          continue
        }
        const content = fs.readFileSync(srcPath, 'utf8')
        if (!isValidGlslShaderText(content)) {
          rejected.push({ file: safeName, reason: 'File does not look like an mpv GLSL shader (missing //!HOOK)' })
          continue
        }
        fs.writeFileSync(path.join(customDir, safeName), content, 'utf8')
        imported.push(safeName)
      } catch (err) {
        rejected.push({ file: safeName, reason: err?.message || 'Could not read file' })
      }
    }
    return { ...listShaders(), imported, rejected }
  }

  function deleteCustomShader (name) {
    const safeName = sanitizeShaderFilename(name)
    if (!safeName) return { ...listShaders(), deleted: false }
    const target = path.join(customDir, safeName)
    if (path.dirname(path.resolve(target)) !== path.resolve(customDir)) {
      return { ...listShaders(), deleted: false }
    }
    try {
      fs.rmSync(target, { force: true })
    } catch {}
    return { ...listShaders(), deleted: true }
  }

  /**
   * Resolve a preset ID (and optional ordered custom shader filenames + quality/height) into mpv shader paths + sharpen amount.
   * @param {string} presetId
   * @param {string[]} [customShaderNames]
   * @param {{ quality?: 'fast' | 'hq', videoHeight?: number }} [opts]
   * @returns {{ presetId: string, modeLabel: string, sharpen: number, files: string[], missingAnime4K: boolean }}
   */
  function resolveShaderChain (presetId, customShaderNames = [], opts = {}) {
    const spec = resolveShaderPresetSpec(presetId, opts)
    const preset = spec.preset
    if (preset.id === 'off') {
      return { presetId: 'off', modeLabel: '', sharpen: 0, files: [], missingAnime4K: false }
    }
    if (preset.isCustom) {
      ensureDirs()
      const files = []
      for (const raw of customShaderNames || []) {
        const safe = sanitizeShaderFilename(raw)
        if (!safe) continue
        const customPath = path.join(customDir, safe)
        if (fs.existsSync(customPath)) {
          files.push(customPath)
          continue
        }
        const a4kPath = path.join(anime4kDir, safe)
        if (fs.existsSync(a4kPath)) files.push(a4kPath)
      }
      return { presetId: 'custom', modeLabel: 'Custom', sharpen: 0, files, missingAnime4K: false }
    }
    if (spec.requiresAnime4K) {
      ensureBundledAnime4K()
      const files = spec.anime4kFiles.map((f) => path.join(anime4kDir, f)).filter((p) => fs.existsSync(p))
      if (files.length === spec.anime4kFiles.length) {
        return { presetId: preset.id, modeLabel: spec.modeLabel, sharpen: 0, files, missingAnime4K: false }
      }
      // Graceful fallback when Anime4K is not installed yet (same light shader as Android).
      const fallback = ensureBuiltinShader('shiru-anime-fast.glsl')
      return {
        presetId: preset.id,
        modeLabel: 'Light Sharpen (Anime4K not installed)',
        sharpen: 0,
        files: fallback ? [fallback] : [],
        missingAnime4K: true
      }
    }
    const files = (spec.builtinFiles || []).map((f) => ensureBuiltinShader(f)).filter(Boolean)
    return {
      presetId: preset.id,
      modeLabel: preset.shortLabel,
      sharpen: Number(spec.sharpen) || 0,
      files,
      missingAnime4K: false
    }
  }

  return {
    shaderRoot,
    listShaders,
    installAnime4K,
    removeAnime4K,
    importShaderFiles,
    deleteCustomShader,
    resolveShaderChain
  }
}
