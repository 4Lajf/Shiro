// Webpack config for `pnpm smoke` (scripts/smoke.mjs): the app's own electron/webpack.config.cjs, built into SMOKE_OUT instead of
// electron/build (a dev window may be running from there), with webpack's file cache under .local/smoke-cache so a repeat build is
// quick. In a git worktree without its own node_modules, packages come from the main checkout, but the code built is always this
// checkout's: 'common/webpack.config.cjs' is a workspace link to the main checkout's common/ and is pointed back here.
const Module = require('module')
const path = require('path')
const fs = require('fs')

const root = path.resolve(__dirname, '..')
const out = process.env.SMOKE_OUT
if (!out) throw new Error('set SMOKE_OUT (scripts/smoke.mjs does)')
const main = process.env.SMOKE_MAIN_CHECKOUT || root
const fallbacks = [path.join(main, 'electron'), path.join(main, 'common'), main]

const original = Module._resolveFilename
Module._resolveFilename = function (request, parent, ...rest) {
  if (request === 'common/webpack.config.cjs') request = path.join(root, 'common/webpack.config.cjs')
  try {
    return original.call(this, request, parent, ...rest)
  } catch (err) {
    for (const dir of fallbacks) {
      try { return original.call(this, request, { ...parent, id: dir, filename: path.join(dir, 'x.js'), paths: Module._nodeModulePaths(dir) }, ...rest) } catch {}
    }
    throw err
  }
}

const configs = require(path.join(root, 'electron/webpack.config.cjs'))
const modules = ['node_modules', ...fallbacks.map((d) => path.join(d, 'node_modules')), path.join(main, 'node_modules/.pnpm/node_modules')].filter((d) => d === 'node_modules' || fs.existsSync(d))
configs.forEach((c, i) => {
  c.output = { ...c.output, path: out }
  c.devtool = false
  // The cache entry is per place the packages come from: an entry built with the main checkout's packages names their files by
  // other paths than one built through this checkout's own (junctioned) node_modules, and webpack then fails on "conflicting
  // asset info" (jassub-worker.wasm, 2026-11-10).
  c.cache = { type: 'filesystem', cacheDirectory: path.join(root, '.local/smoke-cache/webpack'), name: `smoke-${i}-${c.target || 'web'}-${require('crypto').createHash('sha1').update(modules.join('|') + '|own:' + fs.existsSync(path.join(root, 'node_modules'))).digest('hex').slice(0, 8)}` }
  // An import of a name a module does not export fails the build instead of warning (coordinator 2026-11-10: a planted
  // missing export gave exit 1 with this, 0 without); electron/package.json web:build passes the same flag.
  c.module = { ...(c.module || {}), parser: { ...(c.module?.parser || {}), javascript: { ...(c.module?.parser?.javascript || {}), exportsPresence: 'error' } } }
  c.resolve = { ...(c.resolve || {}), modules }
  c.resolveLoader = { ...(c.resolveLoader || {}), modules }
})
module.exports = configs
