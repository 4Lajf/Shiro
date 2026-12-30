/**
 * Optional custom release-index source ("Shiro" source, off on fresh installs until a custom `releaseIndexUrl`
 * is configured in Settings -> Extensions).
 *
 * When configured, its list comes from the connected release index's `POST /rank` / `.list.json` answer
 * (`rankedModal.js`, read by the torrent modal) and nothing else. Settings → Extensions turns it off like any
 * extension (`settings.extensionsNew.shiro.enabled`), and installed extensions run only while it is off
 * (`sourceConflict.js`).
 */
import { settings } from '@/modules/settings.js'

/** The built-in source's key in `settings.extensionsNew` and in the extension results map. */
export const SHIRO_SOURCE_KEY = 'shiro'

/** Active only when a custom release index URL is explicitly configured and not turned off. @param {any} [value] the app settings */
export function shiroSourceEnabled (value = settings.value) {
  return Boolean(String(value?.releaseIndexUrl || '').trim()) && value?.extensionsNew?.[SHIRO_SOURCE_KEY]?.enabled !== false
}
