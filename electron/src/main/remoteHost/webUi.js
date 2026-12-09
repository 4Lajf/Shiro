/**
 * Built-in lightweight Browser Web UI for Shiru PC Remote Host.
 * Served at `/` and `/web` so any phone, tablet (iOS/iPadOS), laptop, or smart-TV browser
 * can pair with the 6-digit code and stream episodes or manage PC downloads with zero app install.
 */

function escapeHtml (str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * Render the self-contained single-page Shiru Web Player HTML.
 * Never embeds secrets or tokens in HTML; authentication happens client-side via `/remote/v1/pair` or Bearer token.
 * @param {{ serverName?: string }} [opts]
 * @returns {string}
 */
export function renderRemoteWebUiHtml ({ serverName = 'Shiru PC' } = {}) {
  const safeName = escapeHtml(String(serverName || 'Shiru PC').slice(0, 80))
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
  <title>${safeName} | Shiru Web Player</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #0f1218;
      --surface: #171b24;
      --surface-2: #1f2532;
      --border: rgba(255,255,255,0.1);
      --text: #eef2f7;
      --muted: #98a2b3;
      --accent: #4c8dff;
      --accent-hover: #649dff;
      --danger: #e5484d;
      --ok: #30a46c;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      min-height: 100vh;
    }
    header {
      position: sticky;
      top: 0;
      z-index: 20;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 12px 18px;
      background: rgba(15, 18, 24, 0.92);
      backdrop-filter: blur(10px);
      border-bottom: 1px solid var(--border);
    }
    .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 16px; }
    .dot { width: 10px; height: 10px; border-radius: 50%; background: var(--ok); display: inline-block; }
    .wrap { max-width: 1120px; margin: 0 auto; padding: 18px; }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 16px;
      margin-bottom: 16px;
    }
    .row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
    .space { justify-content: space-between; }
    input, select, button {
      font: inherit;
      color: var(--text);
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--surface-2);
      padding: 9px 12px;
    }
    input { flex: 1 1 200px; min-width: 0; }
    button {
      cursor: pointer;
      font-weight: 600;
      transition: background 120ms ease, border-color 120ms ease;
    }
    button:hover { border-color: rgba(255,255,255,0.28); }
    button.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
    button.primary:hover { background: var(--accent-hover); }
    button.danger { background: rgba(229,72,77,0.18); border-color: rgba(229,72,77,0.5); color: #ff9c9e; }
    button.sm { padding: 6px 10px; font-size: 13px; }
    .muted { color: var(--muted); font-size: 13px; }
    .hidden { display: none !important; }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
      gap: 12px;
    }
    .ep-card {
      background: var(--surface-2);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .ep-title { font-weight: 600; font-size: 14px; line-height: 1.3; word-break: break-word; }
    .badge {
      display: inline-flex;
      align-items: center;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 12px;
      background: rgba(76, 141, 255, 0.16);
      color: #a9c7ff;
    }
    video {
      width: 100%;
      max-height: 70vh;
      background: #000;
      border-radius: 10px;
      display: block;
    }
    .dl-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 10px 12px;
      background: var(--surface-2);
      border: 1px solid var(--border);
      border-radius: 8px;
      margin-top: 8px;
    }
    .bar { height: 5px; background: rgba(255,255,255,0.1); border-radius: 999px; overflow: hidden; margin-top: 6px; }
    .bar > div { height: 100%; background: var(--accent); }
    .err { color: #ff9c9e; font-size: 13px; margin-top: 8px; }
  </style>
</head>
<body>
  <header>
    <div class="brand"><span class="dot"></span><span>${safeName}</span><span class="muted">Web Player</span></div>
    <div class="row">
      <button id="refreshBtn" class="sm hidden" type="button">Refresh</button>
      <button id="signOutBtn" class="sm danger hidden" type="button">Sign out</button>
    </div>
  </header>

  <main class="wrap">
    <section id="authView" class="card" style="max-width:520px;margin:32px auto;">
      <h2 style="margin:0 0 8px 0;">Connect to ${safeName}</h2>
      <p class="muted" style="margin:0 0 16px 0;">Enter the 6-digit pairing code shown in Shiru PC Settings &gt; Remote Server, or paste an access token.</p>
      <div class="row" style="margin-bottom:10px;">
        <input id="codeInput" type="text" inputmode="numeric" placeholder="6-digit pairing code" autocomplete="one-time-code" />
        <button id="pairBtn" class="primary" type="button">Pair</button>
      </div>
      <details>
        <summary class="muted" style="cursor:pointer;margin-top:8px;">Or connect with access token</summary>
        <div class="row" style="margin-top:10px;">
          <input id="tokenInput" type="password" placeholder="Access token" autocomplete="off" />
          <button id="tokenBtn" type="button">Use token</button>
        </div>
      </details>
      <div id="authErr" class="err hidden"></div>
    </section>

    <section id="appView" class="hidden">
      <div id="playerCard" class="card hidden">
        <div class="row space" style="margin-bottom:10px;">
          <div>
            <div id="nowTitle" style="font-weight:700;font-size:16px;"></div>
            <div id="nowMeta" class="muted"></div>
          </div>
          <div class="row">
            <select id="qualitySelect" aria-label="Stream quality">
              <option value="720p">720p (Browser friendly)</option>
              <option value="480p">480p (Low data)</option>
              <option value="tv-compat">H.264 8-bit</option>
              <option value="original">Original file</option>
            </select>
            <select id="subSelect" aria-label="Subtitles"></select>
            <button id="closePlayerBtn" class="sm" type="button">Close</button>
          </div>
        </div>
        <video id="videoEl" controls playsinline crossorigin="anonymous"></video>
        <div id="transcodeSeekRow" class="row hidden" style="margin-top:10px;">
          <span class="muted">Transcoded seek:</span>
          <input id="seekRange" type="range" min="0" max="1440" value="0" style="flex:1;" />
          <span id="seekTimeLabel" class="muted" style="min-width:92px;text-align:right;">0:00 / 24:00</span>
        </div>
      </div>

      <div id="downloadsCard" class="card hidden">
        <div class="row space">
          <strong>Active PC Downloads</strong>
          <span id="downloadsCount" class="muted"></span>
        </div>
        <div id="downloadsList"></div>
      </div>

      <div class="card">
        <div class="row space" style="margin-bottom:12px;">
          <strong>Library on PC</strong>
          <span id="libraryCount" class="muted"></span>
        </div>
        <div class="row" style="margin-bottom:14px;">
          <input id="searchInput" type="search" placeholder="Filter episodes by filename or episode number..." />
        </div>
        <div id="libraryGrid" class="grid"></div>
      </div>
    </section>
  </main>

  <script>
  (function () {
    const STORAGE_KEY = 'shiru_remote_web_token';
    let token = localStorage.getItem(STORAGE_KEY) || '';
    let episodes = [];
    let downloads = [];
    let capabilities = {};
    let currentEp = null;
    let transcodeBaseSec = 0;
    let progressTimer = null;
    let subtitleObjectUrls = [];

    const $ = (id) => document.getElementById(id);

    function fmtTime(sec) {
      const s = Math.max(0, Math.floor(Number(sec) || 0));
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const r = s % 60;
      return h > 0 ? h + ':' + String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0') : m + ':' + String(r).padStart(2, '0');
    }

    function fmtSize(bytes) {
      const b = Number(bytes) || 0;
      if (b >= 1073741824) return (b / 1073741824).toFixed(2) + ' GB';
      if (b >= 1048576) return Math.round(b / 1048576) + ' MB';
      return b ? Math.round(b / 1024) + ' KB' : '';
    }

    function srtToVtt(text) {
      const clean = String(text || '').replace(/\\r\\n/g, '\\n').replace(/\\r/g, '\\n');
      if (/^WEBVTT/i.test(clean.trim())) return clean;
      return 'WEBVTT\\n\\n' + clean.replace(/(\\d{2}:\\d{2}:\\d{2}),(\\d{3})/g, '$1.$2');
    }

    async function api(path, opts) {
      const headers = Object.assign({}, (opts && opts.headers) || {});
      if (token) headers.authorization = 'Bearer ' + token;
      const res = await fetch(path, Object.assign({}, opts || {}, { headers }));
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        signOut('Session expired. Pair again.');
        throw new Error('Unauthorized');
      }
      return { ok: res.ok, status: res.status, data };
    }

    function showAuthError(msg) {
      const el = $('authErr');
      el.textContent = msg || '';
      el.classList.toggle('hidden', !msg);
    }

    function signOut(reason) {
      token = '';
      localStorage.removeItem(STORAGE_KEY);
      stopPlayer();
      $('authView').classList.remove('hidden');
      $('appView').classList.add('hidden');
      $('refreshBtn').classList.add('hidden');
      $('signOutBtn').classList.add('hidden');
      showAuthError(reason || '');
    }

    function clearSubTracks() {
      const v = $('videoEl');
      Array.from(v.querySelectorAll('track')).forEach((t) => t.remove());
      subtitleObjectUrls.forEach((u) => URL.revokeObjectURL(u));
      subtitleObjectUrls = [];
    }

    function stopPlayer() {
      clearInterval(progressTimer);
      progressTimer = null;
      const v = $('videoEl');
      v.pause();
      v.removeAttribute('src');
      v.load();
      clearSubTracks();
      currentEp = null;
      transcodeBaseSec = 0;
      $('playerCard').classList.add('hidden');
    }

    function buildStreamUrl(epId, quality, startSec) {
      const q = new URLSearchParams();
      q.set('token', token);
      if (quality && quality !== 'original') {
        q.set('quality', quality);
        if (startSec > 0) q.set('start', String(Math.floor(startSec)));
      }
      return '/remote/v1/stream/' + encodeURIComponent(epId) + '?' + q.toString();
    }

    async function attachSubtitles(ep) {
      clearSubTracks();
      const sel = $('subSelect');
      sel.innerHTML = '';
      const offOpt = document.createElement('option');
      offOpt.value = '';
      offOpt.textContent = 'Subtitles: Off';
      sel.appendChild(offOpt);
      const subs = Array.isArray(ep.subtitles) ? ep.subtitles : [];
      for (const s of subs) {
        const opt = document.createElement('option');
        opt.value = String(s.index);
        opt.textContent = s.name || ('Subtitle #' + (s.index + 1));
        sel.appendChild(opt);
      }
      sel.classList.toggle('hidden', subs.length === 0);
    }

    async function loadSelectedSubtitle() {
      clearSubTracks();
      const idx = $('subSelect').value;
      if (!currentEp || idx === '') return;
      try {
        const url = '/remote/v1/stream/' + encodeURIComponent(currentEp.id) + '/subtitles/' + encodeURIComponent(idx) + '?token=' + encodeURIComponent(token);
        const res = await fetch(url);
        if (!res.ok) return;
        const text = await res.text();
        const blob = new Blob([srtToVtt(text)], { type: 'text/vtt' });
        const objUrl = URL.createObjectURL(blob);
        subtitleObjectUrls.push(objUrl);
        const track = document.createElement('track');
        track.kind = 'subtitles';
        track.label = 'Subtitles';
        track.default = true;
        track.src = objUrl;
        $('videoEl').appendChild(track);
        setTimeout(() => {
          if ($('videoEl').textTracks && $('videoEl').textTracks[0]) {
            $('videoEl').textTracks[0].mode = 'showing';
          }
        }, 100);
      } catch {}
    }

    async function loadEpisodeStream(ep, startSec) {
      const quality = $('qualitySelect').value || (capabilities.transcode ? '720p' : 'original');
      const isTranscode = quality !== 'original' && capabilities.transcode;
      transcodeBaseSec = isTranscode ? Math.max(0, Math.floor(startSec || 0)) : 0;
      const v = $('videoEl');
      v.src = buildStreamUrl(ep.id, isTranscode ? quality : 'original', transcodeBaseSec);
      $('transcodeSeekRow').classList.toggle('hidden', !isTranscode);
      if (isTranscode) {
        $('seekRange').value = String(transcodeBaseSec);
        $('seekTimeLabel').textContent = fmtTime(transcodeBaseSec) + ' / 24:00';
      } else if (startSec > 0) {
        v.addEventListener('loadedmetadata', function onMeta() {
          v.removeEventListener('loadedmetadata', onMeta);
          try { v.currentTime = startSec; } catch {}
        });
      }
      v.play().catch(() => {});
    }

    async function playEpisode(ep) {
      currentEp = ep;
      $('playerCard').classList.remove('hidden');
      $('nowTitle').textContent = ep.name || ('Episode ' + ep.episode);
      $('nowMeta').textContent = 'Episode ' + (ep.episode ?? '?') + (ep.size ? ' | ' + fmtSize(ep.size) : '');
      if (!capabilities.transcode) $('qualitySelect').value = 'original';
      await attachSubtitles(ep);
      let resumeSec = 0;
      if (ep.anilistId && ep.episode != null) {
        try {
          const p = await api('/remote/v1/progress?mediaId=' + encodeURIComponent(ep.anilistId) + '&episode=' + encodeURIComponent(ep.episode));
          const row = Array.isArray(p.data && p.data.entries) ? p.data.entries[0] : null;
          if (row && Number(row.currentTime) > 10) resumeSec = Math.max(0, Number(row.currentTime) - 4);
        } catch {}
      }
      await loadEpisodeStream(ep, resumeSec);
      clearInterval(progressTimer);
      progressTimer = setInterval(() => {
        const v = $('videoEl');
        if (!currentEp || v.paused) return;
        const quality = $('qualitySelect').value;
        const isTranscode = quality !== 'original' && capabilities.transcode;
        const cur = isTranscode ? (transcodeBaseSec + (Number(v.currentTime) || 0)) : (Number(v.currentTime) || 0);
        const hasKnownDur = Number.isFinite(v.duration) && v.duration > 60 && !isTranscode;
        const dur = hasKnownDur ? v.duration : Math.max(1440, cur + 30);
        if (isTranscode) {
          $('seekRange').max = String(Math.round(dur));
          $('seekRange').value = String(Math.round(cur));
          $('seekTimeLabel').textContent = fmtTime(cur) + ' / ' + fmtTime(dur);
        }
        api('/remote/v1/progress', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            entries: [{
              name: currentEp.name || '',
              mediaId: currentEp.anilistId || null,
              episode: currentEp.episode ?? null,
              currentTime: cur,
              safeduration: dur,
              ...(hasKnownDur ? {} : { estimatedDuration: true }),
              updatedAt: Date.now()
            }]
          })
        }).catch(() => {});
      }, 8000);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function renderLibrary() {
      const q = ($('searchInput').value || '').trim().toLowerCase();
      const filtered = q
        ? episodes.filter((e) => String(e.name || '').toLowerCase().includes(q) || String(e.episode ?? '').includes(q))
        : episodes;
      $('libraryCount').textContent = filtered.length + ' of ' + episodes.length + ' episodes';
      const grid = $('libraryGrid');
      grid.innerHTML = '';
      if (!filtered.length) {
        const p = document.createElement('p');
        p.className = 'muted';
        p.textContent = episodes.length ? 'No episodes match that filter.' : 'No episodes found on PC yet.';
        grid.appendChild(p);
        return;
      }
      for (const ep of filtered.slice(0, 200)) {
        const card = document.createElement('div');
        card.className = 'ep-card';
        const top = document.createElement('div');
        top.className = 'row space';
        const badge = document.createElement('span');
        badge.className = 'badge';
        badge.textContent = 'Ep ' + (ep.episode ?? '?');
        const sz = document.createElement('span');
        sz.className = 'muted';
        sz.textContent = fmtSize(ep.size);
        top.appendChild(badge);
        top.appendChild(sz);
        const title = document.createElement('div');
        title.className = 'ep-title';
        title.textContent = ep.name || ('Episode ' + ep.episode);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'primary sm';
        btn.textContent = 'Play';
        btn.addEventListener('click', () => playEpisode(ep));
        card.appendChild(top);
        card.appendChild(title);
        card.appendChild(btn);
        grid.appendChild(card);
      }
    }

    async function sendDownloadAction(hash, action) {
      if (!hash) return;
      try {
        await api('/remote/v1/downloads/' + encodeURIComponent(hash) + '/action', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action })
        });
        setTimeout(loadLibrary, 400);
      } catch {}
    }

    function renderDownloads() {
      const card = $('downloadsCard');
      card.classList.toggle('hidden', !downloads.length);
      $('downloadsCount').textContent = downloads.length + ' active';
      const list = $('downloadsList');
      list.innerHTML = '';
      for (const d of downloads) {
        const row = document.createElement('div');
        row.className = 'dl-row';
        const left = document.createElement('div');
        left.style.flex = '1';
        left.style.minWidth = '0';
        const name = document.createElement('div');
        name.className = 'ep-title';
        name.textContent = d.name || d.hash;
        const pct = Math.max(0, Math.min(100, Math.round((Number(d.progress) || 0) * 100)));
        const meta = document.createElement('div');
        meta.className = 'muted';
        meta.textContent = (d.status === 'paused' ? 'Paused' : 'Downloading') + ' | ' + pct + '%';
        const bar = document.createElement('div');
        bar.className = 'bar';
        const fill = document.createElement('div');
        fill.style.width = pct + '%';
        bar.appendChild(fill);
        left.appendChild(name);
        left.appendChild(meta);
        left.appendChild(bar);
        row.appendChild(left);

        if (capabilities.downloadControl && d.hash) {
          const actions = document.createElement('div');
          actions.className = 'row';
          const toggle = document.createElement('button');
          toggle.type = 'button';
          toggle.className = 'sm';
          toggle.textContent = d.status === 'paused' ? 'Resume' : 'Pause';
          toggle.addEventListener('click', () => sendDownloadAction(d.hash, d.status === 'paused' ? 'resume' : 'pause'));
          const cancel = document.createElement('button');
          cancel.type = 'button';
          cancel.className = 'sm danger';
          cancel.textContent = 'Cancel';
          cancel.addEventListener('click', () => sendDownloadAction(d.hash, 'cancel'));
          actions.appendChild(toggle);
          actions.appendChild(cancel);
          row.appendChild(actions);
        }
        list.appendChild(row);
      }
    }

    async function loadLibrary() {
      const infoRes = await fetch('/remote/v1/info').then((r) => r.json()).catch(() => ({}));
      capabilities = (infoRes && infoRes.capabilities) || {};
      const res = await api('/remote/v1/library');
      episodes = Array.isArray(res.data && res.data.episodes) ? res.data.episodes : [];
      downloads = Array.isArray(res.data && res.data.activeDownloads) ? res.data.activeDownloads : [];
      $('authView').classList.add('hidden');
      $('appView').classList.remove('hidden');
      $('refreshBtn').classList.remove('hidden');
      $('signOutBtn').classList.remove('hidden');
      renderDownloads();
      renderLibrary();
    }

    $('pairBtn').addEventListener('click', async () => {
      const code = ($('codeInput').value || '').replace(/\\s+/g, '');
      if (!code) return showAuthError('Enter the 6-digit pairing code.');
      showAuthError('');
      try {
        const res = await fetch('/remote/v1/pair', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ code })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.token) {
          return showAuthError(data.error || 'Invalid or expired pairing code.');
        }
        token = data.token;
        localStorage.setItem(STORAGE_KEY, token);
        $('codeInput').value = '';
        await loadLibrary();
      } catch (e) {
        showAuthError('Could not connect to server.');
      }
    });

    $('tokenBtn').addEventListener('click', async () => {
      const t = ($('tokenInput').value || '').trim();
      if (!t) return showAuthError('Paste an access token first.');
      token = t;
      localStorage.setItem(STORAGE_KEY, token);
      showAuthError('');
      try { await loadLibrary(); } catch {}
    });

    $('refreshBtn').addEventListener('click', () => loadLibrary().catch(() => {}));
    $('signOutBtn').addEventListener('click', () => signOut(''));
    $('closePlayerBtn').addEventListener('click', stopPlayer);
    $('searchInput').addEventListener('input', renderLibrary);
    $('subSelect').addEventListener('change', loadSelectedSubtitle);
    $('qualitySelect').addEventListener('change', () => {
      if (!currentEp) return;
      const v = $('videoEl');
      const cur = transcodeBaseSec + (Number(v.currentTime) || 0);
      loadEpisodeStream(currentEp, cur);
    });
    $('seekRange').addEventListener('change', () => {
      if (!currentEp) return;
      loadEpisodeStream(currentEp, Number($('seekRange').value) || 0);
    });

    if (token) {
      loadLibrary().catch(() => {});
    }
  })();
  </script>
</body>
</html>
`
}
