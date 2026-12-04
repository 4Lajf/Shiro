# Hero Artwork Worker (`https://artwork.anithing.moe`)

Lightweight Cloudflare Worker that resolves AniList IDs to TMDB show logos (`en`, `ja`, and language-neutral) and textless 16:9 backdrops using Fribb's `anime-list-mini.json`, with a title + year TMDB search fallback for brand-new seasonal anime.

Responses match `api.ani.zip/v2/images/tmdb` 1:1 and are cached at Cloudflare's edge (`caches.default`).

## Deploy

1. Store your TMDB Read Access Token (v4 Bearer JWT, or v3 API key):
   ```bash
   cd artwork-worker
   npx wrangler secret put TMDB_READ_TOKEN
   ```
2. Deploy:
   ```bash
   npx wrangler deploy
   ```
3. Verify:
   - `curl https://artwork.anithing.moe/health` → `{"ok":true,"service":"anithing-artwork"}`
   - `curl "https://artwork.anithing.moe/v2/images/tmdb?anilist_id=154587"` → TMDB logos/backdrops JSON.

Shiru's `common/modules/anime/heroArtwork.js` queries `https://artwork.anithing.moe/v2/images/tmdb` first and falls back to `https://api.ani.zip/v2/images/tmdb` and TVDB `getAniMappings` if unreachable.
