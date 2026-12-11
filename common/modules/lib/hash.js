/**
 * Shared 40-character hexadecimal SHA-1 / BitTorrent v1 info-hash patterns.
 * Pure zero-import module safe for plain Node selftests, Web Workers, and Electron main/renderer.
 */

/** Strict lowercase 40-hex BitTorrent info-hash. */
export const HEX40 = /^[0-9a-f]{40}$/

/** Case-insensitive 40-hex BitTorrent info-hash. */
export const HEX40_CI = /^[0-9a-f]{40}$/i
