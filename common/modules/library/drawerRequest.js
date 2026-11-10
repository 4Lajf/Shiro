import { writable } from 'simple-store-svelte'

/**
 * A request to the download bar from elsewhere in the app: the Library's "Other downloads" figure opens it sorted by size (space
 * tools, coordinator's change 3). The bar reads it, opens, and clears it.
 * @type {import('simple-store-svelte').Writable<{ sort: 'size' } | null>}
 */
export const drawerRequest = writable(null)
