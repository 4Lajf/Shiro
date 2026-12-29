/**
 * The public halves of the keys Shiru's updates are signed with (owner 2026-11-12: "can you do like hashing checking etc
 * instead of certificate"). One text per key: what `node scripts/update-key.mjs new <folder>` prints. The private halves
 * are the owner's and are in no repository.
 *
 * With one key or more, an update is installed only when a note signed by one of them stands beside its installer.
 */
export const UPDATE_KEYS = Object.freeze([
  'QAEuoZVeT7s1NdbseJlt6OmE3aMjcQFuPrJ0amAgiyo='
])
