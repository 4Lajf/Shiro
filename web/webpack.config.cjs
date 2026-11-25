/**
 * Standalone Release Index web UI build (owner 2026-11-02: "a web version of the same search engine shiru uses - no drift - used from
 * the same codebase"; 2026-11-12: client-side ordering from `.list.json.gz`). `web` is a workspace package beside `electron` and
 * `capacitor`, importing the shared index client, `.list.json` local ranker, and modal view mapping from `common/` via `@`.
 *
 * Build: `pnpm build:web` (output in web/dist, static files the index server serves at /).
 * Serve locally: `pnpm dev:web` (defaults to https://anime.anithing.moe when RELEASE_INDEX_URL is unset).
 */
const { join, resolve } = require('path')
const { existsSync, realpathSync } = require('fs')
const webpack = require('webpack')
const HtmlWebpackPlugin = require('html-webpack-plugin')
const MiniCssExtractPlugin = require('mini-css-extract-plugin')

const mode = process.env.NODE_ENV?.trim() || 'production'
const isDev = mode === 'development'
const releaseIndexUrl = process.env.RELEASE_INDEX_URL?.trim() || ''
// The workspace link (web/node_modules/common -> ../common) once installed, else the same sibling folder. Never a `common` hoisted
// to the repository's node_modules: in a git worktree that one can be another checkout's.
const linked = join(__dirname, 'node_modules', 'common')
const common = existsSync(join(linked, 'package.json')) ? realpathSync(linked) : resolve(__dirname, '..', 'common')

const FAVICON_SVG = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">' +
  '<rect width="32" height="32" rx="8" fill="#26272c"/>' +
  '<rect x="7" y="8" width="18" height="3.2" rx="1.6" fill="#ecebe7"/>' +
  '<rect x="7" y="14.4" width="12" height="3.2" rx="1.6" fill="#adada9"/>' +
  '<rect x="7" y="20.8" width="7" height="3.2" rx="1.6" fill="#7c7d82"/>' +
  '</svg>'
)

/** @type {import('webpack').Configuration} */
module.exports = {
  devtool: 'source-map',
  entry: isDev
    ? {
        main: join(__dirname, 'src', 'main.js'),
        uikit: join(__dirname, 'src', 'uikit', 'main.js')
      }
    : join(__dirname, 'src', 'main.js'),
  stats: { warnings: false },
  output: {
    path: join(__dirname, 'dist'),
    filename: isDev ? '[name].[contenthash:8].js' : 'search.[contenthash:8].js',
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
        use: { loader: 'svelte-loader', options: { compilerOptions: { dev: isDev, enableSourcemap: isDev }, emitCss: true } }
      },
      {
        test: /\.css$/,
        use: [MiniCssExtractPlugin.loader, 'css-loader']
      },
      {
        // As common/webpack.config.cjs: Svelte's .mjs and directory imports under webpack 5's ESM rules.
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
    new webpack.DefinePlugin({
      __RELEASE_INDEX_URL__: JSON.stringify(releaseIndexUrl)
    }),
    new MiniCssExtractPlugin({ filename: isDev ? '[name].[contenthash:8].css' : 'search.[contenthash:8].css' }),
    new HtmlWebpackPlugin({
      filename: 'index.html',
      chunks: ['main'],
      inject: 'body',
      scriptLoading: 'module',
      templateContent: /* html */`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="#1c1d21">
<meta name="description" content="Find the best verified release of any anime episode — magnets, website links, and Usenet posts.">
<title>Anime Release Index</title>
<link rel="icon" href="${FAVICON_SVG}" type="image/svg+xml">
</head>
<body></body>
</html>`
    }),
    ...(isDev
      ? [
          new HtmlWebpackPlugin({
            filename: 'uikit.html',
            chunks: ['uikit'],
            inject: 'body',
            scriptLoading: 'module',
            templateContent: /* html */`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="#1c1d21">
<title>UI Kit · Anime Release Index (Local)</title>
<link rel="icon" href="${FAVICON_SVG}" type="image/svg+xml">
</head>
<body></body>
</html>`
          })
        ]
      : [])
  ],
  devServer: {
    static: join(__dirname, 'dist'),
    port: Number(process.env.PORT) || 5180,
    hot: true,
    setupMiddlewares (middlewares, devServer) {
      devServer.app.get(['/uikit', '/uikit/'], (req, res, next) => {
        req.url = '/uikit.html'
        next()
      })
      return middlewares
    }
  }
}
