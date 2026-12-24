import { COMMON } from '@/modules/bridge.js'
import { rememberPrivate } from '@/modules/logSecrets.js'
import { privateTexts, privateAddressTexts } from '@/modules/settingsSecrets.js'
import { getExtensionSecretKeys } from '@/modules/settingsImport.js'

/**
 * Tells the log which keys and private addresses the settings hold, now and after each change, so they are cut out word for word
 * wherever they turn up. The rules in logSecrets.js go by what a key looks like and by the name beside it.
 * @param {import('svelte/store').Readable<any>} settings
 * @param {import('svelte/store').Readable<any>} indexStatus the search index on this device keeps the address of the private server
 *   itself: the settings then only hold its own
 * @returns {() => void} stops it
 */
export function keepSettingsOutOfLog (settings, indexStatus) {
  let told = ''
  let timer = null
  let now = null
  let index = null
  const tell = () => {
    const texts = [...privateTexts(now, getExtensionSecretKeys()), ...privateAddressTexts(index?.remoteIndexUrl), ...privateAddressTexts(index?.sourcesUrl)]
    const all = JSON.stringify(texts)
    if (all === told) return
    told = all
    rememberPrivate(texts)
    COMMON.hideInLog(texts)
  }
  const soon = () => { clearTimeout(timer); timer = setTimeout(tell, 300) }
  const stops = [
    settings.subscribe((value) => { now = value; soon() }),
    indexStatus.subscribe((value) => {
      if (value?.config?.remoteIndexUrl === index?.remoteIndexUrl && value?.config?.sourcesUrl === index?.sourcesUrl) return
      index = value?.config
      soon()
    })
  ]
  tell()
  return () => { clearTimeout(timer); for (const stop of stops) stop() }
}
