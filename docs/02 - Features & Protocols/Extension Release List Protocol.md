---
title: "Extension Release List Protocol"
chapter: "02 - Features & Protocols"
status: active
updated: "2026-12-19"
---

> [[Shiro Wiki]] › **Features & Protocols** › Extension Release List Protocol

# Extension Structured Release List Protocol (`source.list`)

> **Visual Map:** [[Release & Playback Pipeline.canvas]] · **Type Definitions:** `extensions/index.d.ts`

Shiro runs third-party extensions inside a locked-down Web Worker (`common/modules/extensions/worker.js`) with two neutral search modes:

1. **Flat search (`single` / `batch` / `movie`):** returns `TorrentResult[]` rendered in arrival order (`common/modules/extensions/extensionResults.js`).
2. **Structured release list (`list(query, opts)`):** optional method returning a `.list.json` v2 payload (or pre-sectioned `RankResponse`) ranked and filtered **locally on-device** via `common/modules/seasonal/grab/{listOrderRules,orderedList,rankedModal}.js`.

---

## 1. Method Signature & Streaming Callbacks

Defined in `extensions/index.d.ts` and `extensions/sources/abstract.js`:

```js
export default class MyExtension extends AbstractSource {
  async validate () { return true }

  /**
   * Return a `.list.json` v2 object, `RankResponse`, or `null` to fall back to flat search.
   * @param {import('extensions').TorrentQuery} query
   * @param {{ fresh?: boolean, onProgress?: (e) => void, onPartial?: (list) => void }} [opts]
   */
  async list (query, opts = {}) {
    opts.onProgress?.({ progress: 0.4, stage: 'Checking sources', found: 12 })
    return { v: 2, anilistId: query.anilistId, episode: query.episode ?? 1, releases: [], downloadRows: [] }
  }
}
```

- `query` provides `anilistId`, `episode`, `episodeCount`, `media`, `mappingsA`, `mappingsE`, `anidbAid`/`anidbEid`, `tvdbAid`/`tvdbEid`, `imdbAid`, `mvdbAid`, `titles`, `resolution`, `exclusions`, and `isAndroid`.
- `this.anitomyscript` and `this.settings` are injected onto the extension instance.
- `opts.onProgress` streams search progress (`{ progress, stage, found }`) and `opts.onPartial` streams early ranked results while slower sources finish.
- `ReleaseSearch.svelte` caches the returned payload in memory so changing Quality re-orders locally with zero re-fetch; **Refresh** calls `list(..., { fresh: true })` to bypass the 90 s worker cache.
- Optional manifest `setup` (`ExtensionSetupConfig` + `ExtensionLocalIndexConfig`) drives first-time setup questions and wires Shiro's embedded local index (`electron/src/main/localIndex/` on PC, `capacitor/src/background/localIndex.js` on Android Phone) to the extension's `indexSetting` URL.

---

## 2. Worker Sandbox & Implementation Notes

- **Security lockdown (`common/modules/extensions/worker.js`):** Before importing any extension code, the worker permanently disables `indexedDB`, `caches`, `BroadcastChannel`, `Worker`, `SharedWorker`, `XMLHttpRequest`, `EventSource`, `WebSocket`, `importScripts`, and `navigator.storage`, and blocks `fetch()` to Capacitor internal routes or same-origin app URLs.
- **Caching:** Do **not** use `IndexedDB` or `CacheStorage` in extensions (blocked). Use an **in-memory LRU** inside the worker or declare `setup.localIndex` to query Shiro's local HTTP snapshot server.
- **HTTP & tracker scraping:** Use `fetch()` (CORS-bridged transparently on Electron and Android via `RemoteDiscovery.extensionFetch`). Return `seeders: null` where unknown and let Shiro's native `TORRENT.scrape` measure UDP trackers.
- **Pure JS ranker:** All `common/modules/seasonal/grab/` production modules run browser/Worker-side with zero Node built-ins; disk/NNTP/PAR2 helpers live under `electron/src/main/seasonal/`.

---

| ← [[Services & Edge Relays]] | [[Shiro Wiki\|Wiki Index]] | [[Release Ranking & Playback]] → |
| :--- | :---: | ---: |
