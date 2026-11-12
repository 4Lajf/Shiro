// How long an episode's record stands, in ONE place for the two sides that read it: the record itself
// (electron/src/main/seasonal/ledger.js `isClaimed`, `pruneLedger`) and the automatic check's own hold (client.js).

/**
 * How long an episode's record stands when nothing touches it. A record had no age: a show that left the lists kept its rows
 * for good, and only the newest 100 rows are ever compared with the downloads, so an old "downloaded" row could keep an episode
 * from being looked at again (owner 2026-11-11: "doing anything as final is scary"; audit row A38). Past this age a row no
 * longer claims its episode, read each time it is asked, and it is dropped when the record is next loaded. The next check then
 * looks at the episode as at any other: one whose file is on disk is found there and nothing is downloaded.
 */
export const GRAB_ROW_MAX_AGE_MS = 60 * 24 * 60 * 60 * 1000

/** Whether a record row is still within its age. @param {{ updatedAt?: number } | null | undefined} row @param {number} [now] */
export const rowStands = (row, now = Date.now()) => !!row && now - (Number(row.updatedAt) || 0) <= GRAB_ROW_MAX_AGE_MS
