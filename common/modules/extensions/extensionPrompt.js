import { writable } from 'simple-store-svelte'

/**
 * Manual trigger store for opening `ExtensionPromptModal` on demand (e.g. from signed-in empty states).
 * @type {import('simple-store-svelte').Writable<{ nonce: number } | null>}
 */
export const extensionPromptRequest = writable(null)

let promptCounter = 0

export function openExtensionPrompt () {
  promptCounter += 1
  extensionPromptRequest.set({ nonce: promptCounter })
}

export function closeExtensionPrompt () {
  extensionPromptRequest.set(null)
}
