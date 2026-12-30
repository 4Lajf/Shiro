/**
 * The optional custom release-index source and installed extensions never run together (owner: "don't let any other extensions run
 * while the default one is on - triggering a conflict. If the defualt extension if off than the other extensions can do whatever
 * they want"). Turning one on while the other side is on is refused with a conflict; the handler never asks an installed extension
 * while the built-in source is on (handler.js), whatever their saved switches say.
 */
import { SHIRO_SOURCE_KEY, shiroSourceEnabled } from './shiroSource.js'

/** The installed extensions switched on, by key. @param {any} settings the app settings (`extensionsNew`) */
export function enabledInstalledExtensions (settings) {
  return Object.entries(settings?.extensionsNew || {}).filter(([key, value]) => key !== SHIRO_SOURCE_KEY && value?.enabled === true).map(([key]) => key)
}

/**
 * Whether a source may be switched on now, and what stands in its way: the built-in source while any installed extension is on,
 * an installed extension while the built-in source is on.
 * @param {string} key @param {any} settings
 * @returns {{ ok: true } | { ok: false, blockedBy: 'shiro' | 'extensions', message: string }}
 */
export function canEnableSource (key, settings) {
  if (key === SHIRO_SOURCE_KEY) {
    return enabledInstalledExtensions(settings).length
      ? { ok: false, blockedBy: 'extensions', message: 'Turn off your other extensions first: Shiro\'s own search doesn\'t run beside them.' }
      : { ok: true }
  }
  return shiroSourceEnabled(settings)
    ? { ok: false, blockedBy: 'shiro', message: 'Turn off Shiro\'s own search first: other extensions don\'t run beside it.' }
    : { ok: true }
}

/** Whether installed extensions may be asked at all: only while the built-in source is off. @param {any} [settings] */
export function installedExtensionsMayRun (settings) {
  return !shiroSourceEnabled(settings)
}

/**
 * Whether the extension manager may load this extension at all (its code fetched, its worker started, its site checked): never
 * while the built-in source is on (open work 3.16: an extension left switched on from before was still loaded and its site checked
 * at every start). The built-in source's own key is not an installed extension. @param {string} key @param {any} [settings]
 */
export function mayLoadExtension (key, settings) {
  return key === SHIRO_SOURCE_KEY || installedExtensionsMayRun(settings)
}
