import { writable } from 'simple-store-svelte'

/**
 * Trigger store for re-launching `FirstLaunchSetupModal` on demand from Settings.
 * Payload: `{ nonce: number, advanced?: boolean, step?: string } | null`.
 *
 * @type {import('simple-store-svelte').Writable<{ nonce: number, advanced?: boolean, step?: string } | null>}
 */
export const firstLaunchSetupRequest = writable(null)

let reqCounter = 0

/**
 * Open the guided setup wizard on demand from Settings.
 * @param {{ advanced?: boolean, step?: string }} [opts]
 */
export function launchSetupWizard (opts = {}) {
  reqCounter += 1
  firstLaunchSetupRequest.set({
    nonce: reqCounter,
    advanced: !!opts.advanced,
    ...(opts.step ? { step: opts.step } : {})
  })
}
