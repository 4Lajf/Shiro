import { COMMON } from '@/modules/bridge.js'
import { rememberPrivate } from '@/modules/logSecrets.js'
import { privateTexts } from '@/modules/settingsSecrets.js'
import { getExtensionSecretKeys } from '@/modules/settingsImport.js'

/**
 * Tells the log which keys and private addresses the settings hold, now and after each change, so they are cut out word for word
 * wherever they turn up. The rules in logSecrets.js go by what a key looks like and by the name beside it.
 * @param {import('svelte/store').Readable<any>} settings
 * @returns {() => void} stops it
 */
export function keepSettingsOutOfLog (settings) {
  let told = ''
  let timer = null
  const tell = (value) => {
    const texts = privateTexts(value, getExtensionSecretKeys())
    const now = JSON.stringify(texts)
    if (now === told) return
    told = now
    rememberPrivate(texts)
    COMMON.hideInLog(texts)
  }
  let isFirst = true
  const stop = settings.subscribe((value) => {
    clearTimeout(timer)
    if (isFirst) tell(value)
    else timer = setTimeout(() => tell(value), 300)
    isFirst = false
  })
  return () => { clearTimeout(timer); stop() }
}
