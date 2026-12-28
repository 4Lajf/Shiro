---
title: "Open Work"
chapter: "05 - Rules & State"
status: active
updated: "2026-12-28"
---

> [[Shiru Wiki]] › **Rules & State** › Open Work

# Open Work

Active Shiru follow-ups waiting for owner input or hardware/release gates. Closed items live in git history; full test coverage and deferred mock boundaries live in [[Testing & Live Verification]].

## Open App Items

- **Wake-on-LAN real S3 sleep test (hardware-gated):** Windows NIC `Ethernet 3` is armed and 102-byte UDP:9 magic packets from Phone and MiTV were confirmed ([[Testing & Live Verification]]); run a real PC S3 Sleep -> Wake + `powercfg /lastwake` check when convenient.
- **First public release & update signing activation (`R19`):** Once `4Lajf/Shiru` is ready for public releases, populate `electron/src/main/updateKeys.js` (per [[Update Signing]]), configure Android release keystore secrets in `.github/workflows/main.yml`, and run one live end-to-end auto-update check against a published release tag.
- **"Possible" releases from the index snapshot (optional):** the next published snapshot also carries releases whose name does not confirm the series (`possible`, reason `name_unconfirmed`); `electron/src/main/localIndex/seedStore.js` skips them. Show them in the "possible" section if wanted.
- **A torrent that comes in fast stands still at first on a 32-bit TV:** seen on 25 December on the Xiaomi TV with a 46 MB film at 4 to 10 MB/s: the player's buffer is empty and the picture stands still for 2 to 7 s until the film is all there, then it plays at full pace. In some runs (about one in eight, in the build of the morning and in later ones alike) the first ten seconds after that go at 0.9 of the pace. The engine and the software decoder share four slow cores. `pnpm test:device` says for how long. Measured on 28 December: in one of four starts the picture began with 1 s in the buffer, which ran out, and it stood still for about 3 s while 3 to 5 MB/s came in for a film that needs 0.5; the engine's main thread was at 60 to 80% of one core, the decoder at 50% of another. At 0.8 MB/s it never stood still. So neither the network nor the decoder is short of anything: what comes in does not reach the player in time. Whether the engine loads other pieces first or passes them on late is not known yet.
- **A magnet or link added without its hash is not held against a removal of the same release under way** (`arrive` in `client/core/webtorrent.js`): the hash is only known a moment later. A request that ends early also stays in that list until the engine is restarted.
- **"Pause all" shows for a TorBox download and does nothing** (`common/routes/library/components/DownloadDrawer.svelte`, `pausableActiveStaging`): its row offers no pause any more.
- **`pnpm test:e2e:app` stops at the Anime4K button of the player bar** (seen on 28 December, with the version before it too): it looks for a `.status-pill` that is not there after "Anime4K: Auto" is chosen, so nothing behind that is tried.
- **The watching-together test is unreliable on a busy PC** (`scripts/sync-e2e-selftest.mjs`): it measures steps of 55 ms; 11 of 48 runs failed with 16 at once on 8 cores.
- **An error while the search index waits for its first download is given to the settings page as it is** (`waitForSeed` in `electron/src/main/localIndex/index.js` and `capacitor/src/background/localIndex.js`), not cleaned of a private address like the others.
- **An episode from TorBox is not confirmed again after a restart:** its row is there, but AutoGrab marks an episode as downloaded only when its file is compared with the pieces of the torrent (`client/lib/diskProof.js`), and TorBox gives none.
- **Keys of RSS feeds and trackers stay in a settings backup when they stand in the path** (`https://tracker/<key>/announce`) or are short values of the query (`r=`, up to 23 signs): without them a loaded list would not work. The settings page says that keys are left out, so whoever passes a backup on gives these away. Wants a decision: leave them out and say so after loading, as for extensions, or ask when the backup is made.
- **A file from TorBox without an MD5 is checked by samples only:** when it came in parts, eight places of 64 KB are held against what the server has then, and it is loaded once more if they differ (`client/lib/torbox.js`). Two files of the same size that are alike at all eight would still pass, and so would a file whose MD5 at TorBox is known to be wrong. Tried with a stand-in server, never with the real TorBox.
- **What the log and a backup cannot tell from a word:** in the log about one in twenty random keys of 10 signs as a part of an address or the name of a server, one in ten of small letters and digits, mostly those with their digits at one end (`abcdefgh12`), and a short one of letters alone. In a backup about one in a hundred of 16 signs and about every third of 10, in an extension's field that says nothing of it. The key of an extension that marks its field with `secret: true` is always left out, and one that the settings hold is cut out of the log word for word.
- **Old encodings that are still read wrong:** Thai, Big5 and EUC-JP; Greek and KOI8-R written in capitals only; also very short files (up to about three lines) in the ones that are recognised.
- **Moving cut text is not yet seen on a real phone or TV** (`common/modules/lib/cutText.js`, `R20`): checked in the app on a PC at 390x844, 1440x900 and the TV size only, not in the old WebView of a TV.
- **The episode number is cut in the week schedule on a phone** (`.ep` in `common/routes/seasonal/components/WeekEntry.svelte` and `CalendarEntry.svelte`, "Ep 4 / 12" at 390 wide): the time beside it takes the room. A counter does not move, so the line needs another layout.
- **The debug APK hardly fits on that TV:** 242 MB with the libraries of four processors; an install over it fails with less than about 700 MB free. With only `lib/armeabi-v7a` it is 62 MB. `scripts/android-deploy.mjs` could build it for the processor of the device.

---

| ← [[Current State]] | [[Shiru Wiki\|Wiki Index]] | [[Decisions Log]] → |
| :--- | :---: | ---: |
