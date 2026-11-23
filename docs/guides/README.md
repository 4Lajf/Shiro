# Shiru & Release Index Architecture Guides

Self-contained, offline-ready interactive guides explaining how Shiru and `anime-release-index` work end to end, verified against **Shiru `371bce057`** and **`anime-release-index` `ce39e780`** (certified matcher pin **`8d5d7a945adb`**, 9 certified pins).

Open [`index.html`](index.html) in any browser to browse all five guides:

| Guide | File | Focus |
|---|---|---|
| **Shiru Night Line** | [`night-line.html`](night-line.html) | Subway-map visual story of the full pipeline from five-site ingest through client-side `.list.json` ranking, AutoGrab, Usenet, and playback |
| **Night Line: Under the Hood** | [`night-line-under-the-hood.html`](night-line-under-the-hood.html) | Deep technical companion: containers, threads, call traces, AutoGrab & player modules, clocks, HTTP routes, rate limits, and failure rules |
| **Release Matcher Map** | [`release-matcher-map.html`](release-matcher-map.html) | Interactive matcher call graph, module imports, rule catalogue, refusal explorer, owner rules, glossary, and worked examples |
| **Shiru Code Tour** | [`code-tour/index.html`](code-tour/index.html) | VS Code-style guided code tour with live source excerpts from both repositories, system map, and interactive checks |
| **Release Index Visual Guide** | `anime-release-index/docs/visual-guide/index.html` | 11-stage animated server diagrams, full HTTP API spec (`api.html`), and searchable plain-English glossary (`words.html`) |

All guides are verified non-holdout (`holdout-page-check.py` returns `anidb: 0`, `named: 0`) and contain zero secrets or credentials.
