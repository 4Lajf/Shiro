import { statSync } from 'fs'
import os from 'os'
import path from 'path'

/**
 * Where downloads go when no download folder is set: `/tmp/webtorrent` when a `/tmp` folder exists (on Windows, on the drive of the
 * app's working folder: `D:\tmp\webtorrent` on a PC that has a `D:\tmp`), else `webtorrent` in the system's temp folder. The download
 * engine (client/lib/util.js TMP) and the main process (the Library's folders, electron/src/main/libraryFs.js) both read it here, so
 * the Library counts and deletes exactly the folder the engine writes to.
 * @returns {string}
 */
export function defaultDownloadDir () {
  try {
    return path.join(statSync('/tmp') && '/tmp', 'webtorrent')
  } catch {
    return path.join(typeof os.tmpdir === 'function' ? os.tmpdir() : '/', 'webtorrent')
  }
}
