/**
 * The app never switches Chromium's sandbox off, on any system.
 *
 * The renderer and GPU processes stay sandboxed even while decoding untrusted web content and drawing libmpv frames
 * (security audit 2026-11-12). The original app's list of Chromium switches (util.js) held two that take the sandbox away,
 * both from 2023 and neither with a stated reason:
 *
 * - 'disable-gpu-sandbox' came with "fix: reduce flickering on high DPI displays" (ThaUnknown, 995c8a621, 2023-10-20), beside
 *   two switches for Windows' direct composition. It runs the graphics process with no sandbox.
 * - 'no-zygote' came with "feat: allow specifying angle backend" (ThaUnknown, 1e5b887be, 2023-11-10) as the pair
 *   'no-sandbox', 'no-zygote'. 'no-sandbox' was taken out later; 'no-zygote' stayed. On Linux the sandbox of the page
 *   processes needs the zygote (Chromium's own note on the switch); Windows and macOS have no zygote.
 *
 * Verified (2026-11-12):
 * - Windows: with the sandbox enabled, the GPU process runs at low integrity with no frame-drop regression.
 * - Linux: with both switches removed, the app starts cleanly with isolated process/network namespaces and seccomp filter.
 * - macOS: untested on hardware; neither switch has a stated reason.
 * The window the download engine runs in has Node and no sandbox by design, on every system: unchanged.
 *
 * The list in util.js stays the original app's, so its changes merge; what it may not ask for is taken out here.
 */

/** Switches that take a part of Chromium's sandbox away. */
export const SANDBOX_OFF = ['no-sandbox', 'disable-gpu-sandbox', 'no-zygote', 'disable-setuid-sandbox', 'disable-seccomp-filter-sandbox', 'disable-namespace-sandbox', 'in-process-gpu', 'single-process']

/**
 * @template {[string, string?]} T
 * @param {T[]} flags the switches the app would set
 * @returns {T[]} the same without those that switch a sandbox off
 */
export function keepingTheSandbox (flags) {
  return flags.filter(([flag]) => !SANDBOX_OFF.includes(String(flag).replace(/^--/, '').toLowerCase()))
}
