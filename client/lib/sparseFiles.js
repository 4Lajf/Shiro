import { execFile } from 'node:child_process'
import { mkdir, open } from 'node:fs/promises'
import path from 'node:path'
import Debug from 'debug'

const debug = Debug('torrent:sparse')

/** A slow answer never holds a download up for longer than this; the write then goes ahead as it always did. */
const ANSWER_LIMIT_MS = 15_000

/**
 * Lets a file that will only ever hold a few of its bytes take about that much room on disk.
 *
 * An episode the viewer did not ask for still gets the end of the piece it shares with its neighbour, written at the file's very
 * end. Windows (NTFS) then reserves the whole length of the file unless the file is marked "sparse" first: measured 2026-11-10,
 * 5,879 bytes written at the end of a 9,474,102-byte file took 9,478,144 bytes on disk, and 65,536 once marked.
 *
 * Marked with Windows' own `fsutil sparse setflag <file>` (no administrator rights needed, 0.1-0.5 s, once per file). A drive
 * that has no such files (FAT32, exFAT, some network shares) refuses: nothing changes there, the file takes its length as before.
 * Other systems need nothing: their file systems leave unwritten parts of a file unreserved by themselves (ext4, btrfs, xfs,
 * f2fs, APFS).
 * @param {string} file full path; created empty when it is not there yet
 */
export async function keepSmallOnDisk (file) {
  if (process.platform !== 'win32') return
  try {
    await mkdir(path.dirname(file), { recursive: true })
    await (await open(file, 'a')).close()
    // By full path: never a program of the same name from the folder the app was started in.
    const fsutil = path.join(process.env.SystemRoot || process.env.windir || 'C:/Windows', 'System32', 'fsutil.exe')
    await new Promise((resolve, reject) => {
      execFile(fsutil, ['sparse', 'setflag', file], { windowsHide: true, timeout: ANSWER_LIMIT_MS }, error => error ? reject(error) : resolve())
    })
  } catch (error) {
    debug(`${file} could not be marked to take only the room of its bytes: ${error?.message || error}`)
  }
}
