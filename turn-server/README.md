# Shiru TURN Relay (`shiru-turn`) — Feral Hosting Ready

Lightweight, single-binary RFC 5766 TURN server (UDP + TCP) built with [`pion/turn`](https://github.com/pion/turn) for Watch Together direct arbitrary video file sharing.

Designed for **unprivileged shared slots like Feral Hosting** (no root, no `apt`, no port 443 required):

- **Stateless HMAC-SHA1 auth (`use-auth-secret`)** matching [`watch-worker/src/index.js`](../watch-worker/src/index.js) byte-for-byte.
- **SSRF / LAN guard**: blocks all private, loopback, link-local, CGNAT, and multicast peer IPs.
- **Shared-slot limits**: per-allocation token-bucket bandwidth cap (`TURN_MAX_MBPS`, default `40` Mbps) and active allocation cap (`TURN_MAX_ALLOCS`, default `64`).
- **High unprivileged ports**: listens on UDP + TCP `TURN_PORT` (default `34780`) and allocates relays in `TURN_MIN_PORT`–`TURN_MAX_PORT` (default `49152`–`50152`).

---

## 1. Build the Static Linux Binary

From the repo root (requires Go 1.24+):

```bash
node turn-server/scripts/build.mjs
```

This runs `go test ./...` and writes `turn-server/dist/shiru-turn-linux-amd64` (`CGO_ENABLED=0`, zero runtime dependencies).

---

## 2. Deploy to Feral Hosting

1. Upload the binary and launcher script to your Feral slot:
   ```bash
   ssh <user>@<server>.feralhosting.com 'mkdir -p ~/bin ~/.config/shiru-turn'
   scp turn-server/dist/shiru-turn-linux-amd64 <user>@<server>.feralhosting.com:~/bin/shiru-turn
   scp turn-server/scripts/feral-run.sh <user>@<server>.feralhosting.com:~/bin/feral-run.sh
   ssh <user>@<server>.feralhosting.com 'chmod +x ~/bin/shiru-turn ~/bin/feral-run.sh'
   ```

2. Generate a strong shared secret and create `~/.config/shiru-turn/env` on Feral:
   ```bash
   # On Feral:
   SECRET="$(openssl rand -hex 32)"
   echo "Save this secret for watch-worker: $SECRET"
   cat > ~/.config/shiru-turn/env <<EOF
   TURN_SECRET="$SECRET"
   TURN_PORT="34780"
   TURN_MIN_PORT="49152"
   TURN_MAX_PORT="50152"
   TURN_MAX_MBPS="40"
   TURN_MAX_ALLOCS="64"
   TURN_REALM="watch.anithing.moe"
   # Optional: set explicitly if auto-detection doesn't match your slot's external IPv4
   # TURN_PUBLIC_IP="185.x.x.x"
   EOF
   chmod 600 ~/.config/shiru-turn/env
   ```

3. Start it and add a cron keepalive (`crontab -e` on Feral):
   ```bash
   ~/bin/feral-run.sh start
   ~/bin/feral-run.sh status
   ```
   In `crontab -e`:
   ```cron
   @reboot /bin/sh $HOME/bin/feral-run.sh start
   */5 * * * * /bin/sh $HOME/bin/feral-run.sh ensure
   ```

---

## 3. Connect `watch.anithing.moe` (`watch-worker`)

Set `TURN_URLS` and `TURN_SECRET` on the Cloudflare Worker and redeploy:

```bash
cd watch-worker
npx wrangler secret put TURN_SECRET
# Paste the exact same secret you put in ~/.config/shiru-turn/env
```

Add `TURN_URLS` to `watch-worker/wrangler.toml` (under `[vars]`) or as a Worker variable/secret:

```toml
[vars]
TURN_URLS = "turn:<server>.feralhosting.com:34780?transport=udp,turn:<server>.feralhosting.com:34780?transport=tcp"
```

Then deploy:

```bash
npx wrangler deploy
```

> **Note:** If port `34780` is already used by another user on your shared Feral box, pick any free port between `10000` and `49000` in both `~/.config/shiru-turn/env` and `TURN_URLS`.
