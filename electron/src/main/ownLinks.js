// The main process's one set of passes for the app's own download links in notifications (common/modules/ownLinks.js):
// app.js marks a notification before it is shown, protocol.js gives a clicked pass back as the link it stood for.
import { createOwnLinks, isLocalTorrentFile } from '../../../common/modules/ownLinks.js'

export { isLocalTorrentFile }

export const ownLinks = createOwnLinks()
