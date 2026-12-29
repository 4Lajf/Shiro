# Third-Party Licenses & Notices

Shiro distributes and links against third-party open-source media libraries for its unified `libmpv` video playback engine.

## Shiro
- License: **GPL-3.0-or-later** (compatible with GPLv2+ / GPLv3+ builds of `mpv` and `FFmpeg`).

## `electron-libmpv` (vendored in `vendor/electron-libmpv/`)
- Upstream: https://github.com/REVENGE977/electron-libmpv
- License: **MIT**
- Modifications: Customized app identifier (`Shiro`), anime playback defaults (`volume-max=300`, `embeddedfonts=yes`, `sub-auto=no`, `cache=yes`), and synchronous `commandSync` binding.

## `libmpv` (Desktop Windows / macOS / Linux)
- Upstream: https://mpv.io / https://github.com/mpv-player/mpv
- Windows prebuilt binaries: https://github.com/shinchiro/mpv-winbuild-cmake (pinned & SHA-256 verified via `electron/mpv-checksums.json`)
- License: **GPL-2.0-or-later** (with GPLv3-enabled FFmpeg/libass/dav1d/libplacebo dependencies; combined distribution under **GPL-3.0-or-later**).
- Complete corresponding source code and build recipes are available at the upstream repositories linked above.

## `mpv-android-lib` (Android / Android TV)
- Maven artifact: `io.github.abdallahmehiz:mpv-android-lib:0.2.2`
- Upstream: https://github.com/abdallahmehiz/mpv-android-lib (built on https://github.com/mpv-android/mpv-android)
- License: **MIT** (wrapper) / **GPL-2.0-or-later** & **LGPL-2.1-or-later** (`libmpv.so`, `FFmpeg`, `libass`, `libplacebo`, `dav1d`, `harfbuzz`, `freetype`, `fribidi`).
