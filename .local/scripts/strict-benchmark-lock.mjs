/*
 * Exclusive benchmark-directory lock.
 *
 * A corpus directory contains a manifest, append-only rows, a mutable progress view, and
 * immutable evidence. Two runners can make each individual file look plausible while
 * producing a corpus no report can honestly attribute to one source state. Recovery is
 * limited to a structurally current, exact-directory lock whose owner is definitely dead;
 * every malformed, mismatched, live, or unverifiable lock remains fail-closed.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'

export const STRICT_BENCHMARK_LOCK_FILE = 'benchmark-run.lock'
export const STRICT_BENCHMARK_LOCK_VERSION = 2
export const STRICT_BENCHMARK_LOCK_OWNER = 'strict_benchmark_process'
const STRICT_BENCHMARK_RECOVERY_LOCK_FILE = 'benchmark-run-recovery.lock'
const BENCHMARK_LAUNCH_LOCK_FILE = 'benchmark-launch.lock'
const BENCHMARK_LAUNCH_RECOVERY_LOCK_FILE = 'benchmark-launch-recovery.lock'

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

function sameDirectory (left, right) {
  const a = path.resolve(String(left || ''))
  const b = path.resolve(String(right || ''))
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

function validLockForDirectory (lock, root) {
  return !!lock && typeof lock === 'object' && !Array.isArray(lock) &&
    lock.version === STRICT_BENCHMARK_LOCK_VERSION &&
    lock.owner === STRICT_BENCHMARK_LOCK_OWNER &&
    /^[a-f0-9]{64}$/i.test(String(lock.token || '')) &&
    Number.isSafeInteger(Number(lock.pid)) && Number(lock.pid) > 0 &&
    typeof lock.progressDir === 'string' && sameDirectory(lock.progressDir, root) &&
    typeof lock.startedAt === 'string' && Number.isFinite(Date.parse(lock.startedAt)) &&
    typeof lock.command === 'string' && typeof lock.mode === 'string'
}

function readLock (lockPath) {
  try {
    return JSON.parse(fs.readFileSync(lockPath, 'utf8'))
  } catch {
    return null
  }
}

function validRecoveryLeaseForDirectory (lease, root, owner) {
  return !!lease && typeof lease === 'object' && !Array.isArray(lease) &&
    lease.version === 1 && lease.owner === owner &&
    /^[a-f0-9]{64}$/i.test(String(lease.token || '')) &&
    Number.isSafeInteger(Number(lease.pid)) && Number(lease.pid) > 0 &&
    typeof lease.progressDir === 'string' && sameDirectory(lease.progressDir, root) &&
    typeof lease.startedAt === 'string' && Number.isFinite(Date.parse(lease.startedAt))
}

function acquireRecoveryLease (root, recoveryPath, recoveryToken, recoveryOwner) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const descriptor = fs.openSync(recoveryPath, 'wx')
      try {
        fs.writeFileSync(descriptor, JSON.stringify({
          version: 1,
          owner: recoveryOwner,
          token: recoveryToken,
          pid: process.pid,
          progressDir: root,
          startedAt: new Date().toISOString()
        }) + '\n')
        fs.fsyncSync(descriptor)
      } catch (error) {
        try { fs.closeSync(descriptor) } catch {}
        try { fs.unlinkSync(recoveryPath) } catch {}
        throw error
      }
      return { descriptor, reason: null }
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error
      const prior = readLock(recoveryPath)
      if (!validRecoveryLeaseForDirectory(prior, root, recoveryOwner)) {
        return { descriptor: null, reason: 'Benchmark lock recovery lease is malformed or belongs to another directory.' }
      }
      const alive = ownerAlive(prior.pid)
      if (alive === true) return { descriptor: null, reason: `Benchmark lock recovery is already active (pid ${prior.pid}).` }
      if (alive !== false) return { descriptor: null, reason: 'Benchmark lock recovery owner cannot be verified as dead.' }

      // Re-read the identity immediately before removal. Only the same valid, dead lease may
      // be reclaimed; a replacement or newly-live owner makes this attempt fail closed.
      const confirmed = readLock(recoveryPath)
      if (!validRecoveryLeaseForDirectory(confirmed, root, recoveryOwner) || confirmed.token !== prior.token ||
          confirmed.pid !== prior.pid || ownerAlive(confirmed.pid) !== false) {
        return { descriptor: null, reason: 'Benchmark lock recovery lease changed while being inspected.' }
      }
      try {
        fs.unlinkSync(recoveryPath)
      } catch (unlinkError) {
        if (unlinkError?.code !== 'ENOENT') {
          return { descriptor: null, reason: `Benchmark lock recovery lease could not be reclaimed: ${unlinkError?.code || unlinkError}` }
        }
      }
    }
  }
  return { descriptor: null, reason: 'Benchmark lock recovery lease could not be acquired.' }
}

/**
 * Remove only a structurally current lock for this exact directory whose process is
 * definitely gone. A separate `wx` lease prevents two resumptions from both acting on the
 * same dead-owner observation. Malformed, mismatched, live, and unverifiable locks remain.
 */
function recoverDefinitelyStaleLock (root, lockPath) {
  const recoveryPath = path.join(root, STRICT_BENCHMARK_RECOVERY_LOCK_FILE)
  const recoveryToken = digest(`${process.pid}:${Date.now()}:${Math.random()}:${recoveryPath}`)
  const recovery = acquireRecoveryLease(root, recoveryPath, recoveryToken, 'strict_benchmark_recovery')
  const recoveryFd = recovery.descriptor
  if (recoveryFd == null) return { recovered: false, reason: recovery.reason }
  try {
    const current = readLock(lockPath)
    if (!validLockForDirectory(current, root)) {
      return { recovered: false, reason: 'A benchmark lock exists but has an unsupported, malformed, or mismatched owner record.' }
    }
    const alive = ownerAlive(current.pid)
    if (alive === true) {
      return { recovered: false, reason: `A benchmark runner is active (pid ${current.pid}).` }
    }
    if (alive !== false) {
      return { recovered: false, reason: 'A benchmark lock exists but its owner cannot be verified as dead.' }
    }
    fs.unlinkSync(lockPath)
    return { recovered: true, reason: null }
  } finally {
    try { fs.closeSync(recoveryFd) } catch {}
    const currentRecovery = readLock(recoveryPath)
    if (currentRecovery?.token === recoveryToken && currentRecovery?.pid === process.pid) {
      try { fs.unlinkSync(recoveryPath) } catch {}
    }
  }
}

function validLaunchLockForDirectory (lock, root) {
  const owner = String(lock?.owner || '')
  const token = String(lock?.token || '')
  const validToken = owner === 'verification_report'
    ? /^[a-f0-9]{64}$/i.test(token)
    : ['launcher_parent', 'benchmark_job'].includes(owner) && /^[a-f0-9]{32}$/i.test(token)
  return !!lock && typeof lock === 'object' && !Array.isArray(lock) &&
    lock.version === 'benchmark-launch-lock-v1' && validToken &&
    Number.isSafeInteger(Number(lock.pid)) && Number(lock.pid) > 0 &&
    typeof lock.progressDir === 'string' && sameDirectory(lock.progressDir, root) &&
    typeof lock.startedAt === 'string' && Number.isFinite(Date.parse(lock.startedAt)) &&
    typeof lock.resetRequested === 'boolean'
}

/** Reclaim the PowerShell/report handoff lease after a definite owner death. */
export function recoverStaleBenchmarkLaunchLock (progressDir) {
  const root = path.resolve(String(progressDir || ''))
  const lockPath = path.join(root, BENCHMARK_LAUNCH_LOCK_FILE)
  if (!fs.existsSync(lockPath)) return { status: 'absent', reason: null }
  const recoveryPath = path.join(root, BENCHMARK_LAUNCH_RECOVERY_LOCK_FILE)
  const recoveryToken = digest(`${process.pid}:${Date.now()}:${Math.random()}:${recoveryPath}`)
  const recovery = acquireRecoveryLease(root, recoveryPath, recoveryToken, 'benchmark_launch_recovery')
  if (recovery.descriptor == null) return { status: 'blocked', reason: recovery.reason }
  try {
    const current = readLock(lockPath)
    if (!validLaunchLockForDirectory(current, root)) {
      return { status: 'blocked', reason: 'Benchmark launch lock is unsupported, malformed, or belongs to another directory.' }
    }
    const alive = ownerAlive(current.pid)
    if (alive === true) {
      return { status: 'blocked', reason: `Benchmark launch lock owner is active (pid ${current.pid}).` }
    }
    if (alive !== false) {
      return { status: 'blocked', reason: 'Benchmark launch lock owner cannot be verified as dead.' }
    }
    fs.unlinkSync(lockPath)
    return { status: 'recovered', reason: null }
  } finally {
    try { fs.closeSync(recovery.descriptor) } catch {}
    const currentRecovery = readLock(recoveryPath)
    if (currentRecovery?.token === recoveryToken && currentRecovery?.pid === process.pid) {
      try { fs.unlinkSync(recoveryPath) } catch {}
    }
  }
}

function existingLockDescription (lockPath, root) {
  try {
    const raw = fs.readFileSync(lockPath, 'utf8')
    const parsed = JSON.parse(raw)
    if (!validLockForDirectory(parsed, root)) {
      return 'A benchmark lock exists but has an unsupported, malformed, or mismatched owner record.'
    }
    const alive = ownerAlive(parsed && parsed.pid)
    const pid = Number(parsed && parsed.pid)
    const startedAt = String(parsed && parsed.startedAt || '').trim()
    if (alive === false) {
      return 'A stale benchmark lock remains for dead pid ' + pid +
        (startedAt ? ' started ' + startedAt : '') +
        '. It can be reclaimed automatically by the next exact-directory runner.'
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
    owner: STRICT_BENCHMARK_LOCK_OWNER,
    token,
    pid: process.pid,
    startedAt: new Date().toISOString(),
    progressDir: root,
    command: String(details.command || '').slice(0, 512),
    mode: String(details.mode || '').slice(0, 128)
  }
  let descriptor
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      descriptor = fs.openSync(lockPath, 'wx')
      break
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error
      if (attempt === 0) {
        const recovery = recoverDefinitelyStaleLock(root, lockPath)
        if (recovery.recovered) continue
        throw new Error(recovery.reason || existingLockDescription(lockPath, root))
      }
      throw new Error(existingLockDescription(lockPath, root))
    }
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
    token,
    release () {
      if (released) return
      released = true
      try {
        const current = JSON.parse(fs.readFileSync(lockPath, 'utf8'))
        // Never delete a lock a later owner installed after our normal shutdown.
        if (validLockForDirectory(current, root) && current.pid === process.pid && current.token === token) {
          fs.unlinkSync(lockPath)
        }
      } catch {
        // A replacement/corruption must remain visible rather than being deleted on best
        // effort cleanup. The next launcher will fail closed and show the path.
      }
    }
  }
}

/**
 * A lane worker (benchmark-lanes.mjs) runs under its coordinator's lock instead of taking
 * one: the directory's lock must be valid, held by the parent process, and carry the exact
 * token the parent handed down. Anything else fails closed.
 */
export function assertLaneWorkerLease (progressDir, token, parentPid = process.ppid) {
  const root = path.resolve(String(progressDir || ''))
  const lockPath = path.join(root, STRICT_BENCHMARK_LOCK_FILE)
  const lock = readLock(lockPath)
  if (!validLockForDirectory(lock, root) || !token || lock.token !== token ||
      Number(lock.pid) !== Number(parentPid) || ownerAlive(lock.pid) !== true) {
    throw new Error(`Lane worker refused: ${lockPath} is not its live coordinator's lock.`)
  }
}

/** Focused crash-recovery regression checks used by the certified-library self-test. */
export function strictBenchmarkLockSelftest () {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-strict-lock-'))
  const lockPath = path.join(root, STRICT_BENCHMARK_LOCK_FILE)
  const recoveryPath = path.join(root, STRICT_BENCHMARK_RECOVERY_LOCK_FILE)
  const launchLockPath = path.join(root, BENCHMARK_LAUNCH_LOCK_FILE)
  const launchRecoveryPath = path.join(root, BENCHMARK_LAUNCH_RECOVERY_LOCK_FILE)
  const deadPid = 2_147_483_647
  const stale = (overrides = {}) => ({
    version: STRICT_BENCHMARK_LOCK_VERSION,
    owner: STRICT_BENCHMARK_LOCK_OWNER,
    token: 'a'.repeat(64),
    pid: deadPid,
    startedAt: new Date(0).toISOString(),
    progressDir: root,
    command: 'selftest',
    mode: 'selftest',
    ...overrides
  })
  try {
    const live = acquireStrictBenchmarkLock(root, { mode: 'selftest-live' })
    try {
      try {
        acquireStrictBenchmarkLock(root, { mode: 'selftest-contender' })
        throw new Error('strict_benchmark_lock_selftest_live_owner_was_replaced')
      } catch (error) {
        if (!/active/.test(String(error?.message || error))) throw error
      }
    } finally {
      live.release()
    }

    fs.writeFileSync(lockPath, JSON.stringify(stale()))
    const recovered = acquireStrictBenchmarkLock(root, { mode: 'selftest-recovered' })
    recovered.release()

    fs.writeFileSync(lockPath, JSON.stringify(stale({ owner: 'unknown_owner' })))
    try {
      acquireStrictBenchmarkLock(root)
      throw new Error('strict_benchmark_lock_selftest_unknown_owner_was_replaced')
    } catch (error) {
      if (!/unsupported/.test(String(error?.message || error))) throw error
    }
    if (!fs.existsSync(lockPath)) throw new Error('strict_benchmark_lock_selftest_unknown_owner_removed')
    fs.unlinkSync(lockPath)

    fs.writeFileSync(lockPath, JSON.stringify(stale()))
    fs.writeFileSync(recoveryPath, JSON.stringify({
      version: 1,
      owner: 'strict_benchmark_recovery',
      token: 'b'.repeat(64),
      pid: deadPid,
      progressDir: root,
      startedAt: new Date(0).toISOString()
    }))
    const recoveredAfterRecoveryCrash = acquireStrictBenchmarkLock(root, { mode: 'selftest-recovery-recovered' })
    recoveredAfterRecoveryCrash.release()

    fs.writeFileSync(lockPath, JSON.stringify(stale()))
    fs.writeFileSync(recoveryPath, '{}')
    try {
      acquireStrictBenchmarkLock(root)
      throw new Error('strict_benchmark_lock_selftest_malformed_recovery_lease_ignored')
    } catch (error) {
      if (!/recovery lease is malformed/.test(String(error?.message || error))) throw error
    }
    if (!fs.existsSync(lockPath)) throw new Error('strict_benchmark_lock_selftest_malformed_recovery_removed_owner')

    fs.writeFileSync(launchLockPath, JSON.stringify({
      version: 'benchmark-launch-lock-v1',
      owner: 'benchmark_job',
      token: 'c'.repeat(32),
      pid: deadPid,
      progressDir: root,
      startedAt: new Date(0).toISOString(),
      resetRequested: false
    }))
    fs.writeFileSync(launchRecoveryPath, JSON.stringify({
      version: 1,
      owner: 'benchmark_launch_recovery',
      token: 'd'.repeat(64),
      pid: deadPid,
      progressDir: root,
      startedAt: new Date(0).toISOString()
    }))
    const launchRecovery = recoverStaleBenchmarkLaunchLock(root)
    if (launchRecovery.status !== 'recovered' || fs.existsSync(launchLockPath) || fs.existsSync(launchRecoveryPath)) {
      throw new Error('strict_benchmark_lock_selftest_launch_recovery_failed')
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}
