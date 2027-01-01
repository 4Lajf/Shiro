/**
 * Why the torrent engine's process ended, written to the app's own log so the next "The torrent engine crashed and was
 * restarted" can be read afterwards (four in about 45 starts on 2026-11-10 left nothing to read). Nothing here decides anything:
 * whether the engine is restarted stays where it was.
 *
 * No Electron in this file: the engine's process and the main process both use it, and the selftest runs it in plain Node.
 */

const TEXT_LIMIT = 4_000

/** An error nothing caught, as text for the log: its stack when it has one. */
export function uncaughtText (error) {
  let text
  try {
    text = (error && (error.stack || error.message)) || String(error)
  } catch {
    text = 'an error that could not be read'
  }
  return String(text).slice(0, TEXT_LIMIT)
}

/**
 * In the engine's process: every error nothing caught is told to the main process. Listening changes nothing else; the engine
 * shows the viewer its errors as before.
 * @param {{ on: (event: string, listener: (error: unknown) => void) => unknown }} source the process (`uncaughtException`)
 * @param {(channel: string, text: string) => void} send
 */
export function reportUncaught (source, send) {
  source.on('uncaughtException', error => {
    try { send('webtorrent-uncaught', uncaughtText(error)) } catch {}
  })
}

/** 0xC0000005 says more than -1073741819: Windows' own codes for a process that died are read in this form. */
function exitCodeText (exitCode) {
  if (!Number.isInteger(exitCode)) return 'unknown'
  return exitCode < 0 || exitCode > 0xFFFF ? `${exitCode} (0x${(exitCode >>> 0).toString(16).toUpperCase().padStart(8, '0')})` : String(exitCode)
}

const seconds = ms => `${Math.max(0, Math.round(ms / 1000))} s`

/**
 * What the main process remembers of the engine's process, and the log lines it makes of it.
 * @param {() => number} [now]
 */
/** After five crashes within a minute the download engine rests this long, then is started again with a fresh count. */
export const ENGINE_REST_MS = 5 * 60_000

/**
 * What follows a crash of the download engine: started again now, or after a rest. Never "off until the app is restarted", which
 * is what five crashes within a minute used to mean (owner 2026-11-11: "doing anything as final is scary").
 * @param {number} crashes within the last minute, this one included
 * @param {{ max?: number, restMs?: number }} [o]
 * @returns {{ restart: 'now' } | { restart: 'after', ms: number }}
 */
export function afterEngineCrash (crashes, { max = 5, restMs = ENGINE_REST_MS } = {}) {
  return crashes < max ? { restart: 'now' } : { restart: 'after', ms: restMs }
}

/**
 * Whether the download engine is started again after its process ended: whatever ended it (a crash, no memory left, somebody
 * ending it in the Task Manager), unless the app itself is closing or has already put another engine in its place. Only "crashed"
 * counted, and an engine that ran out of memory stayed off until the app was restarted.
 * @param {{ quitting: boolean, current: boolean }} o `current`: it was the engine in use
 */
export function startsEngineAgain ({ quitting, current }) {
  return !quitting && current
}

/** So many ends of the app's window within `CRASH_WINDOW_MS`, and the app is not started again by itself. */
export const MOST_CRASHES = 5
export const CRASH_WINDOW_MS = 10 * 60_000
/** A window that stayed up this long ran well: earlier ends are forgotten. */
export const RAN_WELL_MS = 10 * 60_000
const CRASHES_KEY = 'windowCrashes'

/**
 * How often the app's window ended by itself lately, kept in the app's own file: the app starts itself again after each one, and a
 * count in memory began at nothing every time, so a window that ended at every start was started for ever.
 * @param {{ get: (key: string) => any, set: (key: string, value: any) => void }} store
 * @param {() => number} [now]
 */
export function createCrashCount (store, now = Date.now) {
  const save = (times) => { try { store.set(CRASHES_KEY, times) } catch {} }
  const recent = () => {
    const saved = store.get(CRASHES_KEY)
    return (Array.isArray(saved) ? saved : []).filter((at) => Number.isFinite(at) && at <= now() && now() - at < CRASH_WINDOW_MS)
  }
  return {
    /** The window ended by itself. @returns {boolean} whether that is too often to start again (the next start by hand counts afresh) */
    note () {
      const times = [...recent(), now()]
      const tooMany = times.length >= MOST_CRASHES
      save(tooMany ? [] : times)
      return tooMany
    },
    /** The app has run well for a while. */
    clear () {
      if (store.get(CRASHES_KEY)?.length) save([])
    }
  }
}

export function createWorkerExitRecord (now = Date.now) {
  let startedAt = null
  let lastError = null
  return {
    /** A new engine process was started. */
    noteStart () {
      startedAt = now()
    },
    /** The engine reported an error nothing caught. @param {unknown} text */
    noteError (text) {
      lastError = { text: String(text).slice(0, TEXT_LIMIT), at: now() }
    },
    /**
     * One log line for an engine process that ended.
     * @param {{ reason?: string, exitCode?: number }} [details] Electron's `render-process-gone` details
     * @param {boolean} restarts whether the app starts a new one now
     */
    describeExit (details, restarts) {
      const at = now()
      const parts = [
        `The torrent engine's process ended: reason "${details?.reason ?? 'unknown'}", exit code ${exitCodeText(details?.exitCode)}`,
        startedAt === null ? 'its start was not seen' : `${seconds(at - startedAt)} after it started`,
        restarts ? 'it is started again' : 'it is not started again'
      ]
      const error = lastError && (startedAt === null || lastError.at >= startedAt)
        ? `Its last error nothing caught, ${seconds(at - lastError.at)} before: ${lastError.text}`
        : 'It reported no error nothing caught.'
      return `${parts.join(', ')}. ${error}`
    },
    /**
     * One log line for a restart: the count decides when the app gives up (five within a minute).
     * @param {number} count restarts within the last minute, this one included @param {boolean} restarts
     */
    describeRestart (count, restarts) {
      return restarts
        ? `The torrent engine is started again (restart ${count} within a minute).`
        : `The torrent engine is not started again: ${count} restarts within a minute.`
    }
  }
}
