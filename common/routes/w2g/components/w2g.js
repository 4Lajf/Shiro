import { W2GCoreClient } from '@/modules/w2g/client.js'
import Helper from '@/modules/providers/helper.js'
import { addEphemeralW2G } from '@/modules/torrent.js'
import { generateRandomHexCode } from '@/modules/util.js'
import { showLinkQuestion } from '@/modules/linkQuestion.js'
import { toast } from 'svelte-sonner'
import Debug from 'debug'
const debug = Debug('ui:w2g')

/**
 * Shiro desktop & Android Watch Together lobby client.
 * Thin adapter over the shared runtime-agnostic `W2GCoreClient` (protocol v3).
 */
export class W2GClient extends W2GCoreClient {
  /** @param {string} [code] */
  constructor (code) {
    super(code, {
      getUser: () => Helper.getUser(),
      generateHex: generateRandomHexCode,
      inviteBaseUrl: 'shiro://w2g/',
      onAddMagnet: (magnet) => addEphemeralW2G(magnet),
      showLinkQuestion,
      notify: (line, opts) => toast.message(line, opts),
      dismissNotice: (id) => toast.dismiss(id),
      debug
    })
  }
}
