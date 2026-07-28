/**
 * Node module hook: resolve bare `anitomyscript` to the Node-bootstrapped vendor copy.
 * Load via: node --import ./scripts/register-anitomyscript.mjs …
 */
import { register } from 'node:module'
import { pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureAnitomyscriptVendor } from './ensure-anitomyscript-vendor.mjs'

const vendorUrl = ensureAnitomyscriptVendor()
const hookUrl = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'anitomyscript-resolve-hook.mjs')).href

process.env.SHIRU_ANITOMYSCRIPT_URL = vendorUrl
register(hookUrl)
