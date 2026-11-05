/**
 * Whether Home shows the server's "New on Shiru" row (releaseFeed.js): only while the Shiru source is on and the server's feed has
 * an episode in it. Otherwise there is no row and no empty header (owner 2026-11-05: "Yes, bring RSS back": the user's own RSS rows
 * are the home feed; the server's row is an extra). Kept apart from releaseFeed.js so it loads without the card builders.
 */
import { writable } from 'simple-store-svelte'
import { settings } from '@/modules/settings.js'
import { shiruSourceEnabled } from '@/modules/extensions/shiruSource.js'
import { releaseIndexEventStore } from '@/modules/seasonal/grab/releaseIndexClient.js'
import { feedEpisodes } from '@/modules/seasonal/grab/releaseIndexEvents.js'

/** The leads the index's events brought so far, or none when nothing is connected. */
export const currentLeads = () => releaseIndexEventStore()?.recent?.() || []

/** @param {any} [value] the app settings @param {any[]} [leads] the index's leads, newest first */
export function releaseFeedShown (value = settings.value, leads = currentLeads()) {
  return shiruSourceEnabled(value) && feedEpisodes(leads).length > 0
}

/** Whether the row shows now: follows the Shiru switch at once, and the feed whenever `refreshReleaseFeedShown` runs. */
export const releaseFeedVisible = writable(false)

/** @param {any[]} [leads] the index's leads (the event store's by default) */
export function refreshReleaseFeedShown (leads = currentLeads()) {
  const shown = releaseFeedShown(settings.value, leads)
  if (releaseFeedVisible.value !== shown) releaseFeedVisible.value = shown
}

settings.subscribe(() => refreshReleaseFeedShown())
