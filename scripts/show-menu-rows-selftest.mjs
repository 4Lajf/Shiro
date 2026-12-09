// node --experimental-default-type=module scripts/show-menu-rows-selftest.mjs
// The four top rows of a show's right-click menu (common/modules/seasonal/showMenuRows.js): which are greyed and why.
// Owner 2026-11-10: the default view must work with no AniList sign-in. Signed out, "Find downloads", "Play" and "Download"
// (owner 2026-11-13: "yes") work for the newest aired episode (what a plain click opens); "Download missing episodes" needs
// the viewer's list and says "Sign in first".
import assert from 'node:assert/strict'
import { showMenuRows, NOTHING_AIRED, SIGN_IN_FIRST, NOTHING_TO_DOWNLOAD } from '../common/modules/seasonal/showMenuRows.js'

// Signed out, a show whose episode 3 is out with 3 missing episodes on disk: Download missing works offline without sign-in.
let r = showMenuRows({ behindEpisode: null, latestAired: 3, behind: 3, signedIn: false })
assert.equal(r.openEpisode, 3, 'the episode a plain click opens')
assert.deepEqual(r.find, { off: false, why: '' })
assert.deepEqual(r.play, { off: false, why: '' })
assert.deepEqual(r.download, { off: false, why: '' }, 'signed out, the app picks a download for the newest aired episode')
assert.equal(r.downloadEpisode, 3)
assert.deepEqual(r.missing, { off: false, why: '' }, 'signed out, missing episodes can still be downloaded offline')

// Signed out, all aired episodes already present (behind = 0): Nothing to download (never "Sign in first").
r = showMenuRows({ behindEpisode: null, latestAired: 3, behind: 0, signedIn: false })
assert.deepEqual(r.missing, { off: true, why: NOTHING_TO_DOWNLOAD })

// Signed out, nothing aired yet: all four off, each with the true reason.
r = showMenuRows({ behindEpisode: null, latestAired: 0, behind: 0, signedIn: false })
assert.equal(r.openEpisode, null)
assert.equal(r.downloadEpisode, null)
for (const row of [r.find, r.play, r.download, r.missing]) assert.deepEqual(row, { off: true, why: NOTHING_AIRED })

// Signed in, nothing aired yet: the same.
r = showMenuRows({ behindEpisode: null, latestAired: 0, behind: 0, signedIn: true })
for (const row of [r.find, r.play, r.download, r.missing]) assert.deepEqual(row, { off: true, why: NOTHING_AIRED })

// Signed in and behind: everything works, for the episode the viewer is behind on (not the newest).
r = showMenuRows({ behindEpisode: 4, latestAired: 6, behind: 3, signedIn: true })
assert.equal(r.openEpisode, 4)
assert.equal(r.downloadEpisode, 4, 'signed in, the episode the viewer is behind on, never the newest')
for (const row of [r.find, r.play, r.download, r.missing]) assert.deepEqual(row, { off: false, why: '' })

// Signed in and caught up: the window still opens for the newest episode (as a click does); the app's own download and
// "missing" have nothing to take and say so ("Sign in first" would be untrue there).
r = showMenuRows({ behindEpisode: null, latestAired: 6, behind: 0, signedIn: true })
assert.equal(r.openEpisode, 6)
assert.deepEqual(r.find, { off: false, why: '' })
assert.deepEqual(r.play, { off: false, why: '' })
assert.deepEqual(r.download, { off: true, why: NOTHING_TO_DOWNLOAD })
assert.equal(r.downloadEpisode, null, 'signed in and caught up, nothing is taken')
assert.deepEqual(r.missing, { off: true, why: NOTHING_TO_DOWNLOAD })

// Signed in, behind on one episode's card but with no count of missed episodes: only "missing" is off, with the reason.
r = showMenuRows({ behindEpisode: 7, latestAired: 7, behind: 0, signedIn: true })
assert.deepEqual(r.missing, { off: true, why: NOTHING_TO_DOWNLOAD })

// No greyed row is ever without a reason, whatever the card.
for (const behindEpisode of [null, 0, 2]) {
  for (const latestAired of [0, 1, 5]) {
    for (const behind of [0, 1, 4]) {
      for (const signedIn of [true, false]) {
        const m = showMenuRows({ behindEpisode, latestAired, behind, signedIn })
        for (const row of [m.find, m.play, m.download, m.missing]) assert.equal(row.off, row.why !== '', JSON.stringify({ behindEpisode, latestAired, behind, signedIn, row }))
        assert.equal(m.download.off, m.downloadEpisode == null, 'a working "Download" always names its episode')
      }
    }
  }
}

// A card that is one episode's (a schedule slot that has aired): that episode, signed in or out.
r = showMenuRows({ behindEpisode: 7, latestAired: 7, behind: 0, signedIn: false })
assert.equal(r.openEpisode, 7)
assert.deepEqual(r.find, { off: false, why: '' })
assert.deepEqual(r.download, { off: false, why: '' }, 'signed out, the card\'s own episode can be downloaded')
assert.equal(r.downloadEpisode, 7)
assert.deepEqual(r.missing, { off: true, why: NOTHING_TO_DOWNLOAD })
r = showMenuRows({ behindEpisode: 7, latestAired: 7, behind: 0, signedIn: true })
assert.deepEqual(r.download, { off: false, why: '' }, 'signed in, the card\'s own episode can be downloaded')

// Odd input never throws and never invents an episode.
r = showMenuRows({ behindEpisode: undefined, latestAired: null, behind: null })
assert.equal(r.openEpisode, null)
r = showMenuRows()
assert.equal(r.openEpisode, null)
assert.equal(showMenuRows({ latestAired: 'x' }).openEpisode, null)
assert.equal(showMenuRows({ behindEpisode: 0, latestAired: 3 }).openEpisode, 0, 'an episode 0 is an episode')

// The words: plain, no technical terms.
assert.equal(NOTHING_AIRED, 'Nothing aired yet')
assert.equal(SIGN_IN_FIRST, 'Sign in first')
assert.equal(NOTHING_TO_DOWNLOAD, 'Nothing to download')

console.log('show-menu-rows selftest: ok')
