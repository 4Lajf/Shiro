/**
 * The viewer's hand-set date and time patterns, for the window (owner 2026-11-13: dates and the clock follow the patterns set
 * by hand in Windows, exactly). Windows keeps them in the registry under HKCU\Control Panel\International (sShortDate,
 * sLongDate, sShortTime, s1159, s2359); the window cannot read them and only knows the language and region.
 *
 * They are read ONCE, when the app starts (`reg query`, a few tens of milliseconds, not waited for), and handed to the window
 * when it asks ('common:datePatterns', answered at once, so its first dates are already written by them). A change made in
 * Windows while the app runs shows at the app's next start. Not Windows, or the read failed: nothing, and the window goes by
 * the language and region as before. A value that did not come through as text (letters this read cannot carry) is left out.
 *
 * SHIRU_DATE_PATTERNS, a JSON object `{ shortDate, longDate, shortTime, am, pm }`, stands in for the registry: for a look that
 * has to see other patterns without changing anybody's Windows settings.
 */
import { execFile, execFileSync } from 'node:child_process'
import { fromRegQuery } from '@/modules/windowsPatterns.js'

const KEY = 'HKCU\\Control Panel\\International'
// The answer in UTF-8 whatever the PC's own code page is (this PC's is 932).
const COMMAND = ['cmd.exe', ['/d', '/s', '/c', `chcp 65001 >nul & reg query "${KEY}"`]]
const OPTIONS = { windowsHide: true, timeout: 5000, encoding: 'utf8', windowsVerbatimArguments: true }

/** The values as text, without any that did not come through whole. @param {string} out */
export function patternsFromOutput (out) {
  const read = fromRegQuery(out)
  for (const [name, value] of Object.entries(read)) if (value.includes('�')) delete read[name]
  return Object.keys(read).length ? read : null
}

/** The stand-in from the environment, or null. @param {Record<string, string | undefined>} env */
export function patternsFromEnv (env) {
  try {
    const value = JSON.parse(env.SHIRU_DATE_PATTERNS || 'null')
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch (_) {
    return null
  }
}

/**
 * @param {{ on: (channel: string, listener: (event: any) => void) => void }} ipcMain
 * @param {{ platform?: string, env?: Record<string, string | undefined>, run?: typeof execFile, runSync?: typeof execFileSync }} [o] for tests
 */
export function serveDatePatterns (ipcMain, { platform = process.platform, env = process.env, run = execFile, runSync = execFileSync } = {}) {
  /** @type {Record<string, string> | null | undefined} undefined: not read yet */
  let answer
  const standIn = patternsFromEnv(env)
  if (standIn) answer = standIn
  else if (platform !== 'win32') answer = null
  else {
    try {
      run(COMMAND[0], COMMAND[1], OPTIONS, (error, stdout) => { if (answer === undefined) answer = error ? null : patternsFromOutput(String(stdout)) })
    } catch (_) { answer = null }
  }
  ipcMain.on('common:datePatterns', (event) => {
    // Asked before the read came back (it is started first thing): read now, once.
    if (answer === undefined) {
      try { answer = patternsFromOutput(String(runSync(COMMAND[0], COMMAND[1], OPTIONS))) } catch (_) { answer = null }
    }
    event.returnValue = answer
  })
}
