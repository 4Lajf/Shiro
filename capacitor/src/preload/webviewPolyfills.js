/**
 * Runtime polyfills for older / frozen Android System WebViews (e.g. Amazon Fire TV Fire OS 6/7
 * and un-updated Android 7-10 TVs stuck on Chromium WebView 80-106).
 *
 * Every polyfill is strictly guarded so modern WebViews (110+) use 100% native implementations
 * with zero overhead.
 */

function createTimeoutError () {
  try {
    return new DOMException('The operation was aborted due to timeout', 'TimeoutError')
  } catch {
    const err = new Error('The operation was aborted due to timeout')
    err.name = 'TimeoutError'
    return err
  }
}

const toStringTag = Object.prototype.toString

function deepCloneValue (value, seen) {
  if (value === null || typeof value !== 'object') return value
  if (seen.has(value)) return seen.get(value)
  const tag = toStringTag.call(value)
  if (tag === '[object Date]') return new value.constructor(value.getTime())
  if (tag === '[object RegExp]') return new value.constructor(value.source, value.flags)
  if (tag === '[object ArrayBuffer]') return value.slice(0)
  if (ArrayBuffer.isView(value)) {
    const copyBuf = value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength)
    return new value.constructor(copyBuf)
  }
  if (Array.isArray(value)) {
    const out = new Array(value.length)
    seen.set(value, out)
    for (let i = 0; i < value.length; i++) {
      if (i in value) out[i] = deepCloneValue(value[i], seen)
    }
    return out
  }
  if (tag === '[object Map]') {
    const out = new value.constructor()
    seen.set(value, out)
    value.forEach((v, k) => {
      out.set(deepCloneValue(k, seen), deepCloneValue(v, seen))
    })
    return out
  }
  if (tag === '[object Set]') {
    const out = new value.constructor()
    seen.set(value, out)
    value.forEach((v) => {
      out.add(deepCloneValue(v, seen))
    })
    return out
  }
  const out = Object.getPrototypeOf(value) === null ? Object.create(null) : {}
  seen.set(value, out)
  const keys = Object.keys(value)
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i]
    out[k] = deepCloneValue(value[k], seen)
  }
  return out
}

/**
 * Install missing ES2020-ES2024 & Web APIs onto `target` (defaults to `globalThis`).
 * @param {any} [target]
 */
export function installWebViewPolyfills (target = globalThis) {
  if (!target || typeof target !== 'object') return

  const ObjectCtor = target.Object || Object
  const ArrayCtor = target.Array || Array
  const StringCtor = target.String || String
  const PromiseCtor = target.Promise || Promise

  // Object.hasOwn (Chrome 93+)
  if (typeof ObjectCtor.hasOwn !== 'function') {
    ObjectCtor.hasOwn = function hasOwn (obj, prop) {
      if (obj === null || obj === undefined) throw new TypeError('Cannot convert undefined or null to object')
      return Object.prototype.hasOwnProperty.call(ObjectCtor(obj), prop)
    }
  }

  // Array.prototype.at & String.prototype.at (Chrome 92+)
  const defineAt = (proto) => {
    if (!proto || typeof proto.at === 'function') return
    Object.defineProperty(proto, 'at', {
      configurable: true,
      writable: true,
      value: function at (n) {
        const len = this.length >>> 0
        let idx = Math.trunc(Number(n) || 0)
        if (idx < 0) idx += len
        if (idx < 0 || idx >= len) return undefined
        return this[idx]
      }
    })
  }
  defineAt(ArrayCtor.prototype)
  defineAt(StringCtor.prototype)
  const typedArrayProto = target.Uint8Array ? Object.getPrototypeOf(target.Uint8Array.prototype) : null
  if (typedArrayProto && typedArrayProto !== Object.prototype) defineAt(typedArrayProto)

  // Array.prototype.findLast & findLastIndex (Chrome 97+)
  if (typeof ArrayCtor.prototype.findLast !== 'function') {
    Object.defineProperty(ArrayCtor.prototype, 'findLast', {
      configurable: true,
      writable: true,
      value: function findLast (predicate, thisArg) {
        if (typeof predicate !== 'function') throw new TypeError('predicate must be a function')
        for (let i = this.length - 1; i >= 0; i--) {
          const val = this[i]
          if (predicate.call(thisArg, val, i, this)) return val
        }
        return undefined
      }
    })
  }
  if (typeof ArrayCtor.prototype.findLastIndex !== 'function') {
    Object.defineProperty(ArrayCtor.prototype, 'findLastIndex', {
      configurable: true,
      writable: true,
      value: function findLastIndex (predicate, thisArg) {
        if (typeof predicate !== 'function') throw new TypeError('predicate must be a function')
        for (let i = this.length - 1; i >= 0; i--) {
          if (predicate.call(thisArg, this[i], i, this)) return i
        }
        return -1
      }
    })
  }

  // Array.prototype.toSorted / toReversed / toSpliced / with (Chrome 110+)
  if (typeof ArrayCtor.prototype.toSorted !== 'function') {
    Object.defineProperty(ArrayCtor.prototype, 'toSorted', {
      configurable: true,
      writable: true,
      value: function toSorted (compareFn) {
        return ArrayCtor.from(this).sort(compareFn)
      }
    })
  }
  if (typeof ArrayCtor.prototype.toReversed !== 'function') {
    Object.defineProperty(ArrayCtor.prototype, 'toReversed', {
      configurable: true,
      writable: true,
      value: function toReversed () {
        return ArrayCtor.from(this).reverse()
      }
    })
  }
  if (typeof ArrayCtor.prototype.toSpliced !== 'function') {
    Object.defineProperty(ArrayCtor.prototype, 'toSpliced', {
      configurable: true,
      writable: true,
      value: function toSpliced (start, deleteCount, ...items) {
        const copy = ArrayCtor.from(this)
        if (arguments.length === 0) return copy
        if (arguments.length === 1) copy.splice(start)
        else copy.splice(start, deleteCount, ...items)
        return copy
      }
    })
  }
  if (typeof ArrayCtor.prototype.with !== 'function') {
    Object.defineProperty(ArrayCtor.prototype, 'with', {
      configurable: true,
      writable: true,
      value: function arrayWith (index, value) {
        const copy = ArrayCtor.from(this)
        let idx = Math.trunc(Number(index) || 0)
        if (idx < 0) idx += copy.length
        if (idx < 0 || idx >= copy.length) throw new RangeError('Invalid index')
        copy[idx] = value
        return copy
      }
    })
  }

  // String.prototype.replaceAll (Chrome 85+)
  if (typeof StringCtor.prototype.replaceAll !== 'function') {
    Object.defineProperty(StringCtor.prototype, 'replaceAll', {
      configurable: true,
      writable: true,
      value: function replaceAll (search, replacement) {
        const str = String(this)
        if (toStringTag.call(search) === '[object RegExp]') {
          if (!search.global) throw new TypeError('replaceAll must be called with a global RegExp')
          return str.replace(search, replacement)
        }
        const needle = String(search)
        if (needle === '') {
          const rep = typeof replacement === 'function' ? (idx) => String(replacement('', idx, str)) : () => String(replacement)
          let out = rep(0)
          for (let i = 0; i < str.length; i++) out += str[i] + rep(i + 1)
          return out
        }
        if (typeof replacement === 'function') {
          let out = ''
          let pos = 0
          let hit
          while ((hit = str.indexOf(needle, pos)) !== -1) {
            out += str.slice(pos, hit) + String(replacement(needle, hit, str))
            pos = hit + needle.length
          }
          return out + str.slice(pos)
        }
        return str.split(needle).join(String(replacement))
      }
    })
  }

  // structuredClone (Chrome 98+)
  if (typeof target.structuredClone !== 'function') {
    target.structuredClone = function structuredClone (value) {
      return deepCloneValue(value, new WeakMap())
    }
  }

  // Promise.withResolvers (Chrome 119+)
  if (typeof PromiseCtor.withResolvers !== 'function') {
    PromiseCtor.withResolvers = function withResolvers () {
      let resolve
      let reject
      const promise = new PromiseCtor((res, rej) => {
        resolve = res
        reject = rej
      })
      return { promise, resolve, reject }
    }
  }

  // AbortSignal.timeout (Chrome 103+) & AbortSignal.any (Chrome 116+)
  const SignalCtor = target.AbortSignal
  const ControllerCtor = target.AbortController
  if (SignalCtor && ControllerCtor) {
    if (typeof SignalCtor.timeout !== 'function') {
      SignalCtor.timeout = function timeout (ms) {
        const delay = Number(ms)
        if (!Number.isFinite(delay) || delay < 0) throw new TypeError('AbortSignal.timeout requires a non-negative finite duration')
        const ctrl = new ControllerCtor()
        setTimeout(() => {
          const reason = createTimeoutError()
          try {
            ctrl.abort(reason)
          } catch {
            ctrl.abort()
          }
        }, delay)
        return ctrl.signal
      }
    }
    if (typeof SignalCtor.any !== 'function') {
      SignalCtor.any = function any (signals) {
        const ctrl = new ControllerCtor()
        const list = Array.from(signals || [])
        const onAbort = (sig) => {
          try { ctrl.abort(sig?.reason) } catch { ctrl.abort() }
        }
        for (const sig of list) {
          if (!sig) continue
          if (sig.aborted) {
            onAbort(sig)
            return ctrl.signal
          }
        }
        const handlers = []
        const cleanup = () => {
          for (const [sig, fn] of handlers) {
            try { sig.removeEventListener?.('abort', fn) } catch {}
          }
          handlers.length = 0
        }
        for (const sig of list) {
          if (!sig || typeof sig.addEventListener !== 'function') continue
          const fn = () => {
            cleanup()
            onAbort(sig)
          }
          handlers.push([sig, fn])
          sig.addEventListener('abort', fn, { once: true })
        }
        return ctrl.signal
      }
    }
  }

  // crypto.randomUUID (Chrome 92+)
  if (target.crypto && typeof target.crypto.getRandomValues === 'function' && typeof target.crypto.randomUUID !== 'function') {
    target.crypto.randomUUID = function randomUUID () {
      const bytes = new Uint8Array(16)
      target.crypto.getRandomValues(bytes)
      bytes[6] = (bytes[6] & 0x0f) | 0x40
      bytes[8] = (bytes[8] & 0x3f) | 0x80
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
    }
  }
}

installWebViewPolyfills(globalThis)
