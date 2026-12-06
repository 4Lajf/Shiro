/**
 * Shared catalog of built-in, Anime4K v4.0.1, and custom mpv GLSL shader presets.
 * Everyday presets avoid shader jargon and auto-select the matching Anime4K mode
 * from the episode's resolution; individual upstream modes remain available behind
 * an opt-in Advanced toggle.
 */

export const ANIME4K_RELEASE = Object.freeze({
  version: '4.0.1',
  url: 'https://github.com/bloc97/Anime4K/releases/download/v4.0.1/Anime4K_v4.0.zip',
  sha256: '139cd282086457c5adc79caf7b75b8b825091d71c9b54958c18745fea62d7ed7',
  sizeLabel: '776 KB'
})

// Built-in lightweight zero-download mpv GLSL hook (works identically on OpenGL, gpu-next, PC, Android, and TV).
export const BUILTIN_GLSL_SHADERS = Object.freeze({
  'shiru-anime-fast.glsl': `//!HOOK LUMA
//!BIND HOOKED
//!DESC Shiru Light Sharpen v2
vec4 hook() {
  float c = HOOKED_texOff(0).x;
  float n = HOOKED_texOff(vec2(0.0, -1.0)).x;
  float s = HOOKED_texOff(vec2(0.0,  1.0)).x;
  float e = HOOKED_texOff(vec2( 1.0, 0.0)).x;
  float w = HOOKED_texOff(vec2(-1.0, 0.0)).x;
  float blur = 0.25 * (n + s + e + w);
  float edge = c - blur;
  float strength = 0.45 * smoothstep(0.012, 0.06, abs(edge));
  return vec4(clamp(c + edge * strength, 0.0, 1.0), 0.0, 0.0, 1.0);
}
`,
  'shiru-anime-hq.glsl': `//!HOOK LUMA
//!BIND HOOKED
//!DESC Shiru Light Sharpen Plus v2
vec4 hook() {
  float c  = HOOKED_texOff(0).x;
  float n  = HOOKED_texOff(vec2(0.0, -1.0)).x;
  float s  = HOOKED_texOff(vec2(0.0,  1.0)).x;
  float e  = HOOKED_texOff(vec2( 1.0, 0.0)).x;
  float w  = HOOKED_texOff(vec2(-1.0, 0.0)).x;
  float ne = HOOKED_texOff(vec2( 1.0, -1.0)).x;
  float nw = HOOKED_texOff(vec2(-1.0, -1.0)).x;
  float se = HOOKED_texOff(vec2( 1.0,  1.0)).x;
  float sw = HOOKED_texOff(vec2(-1.0,  1.0)).x;
  float avg = (n + s + e + w) * 0.15 + (ne + nw + se + sw) * 0.10;
  float diff = c - avg;
  float sharp = clamp(c + diff * 0.55 * smoothstep(0.01, 0.055, abs(diff)), 0.0, 1.0);
  return vec4(sharp, 0.0, 0.0, 1.0);
}
`
})

// Official bloc97/Anime4K v4.0.1 mpv shader chains by mode and performance tier.
// Upstream resolution guidance: A = 1080p, B = 720p, C = 480p / low-res,
// and A+A / B+B / C+A are stronger restoration variants of each.
export const ANIME4K_MODE_CHAINS = Object.freeze({
  A: Object.freeze({
    label: 'Mode A (1080p)',
    fast: Object.freeze([
      'Anime4K_Clamp_Highlights.glsl',
      'Anime4K_Restore_CNN_M.glsl',
      'Anime4K_Upscale_CNN_x2_M.glsl',
      'Anime4K_AutoDownscalePre_x2.glsl',
      'Anime4K_AutoDownscalePre_x4.glsl',
      'Anime4K_Upscale_CNN_x2_S.glsl'
    ]),
    hq: Object.freeze([
      'Anime4K_Clamp_Highlights.glsl',
      'Anime4K_Restore_CNN_VL.glsl',
      'Anime4K_Upscale_CNN_x2_VL.glsl',
      'Anime4K_AutoDownscalePre_x2.glsl',
      'Anime4K_AutoDownscalePre_x4.glsl',
      'Anime4K_Upscale_CNN_x2_M.glsl'
    ])
  }),
  B: Object.freeze({
    label: 'Mode B (720p)',
    fast: Object.freeze([
      'Anime4K_Clamp_Highlights.glsl',
      'Anime4K_Restore_CNN_Soft_M.glsl',
      'Anime4K_Upscale_CNN_x2_M.glsl',
      'Anime4K_AutoDownscalePre_x2.glsl',
      'Anime4K_AutoDownscalePre_x4.glsl',
      'Anime4K_Upscale_CNN_x2_S.glsl'
    ]),
    hq: Object.freeze([
      'Anime4K_Clamp_Highlights.glsl',
      'Anime4K_Restore_CNN_Soft_VL.glsl',
      'Anime4K_Upscale_CNN_x2_VL.glsl',
      'Anime4K_AutoDownscalePre_x2.glsl',
      'Anime4K_AutoDownscalePre_x4.glsl',
      'Anime4K_Upscale_CNN_x2_M.glsl'
    ])
  }),
  C: Object.freeze({
    label: 'Mode C (480p / Denoise)',
    fast: Object.freeze([
      'Anime4K_Clamp_Highlights.glsl',
      'Anime4K_Upscale_Denoise_CNN_x2_M.glsl',
      'Anime4K_AutoDownscalePre_x2.glsl',
      'Anime4K_AutoDownscalePre_x4.glsl',
      'Anime4K_Upscale_CNN_x2_S.glsl'
    ]),
    hq: Object.freeze([
      'Anime4K_Clamp_Highlights.glsl',
      'Anime4K_Upscale_Denoise_CNN_x2_VL.glsl',
      'Anime4K_AutoDownscalePre_x2.glsl',
      'Anime4K_AutoDownscalePre_x4.glsl',
      'Anime4K_Upscale_CNN_x2_M.glsl'
    ])
  }),
  AA: Object.freeze({
    label: 'Mode A+A (1080p Heavy)',
    fast: Object.freeze([
      'Anime4K_Clamp_Highlights.glsl',
      'Anime4K_Restore_CNN_M.glsl',
      'Anime4K_Upscale_CNN_x2_M.glsl',
      'Anime4K_Restore_CNN_S.glsl',
      'Anime4K_AutoDownscalePre_x2.glsl',
      'Anime4K_AutoDownscalePre_x4.glsl',
      'Anime4K_Upscale_CNN_x2_S.glsl'
    ]),
    hq: Object.freeze([
      'Anime4K_Clamp_Highlights.glsl',
      'Anime4K_Restore_CNN_VL.glsl',
      'Anime4K_Upscale_CNN_x2_VL.glsl',
      'Anime4K_Restore_CNN_M.glsl',
      'Anime4K_AutoDownscalePre_x2.glsl',
      'Anime4K_AutoDownscalePre_x4.glsl',
      'Anime4K_Upscale_CNN_x2_M.glsl'
    ])
  }),
  BB: Object.freeze({
    label: 'Mode B+B (720p Heavy)',
    fast: Object.freeze([
      'Anime4K_Clamp_Highlights.glsl',
      'Anime4K_Restore_CNN_Soft_M.glsl',
      'Anime4K_Upscale_CNN_x2_M.glsl',
      'Anime4K_AutoDownscalePre_x2.glsl',
      'Anime4K_AutoDownscalePre_x4.glsl',
      'Anime4K_Restore_CNN_Soft_S.glsl',
      'Anime4K_Upscale_CNN_x2_S.glsl'
    ]),
    hq: Object.freeze([
      'Anime4K_Clamp_Highlights.glsl',
      'Anime4K_Restore_CNN_Soft_VL.glsl',
      'Anime4K_Upscale_CNN_x2_VL.glsl',
      'Anime4K_AutoDownscalePre_x2.glsl',
      'Anime4K_AutoDownscalePre_x4.glsl',
      'Anime4K_Restore_CNN_Soft_M.glsl',
      'Anime4K_Upscale_CNN_x2_M.glsl'
    ])
  }),
  CA: Object.freeze({
    label: 'Mode C+A (480p Heavy)',
    fast: Object.freeze([
      'Anime4K_Clamp_Highlights.glsl',
      'Anime4K_Upscale_Denoise_CNN_x2_M.glsl',
      'Anime4K_AutoDownscalePre_x2.glsl',
      'Anime4K_AutoDownscalePre_x4.glsl',
      'Anime4K_Restore_CNN_S.glsl',
      'Anime4K_Upscale_CNN_x2_S.glsl'
    ]),
    hq: Object.freeze([
      'Anime4K_Clamp_Highlights.glsl',
      'Anime4K_Upscale_Denoise_CNN_x2_VL.glsl',
      'Anime4K_AutoDownscalePre_x2.glsl',
      'Anime4K_AutoDownscalePre_x4.glsl',
      'Anime4K_Restore_CNN_M.glsl',
      'Anime4K_Upscale_CNN_x2_M.glsl'
    ])
  })
})

export const SHADER_PERFORMANCE_OPTIONS = Object.freeze([
  { id: 'fast', label: 'Fast (laptops, phones & TV)', shortLabel: 'Fast' },
  { id: 'hq', label: 'Best (gaming PC)', shortLabel: 'Best' }
])

/**
 * Full catalog of everyday + opt-in advanced presets.
 * Everyday users only see the 4 core picks (`everyday: true`) plus `custom` once imported.
 */
export const SHADER_PRESETS = Object.freeze([
  {
    id: 'off',
    group: 'Everyday',
    everyday: true,
    advanced: false,
    label: 'Off',
    shortLabel: 'Off',
    gpuLoad: 'None',
    costDots: '○○○',
    requiresAnime4K: false,
    summary: 'Original untouched picture with no extra sharpening or upscaling.',
    bestFor: 'Best for battery life or keeping the exact original look.',
    sharpen: 0,
    builtinFiles: [],
    anime4kFiles: []
  },
  {
    id: 'light-sharpen',
    group: 'Everyday',
    everyday: true,
    advanced: false,
    label: 'Light Sharpen',
    shortLabel: 'Light Sharpen',
    gpuLoad: 'Light',
    costDots: '●○○',
    requiresAnime4K: false,
    summary: 'Gentle built-in edge crispness with zero download.',
    bestFor: 'Safe on phones, Android TVs, and laptops.',
    sharpen: 0,
    builtinFiles: ['shiru-anime-fast.glsl'],
    anime4kFiles: []
  },
  {
    id: 'a4k-auto',
    group: 'Everyday',
    everyday: true,
    advanced: false,
    label: 'Anime4K: Auto',
    shortLabel: 'Anime4K: Auto',
    gpuLoad: 'Medium',
    costDots: '●●○',
    requiresAnime4K: true,
    autoMode: 'standard',
    summary: 'Cleans compression blur and sharpens anime lines for bigger screens. Automatically adapts to 1080p, 720p, or older video.',
    bestFor: 'Recommended everyday choice on PC.',
    sharpen: 0,
    builtinFiles: [],
    anime4kFiles: [...ANIME4K_MODE_CHAINS.A.fast]
  },
  {
    id: 'a4k-heavy',
    group: 'Everyday',
    everyday: true,
    advanced: false,
    label: 'Anime4K: Heavy',
    shortLabel: 'Anime4K: Heavy',
    gpuLoad: 'Heavy',
    costDots: '●●●',
    requiresAnime4K: true,
    autoMode: 'heavy',
    summary: 'Stronger restoration for blurry, older, or low-bitrate episodes.',
    bestFor: 'Older 480p/720p shows or heavily compressed streams on PC.',
    sharpen: 0,
    builtinFiles: [],
    anime4kFiles: [...ANIME4K_MODE_CHAINS.AA.fast]
  },
  {
    id: 'a4k-mode-a',
    group: 'Individual Anime4K Modes',
    everyday: false,
    advanced: true,
    label: 'Anime4K: Mode A (1080p)',
    shortLabel: 'Mode A (1080p)',
    gpuLoad: 'Medium',
    costDots: '●●○',
    requiresAnime4K: true,
    fixedMode: 'A',
    summary: 'Standard Anime4K restoration and upscaling tuned for modern 1080p anime.',
    bestFor: 'Modern 1080p seasonal releases.',
    sharpen: 0,
    builtinFiles: [],
    anime4kFiles: [...ANIME4K_MODE_CHAINS.A.fast]
  },
  {
    id: 'a4k-mode-b',
    group: 'Individual Anime4K Modes',
    everyday: false,
    advanced: true,
    label: 'Anime4K: Mode B (720p)',
    shortLabel: 'Mode B (720p)',
    gpuLoad: 'Medium',
    costDots: '●●○',
    requiresAnime4K: true,
    fixedMode: 'B',
    summary: 'Softer restoration for 720p releases and delicate line art.',
    bestFor: '720p video and older TV transfers.',
    sharpen: 0,
    builtinFiles: [],
    anime4kFiles: [...ANIME4K_MODE_CHAINS.B.fast]
  },
  {
    id: 'a4k-mode-c',
    group: 'Individual Anime4K Modes',
    everyday: false,
    advanced: true,
    label: 'Anime4K: Mode C (480p / Denoise)',
    shortLabel: 'Mode C (480p)',
    gpuLoad: 'Medium',
    costDots: '●●○',
    requiresAnime4K: true,
    fixedMode: 'C',
    summary: 'Upscaling with denoising for 480p/SD sources or video that needs noise cleanup without heavy line sharpening.',
    bestFor: '480p DVD rips or noisy sources.',
    sharpen: 0,
    builtinFiles: [],
    anime4kFiles: [...ANIME4K_MODE_CHAINS.C.fast]
  },
  {
    id: 'a4k-mode-aa',
    group: 'Individual Anime4K Modes',
    everyday: false,
    advanced: true,
    label: 'Anime4K: Mode A+A (1080p Heavy)',
    shortLabel: 'Mode A+A',
    gpuLoad: 'Heavy',
    costDots: '●●●',
    requiresAnime4K: true,
    fixedMode: 'AA',
    summary: 'Double-pass restoration for blurry or heavily compressed 1080p streams.',
    bestFor: 'Low-bitrate 1080p web streams on a capable PC GPU.',
    sharpen: 0,
    builtinFiles: [],
    anime4kFiles: [...ANIME4K_MODE_CHAINS.AA.fast]
  },
  {
    id: 'a4k-mode-bb',
    group: 'Individual Anime4K Modes',
    everyday: false,
    advanced: true,
    label: 'Anime4K: Mode B+B (720p Heavy)',
    shortLabel: 'Mode B+B',
    gpuLoad: 'Heavy',
    costDots: '●●●',
    requiresAnime4K: true,
    fixedMode: 'BB',
    summary: 'Double soft-restoration pass for fuzzy 720p or older shows.',
    bestFor: 'Soft 720p and older anime on a capable PC GPU.',
    sharpen: 0,
    builtinFiles: [],
    anime4kFiles: [...ANIME4K_MODE_CHAINS.BB.fast]
  },
  {
    id: 'a4k-mode-ca',
    group: 'Individual Anime4K Modes',
    everyday: false,
    advanced: true,
    label: 'Anime4K: Mode C+A (480p Heavy)',
    shortLabel: 'Mode C+A',
    gpuLoad: 'Heavy',
    costDots: '●●●',
    requiresAnime4K: true,
    fixedMode: 'CA',
    summary: 'Denoises grain first, then restores and sharpens lines.',
    bestFor: 'Grainy 480p/SD or noisy encodes.',
    sharpen: 0,
    builtinFiles: [],
    anime4kFiles: [...ANIME4K_MODE_CHAINS.CA.fast]
  },
  {
    id: 'custom',
    group: 'Custom Shaders',
    everyday: false,
    advanced: true,
    label: 'Custom Shaders',
    shortLabel: 'Custom Shaders',
    gpuLoad: 'Varies',
    costDots: '●●○',
    requiresAnime4K: false,
    isCustom: true,
    summary: 'Runs your own imported .glsl shader files in order.',
    bestFor: 'Power users importing shaders like FSRCNNX, KrigBilateral, or custom chains.',
    sharpen: 0,
    builtinFiles: [],
    anime4kFiles: []
  }
])

const PRESET_BY_ID = new Map(SHADER_PRESETS.map((p) => [p.id, p]))

const LEGACY_PRESET_MAP = Object.freeze({
  sharpen: 'light-sharpen',
  'anime4k-fast': 'light-sharpen',
  'anime4k-hq': 'light-sharpen',
  'a4k-a-fast': 'a4k-auto',
  'a4k-a-hq': 'a4k-auto',
  'a4k-b-fast': 'a4k-mode-b',
  'a4k-b-hq': 'a4k-mode-b',
  'a4k-c-fast': 'a4k-mode-c',
  'a4k-c-hq': 'a4k-mode-c',
  'a4k-aa-fast': 'a4k-heavy',
  'a4k-bb-fast': 'a4k-mode-bb',
  'a4k-ca-fast': 'a4k-mode-ca'
})

/**
 * Migrate legacy preset IDs cleanly to the simplified catalog.
 * @param {string} id
 * @returns {string}
 */
export function normalizeShaderPresetId (id) {
  const key = String(id || 'off').trim()
  if (PRESET_BY_ID.has(key)) return key
  if (LEGACY_PRESET_MAP[key]) return LEGACY_PRESET_MAP[key]
  return 'off'
}

/**
 * Detect whether a preset ID is an advanced/individual mode (so Settings can auto-reveal Advanced if chosen).
 * @param {string} id
 * @returns {boolean}
 */
export function isAdvancedShaderPreset (id) {
  const preset = getShaderPreset(id)
  return Boolean(preset?.advanced && !preset?.isCustom)
}

/**
 * Look up a shader preset definition by ID (accepts legacy IDs), defaulting cleanly to `off`.
 * @param {string} id
 */
export function getShaderPreset (id) {
  const normalized = normalizeShaderPresetId(id)
  return PRESET_BY_ID.get(normalized) || SHADER_PRESETS[0]
}

/**
 * Pick the upstream Anime4K mode key from episode height when using `a4k-auto` or `a4k-heavy`.
 * @param {'standard' | 'heavy'} autoMode
 * @param {number} [videoHeight]
 * @returns {'A' | 'B' | 'C' | 'AA' | 'BB' | 'CA'}
 */
export function pickAutoAnime4KMode (autoMode, videoHeight = 1080) {
  const h = Number(videoHeight) || 1080
  if (autoMode === 'heavy') {
    if (h >= 900) return 'AA'
    if (h >= 600) return 'BB'
    return 'CA'
  }
  if (h >= 900) return 'A'
  if (h >= 600) return 'B'
  return 'C'
}

/**
 * Resolve any preset ID + performance tier + video height into its concrete shader file list and display metadata.
 * @param {string} presetId
 * @param {{ quality?: 'fast' | 'hq', videoHeight?: number }} [opts]
 */
export function resolveShaderPresetSpec (presetId, { quality = 'fast', videoHeight = 1080 } = {}) {
  const raw = String(presetId || 'off')
  const preset = getShaderPreset(raw)
  // Legacy `-hq` IDs keep `hq` quality if caller didn't explicitly pass a tier.
  const tier = quality === 'hq' || (!quality && /-hq$/.test(raw)) ? 'hq' : 'fast'

  if (!preset.requiresAnime4K) {
    return {
      preset,
      modeKey: null,
      modeLabel: '',
      tier,
      anime4kFiles: [],
      builtinFiles: preset.builtinFiles || [],
      sharpen: Number(preset.sharpen) || 0,
      requiresAnime4K: false,
      isHeavy: false
    }
  }

  const modeKey = preset.autoMode
    ? pickAutoAnime4KMode(preset.autoMode, videoHeight)
    : (preset.fixedMode || 'A')
  const modeDef = ANIME4K_MODE_CHAINS[modeKey] || ANIME4K_MODE_CHAINS.A
  const files = tier === 'hq' ? modeDef.hq : modeDef.fast
  const isHeavy = tier === 'hq' || modeKey.length === 2

  return {
    preset,
    modeKey,
    modeLabel: modeDef.label,
    tier,
    anime4kFiles: [...files],
    builtinFiles: [],
    sharpen: 0,
    requiresAnime4K: true,
    isHeavy
  }
}

/**
 * Return the list of presets to show in Settings or the in-player quick switcher.
 * @param {{ showAdvanced?: boolean, hasCustomShaders?: boolean }} [opts]
 */
export function getVisibleShaderPresets ({ showAdvanced = false, hasCustomShaders = false } = {}) {
  return SHADER_PRESETS.filter((p) => {
    if (p.everyday) return true
    if (p.isCustom) return Boolean(showAdvanced || hasCustomShaders)
    return Boolean(showAdvanced)
  })
}

/**
 * Extract the human-readable `//!DESC ...` line from an mpv GLSL shader file, if present.
 * @param {string} content
 * @returns {string}
 */
export function parseGlslDescription (content) {
  const text = String(content || '')
  const match = text.match(/^\s*\/\/!DESC\s+(.+?)\s*$/m)
  return match ? match[1].trim().slice(0, 120) : ''
}

/**
 * Validate that text looks like a legitimate mpv GLSL shader hook (and not binary/garbage).
 * @param {string} content
 * @returns {boolean}
 */
export function isValidGlslShaderText (content) {
  if (typeof content !== 'string') return false
  const trimmed = content.trim()
  if (trimmed.length < 16 || trimmed.length > 4 * 1024 * 1024) return false
  if (trimmed.includes('\0')) return false
  return /\/\/!HOOK\b/.test(trimmed) || /\bvec4\s+hook\s*\(/.test(trimmed)
}
