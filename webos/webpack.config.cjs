const { dirname, join, resolve } = require('path')
const CopyWebpackPlugin = require('copy-webpack-plugin')
const { EsbuildPlugin } = require('esbuild-loader')
const esbuild = require('esbuild')
const commonConfig = require('common/webpack.config.cjs')
const { WebOsCssCompatPlugin } = require('./scripts/cssCompatPlugin.cjs')

const mode = process.env.NODE_ENV?.trim() || 'development'
const jassubDistDir = join(dirname(require.resolve('jassub/package.json')), 'dist')

function transpileEsmWorkerForChrome79 (content) {
  const res = esbuild.transformSync(content.toString('utf8'), {
    target: 'chrome79',
    format: 'esm',
    loader: 'js',
    minify: false
  })
  return Buffer.from(res.code, 'utf8')
}

// Downlevel ES2020-ES2024 syntax (?. / ?? / ||= / #privateMethods) so LG webOS TV 6.0 (Chromium 79)
// through webOS TV 26 (Chromium 132) all parse and execute the same `.ipk` cleanly.
const appMinimizer = [
  new EsbuildPlugin({
    target: 'chrome79',
    css: false,
    exclude: /^jassub\//
  })
]

const workerMinimizer = [
  new EsbuildPlugin({
    target: 'chrome79',
    css: false
  })
]

const alias = {
  '@/modules/support.js': join(__dirname, 'src', 'support.js'),
  '@': resolve(__dirname, '..', 'common')
}

const baseAppConfig = commonConfig(__dirname, alias, 'browser', 'index')

/** @type {import('webpack').Configuration} */
const appConfig = {
  ...baseAppConfig,
  name: 'webos-app',
  entry: [
    join(__dirname, 'src', 'main.js'),
    ...(Array.isArray(baseAppConfig.entry) ? baseAppConfig.entry : [baseAppConfig.entry].filter(Boolean)),
    join(__dirname, 'src', 'webosCompat.css')
  ],
  module: {
    ...(baseAppConfig.module || {}),
    rules: [
      ...((baseAppConfig.module && baseAppConfig.module.rules) || []),
      {
        // Inline Nunito Variable woff2 subsets as data URIs so LG webOS `file://` WebAppManager never blocks font loads.
        test: /\.woff2$/i,
        include: /@fontsource-variable[\\/]nunito/,
        type: 'asset/inline'
      }
    ]
  },
  output: {
    ...baseAppConfig.output,
    // Relative asset URLs are required so the packaged `.ipk` loads cleanly from `file://` on webOS TVs.
    publicPath: '',
    clean: { keep: /^jassub(\/|$)/ },
    environment: {
      arrowFunction: true,
      const: true,
      destructuring: true,
      optionalChaining: false
    }
  },
  optimization: {
    ...(baseAppConfig.optimization || {}),
    minimize: true,
    minimizer: appMinimizer
  },
  plugins: [
    ...(baseAppConfig.plugins || []),
    new WebOsCssCompatPlugin(),
    new CopyWebpackPlugin({
      patterns: [
        { from: join(__dirname, 'public'), to: '.', noErrorOnMissing: true },
        { from: join(jassubDistDir, 'wasm', 'jassub-worker.js'), to: 'jassub/jassub-worker.js', info: { minimized: true }, transform: transpileEsmWorkerForChrome79 },
        { from: join(jassubDistDir, 'wasm', 'jassub-worker.wasm'), to: 'jassub/jassub-worker.wasm' },
        { from: join(jassubDistDir, 'wasm', 'jassub-worker-modern.js'), to: 'jassub/jassub-worker-modern.js', info: { minimized: true } },
        { from: join(jassubDistDir, 'wasm', 'jassub-worker-modern.wasm'), to: 'jassub/jassub-worker-modern.wasm' },
        { from: join(jassubDistDir, 'default.woff2'), to: 'jassub/default.woff2' }
      ]
    })
  ],
  devServer: {
    static: {
      directory: join(__dirname, 'build')
    },
    devMiddleware: {
      writeToDisk: true
    },
    hot: false,
    liveReload: false,
    compress: true,
    allowedHosts: 'all',
    port: 5002
  }
}

/**
 * Bundle JASSUB's worker script into a self-contained browser Web Worker (`build/jassub/worker.js`)
 * with all npm imports (`abslink`, `lfa-ponyfill`) inlined while keeping `wasmWorkerUrl` dynamic.
 * @type {import('webpack').Configuration}
 */
const jassubWorkerConfig = {
  name: 'webos-jassub-worker',
  mode,
  devtool: mode === 'development' ? 'source-map' : false,
  target: 'webworker',
  stats: { warnings: false },
  entry: join(__dirname, 'src', 'jassubWorkerEntry.js'),
  output: {
    path: join(__dirname, 'build', 'jassub'),
    filename: 'worker.js',
    publicPath: ''
  },
  optimization: {
    splitChunks: false,
    minimize: true,
    minimizer: workerMinimizer
  },
  resolve: {
    extensions: ['.mjs', '.js']
  },
  module: {
    rules: [
      {
        test: /\.m?js$/,
        resolve: { fullySpecified: false }
      }
    ]
  }
}

module.exports = [jassubWorkerConfig, appConfig]
