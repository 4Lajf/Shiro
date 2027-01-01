// Written by common/routes/showcase/collectTexts.mjs from the app's own code, as it stood when run; run it again to refresh.
export const POPUPS = [
 {
  "kind": "warning",
  "file": "common/App.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "success",
  "file": "common/components/ExtensionPromptModal.svelte",
  "title": "Extension enabled",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": "The folder was not changed",
  "description": "Shiro may not save files there yet. Press the button again and allow access to all files."
 },
 {
  "kind": "error",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": "Remote host failed",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": "Home media server running",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": "Could not update server",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": "Home media server updated",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": "Found ${list[0].serverName}",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": "Found ${list.length} Shiro servers on your network",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": "No Shiro server found on Wi-Fi",
  "description": "Enable \"Share with TV & devices\" in Home network mode on your PC first."
 },
 {
  "kind": "message",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": "Enter a valid server address first",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": "Type stays ${wizardServerModeLabel(clientMode)}",
  "description": "This server asks for a password, so its type could not be told for certain."
 },
 {
  "kind": "success",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": "Detected ${res.serverName || wizardServerModeLabel(res.mode)}",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": "Could not detect server type",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": "Enter server address and username",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": "Signed in to ${res.serverName || 'server'}",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": "Sign-in failed",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": "Enter a valid server address first",
  "description": "Example: http://192.168.1.50:8789"
 },
 {
  "kind": "success",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": "Paired with ${res.serverName || 'media server'}",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": "Pairing failed",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "success",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": "Connected",
  "description": null
 },
 {
  "kind": "info",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": "${res.data?.serverName || 'PC'} is online",
  "description": "Shiro is closed on that PC. You can finish setup and start Shiro remotely anytime."
 },
 {
  "kind": "info",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": "Not on home Wi-Fi",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": "Connection failed",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": "TV Wake-on-LAN relay started",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": "Could not start TV Wake-on-LAN relay",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": "Downloading Clip Maker add-on...",
  "description": "Shiro will keep it updated automatically. You can turn it off anytime in Settings → Player."
 },
 {
  "kind": "success",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": "Clip Maker ready",
  "description": "Press R while watching to record MP4 clips or GIFs."
 },
 {
  "kind": "error",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": "Could not download Clip Maker add-on",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": "Setup preferences saved",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/components/FirstLaunchSetupModal.svelte",
  "title": "Automatic downloads on",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/components/MediaHandler.svelte",
  "title": "Could not open the file",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/components/MediaHandler.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/components/MediaHandler.svelte",
  "title": "Could not open the file",
  "description": null
 },
 {
  "kind": "info",
  "file": "common/components/OnlineSubtitleSearch.svelte",
  "title": "Enter an anime title to search",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/components/OnlineSubtitleSearch.svelte",
  "title": "Could not download subtitle",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/components/Scoring.svelte",
  "title": "Your custom lists were not changed",
  "description": "AniList did not say which lists this show is on. Try again in a moment."
 },
 {
  "kind": "warning",
  "file": "common/components/Scoring.svelte",
  "title": "No Changes to List",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/components/Scoring.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "success",
  "file": "common/components/Scoring.svelte",
  "title": "List Updated",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/components/Scoring.svelte",
  "title": "List Updated",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/components/Scoring.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/components/ShowContextMenu.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/components/ShowContextMenu.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/components/ShowContextMenu.svelte",
  "title": "${showName()} · Episode ${picker.episode}",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/components/ShowContextMenu.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/components/ShowContextMenu.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/components/ShowContextMenu.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/components/ShowContextMenu.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/components/ShowContextMenu.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/components/ShowContextMenu.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/components/ShowContextMenu.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "success",
  "file": "common/components/ShowContextMenu.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/components/ShowContextMenu.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/components/ShowContextMenu.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/components/ShowContextMenu.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "success",
  "file": "common/components/ShowContextMenu.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "success",
  "file": "common/components/ShowContextMenu.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "success",
  "file": "common/components/localList/LocalListCard.svelte",
  "title": "List exported",
  "description": "${list.length} ${list.length === 1 ? 'show' : 'shows'} saved${location ? ` as ${location}` : ''}."
 },
 {
  "kind": "error",
  "file": "common/components/localList/LocalListCard.svelte",
  "title": "List not exported",
  "description": "The file could not be saved there. Try again and choose another place."
 },
 {
  "kind": "warning",
  "file": "common/components/localList/LocalListCard.svelte",
  "title": "No valid anime entries found in file",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/components/localList/LocalListCard.svelte",
  "title": "Could not import list file",
  "description": "Select a valid MAL XML or Shiro JSON export."
 },
 {
  "kind": "success",
  "file": "common/components/localList/LocalListCard.svelte",
  "title": "Sent ${sent.length} ${sent.length === 1 ? 'show' : 'shows'} to ${service}",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/components/localList/LocalListCard.svelte",
  "title": "Sent ${sent.length} to ${service}, ${failed.length} could not be sent",
  "description": "Your local list was kept so nothing was lost."
 },
 {
  "kind": "error",
  "file": "common/components/localList/LocalListCard.svelte",
  "title": "Could not send your list to ${service}",
  "description": "Check your connection and sign-in, then try again."
 },
 {
  "kind": "message",
  "file": "common/components/navigation/components/NavItem.svelte",
  "title": "The update will be ready shortly.",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/components/w2g/WatchTogetherLobby.svelte",
  "title": "Clipboard is empty",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/components/w2g/WatchTogetherLobby.svelte",
  "title": "Paste the code into the field below",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modals/ProfilesModal.svelte",
  "title": "Could not change accounts",
  "description": "Try again in a moment."
 },
 {
  "kind": "info",
  "file": "common/modals/ProfilesModal.svelte",
  "title": "Continue in your browser",
  "description": "Finish signing in there. Shiro will sign you in automatically when it redirects back."
 },
 {
  "kind": "error",
  "file": "common/modals/ProfilesModal.svelte",
  "title": "Sign-in cancelled",
  "description": "The sign-in window was closed. Try again if you did not mean to."
 },
 {
  "kind": "error",
  "file": "common/modals/ProfilesModal.svelte",
  "title": "Sign-in failed",
  "description": "Try again."
 },
 {
  "kind": "success",
  "file": "common/modals/ProfilesModal.svelte",
  "title": "Accounts synced from Shiro PC",
  "description": "Loaded ${res.count} ${res.count === 1 ? 'profile' : 'profiles'} from your PC."
 },
 {
  "kind": "info",
  "file": "common/modals/ProfilesModal.svelte",
  "title": "Accounts already up to date",
  "description": "Your TV already matches the AniList / MyAnimeList accounts signed in on Shiro PC."
 },
 {
  "kind": "error",
  "file": "common/modals/ProfilesModal.svelte",
  "title": "Could not sync accounts",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modals/TvRemoteModal.svelte",
  "title": "Unsupported subtitle file",
  "description": "Choose an .ass, .ssa, .srt, .vtt, .sub, or .txt file."
 },
 {
  "kind": "error",
  "file": "common/modals/TvRemoteModal.svelte",
  "title": "Subtitle file is too large",
  "description": "Maximum size is 6 MB."
 },
 {
  "kind": "error",
  "file": "common/modals/TvRemoteModal.svelte",
  "title": "Subtitle file is empty",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modals/TvRemoteModal.svelte",
  "title": "Sent \"${file.name}\" to ${selectedTv?.deviceName || 'TV'}",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modals/TvRemoteModal.svelte",
  "title": "${label} sent to ${selectedTv?.deviceName || 'TV'}",
  "description": "${subName}. ${subtitleSentNote(res, isSaveAsked)}"
 },
 {
  "kind": "info",
  "file": "common/modals/TvRemoteModal.svelte",
  "title": "Type or paste some text first",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modals/TvRemoteModal.svelte",
  "title": "Sent text to ${selectedTv?.deviceName || 'TV'}",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modals/TvRemoteModal.svelte",
  "title": "Subtitle API keys sent to ${selectedTv?.deviceName || 'TV'}",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modals/TvRemoteModal.svelte",
  "title": "Extension source sent to ${selectedTv?.deviceName || 'TV'}",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modals/TvRemoteModal.svelte",
  "title": "Choose a valid Shiro settings .json backup file",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modals/TvRemoteModal.svelte",
  "title": "Settings backup sent to ${selectedTv?.deviceName || 'TV'}",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modals/TvRemoteModal.svelte",
  "title": "Choose a valid Shiro settings .json backup file",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modals/TvRemoteModal.svelte",
  "title": "Choose a .ttf, .otf, or .ttc font file",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modals/TvRemoteModal.svelte",
  "title": "Font file is larger than 6 MB",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modals/TvRemoteModal.svelte",
  "title": "Font \"${file.name}\" sent to ${selectedTv?.deviceName || 'TV'}",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modals/UpdateModal.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modals/UpdateModal.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modals/UpdateModal.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modals/UpdateModal.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modals/details/DetailsModal.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modals/details/DetailsModal.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modals/details/DetailsModal.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modals/details/DetailsModal.svelte",
  "title": "${showName} · Episode ${res.picker.episode}",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modals/details/DetailsModal.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modals/details/DetailsModal.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modals/details/DetailsModal.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modals/details/components/EpisodeList.svelte",
  "title": "Watched up to episode ${picked.episode}",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modals/details/components/EpisodeList.svelte",
  "title": "Your progress was not saved",
  "description": "Your list did not take the change. Try again in a moment."
 },
 {
  "kind": "success",
  "file": "common/modals/episode/EpisodePickerModal.svelte",
  "title": "Episode updated",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Keep at least one server selected",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "The seeders of this one can't be counted.",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "${pinned} stays first because you chose it in Fix the search",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "This download was not started",
  "description": "Its link leads to a different file. Choose another one."
 },
 {
  "kind": "warning",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Saved only on this device",
  "description": "Pick a PC episode or streamable release to play on TV."
 },
 {
  "kind": "message",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Usenet releases download on PC",
  "description": "Pick a streamable release or saved PC episode to play directly on TV."
 },
 {
  "kind": "error",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Could not open saved episode",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Could not open local file",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Could not stream from server",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Usenet is only available on PC.",
  "description": null
 },
 {
  "kind": "info",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Direct playback is not supported on this TV",
  "description": "Pair with Shiro on your PC in Settings > Client to stream or download episodes."
 },
 {
  "kind": "message",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Usenet is only available on PC.",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Queued for download",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Usenet isn't set up",
  "description": "Settings → Seasonal → Usenet"
 },
 {
  "kind": "error",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Add your ameNZB key",
  "description": "This download needs your ameNZB key in Settings → Seasonal → Usenet."
 },
 {
  "kind": "error",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "This can't be downloaded over Usenet",
  "description": "Try another source instead."
 },
 {
  "kind": "success",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Downloaded",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Download cancelled",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Usenet download didn't finish",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Add your ameNZB key",
  "description": "This download needs your ameNZB key in Settings → Seasonal → Usenet."
 },
 {
  "kind": "error",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "This can't be downloaded over Usenet",
  "description": "Try another source instead."
 },
 {
  "kind": "message",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "This episode is already downloading",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "This one is already downloading",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Usenet download didn't start",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Sent to your Usenet app",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Download couldn't start",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Download couldn't start",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Stopped after ${queued} episode${queued === 1 ? '' : 's'} from ${cleanGroup}",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": "Download cancelled",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modals/torrent/components/TorrentCard.svelte",
  "title": "Opened in your browser",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modals/torrent/components/TorrentCard.svelte",
  "title": "Could not open the folder",
  "description": "The file is gone, or the drive it is on is not connected."
 },
 {
  "kind": "warning",
  "file": "common/modules/anime/anime.js",
  "title": "Your rewatch was not started",
  "description": "Shiro could not read your list. To count this rewatch, set the show to Rewatching on its page."
 },
 {
  "kind": "error",
  "file": "common/modules/anime/animeschedule.js",
  "title": "Schedule not loaded",
  "description": "The schedule could not be loaded. Try again in a minute."
 },
 {
  "kind": "error",
  "file": "common/modules/anime/openShow.js",
  "title": "Could not open this show",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modules/extensions/extensionQuestions.js",
  "title": "The update is not ready yet",
  "description": "It is installed by itself once it is, within a day or so."
 },
 {
  "kind": "error",
  "file": "common/modules/extensions/extensionQuestions.js",
  "title": "Extension update failed",
  "description": "Could not download the update. Try again later."
 },
 {
  "kind": "success",
  "file": "common/modules/extensions/extensionQuestions.js",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/extensions/extensionQuestions.js",
  "title": "Extension update failed",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modules/extensions/manager.js",
  "title": "Extensions were not checked",
  "description": "You are offline."
 },
 {
  "kind": "message",
  "file": "common/modules/extensions/manager.js",
  "title": "No extensions installed",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/modules/extensions/manager.js",
  "title": "Not every extension could be checked",
  "description": "Try again in a few minutes."
 },
 {
  "kind": "message",
  "file": "common/modules/extensions/manager.js",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modules/extensions/manager.js",
  "title": "Extensions were not checked",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modules/extensions/manager.js",
  "title": "An update is not ready yet",
  "description": "It is installed by itself once it is."
 },
 {
  "kind": "message",
  "file": "common/modules/extensions/manager.js",
  "title": "Extensions are up to date",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modules/extensions/manager.js",
  "title": "New extension sources found",
  "description": "${totalNew} new. Add them in Settings → Extensions → Sources."
 },
 {
  "kind": "success",
  "file": "common/modules/extensions/manager.js",
  "title": "Updated ${readyUpdates.length} extension${readyUpdates.length > 1 ? 's' : ''}",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modules/extensions/manager.js",
  "title": "Added ${toAdd.length} new extension${toAdd.length > 1 ? 's' : ''}",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/lib/clipboard.js",
  "title": null,
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modules/lib/clipboard.js",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modules/library/wrongEpisodeFlow.js",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modules/library/wrongEpisodeFlow.js",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modules/library/wrongShowFlow.js",
  "title": null,
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modules/library/wrongShowFlow.js",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/linkQuestion.js",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/localList/index.js",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/networking.js",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/networking.js",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/notSaved.js",
  "title": null,
  "description": null
 },
 {
  "kind": "info",
  "file": "common/modules/player/adapters/html5PlayerAdapter.js",
  "title": "Getting the subtitles ready",
  "description": "With a large video this can take a minute or two."
 },
 {
  "kind": "error",
  "file": "common/modules/player/adapters/html5PlayerAdapter.js",
  "title": "These subtitles cannot be shown",
  "description": "They could not be loaded. Choose them again to try once more, or choose others."
 },
 {
  "kind": "info",
  "file": "common/modules/player/tvBenchmark.js",
  "title": "TV-friendly mode enabled",
  "description": "Streams from your PC will use a lighter format for smoother playback on this TV."
 },
 {
  "kind": "info",
  "file": "common/modules/player/tvBenchmark.js",
  "title": "TV-friendly mode recommended",
  "description": "Streams from your PC will stay in TV-friendly mode for smoother playback."
 },
 {
  "kind": "success",
  "file": "common/modules/player/tvBenchmark.js",
  "title": "TV playback test complete",
  "description": "Direct play is supported on this TV."
 },
 {
  "kind": "error",
  "file": "common/modules/player/util.js",
  "title": "Screenshot failed",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modules/player/util.js",
  "title": "Screenshot saved to PC",
  "description": "${up.filename || filename}${includeSubs ? '' : ' (no subtitles)'}"
 },
 {
  "kind": "error",
  "file": "common/modules/player/util.js",
  "title": "Could not send screenshot to PC",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/modules/player/util.js",
  "title": "Screenshot saved in another folder",
  "description": "Your screenshot folder could not be reached. It is here: ${savedDisk.path}"
 },
 {
  "kind": "success",
  "file": "common/modules/player/util.js",
  "title": "Screenshot saved",
  "description": "${savedDisk.filename} (saved to folder and clipboard)"
 },
 {
  "kind": "success",
  "file": "common/modules/player/util.js",
  "title": "Screenshot saved",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/modules/player/util.js",
  "title": "Screenshot copied, but not saved",
  "description": "It could not be saved in your screenshot folder. You can still paste it somewhere."
 },
 {
  "kind": "success",
  "file": "common/modules/player/util.js",
  "title": "Screenshot",
  "description": "Saved screenshot to clipboard${includeSubs ? '' : ' (no subtitles)'}."
 },
 {
  "kind": "error",
  "file": "common/modules/player/util.js",
  "title": "Screenshot failed",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modules/player/util.js",
  "title": "Screenshot downloaded",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/player/util.js",
  "title": "Screenshot failed",
  "description": "Could not save screenshot on this device."
 },
 {
  "kind": "error",
  "file": "common/modules/player/util.js",
  "title": "Screenshot failed",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/providers/anilist/anilist.js",
  "title": "Sign-in expired",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/providers/helper.js",
  "title": "Your progress was not saved",
  "description": "Shiro could not tell which show and episode this is. You can fix this in the File Manager."
 },
 {
  "kind": "success",
  "file": "common/modules/providers/helper.js",
  "title": "List Updated",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/providers/helper.js",
  "title": "Your list was not updated",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modules/remoteServer/client.js",
  "title": "Deleted from remote server",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/remoteServer/client.js",
  "title": "Could not delete remote episode",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modules/remoteServer/client.js",
  "title": "Paired with ${res.serverName || 'PC'}",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/remoteServer/client.js",
  "title": "Pairing failed",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modules/remoteServer/client.js",
  "title": "Account synced from Shiro PC",
  "description": "Signed in with ${accountsSynced.count} ${accountsSynced.count === 1 ? 'profile' : 'profiles'} from your PC."
 },
 {
  "kind": "error",
  "file": "common/modules/remoteServer/client.js",
  "title": "Could not start Shiro on ${label}",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modules/remoteServer/client.js",
  "title": "Starting Shiro on ${label}…",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modules/remoteServer/client.js",
  "title": "Connected to ${st.serverName || label}",
  "description": null
 },
 {
  "kind": "info",
  "file": "common/modules/remoteServer/client.js",
  "title": "Starting Shiro on ${label}",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/remoteServer/client.js",
  "title": "Could not start Shiro on ${label}",
  "description": null
 },
 {
  "kind": "info",
  "file": "common/modules/remoteServer/client.js",
  "title": null,
  "description": null
 },
 {
  "kind": "info",
  "file": "common/modules/remoteServer/client.js",
  "title": "Not on home Wi-Fi",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/modules/remoteServer/client.js",
  "title": "Library not fully loaded",
  "description": null
 },
 {
  "kind": "info",
  "file": "common/modules/remoteServer/client.js",
  "title": "${remoteServerDisplayLabel(cfg, remoteServerState.value)} online",
  "description": "Shiro is closed on PC. Tap Start Shiro to open it."
 },
 {
  "kind": "info",
  "file": "common/modules/remoteServer/client.js",
  "title": null,
  "description": null
 },
 {
  "kind": "info",
  "file": "common/modules/remoteServer/client.js",
  "title": "Not on home Wi-Fi",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/remoteServer/client.js",
  "title": "Could not reach remote server",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/modules/remoteServer/client.js",
  "title": "No remote server set up",
  "description": "Configure one in Settings → Client."
 },
 {
  "kind": "message",
  "file": "common/modules/remoteServer/client.js",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modules/remoteServer/client.js",
  "title": "Starting Shiro on ${label}…",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/remoteServer/client.js",
  "title": "Could not start Shiro on ${label}",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modules/remoteServer/client.js",
  "title": "Starting Shiro on ${label}…",
  "description": null
 },
 {
  "kind": "info",
  "file": "common/modules/remoteServer/client.js",
  "title": "Already on ${label}",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modules/remoteServer/client.js",
  "title": "Sent to ${label}",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/remoteServer/client.js",
  "title": "Could not send to ${label}",
  "description": null
 },
 {
  "kind": "info",
  "file": "common/modules/remoteServer/client.js",
  "title": "The saved copy of this episode is gone",
  "description": "Play it again to look for it elsewhere."
 },
 {
  "kind": "message",
  "file": "common/modules/remoteServer/client.js",
  "title": "Starting Shiro on ${label}…",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/remoteServer/client.js",
  "title": "Could not start Shiro on ${label}",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/remoteServer/client.js",
  "title": "Cannot play from this server on TV",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modules/remoteServer/hostBridge.js",
  "title": "Queued from remote device",
  "description": "${showName}${epText}"
 },
 {
  "kind": "success",
  "file": "common/modules/remoteServer/hostBridge.js",
  "title": "Queued from remote device",
  "description": "${showName}${epText}"
 },
 {
  "kind": "warning",
  "file": "common/modules/remoteServer/offlineCache.js",
  "title": "Episode is too large to save",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/modules/remoteServer/offlineCache.js",
  "title": "Offline storage full",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/modules/remoteServer/offlineCache.js",
  "title": "Saved without some parts",
  "description": "${record.title || record.name}\\n${lackingWords(lacking)}"
 },
 {
  "kind": "success",
  "file": "common/modules/remoteServer/offlineCache.js",
  "title": "Saved for offline viewing",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/remoteServer/offlineCache.js",
  "title": "Offline save failed",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/remoteServer/setupActions.js",
  "title": "Could not scan the QR code",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/remoteServer/setupActions.js",
  "title": "Not a Shiro pairing QR code",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/remoteServer/setupActions.js",
  "title": "QR scan failed",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modules/remoteServer/setupActions.js",
  "title": "Wake-on-LAN configured",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/modules/remoteServer/setupActions.js",
  "title": "Manual Wake-on-LAN step needed",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/remoteServer/tvCast.js",
  "title": "Could not add extension source",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/remoteServer/tvCast.js",
  "title": "Could not add extension source",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/remoteServer/tvCast.js",
  "title": "Could not import subtitle font",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/remoteServer/tvCast.js",
  "title": "Could not import subtitle font",
  "description": null
 },
 {
  "kind": "info",
  "file": "common/modules/remoteServer/tvCast.js",
  "title": "Custom font files apply on Android TV",
  "description": "LG webOS automatically uses fonts embedded inside your video files."
 },
 {
  "kind": "success",
  "file": "common/modules/remoteServer/tvCast.js",
  "title": "Settings backup received from ${from}",
  "description": "Applying settings and reloading..."
 },
 {
  "kind": "error",
  "file": "common/modules/remoteServer/tvCast.js",
  "title": "Could not import settings backup",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modules/remoteServer/tvCast.js",
  "title": "Updated from ${from}",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/remoteServer/tvCast.js",
  "title": "Could not open what ${from} sent",
  "description": "${name ? `${name}: ` : ''}${NOT_FOUND}"
 },
 {
  "kind": "info",
  "file": "common/modules/remoteServer/tvCast.js",
  "title": "Search from ${from}",
  "description": null
 },
 {
  "kind": "info",
  "file": "common/modules/remoteServer/tvCast.js",
  "title": "Opened from ${from}",
  "description": null
 },
 {
  "kind": "info",
  "file": "common/modules/remoteServer/tvCast.js",
  "title": "Playing from ${from}",
  "description": null
 },
 {
  "kind": "info",
  "file": "common/modules/remoteServer/tvCast.js",
  "title": "Download on PC first to play on this TV",
  "description": null
 },
 {
  "kind": "info",
  "file": "common/modules/remoteServer/tvCast.js",
  "title": "Casting from ${from}",
  "description": "${label}${episode != null ? ` · Ep ${episode}` : ''}"
 },
 {
  "kind": "info",
  "file": "common/modules/remoteServer/tvCast.js",
  "title": "Continuing from ${from}",
  "description": null
 },
 {
  "kind": "info",
  "file": "common/modules/remoteServer/tvCast.js",
  "title": "Starting from ${from}",
  "description": "${media.title?.userPreferred || ''} · Ep ${episode}"
 },
 {
  "kind": "success",
  "file": "common/modules/remoteServer/tvCast.js",
  "title": "Pasted from ${from}",
  "description": null
 },
 {
  "kind": "info",
  "file": "common/modules/remoteServer/tvCast.js",
  "title": "Search from ${from}",
  "description": null
 },
 {
  "kind": "info",
  "file": "common/modules/remoteServer/tvCast.js",
  "title": "Open a text field on TV first",
  "description": "Focus a search bar or input field on your TV, then paste again."
 },
 {
  "kind": "info",
  "file": "common/modules/remoteServer/tvCast.js",
  "title": "Subtitle received from ${from}",
  "description": "${name} will load when you start playing an episode."
 },
 {
  "kind": "success",
  "file": "common/modules/remoteServer/tvCast.js",
  "title": "Sent to ${getTargetTvName(targetDeviceId)}",
  "description": "${title}${snap.episode != null ? ` · Ep ${snap.episode}` : ''}"
 },
 {
  "kind": "error",
  "file": "common/modules/remoteServer/tvCast.js",
  "title": "Could not continue this episode",
  "description": "Try again in a moment."
 },
 {
  "kind": "error",
  "file": "common/modules/remoteServer/tvCast.js",
  "title": "Could not continue this episode",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modules/remoteServer/tvCast.js",
  "title": "Sent to ${tvName}",
  "description": "${title}${epNum != null ? ` · Ep ${epNum}` : ''}"
 },
 {
  "kind": "info",
  "file": "common/modules/remoteServer/tvCast.js",
  "title": "Download on PC first to play on ${tvName}",
  "description": "${tvName} only streams episodes saved on your PC."
 },
 {
  "kind": "success",
  "file": "common/modules/remoteServer/tvCast.js",
  "title": "Casting to ${tvName}",
  "description": "${title}${epNum != null ? ` · Ep ${epNum}` : ''}"
 },
 {
  "kind": "error",
  "file": "common/modules/remoteServer/tvCast.js",
  "title": "Could not reach TV",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modules/remoteServer/wakeActions.js",
  "title": "Wake signal sent to ${serverLabel}",
  "description": "Waiting for your PC to come online…"
 },
 {
  "kind": "info",
  "file": "common/modules/remoteServer/wakeActions.js",
  "title": "${serverLabel} did not wake up",
  "description": "Check that Wake on LAN / Wake on PCI-E is enabled in your PC BIOS (often off by default, especially on laptops) and your PC is on Ethernet + AC power."
 },
 {
  "kind": "error",
  "file": "common/modules/remoteServer/wakeActions.js",
  "title": "Could not wake PC",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/rss.js",
  "title": "Search Failed",
  "description": "Failed to load media for home feed!\\n"
 },
 {
  "kind": "error",
  "file": "common/modules/seasonal/grab/notify.js",
  "title": "${target.displayTitle || 'This show'} · Episode ${target.nextEpisode}: ${label}",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/modules/seasonal/grab/notify.js",
  "title": null,
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/modules/seasonal/grab/removedReleaseWatch.js",
  "title": null,
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modules/seasonal/watchCalendar.js",
  "title": null,
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modules/seasonal/watchCalendar.js",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/seasonal/watchCalendar.js",
  "title": null,
  "description": null
 },
 {
  "kind": "info",
  "file": "common/modules/seasonal/watchCalendar.js",
  "title": null,
  "description": null
 },
 {
  "kind": "info",
  "file": "common/modules/seasonal/watchCalendar.js",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/settings.js",
  "title": "Shiro didn't sign in",
  "description": "Start signing in from Profiles in the app, and finish within ten minutes."
 },
 {
  "kind": "error",
  "file": "common/modules/settings.js",
  "title": "Failed to sign in with AniList. Please try again.",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/settings.js",
  "title": "Sign-in expired",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/settings.js",
  "title": "Failed to sign in with MyAnimeList. Please try again.",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/settings.js",
  "title": "Failed to sign in with MyAnimeList. Please try again.",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/settings.js",
  "title": "Failed to sign in with MyAnimeList. Please try again.",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/settings.js",
  "title": "Failed to sign in with MyAnimeList. Please try again.",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/settings.js",
  "title": "Sign-in expired",
  "description": "Your MyAnimeList sign-in for ${profile.viewer.data.Viewer.name} has expired. Open Profiles and sign in again to keep your list up to date."
 },
 {
  "kind": "warning",
  "file": "common/modules/syncplay/session.js",
  "title": null,
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/modules/syncplay/session.js",
  "title": null,
  "description": null
 },
 {
  "kind": "success",
  "file": "common/modules/syncplay/session.js",
  "title": "Rejoined ${lastConnectOpts.room}",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/syncplay/session.js",
  "title": null,
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/modules/syncplay/session.js",
  "title": "Left Syncplay room \"${roomName}\"",
  "description": "Disconnecting in 10s so your room stays in sync."
 },
 {
  "kind": "error",
  "file": "common/modules/syncplay/session.js",
  "title": "Syncplay is only available on PC.",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/syncplay/session.js",
  "title": null,
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/modules/torrent.js",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/torrent.js",
  "title": "Downloads are not ready yet",
  "description": "Shiro is still starting its downloader. If this stays, restart the app."
 },
 {
  "kind": "error",
  "file": "common/modules/torrent.js",
  "title": "Shiro didn't add that download",
  "description": "The link in the notification is not the download it was shown for."
 },
 {
  "kind": "error",
  "file": "common/modules/torrent.js",
  "title": "Downloads stopped and were started again",
  "description": null
 },
 {
  "kind": "info",
  "file": "common/modules/torrent.js",
  "title": "Direct playback is not supported on this TV",
  "description": "Pair with Shiro on your PC in Settings > Client to stream or download episodes."
 },
 {
  "kind": "warning",
  "file": "common/modules/torrent.js",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/modules/torrent.js",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modules/torrent.js",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/modules/watchTogetherKind.js",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/home/components/SeasonalSections.svelte",
  "title": "Automatic downloads on",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/library/LibraryPage.svelte",
  "title": "Could not refresh your library",
  "description": "Check your connection and try again."
 },
 {
  "kind": "warning",
  "file": "common/routes/library/LibraryPage.svelte",
  "title": "Nothing deleted",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/library/LibraryPage.svelte",
  "title": "Some files were not deleted",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/library/LibraryPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/library/LibraryPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "info",
  "file": "common/routes/library/LibraryPage.svelte",
  "title": "No missing episodes",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/library/LibraryPage.svelte",
  "title": "Some files were not deleted",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/library/LibraryPage.svelte",
  "title": "Deleted",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/routes/library/LibraryPage.svelte",
  "title": "Nothing deleted",
  "description": "\"${title}\" was downloaded together with another show, so its files stay. To delete them, delete that download in Downloads, at the bottom of the Library."
 },
 {
  "kind": "warning",
  "file": "common/routes/library/LibraryPage.svelte",
  "title": "Nothing deleted",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/routes/library/LibraryPage.svelte",
  "title": "Nothing to delete",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/routes/library/LibraryPage.svelte",
  "title": "Nothing deleted",
  "description": "Episode ${episode} was downloaded together with another show, so its file stays. To delete it, delete that download in Downloads, at the bottom of the Library."
 },
 {
  "kind": "warning",
  "file": "common/routes/library/LibraryPage.svelte",
  "title": "Nothing deleted",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/routes/library/LibraryPage.svelte",
  "title": "Nothing to delete",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/library/LibraryPage.svelte",
  "title": "Your progress was not saved",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/library/LibraryPage.svelte",
  "title": "Your progress was not saved",
  "description": "Try again in a moment."
 },
 {
  "kind": "message",
  "file": "common/routes/library/LibraryPage.svelte",
  "title": "No anime in this tab to pick from.",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/library/LibraryPage.svelte",
  "title": "Random pick: ${anilistClient.title(picked.media)}",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/library/components/DownloadDrawer.svelte",
  "title": "Files checked",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/routes/library/components/DownloadDrawer.svelte",
  "title": "Files checked",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/library/components/DownloadDrawer.svelte",
  "title": "Your downloads could not be checked",
  "description": "A folder could not be read. Check that it is still there."
 },
 {
  "kind": "info",
  "file": "common/routes/library/components/LibraryDetailsPanel.svelte",
  "title": "All available episodes are already saved offline",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/library/components/LibraryDetailsPanel.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/library/components/LibraryDetailsPanel.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/library/components/LibraryDetailsPanel.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/library/components/LibraryDetailsPanel.svelte",
  "title": "${showName(asked)} · Episode ${res.picker.episode}",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/library/components/LibraryDetailsPanel.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/library/components/LibraryDetailsPanel.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/library/components/LibraryDetailsPanel.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/library/components/LibraryDetailsPanel.svelte",
  "title": "No aired episode to play yet",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/library/components/LibraryDetailsPanel.svelte",
  "title": "No aired episode to download yet",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/library/components/LibraryShowCard.svelte",
  "title": "Folder not opened",
  "description": "The file is no longer there, or the drive it is on is not connected."
 },
 {
  "kind": "error",
  "file": "common/routes/library/components/RemoteDownloadsDrawer.svelte",
  "title": "Could not update download",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Playing in Shiro",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Drop a video file (.mkv, .mp4, .webm, etc.).",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "info",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Load an external or online subtitle first",
  "description": "Add a subtitle file or download one from Online Subtitles, then run Auto-Sync."
 },
 {
  "kind": "info",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Auto-sync requires a local or PC-streamed video file",
  "description": "You can still fine-tune timing with Subtitle Delay (Shift + , / .)."
 },
 {
  "kind": "success",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Subtitles auto-synced",
  "description": "Aligned timing with ${res.tool || 'auto-sync tool'}."
 },
 {
  "kind": "warning",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Could not auto-sync subtitles",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Auto-sync failed",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Clip Maker ready",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "End time must be after start time",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Saved ${formatLabel} clip",
  "description": "${res.filename}${subNote}. Length: ${length.toFixed(1)}s${isCut ? `, the most a ${clipFormat === 'gif' ? 'GIF' : 'video'} clip can hold. The rest was left out.` : ''}"
 },
 {
  "kind": "error",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Clip export failed",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Clip export failed",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Clip export cancelled",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Could not save rating to list",
  "description": "Please check your connection or list login and try again."
 },
 {
  "kind": "success",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Marked Completed${scoreLabel}",
  "description": "${anilistClient.title(targetMedia)} · Completed on ${completedOn(basis.entry?.completedAt)}"
 },
 {
  "kind": "error",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Could not save rating to list",
  "description": "Please check your connection or list login and try again."
 },
 {
  "kind": "error",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Could not save rating to list",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "This video cannot be played",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Not a subtitle file",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Not a subtitle file",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Could not add these subtitles",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Subtitles added",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Not a subtitle file",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Could not add these subtitles",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Subtitles added",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Dual subtitle loaded from ${fromDeviceName || 'Remote'}",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/player/PlayerPage.svelte",
  "title": "Subtitle loaded from ${fromDeviceName || 'Remote'}",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/player/components/SyncplayOverlay.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/player/components/SyncplayOverlay.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/player/components/SyncplayOverlay.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/player/components/SyncplayOverlay.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/player/components/SyncplayOverlay.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/player/components/SyncplayOverlay.svelte",
  "title": "Selected \"${itemName}\"",
  "description": "Not found in your Library. Drop or choose the file from disk."
 },
 {
  "kind": "error",
  "file": "common/routes/player/components/SyncplayOverlay.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/player/components/SyncplayOverlay.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/player/components/SyncplayOverlay.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/player/components/SyncplayOverlay.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/player/components/SyncplayOverlay.svelte",
  "title": "Disconnected from Syncplay",
  "description": null
 },
 {
  "kind": "info",
  "file": "common/routes/search/components/SearchBar.svelte",
  "title": "Voice search unavailable",
  "description": "Install Google Speech Services on this device to use voice search."
 },
 {
  "kind": "message",
  "file": "common/routes/seasonal/components/CalendarEntry.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/seasonal/components/MissedPosterCard.svelte",
  "title": "${anilistClient.title(media)} · Episode ${picker.episode}",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/seasonal/components/PerShowOverridesPanel.svelte",
  "title": "Enter the number at the end of the show’s AniList address",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/seasonal/components/PerShowOverridesPanel.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/seasonal/components/PerShowOverridesPanel.svelte",
  "title": "Search fix removed",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/seasonal/components/PerShowOverridesPanel.svelte",
  "title": "Search for a show or enter an AniList ID",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/seasonal/components/PerShowOverridesPanel.svelte",
  "title": "${learnedGroup.group} set as preferred group",
  "description": "Save to keep it."
 },
 {
  "kind": "success",
  "file": "common/routes/seasonal/components/PerShowOverridesPanel.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/seasonal/settings/ReleasesTab.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/routes/seasonal/settings/SeasonalTab.svelte",
  "title": "Nothing chosen",
  "description": "The folder for automatic downloads was not changed."
 },
 {
  "kind": "warning",
  "file": "common/routes/settings/SettingsPage.svelte",
  "title": "Missing File Access",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/settings/components/LibraryFoldersSetting.svelte",
  "title": "Folder already added",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "info",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "Nothing to sync",
  "description": "Turn on syncing of your library or your app preferences first."
 },
 {
  "kind": "error",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "Sync failed",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "Broadcasted library sync on your network",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "Local network library sync is turned off",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "Could not update server",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "Could not update standby helper",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "TV Wake-on-LAN relay started",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "Could not start TV Wake-on-LAN relay",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "Could not send Wake-on-LAN signal",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "Wake signal sent",
  "description": "Sent via ${via}. Checking connection in 8 seconds…"
 },
 {
  "kind": "success",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "${check.data?.serverName || 'PC'} is awake and connected",
  "description": null
 },
 {
  "kind": "info",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "info",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "${settings.remoteServer.serverName || 'PC'} did not wake up",
  "description": "If it stayed asleep, enable \"Wake on LAN\" / \"Wake on PCI-E\" in your PC BIOS (often off by default on laptops) and check that Ethernet stays lit in Sleep on AC power."
 },
 {
  "kind": "success",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "Found ${list[0].serverName}",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "Found ${list[0].serverName}",
  "description": "Tap the chip below to switch to ${list[0].url} and pair."
 },
 {
  "kind": "success",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "Found ${list.length} Shiro servers on your network",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "No Shiro PC found on Wi-Fi",
  "description": "Make sure \"Share with TV & devices\" is enabled in Home network (LAN) mode on your PC."
 },
 {
  "kind": "error",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "Remote host failed",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "Ready for TV connections",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "Could not update server",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "Remote host updated",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "Access key regenerated",
  "description": "Paired TVs will need the new access key or a fresh pairing code."
 },
 {
  "kind": "success",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "Paired with ${res.serverName || 'PC'}",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "Pairing failed",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "Enter a server address first",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "Type stays ${serverModeLabel(settings.remoteServer.mode)}",
  "description": "This server asks for a password, so its type could not be told for certain."
 },
 {
  "kind": "success",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "Detected ${res.serverName || serverModeLabel(res.mode)}",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "Could not detect server type",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "Signed in to ${res.serverName || 'server'}",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "Sign-in failed",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "Connected",
  "description": "${res.data?.serverName || 'Remote server'} · ${count} saved episode${count === 1 ? '' : 's'}"
 },
 {
  "kind": "info",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "${res.data?.serverName || 'PC'} is online",
  "description": "Shiro is closed on PC. Tap Start Shiro on PC to open it."
 },
 {
  "kind": "info",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "info",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "Not on home Wi-Fi",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "Connection failed",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "title": "Remote library updated",
  "description": "${res.episodes.length} saved episode${res.episodes.length === 1 ? '' : 's'}"
 },
 {
  "kind": "error",
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "title": "Import failed",
  "description": "${notOne} Your settings were not changed."
 },
 {
  "kind": "success",
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "title": "Settings exported",
  "description": "${location ? `Saved as ${location}. ` : ''}Passwords and keys were left out for safety."
 },
 {
  "kind": "error",
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "title": "Settings not exported",
  "description": "The file could not be saved there. Try again and choose another place."
 },
 {
  "kind": "error",
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "title": "Import failed",
  "description": "The file could not be read."
 },
 {
  "kind": "error",
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "title": "Log Not Saved",
  "description": "The log could not be saved there."
 },
 {
  "kind": "warning",
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "title": "Log Not Saved",
  "description": "No folder was chosen."
 },
 {
  "kind": "success",
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "title": "Log Saved",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "title": "Log cleared",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "title": "Log not cleared",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "title": "Could not update startup setting",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "title": "The update will be ready shortly.",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "title": "Notifications reset",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "title": "History reset",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "title": "Extensions removed",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "title": "Download server connected (${res.label || 'OK'})",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "title": "Download server check failed",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "title": "TorBox connected (${res.planLabel || 'OK'})",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "title": "TorBox check failed",
  "description": null
 },
 {
  "kind": "info",
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "title": "Nothing to clean up",
  "description": null
 },
 {
  "kind": "info",
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "title": "Cleanup preview: ${count} episode${count === 1 ? '' : 's'} (${freed})",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "title": "No episodes were deleted",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "title": "Freed ${fastPrettyBytes(res?.freedBytes || 0)}",
  "description": "Removed ${removed} episode${removed === 1 ? '' : 's'}.${failed ? ` ${failed} could not be deleted.` : ''}"
 },
 {
  "kind": "error",
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "title": "Could not run storage cleanup",
  "description": "Please try again in a moment."
 },
 {
  "kind": "warning",
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "title": "Nothing chosen",
  "description": "The download folder was not changed."
 },
 {
  "kind": "warning",
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "title": "Source conflict",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "title": "Imported ${imported.length} subtitle font${imported.length === 1 ? '' : 's'}",
  "description": "Available for plain subtitles alongside embedded MKV fonts."
 },
 {
  "kind": "warning",
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "title": "Some font files were skipped",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "title": "Imported ${imported.length} GLSL shader${imported.length === 1 ? '' : 's'}",
  "description": "Switched Video enhancement to Custom GLSL Shader Chain."
 },
 {
  "kind": "warning",
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "title": "Skipped ${rejected.length} file${rejected.length === 1 ? '' : 's'}",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "title": "Imported ${imported.length} GLSL shader${imported.length === 1 ? '' : 's'}",
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "title": "Some files were skipped",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "title": "That font could not be used",
  "description": "Try a different font file."
 },
 {
  "kind": "warning",
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "title": "Nothing chosen",
  "description": "The player app was not changed."
 },
 {
  "kind": "success",
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "title": "Clip Maker ready",
  "description": "Press R while watching to record MP4 clips or GIFs."
 },
 {
  "kind": "error",
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "title": "Could not download Clip Maker add-on",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "title": "Clip & GIF Recorder turned off",
  "description": "Clip Maker add-on files were removed to free disk space."
 },
 {
  "kind": "message",
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "title": "Choose a regular key (modifier-only keys cannot be bound alone).",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "title": "Bound ${formatKeyCode(res.code)} to ${targetMeta?.desc || 'action'}",
  "description": "Swapped previous key with ${res.swappedWith.desc}."
 },
 {
  "kind": "success",
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "title": "Bound ${formatKeyCode(res.code)} to ${targetMeta?.desc || 'action'}",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "title": "All keyboard shortcuts reset to defaults",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": "Watch Together with Syncplay works only in the desktop app.",
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": "Joined ${room.trim()}",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": "Disconnected from Syncplay",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": "Drop a video file (.mkv, .mp4, .webm, etc.).",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": "Drop video files to add them to the shared playlist.",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "success",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": "Added \"${clean}\" to playlist",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": "Selected \"${filename}\"",
  "description": "Not found in your Library. Use Open video file to load it."
 },
 {
  "kind": "message",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": "Invite fields filled in",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "title": "Invite fields filled in",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/w2g/WatchTogetherPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "warning",
  "file": "common/routes/w2g/WatchTogetherPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/w2g/WatchTogetherPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/w2g/WatchTogetherPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/w2g/WatchTogetherPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/w2g/WatchTogetherPage.svelte",
  "title": "Could not start direct file sharing.",
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/w2g/WatchTogetherPage.svelte",
  "title": "Direct file streaming is not available on this TV.",
  "description": "Open the episode from your Library or paired PC to stay in sync."
 },
 {
  "kind": "error",
  "file": "common/routes/w2g/WatchTogetherPage.svelte",
  "title": "Could not prepare video file for direct sharing.",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/w2g/WatchTogetherPage.svelte",
  "title": "Could not start direct file sharing.",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/w2g/WatchTogetherPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/w2g/WatchTogetherPage.svelte",
  "title": "Could not prepare dropped video file for direct sharing.",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/w2g/WatchTogetherPage.svelte",
  "title": "Could not start direct file sharing.",
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/w2g/WatchTogetherPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "error",
  "file": "common/routes/w2g/WatchTogetherPage.svelte",
  "title": null,
  "description": null
 },
 {
  "kind": "message",
  "file": "common/routes/w2g/components/w2g.js",
  "title": null,
  "description": null
 }
]
export const HOVER_TEXTS = [
 {
  "file": "common/components/AnimeNoteBadge.svelte",
  "kind": "hoverTip",
  "text": null,
  "madeBy": "tip"
 },
 {
  "file": "common/components/AnimeNoteBadge.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "tip"
 },
 {
  "file": "common/components/AnimeNoteBadge.svelte",
  "kind": "hoverTip",
  "text": null,
  "madeBy": "tip"
 },
 {
  "file": "common/components/AnimeNoteBadge.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "tip"
 },
 {
  "file": "common/components/AnimeNoteModal.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "title"
 },
 {
  "file": "common/components/AnimeNoteModal.svelte",
  "kind": "title",
  "text": "Close",
  "madeBy": null
 },
 {
  "file": "common/components/CalendarPicker.svelte",
  "kind": "title",
  "text": "Clear",
  "madeBy": null
 },
 {
  "file": "common/components/CalendarPicker.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "backName"
 },
 {
  "file": "common/components/CalendarPicker.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "onName"
 },
 {
  "file": "common/components/LinkQuestionText.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "fingerprint.shown"
 },
 {
  "file": "common/components/LocalIndexDock.svelte",
  "kind": "title",
  "text": "Hide",
  "madeBy": null
 },
 {
  "file": "common/components/MediaSourceBadge.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "variant"
 },
 {
  "file": "common/components/OnlineSubtitleSearch.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "disabled"
 },
 {
  "file": "common/components/OtherFiles.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "file.path"
 },
 {
  "file": "common/components/RemoteStatusBanner.svelte",
  "kind": "title",
  "text": "Retry connection",
  "madeBy": null
 },
 {
  "file": "common/components/RemoteStatusBanner.svelte",
  "kind": "title",
  "text": "Retry connection",
  "madeBy": null
 },
 {
  "file": "common/components/Scoring.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "st"
 },
 {
  "file": "common/components/Scoring.svelte",
  "kind": "title",
  "text": "Your list entry",
  "madeBy": null
 },
 {
  "file": "common/components/Scoring.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "isFavourite"
 },
 {
  "file": "common/components/Scoring.svelte",
  "kind": "title",
  "text": "Hide from public profile",
  "madeBy": null
 },
 {
  "file": "common/components/Scoring.svelte",
  "kind": "title",
  "text": "Close (Esc)",
  "madeBy": null
 },
 {
  "file": "common/components/Scoring.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "item.name"
 },
 {
  "file": "common/components/Scoring.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "list.name"
 },
 {
  "file": "common/components/Scoring.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "status"
 },
 {
  "file": "common/components/TorrentButton.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "statusTitle"
 },
 {
  "file": "common/components/TvCastModeBar.svelte",
  "kind": "title",
  "text": "Remote",
  "madeBy": null
 },
 {
  "file": "common/components/TvCastModeBar.svelte",
  "kind": "title",
  "text": "Stop casting mode",
  "madeBy": null
 },
 {
  "file": "common/components/banner/DecisionBanner.svelte",
  "kind": "title",
  "text": "Retry all ${count} failed episode${count === 1 ? '' : 's'}",
  "madeBy": null
 },
 {
  "file": "common/components/banner/DecisionBanner.svelte",
  "kind": "title",
  "text": "Dismiss all ${count} failed download notice${count === 1 ? '' : 's'}",
  "madeBy": null
 },
 {
  "file": "common/components/banner/DecisionBanner.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "single"
 },
 {
  "file": "common/components/banner/DecisionBanner.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "single"
 },
 {
  "file": "common/components/banner/DecisionBanner.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "single"
 },
 {
  "file": "common/components/banner/DecisionBanner.svelte",
  "kind": "title",
  "text": "Retry Episode ${item.episode}",
  "madeBy": null
 },
 {
  "file": "common/components/banner/DecisionBanner.svelte",
  "kind": "title",
  "text": "Pick release for Episode ${item.episode}",
  "madeBy": null
 },
 {
  "file": "common/components/banner/DecisionBanner.svelte",
  "kind": "title",
  "text": "Dismiss Episode ${item.episode}",
  "madeBy": null
 },
 {
  "file": "common/components/banner/DecisionBanner.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "triedFull"
 },
 {
  "file": "common/components/banner/DecisionBanner.svelte",
  "kind": "title",
  "text": "Adjust search settings for ${group.title}",
  "madeBy": null
 },
 {
  "file": "common/components/banner/DecisionBanner.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "open"
 },
 {
  "file": "common/components/banner/DecisionBanner.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "open"
 },
 {
  "file": "common/components/banner/FullBanner.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "item.title"
 },
 {
  "file": "common/components/banner/FullBanner.svelte",
  "kind": "hoverTip",
  "text": null,
  "madeBy": "logoTooltip"
 },
 {
  "file": "common/components/banner/FullBanner.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "anilistClient.title"
 },
 {
  "file": "common/components/banner/FullBanner.svelte",
  "kind": "title",
  "text": "Average score",
  "madeBy": null
 },
 {
  "file": "common/components/cards/EpisodeCard.svelte",
  "kind": "title",
  "text": "Show not recognised",
  "madeBy": null
 },
 {
  "file": "common/components/cards/EpisodeCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "showTitle"
 },
 {
  "file": "common/components/cards/EpisodeCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "listStatusName"
 },
 {
  "file": "common/components/cards/EpisodeCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "epTitle"
 },
 {
  "file": "common/components/cards/FullCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "titleText"
 },
 {
  "file": "common/components/cards/FullCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "listStatusName"
 },
 {
  "file": "common/components/cards/FullCard.svelte",
  "kind": "title",
  "text": "Average score",
  "madeBy": null
 },
 {
  "file": "common/components/cards/FullCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "airingInfo.date"
 },
 {
  "file": "common/components/cards/SmallCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "airingInfo.date"
 },
 {
  "file": "common/components/cards/SmallCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "fullDelayText"
 },
 {
  "file": "common/components/cards/SmallCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "isVotes"
 },
 {
  "file": "common/components/cards/SmallCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "listStatusName"
 },
 {
  "file": "common/components/inputs/ConfirmButton.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "title"
 },
 {
  "file": "common/components/localList/LocalListCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "cardTitle"
 },
 {
  "file": "common/components/navigation/components/NavLink.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "labelShown"
 },
 {
  "file": "common/components/overlays/NestedDropdown.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "triggerTitle"
 },
 {
  "file": "common/components/overlays/NestedDropdown.svelte",
  "kind": "title",
  "text": "Back",
  "madeBy": null
 },
 {
  "file": "common/components/skeletons/TorrentCardSk.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "name"
 },
 {
  "file": "common/components/visual/SmartImage.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "title"
 },
 {
  "file": "common/components/w2g/WatchTogetherLobby.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "live"
 },
 {
  "file": "common/components/w2g/WatchTogetherLobby.svelte",
  "kind": "title",
  "text": "Open profile",
  "madeBy": null
 },
 {
  "file": "common/components/w2g/WatchTogetherLobby.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "live"
 },
 {
  "file": "common/components/w2g/WatchTogetherLobby.svelte",
  "kind": "title",
  "text": "Paste invite link or code",
  "madeBy": null
 },
 {
  "file": "common/modals/AirDatesModal.svelte",
  "kind": "title",
  "text": "Close",
  "madeBy": null
 },
 {
  "file": "common/modals/AirDatesModal.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "words.countdown"
 },
 {
  "file": "common/modals/AirDatesModal.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "row.reason"
 },
 {
  "file": "common/modals/AirDatesModal.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "row.reason"
 },
 {
  "file": "common/modals/ProfilesModal.svelte",
  "kind": "hoverTip",
  "text": null,
  "madeBy": "isAniProfile"
 },
 {
  "file": "common/modals/ProfilesModal.svelte",
  "kind": "hoverTip",
  "text": null,
  "madeBy": "isAniProfile"
 },
 {
  "file": "common/modals/ProfilesModal.svelte",
  "kind": "hoverTip",
  "text": "Also update this profile's list",
  "madeBy": null
 },
 {
  "file": "common/modals/ProfilesModal.svelte",
  "kind": "hoverTip",
  "text": "Sign in again",
  "madeBy": null
 },
 {
  "file": "common/modals/ProfilesModal.svelte",
  "kind": "hoverTip",
  "text": "Logout",
  "madeBy": null
 },
 {
  "file": "common/modals/ShowVideos.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "current.fullLabel"
 },
 {
  "file": "common/modals/ShowVideos.svelte",
  "kind": "title",
  "text": "Videos & Themes",
  "madeBy": null
 },
 {
  "file": "common/modals/TrailerModal.svelte",
  "kind": "title",
  "text": "Watch Trailer",
  "madeBy": null
 },
 {
  "file": "common/modals/TrailerModal.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "staticMedia.title.userPreferred"
 },
 {
  "file": "common/modals/TrailerModal.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "staticMedia.title.userPreferred"
 },
 {
  "file": "common/modals/TvDropModal.svelte",
  "kind": "title",
  "text": "Close",
  "madeBy": null
 },
 {
  "file": "common/modals/TvRemoteModal.svelte",
  "kind": "title",
  "text": "Browse & Cast",
  "madeBy": null
 },
 {
  "file": "common/modals/TvRemoteModal.svelte",
  "kind": "title",
  "text": "Close",
  "madeBy": null
 },
 {
  "file": "common/modals/TvRemoteModal.svelte",
  "kind": "title",
  "text": "Refresh",
  "madeBy": null
 },
 {
  "file": "common/modals/TvRemoteModal.svelte",
  "kind": "title",
  "text": "Up",
  "madeBy": null
 },
 {
  "file": "common/modals/TvRemoteModal.svelte",
  "kind": "title",
  "text": "Right",
  "madeBy": null
 },
 {
  "file": "common/modals/TvRemoteModal.svelte",
  "kind": "title",
  "text": "Down",
  "madeBy": null
 },
 {
  "file": "common/modals/TvRemoteModal.svelte",
  "kind": "title",
  "text": "Left",
  "madeBy": null
 },
 {
  "file": "common/modals/TvRemoteModal.svelte",
  "kind": "title",
  "text": "OK",
  "madeBy": null
 },
 {
  "file": "common/modals/TvRemoteModal.svelte",
  "kind": "title",
  "text": "Back",
  "madeBy": null
 },
 {
  "file": "common/modals/TvRemoteModal.svelte",
  "kind": "title",
  "text": "Home",
  "madeBy": null
 },
 {
  "file": "common/modals/TvRemoteModal.svelte",
  "kind": "title",
  "text": "Menu",
  "madeBy": null
 },
 {
  "file": "common/modals/TvRemoteModal.svelte",
  "kind": "title",
  "text": "Rewind {seekSec}s",
  "madeBy": null
 },
 {
  "file": "common/modals/TvRemoteModal.svelte",
  "kind": "title",
  "text": "Play / Pause",
  "madeBy": null
 },
 {
  "file": "common/modals/TvRemoteModal.svelte",
  "kind": "title",
  "text": "Forward {seekSec}s",
  "madeBy": null
 },
 {
  "file": "common/modals/TvRemoteModal.svelte",
  "kind": "title",
  "text": "Previous Episode",
  "madeBy": null
 },
 {
  "file": "common/modals/TvRemoteModal.svelte",
  "kind": "title",
  "text": "Stop Playback",
  "madeBy": null
 },
 {
  "file": "common/modals/TvRemoteModal.svelte",
  "kind": "title",
  "text": "Next Episode",
  "madeBy": null
 },
 {
  "file": "common/modals/TvRemoteModal.svelte",
  "kind": "title",
  "text": "Subtitles",
  "madeBy": null
 },
 {
  "file": "common/modals/TvRemoteModal.svelte",
  "kind": "title",
  "text": "Volume Down",
  "madeBy": null
 },
 {
  "file": "common/modals/TvRemoteModal.svelte",
  "kind": "title",
  "text": "Mute / Unmute",
  "madeBy": null
 },
 {
  "file": "common/modals/TvRemoteModal.svelte",
  "kind": "title",
  "text": "Volume Up",
  "madeBy": null
 },
 {
  "file": "common/modals/TvRemoteModal.svelte",
  "kind": "title",
  "text": "Audio Track",
  "madeBy": null
 },
 {
  "file": "common/modals/UpdateModal.svelte",
  "kind": "title",
  "text": "Close",
  "madeBy": null
 },
 {
  "file": "common/modals/details/DetailsModal.svelte",
  "kind": "title",
  "text": "Close",
  "madeBy": null
 },
 {
  "file": "common/modals/details/DetailsModal.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "shownTitle?.length"
 },
 {
  "file": "common/modals/details/DetailsModal.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "shownTitle"
 },
 {
  "file": "common/modals/details/DetailsModal.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "altTitle"
 },
 {
  "file": "common/modals/details/DetailsModal.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "hasExistingNote"
 },
 {
  "file": "common/modals/details/DetailsModal.svelte",
  "kind": "title",
  "text": "More options",
  "madeBy": null
 },
 {
  "file": "common/modals/details/DetailsModal.svelte",
  "kind": "title",
  "text": "More options",
  "madeBy": null
 },
 {
  "file": "common/modals/details/DetailsModal.svelte",
  "kind": "title",
  "text": "Open on AniList",
  "madeBy": null
 },
 {
  "file": "common/modals/details/DetailsModal.svelte",
  "kind": "title",
  "text": "Open on MyAnimeList",
  "madeBy": null
 },
 {
  "file": "common/modals/details/DetailsModal.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "staticMedia.description"
 },
 {
  "file": "common/modals/details/DetailsModal.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "node.title"
 },
 {
  "file": "common/modals/details/DetailsModal.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "node.title"
 },
 {
  "file": "common/modals/details/DetailsModal.svelte",
  "kind": "title",
  "text": "Relations",
  "madeBy": null
 },
 {
  "file": "common/modals/details/DetailsModal.svelte",
  "kind": "title",
  "text": "Recommendations",
  "madeBy": null
 },
 {
  "file": "common/modals/details/DetailsModal.svelte",
  "kind": "title",
  "text": "Reverse Episodes",
  "madeBy": null
 },
 {
  "file": "common/modals/details/DetailsModal.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "shownTitle"
 },
 {
  "file": "common/modals/details/components/CastAndStaff.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "SUPPORTS.isTV"
 },
 {
  "file": "common/modals/details/components/CastAndStaff.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "tab"
 },
 {
  "file": "common/modals/details/components/CastAndStaff.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "SUPPORTS.isTV"
 },
 {
  "file": "common/modals/details/components/CastAndStaff.svelte",
  "kind": "title",
  "text": "Loading characters & staff",
  "madeBy": null
 },
 {
  "file": "common/modals/details/components/CastAndStaff.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "failed"
 },
 {
  "file": "common/modals/details/components/Details.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "stat.title"
 },
 {
  "file": "common/modals/details/components/Details.svelte",
  "kind": "title",
  "text": "Spoiler tag",
  "madeBy": null
 },
 {
  "file": "common/modals/details/components/Details.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "spoiler"
 },
 {
  "file": "common/modals/details/components/Details.svelte",
  "kind": "title",
  "text": "Open ${link.label}",
  "madeBy": null
 },
 {
  "file": "common/modals/details/components/EpisodeList.svelte",
  "kind": "title",
  "text": "Ep ${pageSpan(slot.page, orderedEpisodes)}",
  "madeBy": null
 },
 {
  "file": "common/modals/details/components/EpisodeList.svelte",
  "kind": "title",
  "text": "Ep ${pageSpan(slot.page, orderedEpisodes)}",
  "madeBy": null
 },
 {
  "file": "common/modals/details/components/EpisodeList.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "sheetFor"
 },
 {
  "file": "common/modals/details/components/Following.svelte",
  "kind": "title",
  "text": "Show {overflow} more {overflow === 1 ? \"person\" : \"people\"} you follow",
  "madeBy": null
 },
 {
  "file": "common/modals/details/components/Following.svelte",
  "kind": "title",
  "text": "Previous page ({safePage + 1}/{totalPages})",
  "madeBy": null
 },
 {
  "file": "common/modals/details/components/Following.svelte",
  "kind": "title",
  "text": "Next page ({safePage + 1}/{totalPages})",
  "madeBy": null
 },
 {
  "file": "common/modals/details/components/Following.svelte",
  "kind": "title",
  "text": "Show fewer people you follow",
  "madeBy": null
 },
 {
  "file": "common/modals/details/components/FollowingActivity.svelte",
  "kind": "title",
  "text": "Expand Following Activity (${activity.length})",
  "madeBy": null
 },
 {
  "file": "common/modals/details/components/FollowingActivity.svelte",
  "kind": "title",
  "text": "Restore split view",
  "madeBy": null
 },
 {
  "file": "common/modals/details/components/FollowingActivity.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "failed"
 },
 {
  "file": "common/modals/details/components/FollowingActivity.svelte",
  "kind": "title",
  "text": "${item.user.name}\\n${LINK_TITLE}",
  "madeBy": null
 },
 {
  "file": "common/modals/details/components/FollowingActivity.svelte",
  "kind": "title",
  "text": "Rated ${mScore}",
  "madeBy": null
 },
 {
  "file": "common/modals/details/components/FollowingActivity.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "fullWhen"
 },
 {
  "file": "common/modals/details/components/FollowingActivity.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "mNote"
 },
 {
  "file": "common/modals/details/components/ThemeSongs.svelte",
  "kind": "title",
  "text": "Expand ${heading}",
  "madeBy": null
 },
 {
  "file": "common/modals/details/components/ThemeSongs.svelte",
  "kind": "title",
  "text": "Restore split view",
  "madeBy": null
 },
 {
  "file": "common/modals/details/components/ThemeSongs.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "locked"
 },
 {
  "file": "common/modals/details/components/ThemeSongs.svelte",
  "kind": "title",
  "text": "Episodes ${epText}",
  "madeBy": null
 },
 {
  "file": "common/modals/details/components/ToggleFooter.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "showMore"
 },
 {
  "file": "common/modals/details/components/ToggleList.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "title"
 },
 {
  "file": "common/modals/details/components/ToggleList.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "title"
 },
 {
  "file": "common/modals/details/components/ToggleList.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "title"
 },
 {
  "file": "common/modals/details/components/ToggleList.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "emptyTitle"
 },
 {
  "file": "common/modals/details/components/User.svelte",
  "kind": "title",
  "text": "Copy link (right-click opens the site)",
  "madeBy": null
 },
 {
  "file": "common/modals/details/components/User.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "cleanNote"
 },
 {
  "file": "common/modals/details/components/Videos.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "tabGuarded"
 },
 {
  "file": "common/modals/details/components/Videos.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "current.fullLabel"
 },
 {
  "file": "common/modals/episode/EpisodePickerModal.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "target.name"
 },
 {
  "file": "common/modals/episode/EpisodePickerModal.svelte",
  "kind": "title",
  "text": "${extra.format}: ${extra.title}",
  "madeBy": null
 },
 {
  "file": "common/modals/manager/components/FileCard.svelte",
  "kind": "title",
  "text": "Confirm match",
  "madeBy": null
 },
 {
  "file": "common/modals/manager/components/FileCard.svelte",
  "kind": "title",
  "text": "Change show",
  "madeBy": null
 },
 {
  "file": "common/modals/manager/components/FileCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "file?.name"
 },
 {
  "file": "common/modals/manager/components/FileCard.svelte",
  "kind": "hoverTip",
  "text": "Show not recognised from the file name",
  "madeBy": null
 },
 {
  "file": "common/modals/notification/components/NotificationRow.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "isUnread"
 },
 {
  "file": "common/modals/torrent/components/ProgramFilesNote.svelte",
  "kind": "hoverTip",
  "text": null,
  "madeBy": "note.files"
 },
 {
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "kind": "hoverTip",
  "text": null,
  "madeBy": "sourceTriggerTip"
 },
 {
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "kind": "hoverTip",
  "text": null,
  "madeBy": "autoplayCounting"
 },
 {
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "kind": "hoverTip",
  "text": null,
  "madeBy": "autoplayCounting"
 },
 {
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "kind": "hoverTip",
  "text": "Stop preferring ${groupPref?.group}",
  "madeBy": null
 },
 {
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "kind": "hoverTip",
  "text": "This device",
  "madeBy": null
 },
 {
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "kind": "hoverTip",
  "text": "Play on ${tvTargetName || 'TV'}",
  "madeBy": null
 },
 {
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "kind": "hoverTip",
  "text": "Refresh results",
  "madeBy": null
 },
 {
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "kind": "hoverTip",
  "text": null,
  "madeBy": "sourceTriggerTip"
 },
 {
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "kind": "hoverTip",
  "text": "Quality: ${qualityLabel}",
  "madeBy": null
 },
 {
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "airDayShown"
 },
 {
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "kind": "hoverTip",
  "text": null,
  "madeBy": "privateCopies.length"
 },
 {
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "privateCopies.length"
 },
 {
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "mirrorFor.title"
 },
 {
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "item.result?.title"
 },
 {
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "kind": "title",
  "text": "Release sections",
  "madeBy": null
 },
 {
  "file": "common/modals/torrent/components/ReleaseSearch.svelte",
  "kind": "title",
  "text": "Select episode",
  "madeBy": null
 },
 {
  "file": "common/modals/torrent/components/TorrentCard.svelte",
  "kind": "hoverTip",
  "text": null,
  "madeBy": "result.dateKnown"
 },
 {
  "file": "common/modals/torrent/components/TorrentCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "curatedTip"
 },
 {
  "file": "common/modals/torrent/components/TorrentCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "trustTip"
 },
 {
  "file": "common/modals/torrent/components/TorrentCard.svelte",
  "kind": "title",
  "text": "Batch release: several episodes in one download",
  "madeBy": null
 },
 {
  "file": "common/modals/torrent/components/TorrentCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "result.source.name"
 },
 {
  "file": "common/modals/torrent/components/TorrentCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "remoteTip"
 },
 {
  "file": "common/modals/torrent/components/TorrentCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "result.source.name"
 },
 {
  "file": "common/modals/torrent/components/TorrentCard.svelte",
  "kind": "hoverTip",
  "text": "Play on ${tvTargetName || 'TV'}",
  "madeBy": null
 },
 {
  "file": "common/modals/torrent/components/TorrentCard.svelte",
  "kind": "hoverTip",
  "text": null,
  "madeBy": "result.source.name"
 },
 {
  "file": "common/modals/torrent/components/TorrentCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "result.title"
 },
 {
  "file": "common/modals/torrent/components/TorrentCard.svelte",
  "kind": "hoverTip",
  "text": "All episodes together: ${fastPrettyBytes(result.size)}",
  "madeBy": null
 },
 {
  "file": "common/modals/torrent/components/TorrentCard.svelte",
  "kind": "hoverTip",
  "text": null,
  "madeBy": "oldCount"
 },
 {
  "file": "common/modals/torrent/components/TorrentCard.svelte",
  "kind": "hoverTip",
  "text": null,
  "madeBy": "result.dateKnown"
 },
 {
  "file": "common/modals/torrent/components/TorrentCard.svelte",
  "kind": "hoverTip",
  "text": null,
  "madeBy": "label.title"
 },
 {
  "file": "common/modals/torrent/components/TorrentResults.svelte",
  "kind": "title",
  "text": "More Filters",
  "madeBy": null
 },
 {
  "file": "common/modals/torrent/components/TorrentResults.svelte",
  "kind": "title",
  "text": "More Options",
  "madeBy": null
 },
 {
  "file": "common/modals/torrent/components/TorrentResults.svelte",
  "kind": "title",
  "text": "Episode",
  "madeBy": null
 },
 {
  "file": "common/modals/torrent/components/TorrentResults.svelte",
  "kind": "title",
  "text": "Scrape Peer Data",
  "madeBy": null
 },
 {
  "file": "common/modals/torrent/components/TorrentResults.svelte",
  "kind": "title",
  "text": "Refresh Search Results",
  "madeBy": null
 },
 {
  "file": "common/modals/torrent/components/TorrentResults.svelte",
  "kind": "title",
  "text": "Sorting Preference",
  "madeBy": null
 },
 {
  "file": "common/modals/torrent/components/TorrentResults.svelte",
  "kind": "title",
  "text": "Video Quality",
  "madeBy": null
 },
 {
  "file": "common/routes/home/components/SeasonalSections.svelte",
  "kind": "title",
  "text": "Dismiss",
  "madeBy": null
 },
 {
  "file": "common/routes/home/components/SeasonalSections.svelte",
  "kind": "hoverTip",
  "text": "Turn on automatic downloads",
  "madeBy": null
 },
 {
  "file": "common/routes/home/components/SeasonalSections.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "backlogNoteOpen"
 },
 {
  "file": "common/routes/home/components/SeasonalSections.svelte",
  "kind": "hoverTip",
  "text": "Automatic downloads are active. Click to check for new episodes now.",
  "madeBy": null
 },
 {
  "file": "common/routes/home/components/SeasonalSections.svelte",
  "kind": "title",
  "text": "Refresh",
  "madeBy": null
 },
 {
  "file": "common/routes/home/components/SeasonalSections.svelte",
  "kind": "title",
  "text": "Scroll left",
  "madeBy": null
 },
 {
  "file": "common/routes/home/components/SeasonalSections.svelte",
  "kind": "title",
  "text": "Scroll right",
  "madeBy": null
 },
 {
  "file": "common/routes/home/components/TodayTimelineRow.svelte",
  "kind": "title",
  "text": "Yesterday in Schedule",
  "madeBy": null
 },
 {
  "file": "common/routes/home/components/TodayTimelineRow.svelte",
  "kind": "title",
  "text": "Open Schedule",
  "madeBy": null
 },
 {
  "file": "common/routes/home/components/TodayTimelineRow.svelte",
  "kind": "title",
  "text": "Tomorrow in Schedule",
  "madeBy": null
 },
 {
  "file": "common/routes/home/components/TodayTimelineRow.svelte",
  "kind": "title",
  "text": "Scroll left",
  "madeBy": null
 },
 {
  "file": "common/routes/home/components/TodayTimelineRow.svelte",
  "kind": "title",
  "text": "Scroll right",
  "madeBy": null
 },
 {
  "file": "common/routes/home/components/TodayTimelineRow.svelte",
  "kind": "hoverTip",
  "text": null,
  "madeBy": "nextDayTitle"
 },
 {
  "file": "common/routes/home/components/TodayTimelineRow.svelte",
  "kind": "hoverTip",
  "text": null,
  "madeBy": "nextDayTitle"
 },
 {
  "file": "common/routes/home/components/TodayTimelineRow.svelte",
  "kind": "title",
  "text": "Scroll to Continue Watching",
  "madeBy": null
 },
 {
  "file": "common/routes/library/LibraryPage.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "sortDirectionLabel"
 },
 {
  "file": "common/routes/library/LibraryPage.svelte",
  "kind": "title",
  "text": "Shows with episodes left that are not currently airing",
  "madeBy": null
 },
 {
  "file": "common/routes/library/LibraryPage.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "availability"
 },
 {
  "file": "common/routes/library/LibraryPage.svelte",
  "kind": "title",
  "text": "Show only anime with files saved on ${$remoteServerLabel || 'PC'}",
  "madeBy": null
 },
 {
  "file": "common/routes/library/LibraryPage.svelte",
  "kind": "title",
  "text": "More filters (format, genre, year, notes)",
  "madeBy": null
 },
 {
  "file": "common/routes/library/LibraryPage.svelte",
  "kind": "title",
  "text": "Pick a random anime from this tab",
  "madeBy": null
 },
 {
  "file": "common/routes/library/LibraryPage.svelte",
  "kind": "title",
  "text": "Refresh library",
  "madeBy": null
 },
 {
  "file": "common/routes/library/LibraryPage.svelte",
  "kind": "hoverTip",
  "text": "Library ${formatBytes(drive.library)} · other files ${formatBytes(Math.max(0, drive.total - drive.free - drive.library))} · free ${formatBytes(drive.free)}",
  "madeBy": null
 },
 {
  "file": "common/routes/library/LibraryPage.svelte",
  "kind": "title",
  "text": "Downloads not tied to a show in your Library (unfinished, paused, or not on your list).",
  "madeBy": null
 },
 {
  "file": "common/routes/library/LibraryPage.svelte",
  "kind": "title",
  "text": "Sort and filter",
  "madeBy": null
 },
 {
  "file": "common/routes/library/LibraryPage.svelte",
  "kind": "title",
  "text": "Library actions",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/DeleteFilesDialog.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "dialogTitle"
 },
 {
  "file": "common/routes/library/components/DownloadDrawer.svelte",
  "kind": "title",
  "text": "Check files again",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/DownloadDrawer.svelte",
  "kind": "hoverTip",
  "text": "Free space on your download drive",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/DownloadDrawer.svelte",
  "kind": "title",
  "text": "Sort downloads",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/DownloadDrawer.svelte",
  "kind": "title",
  "text": "Pause all active downloads",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/DownloadDrawer.svelte",
  "kind": "title",
  "text": "Resume all paused downloads",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/DownloadDrawer.svelte",
  "kind": "hoverTip",
  "text": null,
  "madeBy": "scanErrors.map"
 },
 {
  "file": "common/routes/library/components/DownloadDrawer.svelte",
  "kind": "title",
  "text": "Clear selection (Esc)",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/DownloadRow.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "notShared"
 },
 {
  "file": "common/routes/library/components/DownloadRow.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "canPause"
 },
 {
  "file": "common/routes/library/components/DownloadRow.svelte",
  "kind": "title",
  "text": "More",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/DownloadRow.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "row.name"
 },
 {
  "file": "common/routes/library/components/DownloadRow.svelte",
  "kind": "title",
  "text": "Play this episode",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/DownloadRow.svelte",
  "kind": "title",
  "text": "Change episode",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/DownloadRow.svelte",
  "kind": "title",
  "text": "Stop downloading this episode",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/EpisodeBar.svelte",
  "kind": "hoverTip",
  "text": null,
  "madeBy": "SUPPORTS.isTV"
 },
 {
  "file": "common/routes/library/components/EpisodeContextMenu.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "episode"
 },
 {
  "file": "common/routes/library/components/EpisodeContextMenu.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "WRONG_EPISODE_HINT"
 },
 {
  "file": "common/routes/library/components/LibraryDetailsPanel.svelte",
  "kind": "title",
  "text": "Details",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/LibraryDetailsPanel.svelte",
  "kind": "title",
  "text": "Fix the search",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/LibraryDetailsPanel.svelte",
  "kind": "title",
  "text": "Delete downloaded files",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/LibraryDetailsPanel.svelte",
  "kind": "hoverTip",
  "text": null,
  "madeBy": "groupLineTip"
 },
 {
  "file": "common/routes/library/components/LibraryDetailsPanel.svelte",
  "kind": "title",
  "text": "Reset",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/LibraryDetailsPanel.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "isTitleHidden"
 },
 {
  "file": "common/routes/library/components/LibraryEpisodeCard.svelte",
  "kind": "title",
  "text": "Delete file",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/LibraryShowCard.svelte",
  "kind": "hoverTip",
  "text": null,
  "madeBy": "groupTip"
 },
 {
  "file": "common/routes/library/components/PlacedFiles.svelte",
  "kind": "hoverTip",
  "text": null,
  "madeBy": "file.path"
 },
 {
  "file": "common/routes/library/components/RemoteDownloadsDrawer.svelte",
  "kind": "title",
  "text": "Cancel transfer",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/RemoteDownloadsDrawer.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "isPaused"
 },
 {
  "file": "common/routes/library/components/RemoteDownloadsDrawer.svelte",
  "kind": "title",
  "text": "Cancel download on ${label}",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/RemoteDownloadsDrawer.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "isSavedOffline"
 },
 {
  "file": "common/routes/library/components/RemoteDownloadsDrawer.svelte",
  "kind": "title",
  "text": "Delete from {label}",
  "madeBy": null
 },
 {
  "file": "common/routes/library/components/RemoteDownloadsDrawer.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "isSavedOffline"
 },
 {
  "file": "common/routes/library/components/RemoteDownloadsDrawer.svelte",
  "kind": "title",
  "text": "Delete from {label}",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "keybindDesc"
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "keybindDesc"
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "emptyPeerMatch.candidate.name"
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "lobbyPeerMatch.candidate.name"
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Back [Esc]",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Reset playback speed",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Reset volume boost",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Cycle Night Mode",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Cancel sleep timer",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Compare original",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Software decoding",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Clear A-B Loop",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Rewind {seekStepSec}s",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Minimize",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Exit",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "{hasLast ? `Last` : `No Previous Episode`}",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "SUPPORTS.isTV"
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "{hasNext ? `Next` : `No Next Episode`}",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Fast Forward {seekStepSec}s",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Play/Pause{keyHint(`play_arrow`)}",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Rewind {seekStepSec}s{keyHint(`fast_rewind`)}",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Forward {seekStepSec}s{keyHint(`fast_forward`)}",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "{hasLast ? `Previous Episode${keyHint(\"skip_previous\")}` : `No Previous Episode`}",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "{hasNext ? `Next Episode${keyHint(\"skip_next\")}` : `No Next Episode`}",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Skip Chapter{keyHint(`next_chapter`)}",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Mute{keyHint(`volume_off`)}",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Increase Volume Limit{keyHint(`toggle_gain`)}",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Click to toggle remaining / total time",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Reset volume boost",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Cycle Night Mode",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Cancel sleep timer",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Compare original",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Software decoding",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Clear A-B Loop",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Chapters{keyHint(`prev_chapter`, `next_chapter`)}",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Keybinds",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Send to TV / TV Remote",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Now Playing{keyHint(`eye`)}",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Audio",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Audio & Options",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Video Tracks",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Video Tracks",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Subtitles/CC",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Subtitles{keyHint(`subtitles`)}",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Player Settings",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "syncplayReady"
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "{syncplayDrawerOpen ? \"Hide\" : \"Show\"} Syncplay panel ({$state?.room || \"\"})",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "{lobbyPanelOpen ? \"Hide\" : \"Show\"} Watch Together panel",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Lock Screen Touches",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Popout Window{keyHint(`picture_in_picture`)}",
  "madeBy": null
 },
 {
  "file": "common/routes/player/PlayerPage.svelte",
  "kind": "title",
  "text": "Fullscreen{keyHint(`fullscreen`)}",
  "madeBy": null
 },
 {
  "file": "common/routes/player/components/OnlineLobbyPanel.svelte",
  "kind": "title",
  "text": "Copy invite link",
  "madeBy": null
 },
 {
  "file": "common/routes/player/components/OnlineLobbyPanel.svelte",
  "kind": "title",
  "text": "Leave lobby",
  "madeBy": null
 },
 {
  "file": "common/routes/player/components/OnlineLobbyPanel.svelte",
  "kind": "title",
  "text": "Close panel",
  "madeBy": null
 },
 {
  "file": "common/routes/player/components/OnlineLobbyPanel.svelte",
  "kind": "title",
  "text": "Open your own local video file and stay in sync",
  "madeBy": null
 },
 {
  "file": "common/routes/player/components/OnlineLobbyPanel.svelte",
  "kind": "title",
  "text": "Pick a local episode from your Library",
  "madeBy": null
 },
 {
  "file": "common/routes/player/components/OnlineLobbyPanel.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "hasOpenLocalFile"
 },
 {
  "file": "common/routes/player/components/OnlineLobbyPanel.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "pFile.name"
 },
 {
  "file": "common/routes/player/components/OnlineLobbyPanel.svelte",
  "kind": "title",
  "text": "Open profile",
  "madeBy": null
 },
 {
  "file": "common/routes/player/components/OnlineLobbyPanel.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "directStatus.file.name"
 },
 {
  "file": "common/routes/player/components/OnlineLobbyPanel.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "hostPick.name"
 },
 {
  "file": "common/routes/player/components/OnlineLobbyPanel.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "localMatchForHost.candidate.name"
 },
 {
  "file": "common/routes/player/components/OnlineLobbyPanel.svelte",
  "kind": "title",
  "text": "Send",
  "madeBy": null
 },
 {
  "file": "common/routes/player/components/SyncplayOverlay.svelte",
  "kind": "hoverTip",
  "text": "Encrypted connection",
  "madeBy": null
 },
 {
  "file": "common/routes/player/components/SyncplayOverlay.svelte",
  "kind": "title",
  "text": "Copy invite link",
  "madeBy": null
 },
 {
  "file": "common/routes/player/components/SyncplayOverlay.svelte",
  "kind": "title",
  "text": "Switch room",
  "madeBy": null
 },
 {
  "file": "common/routes/player/components/SyncplayOverlay.svelte",
  "kind": "title",
  "text": "Room operator",
  "madeBy": null
 },
 {
  "file": "common/routes/player/components/SyncplayOverlay.svelte",
  "kind": "title",
  "text": "Leave Syncplay room",
  "madeBy": null
 },
 {
  "file": "common/routes/player/components/SyncplayOverlay.svelte",
  "kind": "title",
  "text": "Close panel",
  "madeBy": null
 },
 {
  "file": "common/routes/player/components/SyncplayOverlay.svelte",
  "kind": "title",
  "text": "Cancel",
  "madeBy": null
 },
 {
  "file": "common/routes/player/components/SyncplayOverlay.svelte",
  "kind": "title",
  "text": "Cancel",
  "madeBy": null
 },
 {
  "file": "common/routes/player/components/SyncplayOverlay.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "drawerMatch.candidate.name"
 },
 {
  "file": "common/routes/player/components/SyncplayOverlay.svelte",
  "kind": "hoverTip",
  "text": null,
  "madeBy": "statusText"
 },
 {
  "file": "common/routes/player/components/SyncplayOverlay.svelte",
  "kind": "title",
  "text": "Open ${peerMatch.name}",
  "madeBy": null
 },
 {
  "file": "common/routes/player/components/SyncplayOverlay.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "user.file"
 },
 {
  "file": "common/routes/player/components/SyncplayOverlay.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "item"
 },
 {
  "file": "common/routes/player/components/SyncplayOverlay.svelte",
  "kind": "title",
  "text": "Remove",
  "madeBy": null
 },
 {
  "file": "common/routes/player/components/SyncplayOverlay.svelte",
  "kind": "title",
  "text": "Add to playlist",
  "madeBy": null
 },
 {
  "file": "common/routes/player/components/SyncplayOverlay.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "isReady"
 },
 {
  "file": "common/routes/player/components/SyncplayOverlay.svelte",
  "kind": "title",
  "text": "Open video file from disk",
  "madeBy": null
 },
 {
  "file": "common/routes/player/components/SyncplayOverlay.svelte",
  "kind": "title",
  "text": "Pick from Library",
  "madeBy": null
 },
 {
  "file": "common/routes/search/components/SearchBar.svelte",
  "kind": "title",
  "text": "Filters",
  "madeBy": null
 },
 {
  "file": "common/routes/search/components/SearchBar.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "advancedSearch"
 },
 {
  "file": "common/routes/search/components/SearchBar.svelte",
  "kind": "title",
  "text": "Voice search",
  "madeBy": null
 },
 {
  "file": "common/routes/search/components/SearchBar.svelte",
  "kind": "title",
  "text": "Advanced Search",
  "madeBy": null
 },
 {
  "file": "common/routes/search/components/SearchBar.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "useMyAnimeCycle"
 },
 {
  "file": "common/routes/search/components/SearchBar.svelte",
  "kind": "title",
  "text": "Dubbed Audio",
  "madeBy": null
 },
 {
  "file": "common/routes/search/components/SearchBar.svelte",
  "kind": "title",
  "text": "Reset Filters",
  "madeBy": null
 },
 {
  "file": "common/routes/search/components/SearchBar.svelte",
  "kind": "title",
  "text": "Remove Filter",
  "madeBy": null
 },
 {
  "file": "common/routes/search/components/SearchBar.svelte",
  "kind": "title",
  "text": "Small Cards",
  "madeBy": null
 },
 {
  "file": "common/routes/search/components/SearchBar.svelte",
  "kind": "title",
  "text": "Large Cards",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/WeekSchedulePage.svelte",
  "kind": "title",
  "text": "Add to calendar",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/WeekSchedulePage.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "filtered"
 },
 {
  "file": "common/routes/seasonal/WeekSchedulePage.svelte",
  "kind": "title",
  "text": "Filter by note",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/components/CalendarEntry.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "entry.title"
 },
 {
  "file": "common/routes/seasonal/components/CalendarEntry.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "airsSoon.title"
 },
 {
  "file": "common/routes/seasonal/components/MissedPosterCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "episodeTitle"
 },
 {
  "file": "common/routes/seasonal/components/MissedPosterCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "airingInfo.date"
 },
 {
  "file": "common/routes/seasonal/components/MissedPosterCard.svelte",
  "kind": "hoverTip",
  "text": null,
  "madeBy": "cardFocusTip"
 },
 {
  "file": "common/routes/seasonal/components/MissedPosterCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "fullDelayText"
 },
 {
  "file": "common/routes/seasonal/components/MissedPosterCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "privateNote"
 },
 {
  "file": "common/routes/seasonal/components/MissedPosterCard.svelte",
  "kind": "title",
  "text": "Dismiss continue from another device",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/components/WatchPlanModal.svelte",
  "kind": "title",
  "text": "Close",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/components/WatchPlanModal.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "title"
 },
 {
  "file": "common/routes/seasonal/components/WeekEntry.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "entry.title"
 },
 {
  "file": "common/routes/seasonal/settings/ReleasesTab.svelte",
  "kind": "title",
  "text": "Preferred resolution",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/ReleasesTab.svelte",
  "kind": "title",
  "text": "Preferred download size",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/ReleasesTab.svelte",
  "kind": "title",
  "text": "Preferred groups",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/ReleasesTab.svelte",
  "kind": "title",
  "text": "Last group",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/ReleasesTab.svelte",
  "kind": "title",
  "text": "Wait per group",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/ReleasesTab.svelte",
  "kind": "title",
  "text": "Blocked groups",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/ReleasesTab.svelte",
  "kind": "title",
  "text": "Trusted downloads",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/ReleasesTab.svelte",
  "kind": "title",
  "text": "Dangerous file protection",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/ReleasesTab.svelte",
  "kind": "title",
  "text": "Allow re-encodes",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/SeasonalTab.svelte",
  "kind": "title",
  "text": "Lists to show",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/SeasonalTab.svelte",
  "kind": "title",
  "text": "Download new episodes automatically",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/SeasonalTab.svelte",
  "kind": "title",
  "text": "Quiet hours",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/SeasonalTab.svelte",
  "kind": "title",
  "text": "Download notifications",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/SeasonalTab.svelte",
  "kind": "title",
  "text": "Folder for automatic downloads",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/SeasonalTab.svelte",
  "kind": "title",
  "text": "Fix the search",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/SeasonalTab.svelte",
  "kind": "title",
  "text": "Enable Usenet",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/SeasonalTab.svelte",
  "kind": "title",
  "text": "Preferred delivery method",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/SeasonalTab.svelte",
  "kind": "title",
  "text": "Usenet provider",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/SeasonalTab.svelte",
  "kind": "title",
  "text": "Usenet app",
  "madeBy": null
 },
 {
  "file": "common/routes/seasonal/settings/SeasonalTab.svelte",
  "kind": "title",
  "text": "ameNZB key",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/ForkCard.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "FORK_NOTICE.cardTitle"
 },
 {
  "file": "common/routes/settings/components/LibraryFoldersSetting.svelte",
  "kind": "title",
  "text": "Library folders",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Accept TV downloads & stream library",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Standby wake helper",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Network access",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Server name and port",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Address for your TV",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Pair a TV or phone",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Access key",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "hoverTip",
  "text": "Regenerate access key",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Allow TV to delete saved episodes",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Sync watch progress & library",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Sync app preferences",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Wake-on-LAN",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Connected devices",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Sync library automatically on Wi-Fi",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Connect to a PC, NAS, or media server",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Server address",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Server type",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Away / Tailscale backup address (optional)",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Wake-on-LAN device address",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Remote Wake address (away from home, optional)",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Auto-wake PC when opening Shiro",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "SUPPORTS.isTV"
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Act as Wake-on-LAN relay for PC",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Pair with 6-digit code",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Sign in with username & password",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Username & password (optional)",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "settings.remoteServer.mode"
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Server status",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Stream saved episodes from server",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Remote stream quality",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Sync watch progress & library",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Sync app preferences",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Notify when new episodes finish on PC",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Phone offline storage cap",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Smart download next episodes on Wi-Fi",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/components/RemoteServerSettings.svelte",
  "kind": "title",
  "text": "Auto-delete watched offline episodes",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Setup wizard",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "About this app",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Update channel",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Launch on system startup",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Start minimized to system tray",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Exit action",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Sync AniList/MAL edits made offline",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Pop-up messages",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Show details",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Settings backup",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Reset notifications",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Reset history",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Reset extensions",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Reset show data",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "App and device info",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Show error details",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Log output",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Logging levels",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/AppTab.svelte",
  "kind": "title",
  "text": "Developer tools",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Download location",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Persist files",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Streamed download",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Resume downloads at start",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Automatic library cleanup",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Maximum library size",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Delete watched episodes after",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Protect favourite shows",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Run cleanup",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "SUPPORTS.isTV"
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Warn on mobile data",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Download server",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Allow regular downloads on error",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "TorBox API key",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "TorBox Pro Usenet fallback",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Transfer speed limit",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Max connections",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "WORDS.seedingLimit"
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Transfer port",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Peer discovery port",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Find peers without a tracker",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Share peer lists",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Alternative transfer mode",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Custom trackers",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Use encrypted site lookups",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ClientTab.svelte",
  "kind": "title",
  "text": "Encrypted lookup address",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "title",
  "text": "Play the best one without asking",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "title",
  "text": "Auto-select files",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "title",
  "text": "Live peer counts",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "title",
  "text": "What a click does",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "title",
  "text": "Preferred audio",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "title",
  "text": "Preferred source tags",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "hoverTip",
  "text": null,
  "madeBy": "extension?.name?.length"
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "hoverTip",
  "text": "Failed to load. Click to retry.",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "hoverTip",
  "text": "Extension settings",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "hoverTip",
  "text": "Copy Tailscale address",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "hoverTip",
  "text": "Choose a local extension folder",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "hoverTip",
  "text": "Copy ${shownApart(sourceCopyValue(sourcePath), installedSources.map(sourceCopyValue))}",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "title",
  "text": "Remove Source",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "hoverTip",
  "text": "Copy ${shownApart(sourceCopyValue(sourceUrl), addedSources.map(sourceCopyValue))}",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "title",
  "text": "Remove Repository",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "hoverTip",
  "text": "Copy ${shownApart(sourceCopyValue(source), missingSources.map(sourceCopyValue))}",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/ExtensionTab.svelte",
  "kind": "hoverTip",
  "text": "Add Source",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Theme",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Scale",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Card type",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Card icons",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Preferred title language",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Logo language",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Watch together",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Donate button",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Prefer dubs",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Spoiler control",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Spoiler status",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Chinese anime",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Adult content",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Hentai banner",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Show labels",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Expandable sidebar",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Expandable lists",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "System notifications",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "AniList notifications",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "New episode notifications",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Feed notifications",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "{type} announcements",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Ask who's watching on startup",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Hide my anime",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Feeds",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Custom sections",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Sections and order",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Discord rich presence",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "Graphics backend",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/InterfaceTab.svelte",
  "kind": "title",
  "text": "CSS variables",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Use the miniplayer",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Auto-hide miniplayer",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Preferred subtitle language",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Default subtitle font",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Find missing subtitle fonts",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Default subtitle font",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "hoverTip",
  "text": "Delete font",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Fast subtitle rendering",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Subtitle size",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Subtitle background box",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "ASS subtitle styling",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Subtitle vertical position",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Subtitle preview",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Jimaku API key (optional)",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "SubDL API key (optional)",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Dual subtitle position",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Dual subtitle styling",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Night mode (volume leveling)",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Dialogue boost",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Audio channel mix",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Audio equalizer preset",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Include subtitles in screenshots",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Save screenshots to folder",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Zoom & aspect ratio",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Hardware decoding",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "HDR tone-mapping",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Smooth motion",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Autoplay next episode",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Pause when minimized",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Keep playing in a small window",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Auto-complete episodes",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Auto-complete threshold",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Deband video",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Picture enhancement",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Custom .glsl shaders",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "hoverTip",
  "text": "Move up",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "hoverTip",
  "text": "Move down",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "hoverTip",
  "text": "Delete shader",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Match display refresh rate",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Seek duration",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Chapter source",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Auto-skip intro/outro",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Title position",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Enable external player",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "External video player",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Record anime clips & GIFs",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Default clip format",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "title",
  "text": "Burn in subtitles by default",
  "madeBy": null
 },
 {
  "file": "common/routes/settings/tabs/PlayerTab.svelte",
  "kind": "hoverTip",
  "text": "Reset to default (${item.defaultLabel})",
  "madeBy": null
 },
 {
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "kind": "title",
  "text": "Cancel",
  "madeBy": null
 },
 {
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "kind": "title",
  "text": "Cancel",
  "madeBy": null
 },
 {
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "kind": "title",
  "text": "Send",
  "madeBy": null
 },
 {
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "suggestedTarget.candidate.name"
 },
 {
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "ownFile"
 },
 {
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "item.title"
 },
 {
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "item.name"
 },
 {
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "kind": "title",
  "text": "Add to shared playlist",
  "madeBy": null
 },
 {
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "user.file"
 },
 {
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "kind": "title",
  "text": "Open ${peerMatch.name}",
  "madeBy": null
 },
 {
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "kind": "title",
  "text": null,
  "madeBy": "item"
 },
 {
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "kind": "title",
  "text": "Remove",
  "madeBy": null
 },
 {
  "file": "common/routes/w2g/SyncplayPage.svelte",
  "kind": "title",
  "text": "Add to playlist",
  "madeBy": null
 },
 {
  "file": "common/routes/w2g/components/SyncplayCombobox.svelte",
  "kind": "title",
  "text": "Show saved options",
  "madeBy": null
 },
 {
  "file": "common/routes/w2g/components/SyncplayCombobox.svelte",
  "kind": "title",
  "text": "Remove from history",
  "madeBy": null
 }
]
