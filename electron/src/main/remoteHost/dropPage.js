/**
 * Self-contained, zero-CDN HTML companion drop page served by Shiro PC's Remote Host
 * (`/remote/v1/drop/:dropToken`) so any phone (iOS/Android) or PC browser on the LAN can
 * send custom subtitles, text/URLs, API keys, settings backups, or Android TV fonts to a
 * paired Android TV or LG webOS TV after scanning a QR code.
 */
import { decodeSubtitleBytes } from '../../../../common/modules/player/subtitleEncoding.js'

function escapeHtml (str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function safeJsonForScript (obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

export function renderDropExpiredHtml ({ serverName = 'Shiro PC' } = {}) {
  const safeServer = escapeHtml(serverName)
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<title>Link expired · ${safeServer}</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    padding: 20px; background: #14161a; color: rgba(255,255,255,0.92);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }
  .card {
    width: 100%; max-width: 420px; background: #1e2127; border: 1px solid rgba(255,255,255,0.1);
    border-radius: 12px; padding: 22px;
  }
  h1 { margin: 0 0 8px; font-size: 18px; font-weight: 700; }
  p { margin: 0; font-size: 14px; line-height: 1.5; color: rgba(255,255,255,0.68); }
</style>
</head>
<body>
  <main class="card">
    <h1>This link has expired</h1>
    <p>Open <strong>Send from Phone / PC</strong> on your TV to show a fresh QR code.</p>
  </main>
</body>
</html>`
}

/**
 * Render the interactive companion upload page for a live drop session.
 * @param {{
 *   token: string,
 *   serverName?: string,
 *   deviceName?: string,
 *   deviceKind?: string,
 *   mode?: 'subtitle' | 'all',
 *   episodeId?: string,
 *   episodeLabel?: string,
 *   supportsFontImport?: boolean,
 *   expiresAt?: number
 * }} session
 */
export function renderDropPageHtml (session = {}) {
  const deviceName = String(session.deviceName || 'TV').slice(0, 80)
  const serverName = String(session.serverName || 'Shiro PC').slice(0, 80)
  const episodeLabel = String(session.episodeLabel || '').slice(0, 160)
  const mode = session.mode === 'all' ? 'all' : 'subtitle'
  const canSaveSidecar = Boolean(session.episodeId)
  const supportsFontImport = Boolean(session.supportsFontImport)
  const bootstrap = safeJsonForScript({
    sendUrl: `/remote/v1/drop/${encodeURIComponent(String(session.token || ''))}/send`,
    mode,
    deviceName,
    episodeId: String(session.episodeId || ''),
    canSaveSidecar,
    supportsFontImport,
    expiresAt: Number(session.expiresAt) || 0
  })

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<title>Send to ${escapeHtml(deviceName)} · Shiro</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; background: #14161a; color: rgba(255,255,255,0.92);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    padding: max(16px, env(safe-area-inset-top)) 16px max(24px, env(safe-area-inset-bottom));
  }
  .wrap { width: 100%; max-width: 500px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; }
  .head { display: flex; flex-direction: column; gap: 4px; }
  .title { margin: 0; font-size: 20px; font-weight: 700; display: flex; align-items: center; gap: 8px; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: #5bd94b; flex-shrink: 0; }
  .sub { margin: 0; font-size: 13px; color: rgba(255,255,255,0.62); }
  .tabs {
    display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px;
    background: #1d2026; padding: 4px; border-radius: 8px;
  }
  .tab {
    appearance: none; border: 0; border-radius: 6px; padding: 10px 8px;
    background: transparent; color: rgba(255,255,255,0.72); font: inherit; font-size: 13px; font-weight: 600;
    cursor: pointer;
  }
  .tab.active { background: #3f4650; color: #fff; }
  .card {
    background: #1e2127; border: 1px solid rgba(255,255,255,0.09);
    border-radius: 10px; padding: 16px; display: flex; flex-direction: column; gap: 12px;
  }
  .section-title { margin: 0; font-size: 14px; font-weight: 600; color: rgba(255,255,255,0.88); }
  .dropzone {
    border: 1px dashed rgba(255,255,255,0.22); border-radius: 8px; padding: 20px 14px;
    text-align: center; background: #242830; cursor: pointer; display: flex; flex-direction: column; gap: 6px;
  }
  .dropzone.over { background: #343a44; border-color: rgba(255,255,255,0.45); }
  .dropzone strong { font-size: 14px; }
  .dropzone span { font-size: 12px; color: rgba(255,255,255,0.62); word-break: break-word; }
  .field { display: flex; flex-direction: column; gap: 6px; }
  .field label { font-size: 12.5px; font-weight: 600; color: rgba(255,255,255,0.8); }
  input[type="text"], input[type="password"], textarea {
    width: 100%; background: #14161a; color: #fff; border: 1px solid rgba(255,255,255,0.16);
    border-radius: 6px; padding: 10px 12px; font: inherit; font-size: 14px;
  }
  textarea { min-height: 92px; resize: vertical; }
  input:focus, textarea:focus { outline: none; border-color: rgba(255,255,255,0.42); }
  .check { display: flex; align-items: center; gap: 8px; font-size: 13px; color: rgba(255,255,255,0.84); cursor: pointer; }
  .check input { width: 16px; height: 16px; accent-color: #2f7df6; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; }
  .btn {
    appearance: none; border: 0; border-radius: 6px; padding: 11px 16px; font: inherit;
    font-size: 14px; font-weight: 600; cursor: pointer; flex: 1 1 auto;
  }
  .btn-primary { background: #fff; color: #0e1015; }
  .btn-primary:disabled { opacity: 0.45; cursor: default; }
  .btn-quiet { background: #2a2f38; color: rgba(255,255,255,0.92); }
  .btn-quiet:disabled { opacity: 0.45; cursor: default; }
  .divider { height: 1px; background: rgba(255,255,255,0.08); margin: 2px 0; }
  .status {
    padding: 10px 12px; border-radius: 8px; font-size: 13px; line-height: 1.4; display: none;
  }
  .status.ok { display: block; background: rgba(74, 180, 62, 0.22); color: #bdf5b6; }
  .status.err { display: block; background: rgba(229, 32, 76, 0.24); color: #ffb3c1; }
  .hidden { display: none !important; }
  input[type="file"] { display: none; }
</style>
</head>
<body>
  <main class="wrap">
    <header class="head">
      <h1 class="title"><span class="dot" aria-hidden="true"></span><span>Send to ${escapeHtml(deviceName)}</span></h1>
      ${episodeLabel ? `<p class="sub">${escapeHtml(episodeLabel)}</p>` : ''}
    </header>

    ${mode === 'all' ? `
    <div class="tabs" role="tablist">
      <button type="button" class="tab" data-tab="subtitle" role="tab">Subtitle</button>
      <button type="button" class="tab" data-tab="text" role="tab">Type / Paste</button>
      <button type="button" class="tab" data-tab="config" role="tab">Keys &amp; Files</button>
    </div>
    ` : ''}

    <div id="status" class="status" role="status" aria-live="polite"></div>

    <section id="panel-subtitle" class="card">
      <label id="sub-drop" class="dropzone" for="sub-file">
        <strong id="sub-label">Choose subtitle file</strong>
        <span id="sub-meta">.ass, .ssa, .srt, .vtt, .sub, .txt · 6 MB max</span>
      </label>
      <input id="sub-file" type="file" accept=".ass,.ssa,.srt,.vtt,.sub,.txt" />
      ${canSaveSidecar ? '<label class="check"><input id="sub-save" type="checkbox" checked /><span>Save next to episode</span></label>' : ''}
      <button id="sub-send" type="button" class="btn btn-primary" disabled>Send subtitle</button>
    </section>

    <section id="panel-text" class="card hidden">
      <textarea id="paste-input" aria-label="Text or URL" placeholder="Paste text, URL, or code..."></textarea>
      <div class="row">
        <button id="paste-send" type="button" class="btn btn-primary">Paste on TV</button>
        <button id="paste-enter" type="button" class="btn btn-quiet">Paste &amp; Press Enter</button>
      </div>
    </section>

    <section id="panel-config" class="card hidden">
      <h2 class="section-title">API keys &amp; extensions</h2>
      <div class="field">
        <label for="cfg-jimaku">Jimaku API key</label>
        <input id="cfg-jimaku" type="password" autocomplete="off" placeholder="Jimaku API key" />
      </div>
      <div class="field">
        <label for="cfg-subdl">SubDL API key</label>
        <input id="cfg-subdl" type="password" autocomplete="off" placeholder="SubDL API key" />
      </div>
      <div class="field">
        <label for="cfg-ext">Extension source URL</label>
        <input id="cfg-ext" type="text" autocomplete="off" placeholder="gh:user/repo or https://..." />
      </div>
      <button id="cfg-send" type="button" class="btn btn-primary">Send to TV</button>

      <div class="divider"></div>
      <h2 class="section-title">Settings backup</h2>
      <label class="dropzone" for="backup-file">
        <strong id="backup-label">Choose shiro-settings.json</strong>
        <span id="backup-meta">.json backup</span>
      </label>
      <input id="backup-file" type="file" accept=".json,application/json" />
      <button id="backup-send" type="button" class="btn btn-quiet" disabled>Import settings</button>

      ${supportsFontImport ? `
      <div class="divider"></div>
      <h2 class="section-title">Subtitle font</h2>
      <label class="dropzone" for="font-file">
        <strong id="font-label">Choose font file</strong>
        <span id="font-meta">.ttf, .otf, .ttc · 6 MB max</span>
      </label>
      <input id="font-file" type="file" accept=".ttf,.otf,.ttc" />
      <button id="font-send" type="button" class="btn btn-quiet" disabled>Send font</button>
      ` : ''}
    </section>
  </main>

<script>
(() => {
  const BOOT = ${bootstrap};
  const decodeSubtitleBytes = ${decodeSubtitleBytes.toString()};
  const statusEl = document.getElementById('status');
  const tabs = Array.from(document.querySelectorAll('.tab'));
  const panels = {
    subtitle: document.getElementById('panel-subtitle'),
    text: document.getElementById('panel-text'),
    config: document.getElementById('panel-config')
  };

  function showStatus(msg, ok) {
    statusEl.textContent = msg;
    statusEl.className = 'status ' + (ok ? 'ok' : 'err');
  }

  function selectTab(name) {
    for (const t of tabs) t.classList.toggle('active', t.dataset.tab === name);
    for (const [k, el] of Object.entries(panels)) el.classList.toggle('hidden', k !== name);
  }
  tabs.forEach((t) => t.addEventListener('click', () => selectTab(t.dataset.tab)));
  selectTab(BOOT.mode === 'all' ? 'text' : 'subtitle');

  async function postPayload(body) {
    const res = await fetch(BOOT.sendUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Could not send to TV. Try again.');
    }
    return data;
  }

  // 1. Subtitle picker + drag/drop
  const subFile = document.getElementById('sub-file');
  const subDrop = document.getElementById('sub-drop');
  const subLabel = document.getElementById('sub-label');
  const subMeta = document.getElementById('sub-meta');
  const subSend = document.getElementById('sub-send');
  const subSave = document.getElementById('sub-save');
  let chosenSub = null;

  function setSubFile(file) {
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) {
      showStatus('Subtitle file is larger than 6 MB.', false);
      return;
    }
    chosenSub = file;
    subLabel.textContent = file.name;
    subMeta.textContent = Math.max(1, Math.round(file.size / 1024)) + ' KB ready to send';
    subSend.disabled = false;
  }
  subFile.addEventListener('change', () => setSubFile(subFile.files && subFile.files[0]));
  ['dragenter', 'dragover'].forEach((ev) => subDrop.addEventListener(ev, (e) => { e.preventDefault(); subDrop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => subDrop.addEventListener(ev, (e) => { e.preventDefault(); subDrop.classList.remove('over'); }));
  subDrop.addEventListener('drop', (e) => setSubFile(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]));

  subSend.addEventListener('click', async () => {
    if (!chosenSub) return;
    subSend.disabled = true;
    try {
      const content = decodeSubtitleBytes(await chosenSub.arrayBuffer());
      if (!content || !content.trim()) throw new Error('Subtitle file is empty.');
      const res = await postPayload({
        kind: 'subtitle',
        name: chosenSub.name,
        content,
        saveSidecar: Boolean(subSave && subSave.checked)
      });
      showStatus(res.savedSidecar
        ? ('Sent "' + chosenSub.name + '" to ' + BOOT.deviceName + ' and saved next to episode.')
        : ('Sent "' + chosenSub.name + '" to ' + BOOT.deviceName + '.' + (subSave && subSave.checked ? ' It could not be saved next to the episode.' : '')), true);
    } catch (err) {
      showStatus(String(err.message || err), false);
    } finally {
      subSend.disabled = !chosenSub;
    }
  });

  // 2. Paste text
  const pasteInput = document.getElementById('paste-input');
  const pasteSend = document.getElementById('paste-send');
  const pasteEnter = document.getElementById('paste-enter');
  async function sendPaste(submit) {
    const text = pasteInput.value;
    if (!text) {
      showStatus('Enter or paste some text first.', false);
      return;
    }
    pasteSend.disabled = true;
    pasteEnter.disabled = true;
    try {
      await postPayload({ kind: 'pasteText', text, submit: Boolean(submit) });
      showStatus('Text sent to ' + BOOT.deviceName + '.', true);
    } catch (err) {
      showStatus(String(err.message || err), false);
    } finally {
      pasteSend.disabled = false;
      pasteEnter.disabled = false;
    }
  }
  pasteSend.addEventListener('click', () => sendPaste(false));
  pasteEnter.addEventListener('click', () => sendPaste(true));

  // 3. Keys & Extension URL
  const cfgJimaku = document.getElementById('cfg-jimaku');
  const cfgSubdl = document.getElementById('cfg-subdl');
  const cfgExt = document.getElementById('cfg-ext');
  const cfgSend = document.getElementById('cfg-send');
  cfgSend.addEventListener('click', async () => {
    const payload = { kind: 'importConfig' };
    if (cfgJimaku.value.trim()) payload.jimakuApiKey = cfgJimaku.value.trim();
    if (cfgSubdl.value.trim()) payload.subdlApiKey = cfgSubdl.value.trim();
    if (cfgExt.value.trim()) payload.extensionSource = cfgExt.value.trim();
    if (!payload.jimakuApiKey && !payload.subdlApiKey && !payload.extensionSource) {
      showStatus('Enter an API key or extension URL first.', false);
      return;
    }
    cfgSend.disabled = true;
    try {
      await postPayload(payload);
      cfgJimaku.value = '';
      cfgSubdl.value = '';
      cfgExt.value = '';
      showStatus('Configuration sent to ' + BOOT.deviceName + '.', true);
    } catch (err) {
      showStatus(String(err.message || err), false);
    } finally {
      cfgSend.disabled = false;
    }
  });

  // 4. Settings backup JSON
  const backupFile = document.getElementById('backup-file');
  const backupLabel = document.getElementById('backup-label');
  const backupMeta = document.getElementById('backup-meta');
  const backupSend = document.getElementById('backup-send');
  let chosenBackup = null;
  backupFile.addEventListener('change', () => {
    const f = backupFile.files && backupFile.files[0];
    if (!f) return;
    chosenBackup = f;
    backupLabel.textContent = f.name;
    backupMeta.textContent = Math.max(1, Math.round(f.size / 1024)) + ' KB ready';
    backupSend.disabled = false;
  });
  backupSend.addEventListener('click', async () => {
    if (!chosenBackup) return;
    backupSend.disabled = true;
    try {
      let parsed
      try {
        parsed = JSON.parse(await chosenBackup.text());
      } catch {
        throw new Error('That file is not a valid Shiro settings backup.');
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('That file is not a valid Shiro settings backup.');
      await postPayload({ kind: 'importConfig', settingsBackup: parsed });
      showStatus('Settings backup sent to ' + BOOT.deviceName + '.', true);
    } catch (err) {
      showStatus(String(err.message || err), false);
    } finally {
      backupSend.disabled = !chosenBackup;
    }
  });

  // 5. Optional Android TV font upload
  const fontFile = document.getElementById('font-file');
  const fontLabel = document.getElementById('font-label');
  const fontMeta = document.getElementById('font-meta');
  const fontSend = document.getElementById('font-send');
  let chosenFont = null;
  if (fontFile && fontSend) {
    fontFile.addEventListener('change', () => {
      const f = fontFile.files && fontFile.files[0];
      if (!f) return;
      if (f.size > 6 * 1024 * 1024) {
        showStatus('Font file is larger than 6 MB.', false);
        return;
      }
      chosenFont = f;
      fontLabel.textContent = f.name;
      fontMeta.textContent = Math.max(1, Math.round(f.size / 1024)) + ' KB ready';
      fontSend.disabled = false;
    });
    fontSend.addEventListener('click', async () => {
      if (!chosenFont) return;
      fontSend.disabled = true;
      try {
        const bytes = new Uint8Array(await chosenFont.arrayBuffer());
        let bin = '';
        for (let i = 0; i < bytes.length; i += 0x8000) {
          bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        }
        await postPayload({ kind: 'importConfig', fontName: chosenFont.name, fontBase64: btoa(bin) });
        showStatus('Font "' + chosenFont.name + '" sent to ' + BOOT.deviceName + '.', true);
      } catch (err) {
        showStatus(String(err.message || err), false);
      } finally {
        fontSend.disabled = !chosenFont;
      }
    });
  }
})();
</script>
</body>
</html>`
}
