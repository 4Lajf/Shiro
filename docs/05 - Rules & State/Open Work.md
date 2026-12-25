---
title: "Open Work"
chapter: "05 - Rules & State"
status: active
updated: "2026-12-25"
---

> [[Shiru Wiki]] › **Rules & State** › Open Work

# Open Work

Active Shiru follow-ups waiting for owner input or hardware/release gates. Closed items live in git history; full test coverage and deferred mock boundaries live in [[Testing & Live Verification]].

## Open App Items

- **Wake-on-LAN real S3 sleep test (hardware-gated):** Windows NIC `Ethernet 3` is armed and 102-byte UDP:9 magic packets from Phone and MiTV were confirmed ([[Testing & Live Verification]]); run a real PC S3 Sleep -> Wake + `powercfg /lastwake` check when convenient.
- **First public release & update signing activation (`R19`):** Once `4Lajf/Shiru` is ready for public releases, populate `electron/src/main/updateKeys.js` (per [[Update Signing]]), configure Android release keystore secrets in `.github/workflows/main.yml`, and run one live end-to-end auto-update check against a published release tag.
- **"Possible" releases from the index snapshot (optional):** the next published snapshot also carries releases whose name does not confirm the series (`possible`, reason `name_unconfirmed`); `electron/src/main/localIndex/seedStore.js` skips them. Show them in the "possible" section if wanted.
- **A torrent that comes in fast stands still at first on a 32-bit TV:** seen on 25 December on the Xiaomi TV with a 46 MB film at 4 to 10 MB/s: the player's buffer is empty and the picture stands still for 2 to 7 s until the film is all there, then it plays at full pace. In some runs (about one in eight, in the build of the morning and in later ones alike) the first ten seconds after that go at 0.9 of the pace. The engine and the software decoder share four slow cores. `pnpm test:device` says for how long.
- **A key inside a group of an extension's settings can be lost with a backup of another device:** a group that holds a key of 16 or more random signs (`{ cfg: { mode, apiKey } }`) is left out of a backup as a whole (`isPrivateSetting` in `common/modules/settingsKeys.js`), and a backup that has that group without the key takes the place of this device's, key included. Reading a device's own backup back loses nothing.
- **A magnet or link added without its hash is not held against a removal of the same release under way** (`arrive` in `client/core/webtorrent.js`): the hash is only known a moment later. A request that ends early also stays in that list until the engine is restarted.
- **"Pause all" shows for a TorBox download and does nothing** (`common/routes/library/components/DownloadDrawer.svelte`, `pausableActiveStaging`): its row offers no pause any more.
- **The watching-together test is unreliable on a busy PC** (`scripts/sync-e2e-selftest.mjs`): it measures steps of 55 ms; 11 of 48 runs failed with 16 at once on 8 cores.
- **An error while the search index waits for its first download is given to the settings page as it is** (`waitForSeed` in `electron/src/main/localIndex/index.js` and `capacitor/src/background/localIndex.js`), not cleaned of a private address like the others.
- **An episode from TorBox is not confirmed again after a restart:** its row is there, but AutoGrab marks an episode as downloaded only when its file is compared with the pieces of the torrent (`client/lib/diskProof.js`), and TorBox gives none.
- **The debug APK hardly fits on that TV:** 242 MB with the libraries of four processors; an install over it fails with less than about 700 MB free. With only `lib/armeabi-v7a` it is 62 MB. `scripts/android-deploy.mjs` could build it for the processor of the device.

---

| ← [[Current State]] | [[Shiru Wiki\|Wiki Index]] | [[Decisions Log]] → |
| :--- | :---: | ---: |
