const commonConfig = require('common/webpack.config.cjs')
const { join, resolve } = require('path')
const CopyWebpackPlugin = require('copy-webpack-plugin')
const { EsbuildPlugin } = require('esbuild-loader')

const mode = process.env.NODE_ENV?.trim() || 'development'

const alias = {
  '@/modules/support.js': join(__dirname, 'src', 'main', 'support.js'),
  '@': resolve(__dirname, '..', 'common')
}
const common = commonConfig(__dirname, alias, 'browser', 'index')

/** @type {import('webpack').Configuration} */
const capacitorConfig = {
  devtool: 'source-map',
  entry: [join(__dirname, 'src', 'background', 'background.js')],
  output: {
    path: join(__dirname, 'build', 'nodejs'),
    filename: 'index.js'
  },
  mode,
  externals: {
    bridge: 'require("bridge")',
    'utp-native': 'require("utp-native")',
    'fs-native-extensions': 'commonjs2 fs-native-extensions',
    'require-addon': 'commonjs2 require-addon'
  },
  resolve: {
    modules: [
      'node_modules',
      resolve(__dirname, '../node_modules'),
      resolve(__dirname, '../client/node_modules'),
      resolve(__dirname, '../capacitor/node_modules'),
      resolve(__dirname, 'node_modules')
    ],
    aliasFields: [],
    mainFields: ['module', 'main', 'node'],
    alias: {
      ...alias,
      wrtc: false,
      'node-datachannel': false,
      '@client': resolve(__dirname, '..', 'client'),
      'webtorrent-client': resolve(__dirname, '..', 'client/core/webtorrent.js'),
      debug: resolve(__dirname, '..', 'common/modules/lib/debug.cjs'),
      'http-tracker': resolve('../node_modules/bittorrent-tracker/lib/client/http-tracker.js'),
      'webrtc-polyfill': false // no webrtc on mobile, need the resources
    }
  },
  target: 'node',
  devServer: {
    devMiddleware: {
      writeToDisk: true
    },
    hot: true,
    compress: true,
    liveReload: false,
    client: {
      overlay: {
        errors: true,
        warnings: false,
        runtimeErrors: false
      }
    },
    port: 5001
  },
  plugins: [
    new CopyWebpackPlugin({
      patterns: [
        {
          from: join(__dirname, 'public', 'nodejs'),
          globOptions: {
            ignore: [
              '**/Dockerfile',
              '**/setup-deps.sh',
              '**/pnpm-lock.yaml',
              '**/pnpm-workspace.yaml',
              '**/node_modules/.modules.yaml',
              '**/node_modules/.pnpm/**'
            ]
          }
        }
      ]
    })
  ]
}

module.exports = [
  capacitorConfig,
  {
    ...common,
    // The page is written for the web views from 80 on that TVs are stuck on (webviewPolyfills.js): newer syntax (`#privateMethods`
    // came with 84) stopped the whole script there, and nothing was drawn. In every build, as webos/webpack.config.cjs does it.
    optimization: {
      ...(common.optimization || {}),
      minimize: true,
      minimizer: [new EsbuildPlugin({ target: 'chrome80', css: false, minify: mode === 'production' })]
    },
    output: {
      ...common.output,
      clean: { keep: /^nodejs(\/|$)/ }
    },
    entry: [join(__dirname, 'src', 'main', 'main.js'), ...(Array.isArray(common.entry) ? common.entry : [common.entry].filter(Boolean))]
  }
]