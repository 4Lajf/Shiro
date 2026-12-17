import { SUPPORTS } from '@/modules/support.js'
import { remoteServerCanDownload, remoteServerLabel } from '@/modules/remoteServer/client.js'
import { askChoice } from '@/modules/confirmDialog.js'

/**
 * Decide where a user-initiated download should run across PC, Android Phone, and Android TV:
 * - PC: always `'local'`.
 * - Android TV (R528): `'remote'` when paired with a download-capable PC/server, otherwise `'none'`.
 * - Android Phone (R533): `'local'` when unpaired; when paired with a PC Remote Host, asks the user
 *   whether to download on the paired PC (`'remote'`) or on the phone (`'local'`), returning `null` if cancelled.
 *
 * @param {{ title?: string, message?: string, pcLabel?: string }} [opts]
 * @returns {Promise<'remote' | 'local' | 'none' | null>}
 */
export async function chooseDownloadTarget ({ title = 'Where should this download?', message = '', pcLabel = '' } = {}) {
  if (!SUPPORTS.isAndroid) return 'local'
  if (SUPPORTS.isTV) return remoteServerCanDownload.value ? 'remote' : 'none'
  if (!remoteServerCanDownload.value) return 'local'
  const label = pcLabel || remoteServerLabel.value || 'PC'
  const pick = await askChoice({
    title,
    message: message || `Save this download on your phone or send it to ${label}.`,
    primaryLabel: `Download on ${label}`,
    secondaryLabel: 'This phone',
    cancelLabel: 'Cancel'
  })
  if (pick === 'primary') return 'remote'
  if (pick === 'secondary') return 'local'
  return null
}
