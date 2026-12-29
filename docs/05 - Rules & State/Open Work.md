---
title: "Open Work"
chapter: "05 - Rules & State"
status: active
updated: "2026-12-29"
---

> [[Shiru Wiki]] › **Rules & State** › Open Work

# Open Work

Active Shiru follow-ups waiting for owner input or hardware/release gates. Closed items live in git history; full test coverage and deferred mock boundaries live in [[Testing & Live Verification]].

## Open App Items

- **Wake-on-LAN real S3 sleep test (hardware-gated):** Windows NIC `Ethernet 3` is armed and 102-byte UDP:9 magic packets from Phone and MiTV were confirmed ([[Testing & Live Verification]]); run a real PC S3 Sleep -> Wake + `powercfg /lastwake` check when convenient.
- **First public release & live auto-update check (`R19`):** `electron/src/main/updateKeys.js` is populated, Android release keystore secrets are configured on public `4Lajf/Shiru`, and the first signed `v6.8.0-beta.2` release + live auto-update check are next.
- **"Possible" releases from the index snapshot (optional):** the next published snapshot also carries releases whose name does not confirm the series (`possible`, reason `name_unconfirmed`); `electron/src/main/localIndex/seedStore.js` skips them. Show them in the "possible" section if wanted.
- **A magnet or link added without its hash is not held against a removal of the same release under way** (`arrive` in `client/core/webtorrent.js`): the hash is only known a moment later. A request that ends early also stays in that list until the engine is restarted.
- **An episode from TorBox is not confirmed again after a restart:** its row is there, but AutoGrab marks an episode as downloaded only when its file is compared with the pieces of the torrent (`client/lib/diskProof.js`), and TorBox gives none.
- **A file from TorBox without an MD5 is checked by samples only:** when it came in parts, eight places of 64 KB are held against what the server has then, and it is loaded once more if they differ (`client/lib/torbox.js`). Two files of the same size that are alike at all eight would still pass, and so would a file whose MD5 at TorBox is known to be wrong. Tried with a stand-in server, never with the real TorBox.
- **What the log and a backup cannot tell from a word:** in the log about one in twenty random keys of 10 signs as a part of an address or the name of a server, one in ten of small letters and digits, mostly those with their digits at one end (`abcdefgh12`), and a short one of letters alone. In a backup about one in a hundred of 16 signs and about every third of 10, in an extension's field that says nothing of it. The key of an extension that marks its field with `secret: true` is always left out, and one that the settings hold is cut out of the log word for word.
- **Old encodings that are still read wrong:** Thai, Big5 and EUC-JP; Greek and KOI8-R written in capitals only; also very short files (up to about three lines) in the ones that are recognised.

---

| ← [[Current State]] | [[Shiru Wiki\|Wiki Index]] | [[Decisions Log]] → |
| :--- | :---: | ---: |
