/**
 * The public halves of the keys Shiru's updates are signed with (owner 2026-11-12: "can you do like hashing checking etc
 * instead of certificate"). One text per key: what `node scripts/update-key.mjs new <folder>` prints. The private halves
 * are the owner's and are in no repository.
 *
 * EMPTY, as now: the check in updateCheck.js is off and an update is taken the way it always was. With one key or more,
 * an update is installed only when a note signed by one of them stands beside its installer.
 */
export const UPDATE_KEYS = Object.freeze([])
