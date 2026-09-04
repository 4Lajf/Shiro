/*
 * Exclusive benchmark-directory lock.
 *
 * A corpus directory contains a manifest, append-only rows, a mutable progress view, and
 * immutable evidence. Two runners can make each individual file look plausible while
 * producing a corpus no report can honestly attribute to one source state. Do not recover
 * an existing lock automatically; a stale lock is operational evidence that requires an
 * explicit human decision.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

export const STRICT_BENCHMARK_LOCK_FILE = 'benchmark-run.lock'
export const STRICT_BENCHMARK_LOCK_VERSION = 1

function digest (value) {
  return createHash('sha256').update(value).digest('hex')
}

function ownerAlive (pid) {
  const numeric = Number(pid)
  if (!Number.isSafeInteger(numeric) || numeric <= 0) return null
  try {
    process.kill(numeric, 0)
    return true
  } catch (error) {
    if (error && error.code === 'ESRCH') return false
    // EPERM and platform-specific errors do not prove that an owner is gone.
    return null
  }
}

function existingLockDescription (lockPath) {
  try {
    const raw = fs.readFileSync(lockPath, 'utf8')
    const parsed = JSON.parse(raw)
    const alive = ownerAlive(parsed && parsed.pid)
    const pid = Number(parsed && parsed.pid)
    const startedAt = String(parsed && parsed.startedAt || '').trim()
    if (alive === false) {
      return 'A stale benchmark lock remains for dead pid ' + pid +
        (startedAt ? ' started ' + startedAt : '') +
        '. Inspect the checkpoint, then explicitly remove ' + lockPath + ' before resuming.'
    }
    if (alive === true) {
      return 'A benchmark runner is active (pid ' + pid +
        (startedAt ? ', started ' + startedAt : '') + ').'
    }
    return 'A benchmark lock exists but its owner cannot be verified.'
  } catch {
    return 'A benchmark lock exists but is unreadable.'
  }
}

export function acquireStrictBenchmarkLock (progressDir, details = {}) {
  const root = path.resolve(String(progressDir || ''))
  fs.mkdirSync(root, { recursive: true })
  const lockPath = path.join(root, STRICT_BENCHMARK_LOCK_FILE)
  const token = digest(
    String(process.pid) + ':' + String(Date.now()) + ':' + String(Math.random()) + ':' + root
  )
  const payload = {
    version: STRICT_BENCHMARK_LOCK_VERSION,
    token,
    pid: process.pid,
    startedAt: new Date().toISOString(),
    progressDir: root,
    command: String(details.command || '').slice(0, 512),
    mode: String(details.mode || '').slice(0, 128)
  }
  let descriptor
  try {
    descriptor = fs.openSync(lockPath, 'wx')
  } catch (error) {
    if (error && error.code === 'EEXIST') {
      throw new Error(existingLockDescription(lockPath))
    }
    throw error
  }
  try {
    fs.writeFileSync(descriptor, JSON.stringify(payload, null, 2) + '\n')
    fs.fsyncSync(descriptor)
  } catch (error) {
    try { fs.closeSync(descriptor) } catch {}
    try { fs.unlinkSync(lockPath) } catch {}
    throw error
  }
  fs.closeSync(descriptor)
  let released = false
  return {
    lockPath,
    release () {
      if (released) return
      released = true
      try {
        const current = JSON.parse(fs.readFileSync(lockPath, 'utf8'))
        // Never delete a lock a later owner installed after our normal shutdown.
        if (current && current.token === token) fs.unlinkSync(lockPath)
      } catch {
        // A replacement/corruption must remain visible rather than being deleted on best
        // effort cleanup. The next launcher will fail closed and show the path.
      }
    }
  }
}
