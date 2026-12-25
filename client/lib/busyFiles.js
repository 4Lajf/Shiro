/**
 * Files another program has open for a moment. On Windows a virus scan, a backup or the search index holds a file right after it was
 * written, and until it lets go every open, read or rename of it fails. That says nothing about the file: it is asked again a moment
 * later, and never taken for "gone" or "damaged".
 */
const BUSY_CODES = new Set(['EBUSY', 'EPERM', 'EACCES'])
const WAITS_MS = [20, 50, 100, 200, 400, 800]

/** Whether a file call failed because something else has the file. Elsewhere than on Windows these codes are about rights, and stay. */
export const isBusy = (error, platform = process.platform) => platform === 'win32' && BUSY_CODES.has(error?.code)

/**
 * Run a file call, again for about a second and a half while the file is busy.
 * @template T
 * @param {() => Promise<T>} run
 * @returns {Promise<T>}
 */
export async function onceFree (run) {
  for (const wait of WAITS_MS) {
    try {
      return await run()
    } catch (error) {
      if (!isBusy(error)) throw error
    }
    await new Promise((resolve) => setTimeout(resolve, wait))
  }
  return run()
}
