import { FileManager } from './plugin.js'
import { ipcWire } from './ipc.js'
import { toast } from 'svelte-sonner'

export default class Dialog {
  STORAGE_TYPE_MAP = { primary: '/sdcard/', secondary: '/sdcard/'}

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
        return toast.error('This folder cannot be used', { description: 'Choose a folder on this device ("This device" or "Files"), not a cloud folder.' })
      }

      if (app !== 'com.android.externalstorage.documents') return refuse(`expected com.android.externalstorage.documents but got: ${app}`)
      if (rest.length) return refuse('unexpected access type, got: tree/' + rest.join('/'))
      if (subpath !== 'tree') return refuse('expected tree subpath, got: ' + subpath)

      let base = this.STORAGE_TYPE_MAP[type]
      if (!base) {
        if (!/[a-z0-9]{4}-[a-z0-9]{4}/i.test(type)) return refuse('unsupported storage type: ' + type)
        base = `/storage/${type}/`
      }
      return { path: base + path.join('') }
    })
    ipcWire.handle('common:exportLog', async () => {
      try {
        const log = await debug.getLogContents()
        await window.cordova.plugins.saveDialog.saveFile(new Blob([log], { type: 'application/octet-stream' }), `shiru-log-${new Date().toISOString().replace(/[:.]/g, '-')}.log`)
        return { error: false }
      } catch (error) {
        console.debug('Failed to export logs', error)
        return { error: true }
      }
    })
  }
}