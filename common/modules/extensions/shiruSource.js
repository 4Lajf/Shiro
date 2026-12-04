/**
 * The built-in "Shiru" source (owner: "make OUR way the default turned on thing and treat it as extension (it can be
 * turned off to allow something else to take over results)"; "thing is tho we want to have it built-in").
 *
 * Its list is the hosted release index's `POST /rank` answer (rankedModal.js, read by the torrent modal) and nothing else: the app
 * searches no host itself (owner: "App relies only on the index API", "Finder only in the API"). An index outage
 * is the server's error, shown as one, never answered by a search of the app's own. Settings → Extensions turns it off like any
 * extension (`settings.extensionsNew.shiru.enabled`; on unless turned off), and installed extensions run only while it is off
 * (sourceConflict.js).
 */
import { settings } from '@/modules/settings.js'

/** The built-in source's key in `settings.extensionsNew` and in the extension results map. */
export const SHIRU_SOURCE_KEY = 'shiru'
export const SHIRU_SOURCE_NAME = 'Shiru'

/** Active only when a custom release index URL is explicitly configured and not turned off. @param {any} [value] the app settings */
export function shiruSourceEnabled (value = settings.value) {
  return Boolean(String(value?.releaseIndexUrl || '').trim()) && value?.extensionsNew?.[SHIRU_SOURCE_KEY]?.enabled !== false
}
