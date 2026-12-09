const { join, resolve } = require('path')
const HtmlWebpackPlugin = require('html-webpack-plugin')

const mode = process.env.NODE_ENV?.trim() || 'development'

const commonConfig = require('common/webpack.config.cjs')

const isServe = process.env.WEBPACK_SERVE === 'true'
const devPort = Number(process.env.SHIRU_DEV_PORT) || 5000

const backgroundConfig = {
  name: 'background',
  devtool: 'source-map',
  stats: { warnings: false },
  entry: join(__dirname, 'src', 'background', 'background.js'),
  output: {
    path: join(__dirname, 'build'),
    filename: 'background.js'
  },
  mode,
  externals: {
    'utp-native': 'require("utp-native")',
    'fs-native-extensions': 'commonjs2 fs-native-extensions',
    'require-addon': 'commonjs2 require-addon'
  },
  resolve: {
    aliasFields: [],
    mainFields: ['module', 'main', 'node'],
    alias: {
      '@': resolve(__dirname, '..', 'common'),
      '@client': resolve(__dirname, '..', 'client'),
      'webtorrent-client': resolve(__dirname, '..', 'client/core/webtorrent.js'),
      'node-fetch': false,
      ws: false,
      wrtc: false,
      debug: resolve(__dirname, '../common/modules/lib/debug.cjs'),
      'webrtc-polyfill': resolve('../node_modules/webrtc-polyfill/browser.js'),
      'http-tracker': resolve('../node_modules/bittorrent-tracker/lib/client/http-tracker.js')
    }
  },
  plugins: [new HtmlWebpackPlugin({ filename: 'background.html' })],
  target: 'electron45.0-renderer',
  devServer: {
    devMiddleware: {
      writeToDisk: true
    },
    hot: true,
    compress: true,
    liveReload: false,
    allowedHosts: 'all',
    client: {
      overlay: {
        errors: true,
        warnings: false,
        runtimeErrors: false
      },
      webSocketURL: `ws://localhost:${devPort}/ws`
    },
    host: 'localhost',
    port: devPort
  }
}

const rendererConfig = {
  name: 'renderer',
  ...commonConfig(__dirname)
}

const preloadConfig = {
  name: 'preload',
  devtool: 'source-map',
  stats: { warnings: false },
  entry: join(__dirname, 'src', 'preload', 'preload.js'),
  output: {
    path: join(__dirname, 'build'),
    filename: 'preload.js'
  },
  resolve: {
    aliasFields: []
  },
  mode,
  target: 'electron45.0-preload'
}

const mainConfig = {
  name: 'main',
  devtool: 'source-map',
  entry: join(__dirname, 'src', 'main', 'main.js'),
  output: {
    path: join(__dirname, 'build'),
    filename: 'main.js'
  },
  externals: {
    '@paymoapp/electron-shutdown-handler': 'require("@paymoapp/electron-shutdown-handler")',
    'electron-libmpv': 'require("electron-libmpv")'
  },
  resolve: {
    aliasFields: [],
    alias: {
      '@': resolve(__dirname, '..', 'common')
    }
  },
  mode,
  target: 'electron45.0-main'
}

// During `webpack serve`, only serve renderer & background: webpack-dev-server injects browser HMR
// code (`require("events")`) into every compiled target, which crashes Electron's sandboxed preload
// and wipes out all `contextBridge` APIs (`window.syncplay`, `window.seasonal`, `window.common`, etc.).
const configs = isServe
  ? [backgroundConfig, rendererConfig]
  : [backgroundConfig, rendererConfig, preloadConfig, mainConfig]

// Build targets sequentially in production so 4 concurrent Terser worker pools + source maps do not exceed Windows commit memory.
if (!isServe) configs.parallelism = 1

/** @type {import('webpack').WebpackOptionsNormalized[]} */
module.exports = configs
