---
title: "Update Signing"
chapter: "04 - Platforms & Operations"
status: active
updated: "2026-12-29"
---

> [[Shiro Wiki]] › **Platforms & Operations** › Update Signing

# Ed25519 Release Update Signing (`R19`)

Both **Windows Electron** (`electron-updater` + `electron/src/main/updateCheck.js`) and **Android** (`FileManager.hashDownloadedUpdate()` + `capacitor/src/main/updater.js`) verify downloaded releases against a free **Ed25519 `.sig` signature + SHA-512 hash** signed offline on the owner's PC (`R19`). Missing or invalid signatures delete the download and abort install.

> **Current status:** **Active** — `UPDATE_KEYS` in `electron/src/main/updateKeys.js` holds the owner's Ed25519 public key and Android release signing secrets (`SIGNING_KEY`, `ALIAS`, `KEY_STORE_PASSWORD`, `KEY_PASSWORD`) are configured on `4Lajf/Shiro`. Every published update asset requires a matching `.sig` signed offline before pressing Publish.

---

## 1. One-Time Key Generation (Offline, Outside Any Repo)

Pick a folder outside any project directory (e.g. `D:\Keys\shiro`) and generate an everyday key plus an offline spare (e.g. USB drive):

```powershell
node scripts/update-key.mjs new D:\Keys\shiro
node scripts/update-key.mjs new E:\shiro-spare --name spare
```

Paste both printed public-key lines into `UPDATE_KEYS` in `electron/src/main/updateKeys.js` and commit. Use `node scripts/update-key.mjs show <key-file>` to reprint a public key later.

## 2. Per-Release Signing (Before Pressing Publish)

1. Run the GitHub release workflow (`.github/workflows/main.yml`), which uploads installers/APKs to a **draft** release.
2. Sign the draft assets locally using `gh` (authenticated via `gh auth login`):
   ```powershell
   node scripts/sign-release.mjs <version> --key D:\Keys\shiro\shiro-update-key-everyday.pem
   ```
   (Use `--dir <folder>` to sign local files without GitHub upload, or `--published` if a release was published before `.sig` files were uploaded.)
3. Press **Publish** on GitHub.

## 3. Key Security Invariants

- Never place private `.pem` keys or passphrases in a repo, chat, or CI runner (`update-key.mjs` and `sign-release.mjs` refuse CI environments and repo folders).
- Android release APKs are **also** signed with the Android release keystore in `.github/workflows/main.yml` for OS package installation; the Ed25519 `.sig` check adds free end-to-end release-asset verification on top.
- Once a release with non-empty `UPDATE_KEYS` ships, every future update requires a valid `.sig` from a listed key; losing all private keys means users must update manually once.

---

| ← [[Testing & Live Verification]] | [[Shiro Wiki\|Wiki Index]] | [[Windows Machine & Shell Pitfalls]] → |
| :--- | :---: | ---: |
