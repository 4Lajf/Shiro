/**
 * A file the viewer exports (the settings, the list on this device), and what came of it: "exported" is said only once it is there.
 *
 * On a PC the page cannot see where its download went: the main process says so (electron/src/main/savedFiles.js). On Android the file
 * goes into Documents; where that cannot be written, the viewer chooses the place, as for the log. It used to go into the app's own
 * folder then, which no other app opens.
 */
import { SUPPORTS } from '@/modules/support.js'

/** What the main process sends the page about a file it saved. */
export const FILE_SAVED = 'shiro-file-saved'

/**
 * @param {{ filename: string, text: string, mime: string }} file
 * @returns {Promise<{ isSaved: boolean, location: string }>} `isSaved` false: the viewer closed the save window; `location`: where it is,
 *   '' when the viewer chose the place. Rejects when it could not be written.
 */
export function exportFile (file) {
  return SUPPORTS.isAndroid ? saveOnAndroid(file) : saveOnPc(file)
}

/** @param {{ filename: string, text: string, mime: string }} file */
async function saveOnAndroid ({ filename, text, mime }) {
  const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem')
  try {
    await Filesystem.writeFile({ path: filename, data: text, directory: Directory.Documents, encoding: Encoding.UTF8, recursive: true })
    return { isSaved: true, location: `Documents/${filename}` }
  } catch (error) {
    const picker = window.cordova?.plugins?.saveDialog
    if (!picker) throw error
    try {
      await picker.saveFile(new Blob([text], { type: mime }), filename)
    } catch (refused) {
      if (/cancel/i.test(String(refused?.message || refused))) return { isSaved: false, location: '' }
      throw refused
    }
    return { isSaved: true, location: '' }
  }
}

/** @param {{ filename: string, text: string, mime: string }} file */
function saveOnPc ({ filename, text, mime }) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }))
  return new Promise((resolve, reject) => {
    const heard = (/** @type {any} */ { detail }) => {
      if (detail?.url !== url) return
      window.removeEventListener(FILE_SAVED, heard)
      URL.revokeObjectURL(url)
      if (detail.state === 'completed') resolve({ isSaved: true, location: detail.path || filename })
      else if (detail.state === 'cancelled') resolve({ isSaved: false, location: '' })
      else reject(new Error('The file could not be written'))
    }
    window.addEventListener(FILE_SAVED, heard)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
  })
}
