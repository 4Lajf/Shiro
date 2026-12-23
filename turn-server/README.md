# Shiru TURN Relay (`coturn` + Go `shiru-turn`)

Production RFC 5766 TURN relay configurations for Watch Together direct arbitrary video file sharing:
- **`turn-server/coturn/` (Primary Production — Native C `coturn`)**: Ultra-lean Docker deployment (`coturn/coturn:alpine`, `network_mode: host`, `2.0` CPU cap, `512m` RAM cap, 2 relay threads, `total-quota=512`, ports `49152-51152`, uncapped throughput `max-bps=0`/`bps-capacity=0`, full SSRF/LAN `denied-peer-ip` rules) deployed on `lycoris-new` (`13.140.153.84:3478`).
- **`turn-server/*.go` (Hardened Go `shiru-turn` Alternative)**: Self-contained static Go binary using [`pion/turn/v4`](https://github.com/pion/turn) with `GOMAXPROCS=1`, `128 MiB` memory limit, anti-scanner TCP/UDP guards, non-spinning bandwidth pacing, and SSRF filtering.

Both implement stateless HMAC-SHA1 `use-auth-secret` authentication matching [`watch-worker/src/index.js`](../watch-worker/src/index.js) byte-for-byte.

---

## Option 1 (Production Default): Native C `coturn` on Dedicated VPS (`lycoris-new`)

Native C `coturn` delivers maximum throughput per watt/CPU cycle (~3–5× lower CPU and RSS than Go at 40+ Mbps) on standard port `3478` with zero Docker UDP NAT overhead (`network_mode: host`).

```bash
# On the VPS (e.g. lycoris-new / 13.140.153.84):
mkdir -p /opt/shiru-turn
# Copy turn-server/coturn/docker-compose.yml -> /opt/shiru-turn/docker-compose.yml
# Render turn-server/coturn/turnserver.conf.template -> /opt/shiru-turn/turnserver.conf
#   with __TURN_PUBLIC_IP__=13.140.153.84 and __TURN_SECRET__=<64-char hex>
chown 65534:65534 /opt/shiru-turn/turnserver.conf && chmod 600 /opt/shiru-turn/turnserver.conf
cd /opt/shiru-turn && docker compose up -d
```

---

## Option 2: Hardened Go `shiru-turn` (Docker / Coolify / `systemd`)

### Lean Resource & DoS Protections
- **Single-core & bounded RAM by default**: enforces `runtime.GOMAXPROCS(1)` (`TURN_MAX_PROCS=1`) and `debug.SetMemoryLimit(128 MiB)` (`TURN_MEM_LIMIT_MB=128`) inside the binary.
- **Anti-scanner TCP guard (`GuardedTCPListener`)**: rejects BitTorrent handshakes, HTTP/TLS probes, and malformed `ChannelData` headers on the first bytes before `pion/turn`'s `STUNConn` ever buffers them, with global (`TURN_MAX_TCP_CONNS=64`) + per-IP (`TURN_MAX_TCP_PER_IP=8`, `TURN_TCP_RATE_PER_MIN=12`) caps and `5s` initial / `300s` idle read deadlines.
- **Zero-alloc UDP noise filter (`GuardedUDPPacketConn`)**: drops BitTorrent DHT/uTP and random UDP probes before STUN parsing.
- **Non-spinning bandwidth pacing & auth-key cache**: `RateLimitedPacketConn` sleeps instead of busy-looping when over `TURN_MAX_MBPS` (default `40` Mbps), and bounded auth-key caching avoids redundant HMAC-SHA1/MD5 work on active sessions.
- **SSRF / LAN guard**: blocks all private, loopback, link-local, CGNAT, and multicast peer IPs.

### Via Coolify (Docker Compose)
1. Create a new **Docker Compose** resource pointing at `turn-server/docker-compose.yml` (context `turn-server/`).
2. Set environment variables:
   - `TURN_SECRET` — strong 64-char hex secret matching `watch-worker`
   - `TURN_PUBLIC_IP` — e.g. `13.140.153.84` (optional; auto-detected if omitted)
   - `TURN_PORT=3478`
3. Deploy — container runs as non-root `65532:65532`, read-only rootfs, `cap_drop: [ALL]`, capped at `1.0` CPU and `128m` RAM.

### Via `systemd` (no Docker needed)
```bash
node turn-server/scripts/build.mjs
scp turn-server/dist/shiru-turn-linux-amd64 root@<vps>:/usr/local/bin/shiru-turn
scp turn-server/scripts/shiru-turn.service root@<vps>:/etc/systemd/system/shiru-turn.service
ssh root@<vps> 'chmod +x /usr/local/bin/shiru-turn && mkdir -p /etc/shiru-turn'
# Create /etc/shiru-turn/env (chmod 600) with TURN_SECRET=... and TURN_PORT=3478
ssh root@<vps> 'systemctl daemon-reload && systemctl enable --now shiru-turn'
```

---

## Option 3 (Primary Long-Term Architecture): Cloudflare Realtime TURN + `lycoris-new` Fallback

`watch-worker/src/index.js` prefers **Cloudflare Realtime TURN** (`1,000 GB/month` free global Anycast, guarded by `CF_TURN_MONTHLY_CAP_GB=950` default) whenever configured, and **always appends `lycoris-new` `shiru-coturn` (`13.140.153.84:3478`) as automatic fallback** (and promotes it immediately if Cloudflare keys are unset, disabled, over cap, or return an error/timeout):
1. In Cloudflare Dashboard → **Realtime → TURN Server → Add TURN Key**, copy the **Token ID** and **API Token**.
2. Run inside `watch-worker/`:
   ```bash
   pnpm dlx wrangler secret put CF_TURN_TOKEN_ID
   pnpm dlx wrangler secret put CF_TURN_API_TOKEN
   pnpm dlx wrangler deploy
   ```
3. Optional free-tier guard overrides in `watch-worker/wrangler.toml` (`[vars]`):
   - `CF_TURN_MONTHLY_CAP_GB = "950"` (default `950` GB/mo ceiling before auto-failing over to `coturn`)
   - `CF_TURN_USED_GB` / `CF_TURN_MAX_MONTHLY_ISSUES` / `CF_TURN_DISABLED = "1"` (instant manual or automated failover switches)

---

## Monitoring & Future Pixeldrain Offload

- **Worker ICE telemetry (`watch.anithing.moe/stats`, token-gated via `STATS_TOKEN`)**: protected with the same token-gated `HttpOnly; Secure` cookie / login-page / `X-Dashboard-Token` / `Bearer` auth pattern as the Feral dashboard (fail-closed `401` when unauthenticated or unset). Returns active `turn.primary` (`cloudflare` | `coturn`), free-tier guard state (`950 GB/mo`), and persistent monthly ICE issuance counters (`iceRequests`, `cfIssued`, `cfErrors`, `cfSkippedGuard`, `coturnIssued`, `lastIssuedAt`).
- **`coturn` Prometheus metrics on `lycoris-new`**: bound strictly to loopback (`http://127.0.0.1:9641/metrics`) for scraping actual relayed bytes (`turn_total_traffic_sentb`, `turn_total_traffic_rcvb`, active allocations) without public exposure.
- **Future large-room / archived-anime offload**: once monthly metrics show high relay volume on large lobbies, rooms can advertise direct HTTPS range-capable URLs (e.g. Pixeldrain) so peers stream straight over CDN HTTP instead of P2P/TURN relay.

---

## Wiring `watch.anithing.moe` (`watch-worker`)

Set `TURN_URLS` in `watch-worker/wrangler.toml` (`turn:13.140.153.84:3478?transport=udp,turn:13.140.153.84:3478?transport=tcp`), upload `TURN_SECRET` via `pnpm dlx wrangler secret put TURN_SECRET`, optionally add `CF_TURN_TOKEN_ID` + `CF_TURN_API_TOKEN` for Cloudflare-primary mode, and deploy with `pnpm dlx wrangler deploy`.
