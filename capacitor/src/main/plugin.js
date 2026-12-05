import { registerPlugin } from '@capacitor/core'

const FileManagerPlugin = registerPlugin('FileManager')
export const FileManager = {
  hasAllFilesAccess: async () => (await FileManagerPlugin.hasAllFilesAccess()).granted,
  requestAllFilesAccess: () => FileManagerPlugin.requestAllFilesAccess(),
  pickFolder: async () => (await FileManagerPlugin.pickFolder()).path,
  pickFiles: async () => (await FileManagerPlugin.pickFiles()).files
}

const MediaSessionPlugin = registerPlugin('MediaSession')
export const MediaSession = {
  onAction: (callback) => MediaSessionPlugin.addListener('mediaAction', ({ action, position }) => callback(action, position)),
  onPictureInPictureModeChanged: (callback) => MediaSessionPlugin.addListener('pictureInPictureModeChanged', ({ isInPictureInPictureMode }) => callback(isInPictureInPictureMode)),
  setPlaybackState: (state) => MediaSessionPlugin.setPlaybackState(state),
  exitPiP: () => MediaSessionPlugin.exitPiP()
}

const RemoteDiscoveryPlugin = registerPlugin('RemoteDiscovery')
export const RemoteDiscovery = {
  discover: async (timeoutMs = 1400) => {
    try {
      const res = await RemoteDiscoveryPlugin.discover({ timeoutMs })
      return Array.isArray(res?.servers) ? res.servers : []
    } catch {
      return []
    }
  }
}