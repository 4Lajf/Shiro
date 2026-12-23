# Shiru for LG webOS TV

Stream-only LG webOS TV companion shell built on Shiru's shared Svelte UI (`common/`), HTML5 `<video>`, and **JASSUB** (`libass` WASM) for full styled `.ass`/`.ssa` anime subtitles.

Pair it with **Shiru PC Remote Companion Host** (6-digit PIN) or connect Jellyfin / Emby / Plex / WebDAV. When an anime MKV uses codecs webOS can't direct-play (e.g. Hi10P, FLAC, EAC3), playback automatically falls back to Shiru PC's fragmented MP4 (`format=mp4`) transcode while JASSUB renders the original embedded `.ass` subtitles and attached MKV fonts.

## 1. Run & Test in a Browser (No LG TV Required)

```powershell
pnpm -C webos dev
```

Open `http://localhost:5002` in Chrome/Edge, then pair with your running Shiru PC Remote Companion Host (Settings → Remote Server).

## 2. Test in the Official LG webOS TV Simulator (Windows)

`@webos-tools/cli` is already installed in `webos/`. Place any extracted LG webOS TV Simulator folder (e.g. `webOS_TV_24_Simulator_1.4.1`) under `.local/webos-simulator/` (or set `WEBOS_SIMULATOR_PATH`), then run:

```powershell
pnpm -C webos build
pnpm -C webos simulator
```

## 3. Package `.ipk` for a Real LG TV

```powershell
pnpm -C webos package
```

(Or `pnpm -C webos package:fast` to repackage an existing `webos/build/` without re-running webpack.)

This creates `webos/dist/watch.shiru.tv_1.0.0_all.ipk`, which can be sideloaded onto any LG TV running webOS 6+ / 22+ using **LG Developer Mode** and **webOS Dev Manager** (no root required).

> **Verification note:** Simulator & desktop browser runs verify UI, D-pad navigation, Remote Host pairing, fMP4 transcoding, and JASSUB rendering. Hardware codec decoding, real TV RAM limits, and Magic Remote ergonomics still require a physical LG TV before a public release.
