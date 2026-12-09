import fs from 'node:fs'
import path from 'node:path'
import {
  ANIME4K_RELEASE,
  BUILTIN_GLSL_SHADERS,
  resolveShaderPresetSpec,
  parseGlslDescription,
  isValidGlslShaderText
} from '../../../../common/modules/player/shaders.js'

const MAX_SHADER_BYTES = 4 * 1024 * 1024

function sanitizeShaderFilename (rawName) {
  const base = path.basename(String(rawName || '')).replace(/[^\w.\-() ]+/g, '_').trim()
  if (!base || base === '.' || base === '..') return ''
  const ext = path.extname(base).toLowerCase()
  if (ext !== '.glsl' && ext !== '.hook') return ''
  return base.slice(0, 120)
}

/**
 * Manage Shiru's built-in, bundled Anime4K v4.0.1, and custom user `.glsl` shaders in a single directory.
 * @param {string} rootDir
 * @param {{ bundledAnime4kDir?: string }} [options]
 */
export function createShaderManager (rootDir, { bundledAnime4kDir = '' } = {}) {
  const shaderRoot = path.resolve(rootDir)
  const builtinDir = path.join(shaderRoot, 'builtin')
  const anime4kDir = path.join(shaderRoot, 'anime4k')
  const customDir = path.join(shaderRoot, 'custom')
  const bundledDir = bundledAnime4kDir ? path.resolve(bundledAnime4kDir) : ''
  let bundledSynced = false

  function ensureDirs () {
    fs.mkdirSync(builtinDir, { recursive: true })
    fs.mkdirSync(anime4kDir, { recursive: true })
    fs.mkdirSync(customDir, { recursive: true })
  }

  function hasCoreAnime4K (dir) {
    if (!dir) return false
    try {
      return fs.existsSync(path.join(dir, 'Anime4K_Clamp_Highlights.glsl')) &&
        fs.existsSync(path.join(dir, 'Anime4K_Restore_CNN_M.glsl')) &&
        fs.existsSync(path.join(dir, 'Anime4K_Upscale_CNN_x2_M.glsl'))
    } catch {
      return false
    }
  }

  function ensureBundledAnime4K () {
    if (!bundledDir) return
    if (bundledSynced && hasCoreAnime4K(anime4kDir)) return
    try {
      if (!fs.existsSync(bundledDir)) return
      ensureDirs()
      const entries = fs.readdirSync(bundledDir).filter((f) => /\.(glsl|hook)$/i.test(f))
      if (!entries.length) return
      for (const name of entries) {
        const safe = sanitizeShaderFilename(name)
        if (!safe) continue
        const dest = path.join(anime4kDir, safe)
        if (!fs.existsSync(dest)) {
          fs.copyFileSync(path.join(bundledDir, name), dest)
        }
      }
      bundledSynced = hasCoreAnime4K(anime4kDir)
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
    const a4kSet = new Set([...listGlslInDir(anime4kDir), ...(bundledDir ? listGlslInDir(bundledDir) : [])])
    const a4kFiles = [...a4kSet].sort((a, b) => a.localeCompare(b))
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

    const anime4kInstalled = a4kFiles.includes('Anime4K_Clamp_Highlights.glsl') &&
      a4kFiles.includes('Anime4K_Restore_CNN_M.glsl') &&
      a4kFiles.includes('Anime4K_Upscale_CNN_x2_M.glsl')

    return {
      ok: true,
      supported: true,
      shaderDir: shaderRoot,
      anime4kInstalled,
      anime4kCount: a4kFiles.length,
      anime4kVersion: ANIME4K_RELEASE.version,
      anime4kFiles: a4kFiles,
      customShaders: customFiles
    }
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

  function resolveAnime4KFilePath (filename) {
    const safe = sanitizeShaderFilename(filename)
    if (!safe) return ''
    const inUserDir = path.join(anime4kDir, safe)
    if (fs.existsSync(inUserDir)) return inUserDir
    if (bundledDir) {
      const inBundled = path.join(bundledDir, safe)
      if (fs.existsSync(inBundled)) return inBundled
    }
    return ''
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
      ensureBundledAnime4K()
      const files = []
      for (const raw of customShaderNames || []) {
        const safe = sanitizeShaderFilename(raw)
        if (!safe) continue
        const customPath = path.join(customDir, safe)
        if (fs.existsSync(customPath)) {
          files.push(customPath)
          continue
        }
        const a4kPath = resolveAnime4KFilePath(safe)
        if (a4kPath) files.push(a4kPath)
      }
      return { presetId: 'custom', modeLabel: 'Custom', sharpen: 0, files, missingAnime4K: false }
    }
    if (spec.requiresAnime4K) {
      ensureBundledAnime4K()
      const files = spec.anime4kFiles.map((f) => resolveAnime4KFilePath(f)).filter(Boolean)
      if (files.length === spec.anime4kFiles.length) {
        return { presetId: preset.id, modeLabel: spec.modeLabel, sharpen: 0, files, missingAnime4K: false }
      }
      // Graceful fallback if bundled shaders are unavailable in a stripped environment.
      const fallback = ensureBuiltinShader('shiru-anime-fast.glsl')
      return {
        presetId: preset.id,
        modeLabel: 'Light Sharpen',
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
    importShaderFiles,
    deleteCustomShader,
    resolveShaderChain
  }
}
