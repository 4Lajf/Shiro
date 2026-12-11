# Watch Together Relay Server (`wss://watch.anithing.moe`)

Lightweight WebSocket room relay on Cloudflare Workers + Durable Objects with WebSocket Hibernation.
Each Watch Together lobby runs in its own Durable Object (`/room/<lobby-code>`) and relays small JSON control, playback sync, signed host-election, and chat frames between members — so desktop, Android, TV, and web clients connect reliably even across strict NAT and 5G CGNAT.

Zero video, audio, or torrent data passes through this server.

## Protocol (v1)

- Connect via WebSocket to `wss://watch.anithing.moe/room/<lobby-code>` (16–128 hex characters).
- Server → client:
  - `{ "type": "welcome", "peerId": "<id>", "peers": ["<existing-peer-id>", ...] }`
  - `{ "type": "peer_joined", "peerId": "<id>" }`
  - `{ "type": "peer_left", "peerId": "<id>" }`
  - `{ "type": "msg", "from": "<peer-id>", "data": "<json-string>" }`
  - `{ "type": "pong", "ts": 1700000000000 }`
  - `{ "type": "ice_config", "reqId": "<optional>", "iceServers": [...] }`
- Client → server:
  - `{ "type": "send", "to": "<peer-id>", "data": "<json-string>" }`
  - `{ "type": "broadcast", "data": "<json-string>" }`
  - `{ "type": "ping" }`
  - `{ "type": "ice_config", "reqId": "<optional>" }`

## Optional TURN Fallback (Direct File Sharing)

By default `ice_config` returns public STUN servers only. To enable TURN fallback for strict NAT / 5G CGNAT pairs, configure either:

1. **Self-hosted `coturn` (stateless HMAC-SHA1 `use-auth-secret`):**
   - `TURN_URLS`: comma-separated `turn:` / `turns:` URLs (e.g. `turn:turn.anithing.moe:3478,turns:turn.anithing.moe:5349`)
   - `TURN_SECRET`: shared HMAC secret (`wrangler secret put TURN_SECRET`)
   - `TURN_TTL_SEC` (optional, default `7200`)
2. **Cloudflare Realtime TURN:**
   - `CF_TURN_TOKEN_ID` and `CF_TURN_API_TOKEN` (`wrangler secret put CF_TURN_API_TOKEN`)
   - `TURN_TTL_SEC` (optional, default `7200`)

## Deploy

```bash
cd watch-worker
npx wrangler deploy
```

Verify:
```bash
curl https://watch.anithing.moe/health
# {"ok":true,"service":"anithing-w2g-watch","protocol":1}
```

Shiru desktop and Android connect to `wss://watch.anithing.moe` by default and automatically fall back to peer-to-peer WebRTC (`wss://signal.anithing.moe` + public trackers) only if `watch.anithing.moe` is unreachable.
