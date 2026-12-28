import { hideTokens } from '../../../common/modules/logSecrets.js'

const ESC = String.fromCharCode(27)
const ANSI_RX = new RegExp(`${ESC}\\[[0-9;]*m`, 'g')
const stripAnsi = (str) => (typeof str === 'string' ? str.replace(ANSI_RX, '') : str)

const safeStringify = (arg) => {
  if (typeof arg === 'string') return arg
  if (arg instanceof Error) return arg.stack || `${arg.name}: ${arg.message}`
  try { return JSON.stringify(arg) } catch { return String(arg) }
}

/**
 * Wrap `log`, `info`, `debug`, `warn`, `error`, and `trace` on `targetConsole` so every message
 * passes ANSI stripping and token redaction before reaching the native console or `SecureLogger`.
 *
 * @param {Console | Record<string, any>} targetConsole
 * @param {Record<string, any> | null | undefined} secureLogger
 * @param {(text: string) => string} [sanitize]
 */
export function installConsoleRedaction (targetConsole, secureLogger, sanitize = hideTokens) {
  const bindMethod = (name) => (typeof targetConsole?.[name] === 'function' ? targetConsole[name].bind(targetConsole) : null)
  const original = {
    log: bindMethod('log'),
    info: bindMethod('info'),
    debug: bindMethod('debug'),
    warn: bindMethod('warn'),
    error: bindMethod('error'),
    trace: bindMethod('trace')
  }

  const wrap = (level, consoleMethod) => (...args) => {
    const cleanLine = sanitize(stripAnsi(args.map(safeStringify).join(' ')))
    const consoleFn = original[consoleMethod] || original.log
    if (consoleFn) consoleFn(cleanLine)
    try {
      const loggerFn = secureLogger && (typeof secureLogger[level] === 'function' ? secureLogger[level] : secureLogger.debug)
      if (typeof loggerFn === 'function') {
        loggerFn.call(secureLogger, level, cleanLine) // no token, key or password value in the log (common/modules/logSecrets.js)
      }
    } catch {}
  }

  targetConsole.log = wrap('info', 'log')
  targetConsole.info = wrap('info', 'info')
  targetConsole.debug = wrap('debug', 'debug')
  targetConsole.warn = wrap('warn', 'warn')
  targetConsole.error = wrap('error', 'error')
  targetConsole.trace = wrap('trace', 'trace')
}
