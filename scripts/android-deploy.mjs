#!/usr/bin/env node
/**
 * Repeatable Android APK build, release signing, and USB / Wireless ADB deploy helper.
 *
 * Examples:
 *   node scripts/android-deploy.mjs --debug --install
 *   node scripts/android-deploy.mjs --gen-keystore
 *   node scripts/android-deploy.mjs --release --install --connect 192.168.1.42:5555
 *   node scripts/android-deploy.mjs --pair 192.168.1.42:37123 482910
 */
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const androidDir = path.join(root, 'capacitor', 'android')
const argv = process.argv.slice(2)
const has = (flag) => argv.includes(flag)
const val = (flag) => {
  const idx = argv.indexOf(flag)
  return idx >= 0 ? argv[idx + 1] : ''
}

if (has('--help') || has('-h') || argv.length === 0) {
  console.log(`Usage: node scripts/android-deploy.mjs [options]
  --debug                 Build debug APK (default unless --release)
  --release               Build signed release APKs (uses keystore.properties or SHIRU_KEYSTORE_* env)
  --abi <abi|auto|universal> Build a single-ABI debug APK (arm64-v8a, armeabi-v7a, x86_64) to shrink ~242 MB down to ~62 MB; defaults to auto when --debug --install is used
  --serial <serial>       Target a specific ADB device serial (passed as adb -s <serial>)
  --skip-web              Skip capacitor web build & cap sync
  --install               Install built APK onto connected ADB device/TV and launch Shiru
  --pair <ip:port> <code> Pair wireless ADB (Android 11+ Developer Options -> Wireless debugging)
  --connect <ip:port>     Connect wireless ADB device/TV before installing
  --gen-keystore          Generate a local release keystore + gitignored keystore.properties`)
  process.exit(0)
}

function resolveAndroidEnv () {
  const env = { ...process.env }
  const localAppData = env.LOCALAPPDATA || ''
  if (!env.ANDROID_HOME && localAppData) {
    const sdk = path.join(localAppData, 'Android', 'Sdk')
    if (fs.existsSync(sdk)) {
      env.ANDROID_HOME = sdk
      env.ANDROID_SDK_ROOT = sdk
    }
  }
  if (localAppData) {
    const jdkBase = path.join(localAppData, 'Android', 'jdk-21')
    if (fs.existsSync(jdkBase)) {
      const sub = fs.readdirSync(jdkBase).find((d) => fs.statSync(path.join(jdkBase, d)).isDirectory())
      if (sub) env.JAVA_HOME = path.join(jdkBase, sub)
    }
  }
  const extraPath = [
    env.JAVA_HOME ? path.join(env.JAVA_HOME, 'bin') : '',
    env.ANDROID_HOME ? path.join(env.ANDROID_HOME, 'platform-tools') : ''
  ].filter(Boolean)
  if (extraPath.length) env.PATH = extraPath.join(path.delimiter) + path.delimiter + (env.PATH || '')
  return env
}

const env = resolveAndroidEnv()
const adbBin = process.platform === 'win32' ? 'adb.exe' : 'adb'
const keytoolBin = process.platform === 'win32' ? 'keytool.exe' : 'keytool'
const gradleBin = process.platform === 'win32' ? path.join(androidDir, 'gradlew.bat') : './gradlew'

function run (cmd, args, cwd = root, extraEnv = {}) {
  console.log(`> ${cmd} ${args.join(' ')}`)
  const needsShell = process.platform === 'win32' && (cmd.endsWith('.bat') || cmd.endsWith('.cmd'))
  const res = spawnSync(cmd, args, { cwd, env: { ...env, ...extraEnv }, stdio: 'inherit', shell: needsShell })
  if (res.status !== 0) process.exit(res.status || 1)
}

if (has('--gen-keystore')) {
  const ksPath = path.join(androidDir, 'shiru-release.keystore')
  const propsPath = path.join(androidDir, 'keystore.properties')
  if (fs.existsSync(ksPath)) {
    console.log(`Keystore already exists at ${ksPath}`)
  } else {
    const pass = crypto.randomBytes(18).toString('base64url')
    run(keytoolBin, [
      '-genkeypair', '-v',
      '-keystore', ksPath,
      '-storepass', pass,
      '-keypass', pass,
      '-alias', 'shiru',
      '-keyalg', 'RSA',
      '-keysize', '2048',
      '-validity', '10000',
      '-dname', 'CN=Shiru, OU=Personal, O=Shiru, L=Local, ST=Local, C=US'
    ], androidDir)
    const escapedPath = ksPath.replace(/\\/g, '\\\\').replace(/:/g, '\\:')
    fs.writeFileSync(propsPath, `storeFile=${escapedPath}\nstorePassword=${pass}\nkeyAlias=shiru\nkeyPassword=${pass}\n`, 'utf8')
    console.log(`Generated release keystore and wrote gitignored ${propsPath}`)
  }
  if (!has('--debug') && !has('--release') && !has('--install')) process.exit(0)
}

if (has('--pair')) {
  const idx = argv.indexOf('--pair')
  const target = argv[idx + 1]
  const code = argv[idx + 2]
  if (!target || !code) {
    console.error('Usage: --pair <ip:port> <6-digit-code>')
    process.exit(1)
  }
  run(adbBin, ['pair', target, code])
}

if (has('--connect')) {
  const target = val('--connect')
  if (!target) {
    console.error('Usage: --connect <ip:port>')
    process.exit(1)
  }
  run(adbBin, ['connect', target])
}

const VALID_ABIS = new Set(['arm64-v8a', 'armeabi-v7a', 'x86_64'])
const explicitSerial = val('--serial') || (has('--connect') ? val('--connect') : '')
const adbTargetArgs = explicitSerial ? ['-s', explicitSerial] : []

function detectDeviceAbi () {
  try {
    const raw = execFileSync(adbBin, [...adbTargetArgs, 'shell', 'getprop', 'ro.product.cpu.abi'], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    if (VALID_ABIS.has(raw)) return raw
    const list = execFileSync(adbBin, [...adbTargetArgs, 'shell', 'getprop', 'ro.product.cpu.abilist'], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split(',').map((s) => s.trim())
    return list.find((a) => VALID_ABIS.has(a)) || ''
  } catch {
    return ''
  }
}

const isRelease = has('--release')
const requestedAbi = val('--abi').trim()
let targetDebugAbi = ''
if (!isRelease && has('--debug')) {
  if (requestedAbi && requestedAbi !== 'auto' && requestedAbi !== 'universal') {
    if (!VALID_ABIS.has(requestedAbi)) {
      console.error(`Unsupported --abi "${requestedAbi}". Expected one of: arm64-v8a, armeabi-v7a, x86_64, auto, universal`)
      process.exit(1)
    }
    targetDebugAbi = requestedAbi
  } else if (requestedAbi === 'auto' || (!requestedAbi && has('--install'))) {
    targetDebugAbi = detectDeviceAbi()
    if (targetDebugAbi) console.log(`Detected connected device ABI: ${targetDebugAbi} (building slim single-ABI debug APK)`)
  }
}

if (has('--debug') || isRelease) {
  const capEnv = isRelease ? { NODE_ENV: 'production' } : { CAP_BUNDLED: '1' }
  if (!has('--skip-web')) {
    run(process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', ['-C', 'capacitor', 'build:web'], root, capEnv)
    run(process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', ['-C', 'capacitor', 'exec', 'cap', 'sync', 'android'], root, capEnv)
  }
  run(process.execPath, [path.join(root, 'scripts/android-node-bundle-check.mjs')]) // an app that ends at its start is not worth an APK
  const gradleArgs = [isRelease ? 'assembleRelease' : 'assembleDebug', '--no-daemon']
  if (!isRelease && targetDebugAbi) gradleArgs.push(`-PshiruAbi=${targetDebugAbi}`)
  run(gradleBin, gradleArgs, androidDir, capEnv)
}

if (has('--install')) {
  const detectedInstallAbi = targetDebugAbi || detectDeviceAbi()
  const apkCandidates = isRelease
    ? [
        ...(detectedInstallAbi ? [path.join(androidDir, `app/build/outputs/apk/release/app-${detectedInstallAbi}-release.apk`)] : []),
        path.join(androidDir, 'app/build/outputs/apk/release/app-universal-release.apk'),
        path.join(androidDir, 'app/build/outputs/apk/release/app-arm64-v8a-release.apk'),
        path.join(androidDir, 'app/build/outputs/apk/release/app-release.apk')
      ]
    : [
        ...(detectedInstallAbi ? [path.join(androidDir, `app/build/outputs/apk/debug/app-${detectedInstallAbi}-debug.apk`)] : []),
        path.join(androidDir, 'app/build/outputs/apk/debug/app-debug.apk')
      ]
  const apk = apkCandidates.find((p) => fs.existsSync(p))
  if (!apk) {
    console.error('No built APK found. Run with --debug or --release first.')
    process.exit(1)
  }
  console.log(`Installing ${apk}...`)
  run(adbBin, [...adbTargetArgs, 'install', '-r', apk])
  const pkg = isRelease ? 'watch.shiru' : 'watch.shiru.dev'
  try {
    execFileSync(adbBin, [...adbTargetArgs, 'shell', 'monkey', '-p', pkg, '-c', 'android.intent.category.LAUNCHER', '1'], { env, stdio: 'inherit' })
  } catch {}
}
