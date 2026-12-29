---
title: "Hardware Verification Log 2026-12"
chapter: "99 - Meta"
status: archived
updated: "2026-12-19"
---

> [[Shiro Wiki]] › **Meta & Archive** › Hardware Verification Log 2026-12

> **Archived Hardware Run Diary (Dec 17-18, 2026)**
> Agents: **do not load this file for routine tasks.** See [[Testing & Live Verification]] for the concise current verification matrix.

# December 2026 3-Device Physical Hardware Verification Diary

Archived detailed evidence from live runs on Windows Electron + `libmpv`, physical POCO X6 Pro (`PFIBWWCMU8GQCYAQ`), and physical Xiaomi MiTV (`192.168.1.17:5555`).

## Suites A-D (2026-12-17)

- **PC:** `KeyR` MP4 (`.ass` burn-in) & animated GIF clip export (`ffprobe`), EOF completion (`>90%`) advancing My Calendar `nextEpisode`, keybind remap persistence across Electron restart (without hijacking Search input), in-player Online Subtitles UI (OpenSubtitles/AnimeTosho search & load), live `Release Matcher` extension (`gh:AitsukiNakuru67/shiru-extensions`) WebTorrent -> `libmpv` 1080p HEVC `nvdec`, A-B Loop (`KeyL`), Quick Actions (`KeyQ`), `ManagerModal` (`KeyH`), `shiru://pair` + SSE + mDNS, FFmpeg `480p` transcode + mid-transcode seeking with `0` orphan `ffmpeg`, Smart Storage Cleanup dry-run + live delete.
- **Phone (`PFIBWWCMU8GQCYAQ`):** 5-min 1080p dual-audio deep-seek (`04:00`, `aid=2`), `Stream Quality` switch (`Original -> 480p`, `0` orphan `ffmpeg`), local storage MKV, touch-drag Miniplayer (`184x103`, `R55` bottom-bar click-through), 300% Volume Boost (`250%`), Match Frame Rate (`R537`), Portrait <-> Landscape mid-playback rotation, backgrounding (`KEYCODE_HOME`) recovery, native MediaSession, MediaStore PNG screenshot, native Android PiP (`mode=pinned`), Airplane-Mode offline playback, direct Phone BitTorrent streaming, `localIndex` (`/health.json` + `/site.json`), live Wi-Fi -> 5G Tailscale failover (`0` background prefetch, metered prompt, `0` false `Wake PC`) -> Wi-Fi recovery, `R533` download-target chooser, Calendar conflict banner, Gboard IME across Search/Notes/WatchPlanModal.
- **MiTV (`192.168.1.17:5555`):** 5-min 1080p dual-audio deep-seek (`hwdec=no`, `vd-lavc-threads=4`, `282 MB` PSS, `0` ANR/OOM), 300% Volume Boost (`280%`), Match Frame Rate (`R537`), MediaSession keys, Anime4K fast shader, all 6 NAS backends (Jellyfin, Emby, Plex, Komga, Kavita, WebDAV), `nodejs-mobile` boot dormancy (`R528`), TV Launcher Watch Next & Preview Channel (`channelId: 347`, `shiru://anime/154587`), 3-device W2G chaos (`Members 3`, 2x `Make host`, host-leave takeover, P2P fallback, sub-frame `0.035 s` sync), direct Phone -> TV cast & PC download offload (`202 Accepted`), `PixelCopy` TV -> PC screenshot.

## Suites E-I (2026-12-18)

- **Suite E (Phone Exhaustive):** All 7 Phone Advanced Settings tabs in Dark + AMOLED (Usenet hidden `R534`), `ProfilesModal` / `NotificationModal` / `DetailsModal` / `RemoteDownloadsDrawer` (`0` overflow, `0` legacy), Phone `PlayerPage` grouped menus + Online Subtitles + `sub-delay` + `480p` transcode seeks + `8 s` Wi-Fi cut recovery (`0` orphan `ffmpeg`), 4-corner Miniplayer drag, `R533` end-to-end (`Download on PC` + `This phone`), Calendar `Keep theirs` / `Dismiss` + `Move all to my account` + `Undo`, `localIndex` cache-miss `POST /requests` (`202`) + `KEYCODE_SLEEP`/`WAKEUP`.
- **Suite F (MiTV Exhaustive):** `shiru://pair` deep-link + confirm dialog, all 8 MiTV Advanced Settings tabs in Dark + AMOLED + `ProfilesModal` / `NotificationModal`, `PlayerPage` Online Subtitles + `480p` transcode + `FLAG_KEEP_SCREEN_ON=true` (`0` orphan `ffmpeg`), Launcher Watch Next & Preview Channel + `shiru://anime/154587`.
- **Suite G (3-Device Chaos):** `"Continue here"` handoff banner resuming at `35.0 s` + unsaved torrent-only handoff, mid-playback 3-device W2G chaos (`02:00`) + 2x `Make host`, full Phone offline mode + PC delete tombstone & `progressResets` -> Wi-Fi reconnect merge (`0` ghost resurrection).
- **Suite H (PC Exhaustive):** Live HTTP/remote stream MP4 & GIF export (`ffprobe`), remapped `z` keybind non-hijack, older missed week + Undo + multi-ep `01-02` completion, `PlacedFiles` survival across Electron restart + `"Match automatically again"`, Smart Storage Cleanup dry-run + live batch delete.
- **Suite I (Remaining Gaps):** Mid-HTTP-transfer force-kill (`368 MB` 1080p MKV) + startup `.part` sweep + re-download, Phone minimized landscape rotation, `AnimeNoteModal` `"Used before"` dedupe + Gboard IME, Phone & MiTV older missed weeks + `CalendarEntry -> Watch Together`, live WebRTC `directShare` (`PC -> Phone & MiTV`, `368 MB` 1080p MKV), Phone in-player W2G chat Gboard IME, `autoDeleteOfflineWatched` EOF cleanup.

## Suites J-K (2026-12-18 Leftover Sweep)

- **Suite J (Phone & MiTV):** Real `.seekbar` `480p` transcode forward/back/forward seeks preserving 2 subtitle tracks, `280%` volume boost mute/unmute + hardware volume keys (`0` orphan `ffmpeg`), `AnimeNoteModal` `1x` deduped chip, `AirDatesModal`, Phone `DownloadDrawer` `.filter-input` Gboard IME, Android PiP pause/play while `mode=pinned`, Miniplayer layering over `DetailsModal`, `R533` while PC away on 5G + Wi-Fi recovery, native `FileManager.hashDownloadedUpdate()` SHA-512 + Ed25519 valid & 1-byte tamper rejection on Phone, MiTV hardware D-pad solid-white focus audit.
- **Suite K (PC & 3-Device):** PC Calendar 3-button conflict banner (`Keep mine`/`Keep theirs`/`Dismiss`) + shared CRDT register, PC `libmpv` unmatched-file calendar completion, OS `diskSpaceFor` + persistent `bulkQueue` across Electron restart, 3-device listed & unlisted `localNotes` add/edit/clear tombstone sync (`PC <-> Phone <-> MiTV`), signed-in cross-account `shared` toggle on Phone, live PC + Phone DirectShare + in-player Library picker.
- **Bugs caught & fixed live during Suites A-K:** `PlayerPage.svelte` W2G host-transfer reactivity & Online Subtitles submenu label stability; `EpisodeList.svelte` `clampMenuPosition` argument order + `contextMenu.js` guard; `common/modules/remoteServer/client.js` Android `appStateChange(false)` out-of-order `bgPaused` wedge.

---

| ← [[Decisions Log]] | [[Shiro Wiki\|Wiki Index]] | [[Testing & Live Verification]] → |
| :--- | :---: | ---: |
