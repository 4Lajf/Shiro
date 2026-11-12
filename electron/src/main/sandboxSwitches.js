/**
 * The app never switches Chromium's sandbox off, on any system.
 *
 * The graphics process decodes the video of whatever is played and a page process draws its subtitles and reads its
 * metadata; a release the app does not trust is played like any other (security audit 2026-11-12). The original app's list
 * of Chromium switches (util.js) held two that take the sandbox away, both from 2023 and neither with a stated reason:
 *
 * - 'disable-gpu-sandbox' came with "fix: reduce flickering on high DPI displays" (ThaUnknown, 995c8a621, 2023-10-20), beside
 *   two switches for Windows' direct composition. It runs the graphics process with no sandbox.
 * - 'no-zygote' came with "feat: allow specifying angle backend" (ThaUnknown, 1e5b887be, 2023-11-10) as the pair
 *   'no-sandbox', 'no-zygote'. 'no-sandbox' was taken out later; 'no-zygote' stayed. On Linux the sandbox of the page
 *   processes needs the zygote (Chromium's own note on the switch); Windows and macOS have no zygote.
 *
 * What was seen (2026-11-12):
 * - Windows, a GTX 1070: with the sandbox the graphics process runs at low integrity, uses the same hardware decoder and drops
 *   the same frames (.local/code-reduction/e45-probe).
 * - Linux, a rented box, a virtual display, no graphics card, the sandbox helper installed as a package installs it
 *   (.local/code-reduction/linux-box): with both switches gone the app starts, opens its two windows and runs; the page that
 *   shows the app now has its own process and network namespaces and a second system-call filter, where with 'no-zygote' it
 *   shared the system's. The graphics process is started without the switch; Chromium itself reports it as not sandboxed on
 *   that box with or without the switch (software drawing), so the graphics sandbox at work on Linux was NOT seen.
 * - macOS: NOT run anywhere. The two switches are taken out there because neither has a stated reason; a Mac that shows a
 *   blank window or flicker is the first place to look.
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
