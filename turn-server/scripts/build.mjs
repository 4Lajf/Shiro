/**
 * Cross-compile `shiro-turn` as a single static Linux amd64 binary for Feral Hosting
 * (`CGO_ENABLED=0 GOOS=linux GOARCH=amd64`).
 *
 * Usage:
 *   node turn-server/scripts/build.mjs
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const distDir = join(root, 'dist')
mkdirSync(distDir, { recursive: true })

const goBin = process.env.GO_BIN || 'go'
const outFile = join(distDir, 'shiro-turn-linux-amd64')

console.log('Running Go unit tests...')
execFileSync(goBin, ['test', '-v', './...'], { cwd: root, stdio: 'inherit' })

console.log(`Building static Linux amd64 binary -> ${outFile}`)
execFileSync(goBin, ['build', '-trimpath', '-ldflags', '-s -w', '-o', outFile, '.'], {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    CGO_ENABLED: '0',
    GOOS: 'linux',
    GOARCH: 'amd64'
  }
})
console.log('Build complete:', outFile)
