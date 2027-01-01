---
title: "Open Work"
chapter: "05 - Rules & State"
status: active
updated: "2027-01-01"
---

> [[Shiro Wiki]] › **Rules & State** › Open Work

# Open Work

Active Shiro follow-ups waiting for owner input or hardware/release gates. Closed items live in git history; full test coverage and deferred mock boundaries live in [[Testing & Live Verification]].

## Open App Items

- **Phone, TV and LG TV check of the Dec 30 - Jan 1 audit:** automatic tests and the offline Electron run pass, but nothing of it was tried on a device. Most worth trying: leaving the app with a video open or still loading, closing the small window, OK on buttons inside rows, holding left and right in the player, a download folder on Android 10, and media servers behind a name with several addresses.
- **Real app check on PC:** putting the small player away in a Syncplay room and in a lobby and coming back, a film from a Download Server release, and Play on an episode in a Library folder.
- **Owner decisions left by the audit:**
  - With adult content off, 18+ shows on the viewer's own list show under some sort orders and not under others.
  - With "Persist files" off, episodes that were only played are deleted past the limit.
  - Someone whose video is loading no longer holds a Syncplay room back, but catches up once.
  - After "Stay" on the Up Next card, Next does not mark the episode watched.
  - Signed out and without an extension, the release window does not offer to open Extensions.
  - "My anime" on the schedule follows "Lists to show".
- **Starting a rewatch while offline:** Play on a completed show says that the rewatch was not started, because the account cannot be asked (`common/modules/anime/anime.js`). Its episodes are then not recorded.
- **Which file is the film:** with two numbered files only, `Show - 01` can still be taken for a film called "Show" (`common/modules/anime/filmFile.js`). On the Download Server one video can be chosen per request, and an unclear Usenet post goes whole to an outside download program.
- **Episodes filed under a wrong number before the audit** stay there until Rescan in the Library.
- **Private search server after the update:** in one rare case an account has to enter its address again, in another a new account that takes over a guest's settings can get the guest's older server (`electron/src/main/localIndex/accounts.js`).
- **Watch history** is written whole every 10 seconds of playback (`common/modules/anime/animeprogress.js`).
- **The player page is still large:** `common/routes/player/PlayerPage.svelte` has about 7,600 lines. Its panels are in `common/routes/player/panels`. The room logic (Syncplay and Watch Together) stays in it: it reads and sets too much of the player to be apart without a bridge larger than itself. Put new logic in a module of its own.
- **Wake-on-LAN real S3 sleep test (hardware-gated):** Windows NIC `Ethernet 3` is armed and 102-byte UDP:9 magic packets from Phone and MiTV were confirmed ([[Testing & Live Verification]]); run a real PC S3 Sleep -> Wake + `powercfg /lastwake` check when convenient.
- **Extensions on Android behind some VPN apps:** apps like Clash or sing-box can answer every site name with a `198.18.x.x` address. The PC accepts that for a looked-up name (`isPublicDestination` in `common/modules/netAddress.js`), `RemoteDiscovery.java` still refuses it.
- **A file from TorBox without an MD5 is checked by samples only:** when it came in parts, eight places of 64 KB are held against what the server has then, and it is loaded once more if they differ (`client/lib/torbox.js`). Two files of the same size that are alike at all eight would still pass, and so would a file whose MD5 at TorBox is known to be wrong. Tried with a stand-in server, never with the real TorBox.
- **What the log and a backup cannot tell from a word:** in the log about one in twenty random keys of 10 signs as a part of an address or the name of a server, one in ten of small letters and digits, mostly those with their digits at one end (`abcdefgh12`), and a short one of letters alone. In a backup about one in a hundred of 16 signs and about every third of 10, in an extension's field that says nothing of it. The key of an extension that marks its field with `secret: true` is always left out, and one that the settings hold is cut out of the log word for word.

---

| ← [[Current State]] | [[Shiro Wiki\|Wiki Index]] | [[Decisions Log]] → |
| :--- | :---: | ---: |
