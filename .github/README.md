<p align="center">
	<a href="https://github.com/4Lajf/Shiru">
		<img src="../.github/docs/assets/logo_filled.svg" width="400" alt="Shiru">
	</a>
</p>
<h4 align="center"><b>A personal anime media server and library app with deep AniList & MyAnimeList integration. Plug in your own anime sources, stream from your home server, and track your collection in real time.</b></h4>

<p align="center">
  <a href="../docs/00%20-%20Start/Shiru%20Wiki.md">📚 Docs</a> •
  <a href="#-key-features">✨ Features</a> •
  <a href="https://github.com/RockinChaos/Shiru/wiki/faq/">❓ Upstream FAQ</a> •
  <a href="#-building--development">🔧 Building & Development</a> •
  <a href="https://github.com/4Lajf/Shiru/releases/latest/">⬇️ Download</a>
</p>
<p align="center">
  <a href="https://github.com/4Lajf/Shiru/releases/latest/"><img alt="Downloads" src="https://img.shields.io/github/downloads/4Lajf/Shiru/total?style=flat-square"></a>
  <a href="https://github.com/4Lajf/Shiru/releases/latest/"><img alt="Latest Release" src="https://img.shields.io/github/v/release/4Lajf/Shiru?style=flat-square"></a>
  <a href="https://github.com/4Lajf/Shiru/commits"><img alt="Last Commit" src="https://img.shields.io/github/last-commit/4Lajf/Shiru?style=flat-square"></a>
  <a href="https://github.com/4Lajf/Shiru/stargazers"><img alt="Stargazers" src="https://img.shields.io/github/stars/4Lajf/Shiru?style=flat-square"></a>
  <a href="../LICENSE"><img alt="License: GPLv3" src="https://img.shields.io/github/license/4Lajf/Shiru?style=flat-square"></a>
</p>

https://github.com/user-attachments/assets/3ff100f0-e008-4ff5-88f5-ad4290863f96

## 📃 **About**

**Shiru** is a personal anime media server and library app built around speed, control, and seamless anime tracking across Desktop, Android, and Android TV. Play your local collection directly with `libmpv`, connect your home media server (Shiru PC, Jellyfin, Emby, Plex, NAS/WebDAV, or HTTP directory), or plug in your own optional anime source extensions.

> [!IMPORTANT]
> This application **does not host, distribute, or provide media content**.
>
> Shiru is intended solely as a **personal media library manager** for organizing, tracking, and playing content that you **legally own**. Users are responsible for ensuring that all media content used with this application has been **legally** obtained and that its use complies with all applicable **copyright laws**.

## 💻 Supported Platforms
- 🪟 Windows (primary desktop release)
- 📱 Android 7.0+ (Nougat)
- 📺 Android TV 7.0+
- 🐧 Linux & 🍎 macOS *(source-only / untested on hardware)*

## ✨ Key Features:
- 🪄 **AniList, MyAnimeList & Signed-Out Mode** - manage your lists, auto-track progress, rate and score anime, and use local watch lists and history even without an account
- 📅 **My Calendar & Show Notes** - plan weekly or one-time watch sessions alongside the airing schedule, tag shows with colour-coded personal notes, and get session reminders on PC and Android Phone
- 🎬 **Watch Together & Syncplay** - watch in sync with friends via low-latency Watch Together lobbies (with relay + WebRTC P2P fallback and direct file sharing) or connect to Syncplay servers on desktop
- 📡 **PC Remote Companion, TV Casting & LAN Sync** - stream your PC library to Android Phone and Android TV (over Wi-Fi or Tailscale with offline caching and metered-network guards), cast directly from Phone to TV, and sync your local library, calendar, and notes across devices over LAN
- 🌐 **Plug-in media sources & home server** - connect your own home media server (Shiru PC, Jellyfin, Emby, Plex, Komga, Kavita, WebDAV/NAS) or install optional extensions with local preference-based ranking and opt-in desktop automatic downloads
- 🎤 **Dub-first support** - Shiru tracks both dub and sub release schedules independently, with a Prefer Dubs setting that hides series from continue watching until the next dubbed episode is available
- 💬 **Unified `libmpv` playback & subtitles** - native `libmpv` on Windows and `mpv-android` on Android with softcoded/external subtitles (VTT, SSA, ASS, SRT, SUB, TXT), multi-source subtitle search, Anime4K shaders, A-B loop, and Clip/GIF recorder
- 📱 **Android Phone & Android TV ready** - responsive mobile layout with native PiP and offline mode, plus a D-pad-first stream-only Android TV experience
- 🎮 **Gamepad & customizable keybindings** - TV-style desktop gamepad navigation plus a drag-and-drop keybind editor
- 🖥️ **Discord Rich Presence & Multiple Profiles** - separate libraries and watch lists per profile with live Discord playback status

## 🎥 Anime Features:

### 🪄 AniList & MyAnimeList Integration
- Filter by name, genres, tags, season, year, format, and status
- Manage your watching and planning lists with a built-in list editor
- Automatically mark episodes as completed after watching
- Watch trailers and previews directly in the app
- Rate, score, and explore related anime and recommendations
- Image search to find and identify anime by picture
- Fully customizable home page with user-built sections based on custom genres, tags, and search queries
- *Sequels You Missed* and *Stories You Missed* home sections to catch up on related entries

### 🎤 Dub & Sub Tracking
Shiru has one of the most thorough dub tracking systems available. Each series independently tracks its sub and dub release schedules, with per-episode audio labels showing exactly what is available and when.

- **Prefer Dubs** - a setting that hides series from continue watching if your progress matches the latest aired dub
- **Dubbed Audio filter** - filters the search page to only show dubbed series, and toggles the airing schedule to show dub air times instead of sub air times for currently airing dubbed series
- **Schedule & release tracking** - track upcoming sub and dub episode airings with clear audio labels
- **Dub and Sub notifications** - separate scheduling and tracking for both, including delayed, indefinitely delayed, and batch release announcements
- Audio labels on cards, episode lists, and the banner showing Dub, Sub, or Dual Audio status

### 🌐 Home Media Server & Plug-In Sources *(Optional)*
Out of the box, Shiru ships with no pre-installed extensions and plays files from your local library or connected home media server. You can optionally connect your own media servers or install extensions for **legally owned** content.

- Built-in Home Media Server mode to stream your library across your PC, phone, and Android TV
- Native adapters for Jellyfin, Emby, Plex, WebDAV/NAS, and HTTP directory libraries
- Automatic series and episode detection from file names
- Optional plug-in extensions ([extension list protocol](../docs/02%20-%20Features%20%26%20Protocols/Extension%20Release%20List%20Protocol.md)) to connect your own content sources with per-series preferences

### 🔔 Notifications
- Real-time alerts for new sub, dub, and hentai episodes
- Delayed and indefinitely delayed episode notifications
- Series announcement notifications for upcoming anime
- In-app notification tray that tracks all alerts regardless of system notification settings
- Notifications are auto-marked as read when the relevant episode is watched
- Notification filtering by list status, so you only get alerted for what you care about
- Optional prefer dubs setting that ensures you are only notified when a dubbed episode is available, falling back to sub only if no dub exists for the series

## 🎬 Video Playback Features

### 💬 Subtitle Support
- Native `libmpv` softcoded and external subtitles: VTT, SSA, ASS, SRT, SUB, TXT (including embedded fonts and complex ASS styling)
- Per-series subtitle memory, with your preferred track saved per source, so your choice carries over automatically
- Subtitle file selector directly in the player
- Cycle through subtitle tracks with a single key

### 📺 Playback
- Near-instant local file playback with no transcoding or compression
- Automatic thumbnail generation as files buffer, making timeline scrubbing easy even without chapters
- Chapter-aware seekbar with progress indicators and skippable sections (OP, ED, recap, filler)
- Filler and recap detection with a prompt to skip or continue
- Autoplay next episode with fast episode transitions
- Multi-audio track support with descriptive labels
- Picture-in-Picture (PiP) mode
- Miniplayer with drag, resize, and auto-hide on pause
- Volume boost up to 300% (desktop, Android Phone, and Android TV)
- Discord Rich Presence showing title, episode, and playback progress
- External player support on both Android and desktop
- Built-in file manager for viewing all files, with the ability to manually correct misidentified series names and episode numbers

### 🎮 Keybindings

All keybinds are fully customizable via drag-and-drop in the keybinds UI (`` ` ``).

| Key | Action                                  |
|-----|-----------------------------------------|
| `S` | Skip opening / chapter (seek +90s)      |
| `R` | Open Clip & GIF Recorder                |
| `L` | Toggle A-B Loop                         |
| `Q` | Open Quick Actions menu                 |
| `D` | Cycle Anime4K shaders                   |
| `→` / `←` | Seek forward / backward 5 seconds (configurable) |
| `↑` / `↓` / `Scroll` | Increase / decrease volume              |
| `M` | Mute                                    |
| `C` / `T` | Cycle / toggle subtitle tracks          |
| `J` | Cycle audio tracks                      |
| `F` | Toggle fullscreen                       |
| `P` | Toggle Picture-in-Picture               |
| `N` / `B` | Next / previous episode or file         |
| `O` | View anime details                      |
| `V` | Toggle volume limit boost               |
| `G` | Toggle Night Mode                       |
| `X` / `Z` | Save screenshot (with / without subs)   |
| `K` | Copy current subtitle text              |
| `[` / `]` / `\` | Playback speed down / up / reset        |
| `I` | Show video stats                        |
| `H` | Open file manager                       |
| `,` / `.` | Previous / next frame                   |
| `Shift+,` / `Shift+.` | Subtitle delay -0.1s / +0.1s            |
| `` ` `` | Open keybinds editor                    |

## ⚙️ **Installation**

### 🖥️ Windows Installation:
1. 🔗 Download from the [releases page](https://github.com/4Lajf/Shiru/releases/latest):
   - **Installer:** `win-Shiru-vx.x.x-installer.exe`
   - **Portable:** `win-Shiru-vx.x.x-portable.exe` *(No installation required, just run it)*

## 🔧 Building & Development

Credit to [NoCrypt](https://github.com/NoCrypt) for doing the legwork on this.

### 📋 Requirements:
- PNPM (or any package manager)
- NodeJS 24.15.0
- Visual Studio 2022 (if on Windows)
- Docker (with WSL on Windows)
- ADB & Android Studio (SDK 36)
- Java 21 (JDK)

###  💻 Building for PC (Electron):
1. Install dependencies from the repository root:
   ```bash
   pnpm install
   ```
2. Start development:
   ```bash
   pnpm dev
   ```
3. Build for release:
   ```bash
   pnpm build
   ```

   You can also run these from the `electron` directory with `pnpm dev`, `pnpm build`, etc.

---

### 📱 Building for Android (Capacitor):
1. Install dependencies from the repository root:
   ```bash
   pnpm install
   ```
2. Navigate to the Capacitor directory:
   ```bash
   cd capacitor
   ```
3. Run the doctor to check for missing dependencies:
   ```bash
   pnpm exec cap doctor
   ```
4. (First time only) Build native code:
   - Windows:
     ```bash
     pnpm build:native-win
     ```
   - Linux:
     ```bash
     pnpm build:native
     ```
5. (Optional) Generate assets:
   ```bash
   pnpm build:assets
   ```
6. Open the Android project:
   ```bash
   pnpm exec cap open android
   ```
7. Connect your device with ADB and start development:
   ```bash
   pnpm dev:start
   ```
8. Build the app for release (APK will not be [signed](https://github.com/NoCrypt/sign-android)):
   ```bash
   pnpm build:app
   ```

---

## 📜 License

This project follows the [GPLv3 License](../LICENSE).
