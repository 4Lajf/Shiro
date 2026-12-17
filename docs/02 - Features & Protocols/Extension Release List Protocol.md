---
title: "Extension Release List Protocol"
chapter: "02 - Features & Protocols"
status: active
updated: "2026-12-17"
---

> [[Shiru Wiki]] › **Features & Protocols** › Extension Release List Protocol

# Extension Structured Release List Protocol (`source.list`)

> **Visual Map:** [[Release & Playback Pipeline.canvas]]

Shiru supports two neutral extension capabilities inside its sandboxed Web Worker runtime (`common/modules/extensions/worker.js`):

1. **Standard flat search (`single` / `batch` / `movie`):** returns `TorrentResult[]`, shown in arrival order via `common/modules/extensions/extensionResults.js`.
2. **Structured release list (`list(query, { fresh })`):** optional method returning a `.list.json` v2 document (or pre-sectioned `RankResponse`) that Shiru ranks, sections, filters, and re-orders **locally on the user's device** using `common/modules/seasonal/grab/listOrderRules.js`, `common/modules/seasonal/grab/orderedList.js`, and `common/modules/seasonal/grab/rankedModal.js`.

Shiru itself ships zero hardcoded release indexes, trackers, or scraping targets; any third-party extension implementing `list()` gets full local ranking without requiring a remote server.

---

## 1. Method Signature

Defined in `extensions/index.d.ts` and `extensions/sources/abstract.js`:

```js
export default class MyExtension extends AbstractSource {
  async validate () {
    return true
  }

  /**
   * Optional: return a `.list.json` v2 object or `RankResponse`, or `null` to fall back
   * to `single()` / `batch()` / `movie()`.
   * @param {import('extensions').TorrentQuery} query
   * @param {{ fresh?: boolean }} [opts]
   */
  async list (query, opts = {}) {
    return {
      v: 2,
      anilistId: query.anilistId,
      episode: query.episode ?? 1,
      releases: [/* ... */],
      facts: {},
      proofs: {},
      judgements: {},
      downloadRows: [/* ... */]
    }
  }
}
```

### Worker Context Provided Automatically

Inside `common/modules/extensions/worker.js`:
- `query` carries `anilistId`, `episode`, `episodeCount`, `media`, `mappingsA`, `mappingsE`, `anidbAid`, `anidbEid`, `tvdbAid`, `tvdbEid`, `imdbAid`, `mvdbAid`, `titles`, `resolution`, `exclusions`, and `isAndroid`.
- `this.anitomyscript` is injected onto the extension instance.
- `this.settings` carries user-configured extension settings.
- `fetch()` works cross-origin in Electron and via the main-thread fetch bridge on Android (`RemoteDiscovery.extensionFetch`).
- **Native tracker scraping:** Because Web Workers cannot open raw UDP sockets, Shiru automatically runs `TORRENT.scrape` on returned torrent info-hashes missing seeder counts (when Auto-scrape is enabled) and applies the results as local `seederChecks`.

### Modal & Preference Behavior

- When a `.list.json` v2 payload is returned, `common/modals/torrent/components/ReleaseSearch.svelte` keeps it in memory for the open episode so switching the **Quality** resolution dropdown re-orders locally with zero re-fetch.
- Pressing **Refresh** invokes `worker.queryList(..., { fresh: true })`, bypassing the worker's 90-second cache.
- If no enabled extension implements `list()`, Shiru falls back seamlessly to `single()` / `batch()` / `movie()`.

---

## 2. On-Device Worker Architecture & Adapter Notes

The matching, verification, and ranking pipeline runs on-device as pure browser/Worker ES modules with zero Node built-in dependencies:

| Layer | Pure ES Modules (Worker-ready) | Main-Process / Native Modules |
| --- | --- | --- |
| **Core matcher, identity, verification & ranking (`common/modules/seasonal/grab/`)** | **76 / 76** production modules (100% pure JS; only `.selftest.mjs` files import `node:assert/strict`) | **0** production modules |
| **Feed, ledger & Usenet helpers (`electron/src/main/seasonal/`)** | **11** desktop main-process modules (`ipc.js`, `ledger.js`, `newznab.js`, `nntp.js`, `par2.js`, `usenetFetch.js`, etc.) | Disk/socket modules using `node:fs`/`node:net`/`node:tls` |

### Guidelines for Local Worker Extensions

1. **HTTP transport:** Use the Worker's `fetch()` (with per-host concurrency pacing in memory) instead of Node HTTP libraries; Shiru's worker bridge transparently handles CORS fallback on Desktop and Android.
2. **Caching:** Use Worker `IndexedDB` (or an in-memory LRU) keyed by `anilistId` for show-level metadata and batch torrent file lists so subsequent episodes of the same show resolve quickly.
3. **Seeder counts:** Omit raw UDP scraping in the Worker; return `seeders: null` where unknown and let Shiru's `TORRENT.scrape` measure them natively in the torrent process.
4. **Top-K lazy proof:** Inspect file lists only for the top ~8–12 candidate releases per search to keep cold search times in the ~2–5 s range.

---

| ← [[Services & Edge Relays]] | [[Shiru Wiki\|Wiki Index]] | [[Release Ranking & Playback]] → |
| :--- | :---: | ---: |
