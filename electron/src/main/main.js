import './userDataInit.js'
import { app, protocol } from 'electron'
import App from './app.js'
import { takePlace } from './closingMark.js'

let main // Keep a global reference of the window object, if you don't, the window will, be closed automatically when the JavaScript object is garbage collected.

function createWindow () {
  main = new App()
}

if (!takePlace(() => app.requestSingleInstanceLock(), app.getPath('userData'))) {
  app.quit()
} else {
  // register extension:// for loading and testing local extensions
  protocol.registerSchemesAsPrivileged([
    { scheme: 'extension', privileges: { secure: true, standard: true, supportFetchAPI: true, corsEnabled: true } }
  ])

  app.on('ready', createWindow)

  app.on('activate', () => {
    if (main == null) createWindow()
    else main.showAndFocus()
  })
}
