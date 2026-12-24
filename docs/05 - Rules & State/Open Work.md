---
title: "Open Work"
chapter: "05 - Rules & State"
status: active
updated: "2026-12-24"
---

> [[Shiru Wiki]] › **Rules & State** › Open Work

# Open Work

Active Shiru follow-ups waiting for owner input or hardware/release gates. Closed items live in git history; full test coverage and deferred mock boundaries live in [[Testing & Live Verification]].

## Open App Items

- **Wake-on-LAN real S3 sleep test (hardware-gated):** Windows NIC `Ethernet 3` is armed and 102-byte UDP:9 magic packets from Phone and MiTV were confirmed ([[Testing & Live Verification]]); run a real PC S3 Sleep -> Wake + `powercfg /lastwake` check when convenient.
- **First public release & update signing activation (`R19`):** Once `4Lajf/Shiru` is ready for public releases, populate `electron/src/main/updateKeys.js` (per [[Update Signing]]), configure Android release keystore secrets in `.github/workflows/main.yml`, and run one live end-to-end auto-update check against a published release tag.
- **"Possible" releases from the index snapshot (optional):** the next published snapshot also carries releases whose name does not confirm the series (`possible`, reason `name_unconfirmed`); `electron/src/main/localIndex/seedStore.js` skips them. Show them in the "possible" section if wanted.

---

| ← [[Current State]] | [[Shiru Wiki\|Wiki Index]] | [[Decisions Log]] → |
| :--- | :---: | ---: |
