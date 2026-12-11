# Watch Together Signaling Worker (`wss://signal.anithing.moe`)

Lightweight WebTorrent/P2PT-compatible WebSocket signaling tracker on Cloudflare Workers + Durable Objects.
Only relays WebRTC SDP offers and answers between peers in the same Watch Together lobby — no video or torrent data passes through it.

## Deploy

1. Verify `routes` in `wrangler.toml` (or bind custom domain `signal.anithing.moe` in the Cloudflare dashboard).
2. Run:
   ```bash
   cd signal-worker
   npx wrangler deploy
   ```
3. Verify: `curl https://signal.anithing.moe/health` returns `{"ok":true,"service":"anithing-w2g-signal"}`.

Shiru desktop and Android connect to the primary relay (`wss://watch.anithing.moe`) first and fall back to `wss://signal.anithing.moe` and public WebTorrent WSS trackers (`tracker.openwebtorrent.com`, `tracker.novage.com.ua`, `tracker.webtorrent.dev`) if unreachable.
