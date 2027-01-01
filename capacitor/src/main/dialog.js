import { FileManager } from './plugin.js'
import { ipcWire } from './ipc.js'
import { toast } from 'svelte-sonner'

export default class Dialog {
  STORAGE_TYPE_MAP = { primary: '/sdcard/' }

  constructor(debug) {
    ipcWire.handle('common:pickFolder', async () => {
      const chosenPath = await FileManager.pickFolder().catch(() => null)
      if (!chosenPath) return { cancelled: true }
      const normalizedPath = decodeURIComponent(chosenPath)
      const [, uri, ...path] = normalizedPath.split(':')
      const [, , app, subpath, type, ...rest] = uri.split('/')
      // One plain refusal for every folder the picker cannot use; what it expected goes to the log.
      const refuse = (why) => {
        console.debug('Folder not usable: ' + why)
        toast.error('This folder cannot be used', { description: 'Choose a folder on this device ("This device" or "Files"), not a cloud folder.' })
        return { path: '' }
      }

      if (app !== 'com.android.externalstorage.documents') return refuse(`expected com.android.externalstorage.documents but got: ${app}`)
      if (rest.length) return refuse('unexpected access type, got: tree/' + rest.join('/'))
      if (subpath !== 'tree') return refuse('expected tree subpath, got: ' + subpath)

      let base = this.STORAGE_TYPE_MAP[type]
      if (!base) {
        if (!/[a-z0-9]{4}-[a-z0-9]{4}/i.test(type)) return refuse('unsupported storage type: ' + type)
        base = `/storage/${type}/`
      }
      const folder = base + path.join(':')
      // Every folder asked for on a phone is one to save in: it is only taken when a file can really be made there.
      const access = await window.android.requestFileAccess().catch(() => null)
      if (!access?.granted) {
        toast.error('The folder was not changed', { description: 'Shiro may not save files there yet. Choose the folder again and allow access to your files.' })
        return { path: '' }
      }
      if (!await FileManager.canWriteFolder(folder).catch(() => false)) {
        console.debug('Folder not usable: no file can be made in ' + folder)
        toast.error('Nothing can be saved in this folder', { description: 'Your device does not let Shiro save files there. Choose another folder, for example Download on the device itself.' })
        return { path: '' }
      }
      return { path: folder }
    })
    ipcWire.handle('common:exportLog', async () => {
      try {
        const log = await debug.getLogContents()
        await window.cordova.plugins.saveDialog.saveFile(new Blob([log], { type: 'application/octet-stream' }), `shiro-log-${new Date().toISOString().replace(/[:.]/g, '-')}.log`)
        return { error: false }
      } catch (error) {
        console.debug('Failed to export logs', error)
        return { error: true }
      }
    })
  }
}