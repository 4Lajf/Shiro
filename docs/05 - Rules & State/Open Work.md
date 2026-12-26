---
title: "Open Work"
chapter: "05 - Rules & State"
status: active
updated: "2026-12-26"
---

> [[Shiru Wiki]] › **Rules & State** › Open Work

# Open Work

Active Shiru follow-ups waiting for owner input or hardware/release gates. Closed items live in git history; full test coverage and deferred mock boundaries live in [[Testing & Live Verification]].

## Open App Items

- **Wake-on-LAN real S3 sleep test (hardware-gated):** Windows NIC `Ethernet 3` is armed and 102-byte UDP:9 magic packets from Phone and MiTV were confirmed ([[Testing & Live Verification]]); run a real PC S3 Sleep -> Wake + `powercfg /lastwake` check when convenient.
- **First public release & update signing activation (`R19`):** Once `4Lajf/Shiru` is ready for public releases, populate `electron/src/main/updateKeys.js` (per [[Update Signing]]), configure Android release keystore secrets in `.github/workflows/main.yml`, and run one live end-to-end auto-update check against a published release tag.
- **"Possible" releases from the index snapshot (optional):** the next published snapshot also carries releases whose name does not confirm the series (`possible`, reason `name_unconfirmed`); `electron/src/main/localIndex/seedStore.js` skips them. Show them in the "possible" section if wanted.
- **A torrent that comes in fast stands still at first on a 32-bit TV:** seen on 25 December on the Xiaomi TV with a 46 MB film at 4 to 10 MB/s: the player's buffer is empty and the picture stands still for 2 to 7 s until the film is all there, then it plays at full pace. In some runs (about one in eight, in the build of the morning and in later ones alike) the first ten seconds after that go at 0.9 of the pace. The engine and the software decoder share four slow cores. `pnpm test:device` says for how long.
- **A magnet or link added without its hash is not held against a removal of the same release under way** (`arrive` in `client/core/webtorrent.js`): the hash is only known a moment later. A request that ends early also stays in that list until the engine is restarted.
- **"Pause all" shows for a TorBox download and does nothing** (`common/routes/library/components/DownloadDrawer.svelte`, `pausableActiveStaging`): its row offers no pause any more.
- **The watching-together test is unreliable on a busy PC** (`scripts/sync-e2e-selftest.mjs`): it measures steps of 55 ms; 11 of 48 runs failed with 16 at once on 8 cores.
- **An error while the search index waits for its first download is given to the settings page as it is** (`waitForSeed` in `electron/src/main/localIndex/index.js` and `capacitor/src/background/localIndex.js`), not cleaned of a private address like the others.
- **An episode from TorBox is not confirmed again after a restart:** its row is there, but AutoGrab marks an episode as downloaded only when its file is compared with the pieces of the torrent (`client/lib/diskProof.js`), and TorBox gives none.
- **Keys of RSS feeds and trackers stay in a settings backup when they stand in the path** (`https://tracker/<key>/announce`) or are short values of the query (`r=`, up to 23 signs): without them a loaded list would not work. The settings page says that keys are left out, so whoever passes a backup on gives these away. Wants a decision: leave them out and say so after loading, as for extensions, or ask when the backup is made.
- **A file from TorBox can be put together of two:** only when TorBox tells no MD5 and the file on its server is replaced by another of the very same size while it loads. Several servers of one file can tell different `ETag`s, and the PC app is not shown that header at all, so it cannot be told apart safely (`client/lib/rangeDownload.js`).
- **What the log and a backup cannot tell from a word:** a short key as the only part of an address (`https://server/<10 signs>`), a key as the name of a server, and in a backup a short key of small letters and few digits in an extension's field that says nothing of it. The key of an extension that marks its field with `secret: true` is always left out, and one that the settings hold is cut out of the log word for word.
- **Old encodings that are still read wrong:** Greek, Arabic, Hebrew, Thai, KOI8-R, Big5, EUC-JP, and Czech, Slovak and Hungarian saved as ISO-8859-2; also very short files (up to about three lines) in the ones that are recognised.
- **The debug APK hardly fits on that TV:** 242 MB with the libraries of four processors; an install over it fails with less than about 700 MB free. With only `lib/armeabi-v7a` it is 62 MB. `scripts/android-deploy.mjs` could build it for the processor of the device.

---

| ← [[Current State]] | [[Shiru Wiki\|Wiki Index]] | [[Decisions Log]] → |
| :--- | :---: | ---: |
