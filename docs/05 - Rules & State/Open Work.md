---
title: "Open Work"
chapter: "05 - Rules & State"
status: active
updated: "2027-01-02"
---

> [[Shiro Wiki]] › **Rules & State** › Open Work

# Open Work

Active Shiro follow-ups waiting for owner input or hardware/release gates. Closed items live in git history; full test coverage and deferred mock boundaries live in [[Testing & Live Verification]].

## Open App Items

- **Remaining hardware checks after the Dec 30 - Jan 2 audit:** live debug builds passed on physical Xiaomi MiTV (`hardware-release-smoke.mjs` + `android-device-check.mjs`: 5 routes, TV D-pad, engine, embedded index, live torrent playback, Windows-1250 Polish subtitles, 0 ANRs/exceptions) and physical POCO X6 Pro (5 routes, native `RemoteDiscovery.checkPublicHost`, engine, embedded index, 0 ANRs/exceptions; media playback skipped while YouTube was active). Still not tried on physical hardware: a real LG webOS TV, a download folder on Android 10, leaving the app with a video open or still loading, holding left/right in the player, and media servers behind a name with several addresses.
- **Which file is the film:** a release of two files, `Show - 01` and `Show - 02`, can be a row of films as well as a series' episodes. Nothing in the names says which, so the first is taken for the film (`common/modules/anime/filmFile.js`). On the Download Server one video can be chosen per request, and an unclear Usenet post goes whole to an outside download program.
- **Private search server after the update:** in one rare case an account has to enter its address again, in another a new account that takes over a guest's settings can get the guest's older server (`electron/src/main/localIndex/accounts.js`).
- **The player page is still large:** `common/routes/player/PlayerPage.svelte` has about 7,600 lines. Its panels are in `common/routes/player/panels`. The room logic (Syncplay and Watch Together) stays in it: it reads and sets too much of the player to be apart without a bridge larger than itself. Put new logic in a module of its own.
- **Wake-on-LAN real S3 sleep test (hardware-gated):** Windows NIC `Ethernet 3` is armed and 102-byte UDP:9 magic packets from Phone and MiTV were confirmed ([[Testing & Live Verification]]); run a real PC S3 Sleep -> Wake + `powercfg /lastwake` check when convenient.
- **A file from TorBox without an MD5 is checked by samples only:** when it came in parts, eight places of 64 KB are held against what the server has then, and it is loaded once more if they differ (`client/lib/torbox.js`). Two files of the same size that are alike at all eight would still pass, and so would a file whose MD5 at TorBox is known to be wrong. Tried with a stand-in server, never with the real TorBox.
- **What the log and a backup cannot tell from a word:** in the log about one in twenty random keys of 10 signs as a part of an address or the name of a server, one in ten of small letters and digits, mostly those with their digits at one end (`abcdefgh12`), and a short one of letters alone. In a backup about one in a hundred of 16 signs and about every third of 10, in an extension's field that says nothing of it. The key of an extension that marks its field with `secret: true` is always left out, and one that the settings hold is cut out of the log word for word.

---

| ← [[Current State]] | [[Shiro Wiki\|Wiki Index]] | [[Decisions Log]] → |
| :--- | :---: | ---: |
