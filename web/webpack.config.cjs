/**
 * The web search's build (owner 2026-11-02: "a web version of the same search engine shiru uses - no drift - used from the same
 * codebase"; "the end goal is to have shared code that the shiru app can use and the website can use"). `web` is a workspace package
 * beside `electron` and `capacitor`, depending on `common` (workspace:*): the list, ranking, view and index code all come from
 * there, through the app's `@` alias. web/src holds the page shell and the adapters only. One import differs from the app's:
 * TorrentCard.svelte's `@/modules/anime/anime.js` (two image lookups for a component the web never renders) goes to
 * src/adapters/anime.js. `scripts/web-search-drift-selftest.mjs` checks the built module list against common/.
 *
 * Build: `pnpm build:web` (output in web/dist, static files the index server serves at /). Serve locally: `pnpm dev:web`.
 */
const { join, resolve } = require('path')
const { existsSync, realpathSync } = require('fs')
const HtmlWebpackPlugin = require('html-webpack-plugin')
const MiniCssExtractPlugin = require('mini-css-extract-plugin')

const mode = process.env.NODE_ENV?.trim() || 'production'
const isDev = mode === 'development'
// The workspace link (web/node_modules/common -> ../common) once installed, else the same sibling folder. Never a `common` hoisted
// to the repository's node_modules: in a git worktree that one can be another checkout's.
const linked = join(__dirname, 'node_modules', 'common')
const common = existsSync(join(linked, 'package.json')) ? realpathSync(linked) : resolve(__dirname, '..', 'common')

/** @type {import('webpack').Configuration} */
module.exports = {
  devtool: 'source-map',
  entry: join(__dirname, 'src', 'main.js'),
  stats: { warnings: false },
  output: {
    path: join(__dirname, 'dist'),
    filename: 'search.[contenthash:8].js',
    chunkFilename: 'chunk.[contenthash:8].js',
    publicPath: '/',
    clean: true
  },
  experiments: { topLevelAwait: true },
  mode,
  module: {
    rules: [
      {
        test: /\.svelte$/,
        use: { loader: 'svelte-loader', options: { compilerOptions: { dev: isDev }, emitCss: true } }
      },
      {
        test: /\.css$/,
        use: [MiniCssExtractPlugin.loader, 'css-loader']
      },
      {
        // The one import the web replaces, for TorrentCard.svelte only (see the file's comment). The app's lazy imports of the
        // AniList client (settings.js, cache.js) keep the real `anime.js`: they are built but never loaded by the page.
        test: join(common, 'modals', 'torrent', 'components', 'TorrentCard.svelte'),
        resolve: { alias: { '@/modules/anime/anime.js$': join(__dirname, 'src', 'adapters', 'anime.js') } }
      },
      {
        // As common/webpack.config.cjs: Svelte's .mjs and directory imports (`@/modules/library`) under webpack 5's ESM rules.
        test: /\.m?js$/,
        resolve: { fullySpecified: false }
      }
    ]
  },
  resolve: {
    aliasFields: ['browser'],
    fallback: { path: require.resolve('path-browserify') },
    alias: {
      '@': common,
      module: false,
      url: false,
      debug: join(common, 'modules', 'lib', 'debug.cjs')
    },
    extensions: ['.mjs', '.js', '.svelte'],
    mainFiles: ['index'],
    conditionNames: ['svelte', 'browser', 'import', 'module', 'default']
  },
  plugins: [
    new MiniCssExtractPlugin({ filename: 'search.[contenthash:8].css' }),
    new HtmlWebpackPlugin({
      filename: 'index.html',
      inject: 'body',
      scriptLoading: 'module',
      templateContent: /* html */`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="theme-color" content="#17191C">
<title>Shiru release search</title>
<link rel="icon" href="/icon_filled.png" type="image/png">
</head>
<body></body>
</html>`
    }),
    new (require('copy-webpack-plugin'))({ patterns: [{ from: join(common, 'public', 'icon_filled.png') }] })
  ],
  devServer: {
    static: join(__dirname, 'dist'),
    port: 5180,
    historyApiFallback: true
  },
  target: 'web'
}
