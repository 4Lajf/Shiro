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
- Client → server:
  - `{ "type": "send", "to": "<peer-id>", "data": "<json-string>" }`
  - `{ "type": "broadcast", "data": "<json-string>" }`
  - `{ "type": "ping" }`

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

Shiru desktop, Android, and `anithing.moe` web connect to `wss://watch.anithing.moe` by default and automatically fall back to peer-to-peer WebRTC (`wss://signal.anithing.moe` + public trackers) only if `watch.anithing.moe` is unreachable.
