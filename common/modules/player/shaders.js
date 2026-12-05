/**
 * Shared catalog of built-in, Anime4K v4.0.1, and custom mpv GLSL shader presets.
 * Descriptions are written in plain language so users can pick a preset without
 * memorizing Anime4K mode letters or mpv shader flags.
 */

export const ANIME4K_RELEASE = Object.freeze({
  version: '4.0.1',
  url: 'https://github.com/bloc97/Anime4K/releases/download/v4.0.1/Anime4K_v4.0.zip',
  sha256: '139cd282086457c5adc79caf7b75b8b825091d71c9b54958c18745fea62d7ed7',
  sizeLabel: '776 KB'
})

// Built-in lightweight zero-download mpv GLSL hooks.
export const BUILTIN_GLSL_SHADERS = Object.freeze({
  'shiru-anime-fast.glsl': `//!HOOK LUMA
//!BIND HOOKED
//!DESC Shiru Quick Line Clarity
vec4 hook() {
  float c = HOOKED_texOff(0).x;
  float n = HOOKED_texOff(vec2(0.0, -1.0)).x;
  float s = HOOKED_texOff(vec2(0.0,  1.0)).x;
  float e = HOOKED_texOff(vec2( 1.0, 0.0)).x;
  float w = HOOKED_texOff(vec2(-1.0, 0.0)).x;
  float blur = 0.25 * (n + s + e + w);
  float edge = c - blur;
  float strength = 0.42 * smoothstep(0.012, 0.06, abs(edge));
  return vec4(clamp(c + edge * strength, 0.0, 1.0), 0.0, 0.0, 1.0);
}
`,
  'shiru-anime-hq.glsl': `//!HOOK LUMA
//!BIND HOOKED
//!DESC Shiru Quick Line Darken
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
  float sharp = clamp(c + diff * 0.65 * smoothstep(0.01, 0.055, abs(diff)), 0.0, 1.0);
  float lineDark = max(0.0, avg - c);
  float outLuma = clamp(sharp - lineDark * 0.14 * smoothstep(0.04, 0.16, lineDark), 0.0, 1.0);
  return vec4(outLuma, 0.0, 0.0, 1.0);
}
`
})

/**
 * Every video enhancement preset with plain-language explanations and exact mpv shader chains.
 * Official Anime4K Mode A/B/C/A+A/B+B/C+A chains match bloc97/Anime4K v4.0.1 mpv templates.
 */
export const SHADER_PRESETS = Object.freeze([
  {
    id: 'off',
    group: 'Built-in',
    label: 'Original (Off)',
    shortLabel: 'Off',
    gpuLoad: 'None',
    requiresAnime4K: false,
    summary: 'Plays the video exactly as encoded, with no extra sharpening or upscaling.',
    bestFor: 'Native resolution playback or saving battery.',
    sharpen: 0,
    builtinFiles: [],
    anime4kFiles: []
  },
  {
    id: 'sharpen',
    group: 'Built-in',
    label: 'Crisp Sharpen',
    shortLabel: 'Crisp Sharpen',
    gpuLoad: 'Light',
    requiresAnime4K: false,
    summary: 'Subtle built-in sharpening filter. Makes soft edges slightly crisper with almost no extra GPU work.',
    bestFor: 'Any device (including TVs & phones) when you just want a light sharpness boost.',
    sharpen: 0.4,
    builtinFiles: [],
    anime4kFiles: []
  },
  {
    id: 'anime4k-fast',
    group: 'Built-in',
    label: 'Quick Line Clarity (Built-in)',
    shortLabel: 'Quick Clarity',
    gpuLoad: 'Light',
    requiresAnime4K: false,
    summary: 'Lightweight edge-clarity GLSL shader built into Shiru. Gently sharpens anime outlines with zero extra downloads.',
    bestFor: 'Integrated GPUs, phones, and TVs when you want cleaner anime lines right away.',
    sharpen: 0.15,
    builtinFiles: ['shiru-anime-fast.glsl'],
    anime4kFiles: []
  },
  {
    id: 'anime4k-hq',
    group: 'Built-in',
    label: 'Quick Line Darken (Built-in)',
    shortLabel: 'Quick Line Darken',
    gpuLoad: 'Light',
    requiresAnime4K: false,
    summary: 'Built-in GLSL shader that sharpens edges and lightly deepens dark ink lines for extra pop.',
    bestFor: 'Slightly washed-out or soft encodes without needing Anime4K.',
    sharpen: 0.1,
    builtinFiles: ['shiru-anime-hq.glsl'],
    anime4kFiles: []
  },
  {
    id: 'a4k-a-fast',
    group: 'Anime4K v4 (Balanced)',
    label: 'Anime4K: Modern 1080p — Balanced (Mode A)',
    shortLabel: 'Anime4K 1080p (Balanced)',
    gpuLoad: 'Medium',
    requiresAnime4K: true,
    summary: 'Best all-round Anime4K preset. Cleans compression blur and sharpens lines while upscaling to your screen.',
    bestFor: 'Most modern 1080p seasonal anime on laptops, desktops, or fast Android devices.',
    sharpen: 0,
    builtinFiles: [],
    anime4kFiles: [
      'Anime4K_Clamp_Highlights.glsl',
      'Anime4K_Restore_CNN_M.glsl',
      'Anime4K_Upscale_CNN_x2_M.glsl',
      'Anime4K_AutoDownscalePre_x2.glsl',
      'Anime4K_AutoDownscalePre_x4.glsl',
      'Anime4K_Upscale_CNN_x2_S.glsl'
    ]
  },
  {
    id: 'a4k-b-fast',
    group: 'Anime4K v4 (Balanced)',
    label: 'Anime4K: Soft / 720p & Older — Balanced (Mode B)',
    shortLabel: 'Anime4K Soft/720p (Balanced)',
    gpuLoad: 'Medium',
    requiresAnime4K: true,
    summary: 'Gentler restoration that cleans compression noise and aliasing without making lines look overly sharp.',
    bestFor: '720p streams, older anime, or shows with delicate shading and softer line art.',
    sharpen: 0,
    builtinFiles: [],
    anime4kFiles: [
      'Anime4K_Clamp_Highlights.glsl',
      'Anime4K_Restore_CNN_Soft_M.glsl',
      'Anime4K_Upscale_CNN_x2_M.glsl',
      'Anime4K_AutoDownscalePre_x2.glsl',
      'Anime4K_AutoDownscalePre_x4.glsl',
      'Anime4K_Upscale_CNN_x2_S.glsl'
    ]
  },
  {
    id: 'a4k-c-fast',
    group: 'Anime4K v4 (Balanced)',
    label: 'Anime4K: Clean Blu-ray / Denoise — Balanced (Mode C)',
    shortLabel: 'Anime4K Blu-ray (Balanced)',
    gpuLoad: 'Medium',
    requiresAnime4K: true,
    summary: 'Lightly denoises and upscales already-clean high-quality sources without altering the original line style.',
    bestFor: 'Clean Blu-ray rips and high-bitrate releases that already look sharp.',
    sharpen: 0,
    builtinFiles: [],
    anime4kFiles: [
      'Anime4K_Clamp_Highlights.glsl',
      'Anime4K_Upscale_Denoise_CNN_x2_M.glsl',
      'Anime4K_AutoDownscalePre_x2.glsl',
      'Anime4K_AutoDownscalePre_x4.glsl',
      'Anime4K_Upscale_CNN_x2_S.glsl'
    ]
  },
  {
    id: 'a4k-a-hq',
    group: 'Anime4K v4 (High Quality)',
    label: 'Anime4K: Modern 1080p — High Quality (Mode A HQ)',
    shortLabel: 'Anime4K 1080p (HQ)',
    gpuLoad: 'Heavy',
    requiresAnime4K: true,
    summary: 'Uses the larger neural restoration models for cleaner details and sharper upscaling on modern 1080p anime.',
    bestFor: 'Desktop PCs with a dedicated GPU (GTX 1060 / RX 580 / Apple Silicon or newer).',
    sharpen: 0,
    builtinFiles: [],
    anime4kFiles: [
      'Anime4K_Clamp_Highlights.glsl',
      'Anime4K_Restore_CNN_VL.glsl',
      'Anime4K_Upscale_CNN_x2_VL.glsl',
      'Anime4K_AutoDownscalePre_x2.glsl',
      'Anime4K_AutoDownscalePre_x4.glsl',
      'Anime4K_Upscale_CNN_x2_M.glsl'
    ]
  },
  {
    id: 'a4k-b-hq',
    group: 'Anime4K v4 (High Quality)',
    label: 'Anime4K: Soft / 720p & Older — High Quality (Mode B HQ)',
    shortLabel: 'Anime4K Soft/720p (HQ)',
    gpuLoad: 'Heavy',
    requiresAnime4K: true,
    summary: 'High-detail soft restoration that repairs older or 720p video while keeping fine textures natural.',
    bestFor: 'Dedicated GPUs watching older TV rips, 720p encodes, or painterly art styles.',
    sharpen: 0,
    builtinFiles: [],
    anime4kFiles: [
      'Anime4K_Clamp_Highlights.glsl',
      'Anime4K_Restore_CNN_Soft_VL.glsl',
      'Anime4K_Upscale_CNN_x2_VL.glsl',
      'Anime4K_AutoDownscalePre_x2.glsl',
      'Anime4K_AutoDownscalePre_x4.glsl',
      'Anime4K_Upscale_CNN_x2_M.glsl'
    ]
  },
  {
    id: 'a4k-c-hq',
    group: 'Anime4K v4 (High Quality)',
    label: 'Anime4K: Clean Blu-ray / Denoise — High Quality (Mode C HQ)',
    shortLabel: 'Anime4K Blu-ray (HQ)',
    gpuLoad: 'Heavy',
    requiresAnime4K: true,
    summary: 'Maximum-clarity neural upscaling and subtle denoising for pristine sources on a strong GPU.',
    bestFor: 'Clean 1080p Blu-ray rips displayed on 1440p or 4K monitors.',
    sharpen: 0,
    builtinFiles: [],
    anime4kFiles: [
      'Anime4K_Clamp_Highlights.glsl',
      'Anime4K_Upscale_Denoise_CNN_x2_VL.glsl',
      'Anime4K_AutoDownscalePre_x2.glsl',
      'Anime4K_AutoDownscalePre_x4.glsl',
      'Anime4K_Upscale_CNN_x2_M.glsl'
    ]
  },
  {
    id: 'a4k-aa-fast',
    group: 'Anime4K v4 (Strong Fix)',
    label: 'Anime4K: Rescue Blurry Streams (Mode A+A)',
    shortLabel: 'Anime4K Blurry Fix (A+A)',
    gpuLoad: 'Heavy',
    requiresAnime4K: true,
    summary: 'Runs line restoration twice to rescue heavily compressed or blurry web streams. Makes lines noticeably bolder.',
    bestFor: 'Low-bitrate web encodes or blurry shows that need aggressive sharpening.',
    sharpen: 0,
    builtinFiles: [],
    anime4kFiles: [
      'Anime4K_Clamp_Highlights.glsl',
      'Anime4K_Restore_CNN_M.glsl',
      'Anime4K_Upscale_CNN_x2_M.glsl',
      'Anime4K_Restore_CNN_S.glsl',
      'Anime4K_AutoDownscalePre_x2.glsl',
      'Anime4K_AutoDownscalePre_x4.glsl',
      'Anime4K_Upscale_CNN_x2_S.glsl'
    ]
  },
  {
    id: 'a4k-bb-fast',
    group: 'Anime4K v4 (Strong Fix)',
    label: 'Anime4K: Rescue Soft / 480p Anime (Mode B+B)',
    shortLabel: 'Anime4K 480p Fix (B+B)',
    gpuLoad: 'Heavy',
    requiresAnime4K: true,
    summary: 'Double soft-restoration pass designed for older 480p/DVD or very fuzzy 720p anime.',
    bestFor: 'Classic SD / 480p anime and noisy older transfers.',
    sharpen: 0,
    builtinFiles: [],
    anime4kFiles: [
      'Anime4K_Clamp_Highlights.glsl',
      'Anime4K_Restore_CNN_Soft_M.glsl',
      'Anime4K_Upscale_CNN_x2_M.glsl',
      'Anime4K_AutoDownscalePre_x2.glsl',
      'Anime4K_AutoDownscalePre_x4.glsl',
      'Anime4K_Restore_CNN_Soft_S.glsl',
      'Anime4K_Upscale_CNN_x2_S.glsl'
    ]
  },
  {
    id: 'a4k-ca-fast',
    group: 'Anime4K v4 (Strong Fix)',
    label: 'Anime4K: Denoise + Sharp Lines (Mode C+A)',
    shortLabel: 'Anime4K Denoise + Sharp (C+A)',
    gpuLoad: 'Heavy',
    requiresAnime4K: true,
    summary: 'Cleans video grain and noise first, then sharpens and restores anime lines.',
    bestFor: 'Grainy or noisy encodes where you still want crisp outlines.',
    sharpen: 0,
    builtinFiles: [],
    anime4kFiles: [
      'Anime4K_Clamp_Highlights.glsl',
      'Anime4K_Upscale_Denoise_CNN_x2_M.glsl',
      'Anime4K_AutoDownscalePre_x2.glsl',
      'Anime4K_AutoDownscalePre_x4.glsl',
      'Anime4K_Restore_CNN_S.glsl',
      'Anime4K_Upscale_CNN_x2_S.glsl'
    ]
  },
  {
    id: 'custom',
    group: 'Custom GLSL',
    label: 'Custom GLSL Shader Chain',
    shortLabel: 'Custom GLSL',
    gpuLoad: 'Varies',
    requiresAnime4K: false,
    isCustom: true,
    summary: 'Runs your own imported .glsl mpv shaders (such as FSRCNNX, KrigBilateral, SSimSuperRes, or custom mixes) in order.',
    bestFor: 'Power users who want to import and stack their own mpv GLSL shader files.',
    sharpen: 0,
    builtinFiles: [],
    anime4kFiles: []
  }
])

const PRESET_BY_ID = new Map(SHADER_PRESETS.map((p) => [p.id, p]))

/**
 * Look up a shader preset definition by ID, defaulting cleanly to `off`.
 * @param {string} id
 */
export function getShaderPreset (id) {
  return PRESET_BY_ID.get(String(id || 'off')) || SHADER_PRESETS[0]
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
