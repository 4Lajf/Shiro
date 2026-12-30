/**
 * 100% Offline Real Electron GUI E2E Suite for External Services (`pnpm test:e2e:external`).
 *
 * Redirects external API hosts inside Chromium's renderer via CDP `Page.addScriptToEvaluateOnNewDocument`
 * to a real local HTTP loopback server implementing the EXACT AniList GraphQL, MyAnimeList REST v2 +
 * OAuth2 (including empty-body HTTP 200 DELETE & 401 refresh), AniZip, and GitHub Releases protocols.
 *
 * Tests real user GUI interactions in built Electron with ZERO internet access and ZERO modification
 * to real user accounts:
 *   1. AniList primary sign-in + Library render + DetailsModal Following Activity render.
 *   2. DetailsModal Favourite heart click -> real `ToggleFavourite` mutation.
 *   3. ProfilesModal cross-profile sync toggle (`sync` secondary MAL profile) + Scoring inline editor
 *      (Status -> Watching, Score -> 9, Episode -> 4, Note, Private) -> verifies real `SaveMediaListEntry`
 *      on AniList AND cross-synced `PUT /v2/anime/{id}/my_list_status` on MAL (no `undefined` fields, no error toasts).
 *   4. Scoring Delete -> verifies real `DeleteMediaListEntry` on AniList AND empty-body HTTP 200
 *      `DELETE /v2/anime/{id}/my_list_status` on MAL with ZERO false `Search Failed` toasts.
 *   5. ProfilesModal switch to secondary MyAnimeList profile -> clean reload as MAL primary ->
 *      MAL Library render -> Scoring PUT edit -> MAL `401 invalid_token` auto-refresh + empty-body DELETE.
 *   6. Settings -> Changelog tab renders local GitHub Releases payload cleanly.
 *   7. Zero uncaught JS exceptions across the entire run.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  REPO_ROOT,
  sleep,
  until,
  freePort,
  findAppCdpTarget,
  startExternalMockServer,
  buildExternalFetchHookSource
} from './e2e-offline-seeds.mjs'

const ELECTRON_MAIN = join(REPO_ROOT, 'electron', 'build', 'main.js')
const ELECTRON_EXE = process.platform === 'win32'
  ? join(REPO_ROOT, 'electron', 'node_modules', 'electron', 'dist', 'electron.exe')
  : join(REPO_ROOT, 'electron', 'node_modules', 'electron', 'dist', 'electron')

async function connectCDP (port, label) {
  const target = await findAppCdpTarget(port, label)

  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true })
    ws.addEventListener('error', reject, { once: true })
  })

  let nextId = 1
  const pending = new Map()
  const exceptions = []
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data))
    if (msg.method === 'Runtime.exceptionThrown') {
      const desc = msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text || 'Unknown JS exception'
      exceptions.push(`${label}: ${desc}`)
    }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reject(new Error(`${label} CDP: ${msg.error.message}`))
      else resolve(msg.result)
    }
  })

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })
  await send('Runtime.enable')
  await send('Page.enable')

  const ev = async (expression) => {
    const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (res.exceptionDetails) throw new Error(`${label} eval failed: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`)
    return res.result?.value
  }
  const evBlock = (body) => ev(`(async () => { ${body} })()`)
  const clickXY = async (x, y) => {
    await send('Page.bringToFront').catch(() => {})
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' })
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  }
  const clickSelector = async (sel) => {
    const pt = await evBlock(`
      const el = document.querySelector(${JSON.stringify(sel)});
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return null;
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    `)
    if (!pt) throw new Error(`${label}: selector not visible: ${sel}`)
    await clickXY(pt.x, pt.y)
  }
  const clickText = async (sel, text) => {
    const pt = await evBlock(`
      const want = ${JSON.stringify(text.toLowerCase())};
      const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && (e.textContent || '').trim().toLowerCase().includes(want);
      });
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'center' });
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    `)
    if (!pt) throw new Error(`${label}: text not found: ${sel} "${text}"`)
    await clickXY(pt.x, pt.y)
  }
  const clickSidebar = async (label) => {
    await send('Page.bringToFront').catch(() => {})
    const pt = await evBlock(`
      const want = ${JSON.stringify(label.toLowerCase())};
      const el = [...document.querySelectorAll('.sidebar .nav-link, .sidebar button, .sidebar a, .sidebar [role="button"], nav button, nav [role="button"]')].find((e) => {
        const r = e.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return false;
        const t = (e.textContent || e.getAttribute('title') || e.getAttribute('aria-label') || e.getAttribute('data-shiro-tip') || '').trim().toLowerCase();
        return t === want || t.includes(want);
      });
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    `)
    if (!pt) throw new Error(`${label}: sidebar item not found`)
    await clickXY(pt.x, pt.y)
    await sleep(400)
  }
  const clickCard = async (title) => {
    const pt = await evBlock(`
      const want = ${JSON.stringify(title.toLowerCase())};
      const root = document.querySelector('.library-page') || document;
      const cands = [...root.querySelectorAll('div, span, article, tr, a, button')].filter((e) => {
        if (e.closest('.details-pane')) return false;
        const r = e.getBoundingClientRect();
        const txt = (e.textContent || '').trim();
        return r.width > 30 && r.height > 12 && r.height < 220 && r.top > 60 && r.left > 50 && r.left < window.innerWidth * 0.7 && txt.toLowerCase().includes(want) && txt.length < 100;
      }).sort((a, b) => (a.getBoundingClientRect().width * a.getBoundingClientRect().height) - (b.getBoundingClientRect().width * b.getBoundingClientRect().height));
      const el = cands[0];
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + Math.min(r.width / 2, 80)), y: Math.round(r.top + r.height / 2) };
    `)
    if (!pt) throw new Error(`${label}: card not found: ${title}`)
    await clickXY(pt.x, pt.y)
  }
  return { send, ev, evBlock, clickXY, clickSelector, clickText, clickCard, clickSidebar, exceptions, close: () => { try { ws.close() } catch {} } }
}

const watchdog = setTimeout(() => {
  console.error('e2e-external-services-electron: timed out after 180s')
  process.exit(3)
}, 180_000)

const workDir = mkdtempSync(join(tmpdir(), 'shiro-e2e-ext-'))
const userDataDir = join(workDir, 'userdata')
mkdirSync(userDataDir, { recursive: true })
writeFileSync(join(userDataDir, 'persist.json'), JSON.stringify({ angle: 'default' }))
mkdirSync(join(userDataDir, 'shiro'), { recursive: true })
writeFileSync(join(userDataDir, 'shiro', 'persist.json'), JSON.stringify({ angle: 'default' }))

let proc = null
let cdp = null
let mock = null

try {
  assert.ok(existsSync(ELECTRON_MAIN), `Missing ${ELECTRON_MAIN} — run pnpm -C electron run web:build first`)
  mock = await startExternalMockServer()
  const base = `http://127.0.0.1:${mock.port}`
  const cdpPort = await freePort()

  const env = { ...process.env, APPDATA: userDataDir, XDG_CONFIG_HOME: userDataDir }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.NODE_OPTIONS

  const args = [ELECTRON_MAIN, `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${userDataDir}`, '--disable-gpu-sandbox']
  if (process.platform === 'linux') args.push('--no-sandbox', '--disable-dev-shm-usage')

  proc = spawn(ELECTRON_EXE, args, { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: false })
  cdp = await connectCDP(cdpPort, 'ext-e2e')

  const fetchHookSource = buildExternalFetchHookSource(base)

  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: fetchHookSource })

  // Wait for initial boot so IndexedDB exists, then patch settings (firstLaunchDone: true), seed AL + MAL profiles, and reload cleanly!
  await until('Initial app mount', () => cdp.ev(`document.querySelectorAll('.sidebar .nav-link').length > 2`).catch(() => false), 25000, 200)
  await cdp.clickText('button', 'Skip').catch(() => {})
  const futureSec = Math.floor(Date.now() / 1000) + 86400 * 30
  await cdp.evBlock(`
    localStorage.setItem('shiro-fork-notice-seen', '1');
    localStorage.setItem('ALviewer', JSON.stringify({
      token: 'e2e-al-token',
      expires_in: ${futureSec},
      reauth: false,
      viewer: { data: { Viewer: { id: 101, name: 'AniE2E', avatar: { medium: '', large: '' }, mediaListOptions: { scoreFormat: 'POINT_10', animeList: { customLists: ['Favs'] } } } } }
    }));
    localStorage.removeItem('MALviewer');
    localStorage.setItem('profiles', JSON.stringify([{
      token: 'e2e-mal-token',
      refresh: 'e2e-mal-refresh',
      refresh_in: ${futureSec},
      reauth: false,
      viewer: { data: { Viewer: { id: 6279862, name: 'MalE2E', picture: '' } } }
    }]));
    const dbs = (await indexedDB.databases?.()) || [{ name: 'shiro-cache' }];
    for (const info of dbs) {
      if (!info?.name) continue;
      await new Promise((resolve) => {
        const req = indexedDB.open(info.name);
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('general')) { db.close(); return resolve(); }
          const tx = db.transaction('general', 'readwrite');
          const store = tx.objectStore('general');
          const g = store.get('settings');
          g.onsuccess = () => {
            const cur = g.result;
            const prevVal = cur && typeof cur === 'object' && 'value' in cur ? (cur.value || {}) : {};
            store.put({ key: 'settings', value: { ...prevVal, firstLaunchDone: true, downloadFolderAsked: true, lanLibrarySync: false } });
          };
          tx.oncomplete = () => { db.close(); resolve(); };
          tx.onerror = () => { db.close(); resolve(); };
        };
        req.onerror = () => resolve();
      });
    }
  `)
  const dismissStartupModals = async () => {
    await sleep(600)
    for (let i = 0; i < 4; i++) {
      const dismissed = await cdp.evBlock(`
        const btn = [...document.querySelectorAll('button')].find((b) => {
          const r = b.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) return false;
          const t = (b.textContent || '').trim().toLowerCase();
          return t === 'skip' || t === 'got it' || t === 'continue' || t === 'dismiss' || t === 'not now';
        });
        if (!btn) return false;
        btn.click();
        return true;
      `)
      if (!dismissed) break
      await sleep(350)
    }
  }

  await cdp.send('Page.reload', { ignoreCache: true })
  await until('App rendered after reload', () => cdp.ev(`document.querySelectorAll('.sidebar .nav-link').length > 2`).catch(() => false), 25000, 200)
  await dismissStartupModals()

  const openProfilesModal = async () => {
    await dismissStartupModals()
    for (let attempt = 0; attempt < 4; attempt++) {
      const already = await cdp.ev(`!!document.querySelector('#profiles_modal.show')`)
      if (already) return
      await cdp.clickSidebar('Profiles').catch(() => cdp.clickSidebar('AniE2E')).catch(() => cdp.clickSidebar('MalE2E')).catch(() => cdp.clickSidebar('Sign in')).catch(() => {})
      const opened = await until('ProfilesModal open attempt', () => cdp.ev(`!!document.querySelector('#profiles_modal.show')`), 2500, 150).catch(() => false)
      if (opened) return
    }
    const diag = await cdp.evBlock(`return { modals: [...document.querySelectorAll('.modal.show')].map(m => m.id || m.className), navs: [...document.querySelectorAll('.sidebar .nav-link')].map(e => (e.textContent || e.getAttribute('title') || e.getAttribute('data-shiro-tip') || '').trim()) }`)
    throw new Error(`ProfilesModal did not open: ${JSON.stringify(diag)}`)
  }

  const openShowDetailsFromLibrary = async (title) => {
    await cdp.clickCard(title)
    await until(`LibraryDetailsPanel showing ${title}`, () => cdp.ev(`Boolean(document.querySelector('.details-pane button[aria-label="Details"]'))`), 10000, 200)
    await cdp.clickSelector('.details-pane button[aria-label="Details"]')
    await until(`DetailsModal open for ${title}`, () => cdp.ev(`Boolean(document.querySelector('.modal.show .details-title')) && (document.querySelector('.modal.show .details-title').textContent || '').toLowerCase().includes(${JSON.stringify(title.toLowerCase())})`), 15000, 200)
  }

  // Step 1: Open Profiles modal & turn ON cross-profile sync for MalE2E
  await openProfilesModal()
  await until('ProfilesModal lists MalE2E', () => cdp.ev(`(document.querySelector('#profiles_modal')?.textContent || '').includes('MalE2E')`), 10000)
  await cdp.clickSelector('label[for="sync-myanimelist:6279862"]')
  await until('Cross-profile sync switch checked', () => cdp.ev(`Boolean(document.getElementById('sync-myanimelist:6279862')?.checked)`), 5000, 100)
  await cdp.clickSelector('#profiles_modal button[aria-label="Close"]')
  console.log('PASS 1: AniList primary loaded + Cross-profile sync enabled for secondary MAL profile')

  // Step 2: Navigate to Library -> verify Sousou no Frieren rendered from local AniList server
  await cdp.clickSidebar('Library')
  await until('Sousou no Frieren card in AniList Library', () => cdp.ev(`Boolean(document.querySelector('.library-page')) && (document.querySelector('.library-page')?.textContent || '').includes('Frieren')`), 20000)

  // Open DetailsModal on Frieren via LibraryDetailsPanel -> Details button
  await openShowDetailsFromLibrary('Frieren')

  // Verify Following rendered FriendA from local AniList GraphQL
  await until('Following FriendA rendered in DetailsModal', () => cdp.ev(`(document.querySelector('.modal.show')?.textContent || '').includes('FriendA')`), 15000)

  // Step 2 & 3: Open Scoring inline editor -> toggle Favourite inside Edit menu, then set Status: Watching, Score: 9, Episode: 4, Note: With Friends, Private: ON -> Save!
  await cdp.clickSelector('.modal.show .scoring-labeled')
  await until('Inline Scoring editor open', () => cdp.ev(`Boolean(document.querySelector('.editor-card.scoring'))`), 10000)

  // Click Favourite button inside the Edit menu -> verify real ToggleFavourite hit local server
  await cdp.clickSelector('.editor-card.scoring button:has(.favourite)')
  await until('ToggleFavourite sent to local AniList server', () => mock.state.toggleFavCalls === 1, 10000)
  const favTitleAfter = await cdp.ev(`(() => { const b = document.querySelector('.editor-card.scoring button:has(.favourite)'); return b?.getAttribute('title') || b?.getAttribute('data-shiro-tip') || ''; })()`)
  assert.equal(favTitleAfter, 'Unfavourite', 'Favourite heart flipped to Unfavourite in UI')
  console.log('PASS 2: DetailsModal Following Activity + ToggleFavourite mutation (inside Edit menu) verified in live Electron GUI')

  // Select Status -> Watching
  await cdp.clickSelector('#le-status')
  await until('Status dropdown options open', () => cdp.ev(`[...document.querySelectorAll('[role="option"]')].some((e) => (e.textContent || '').trim() === 'Watching')`), 5000)
  await cdp.clickText('[role="option"]', 'Watching')

  // Set Score = 9, Episode = 4, Note = "With Friends", Private = ON
  await cdp.evBlock(`
    const setVal = (sel, val) => {
      const el = document.querySelector(sel);
      if (!el) throw new Error('Missing ' + sel);
      el.focus();
      el.value = String(val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.blur();
    };
    setVal('#le-score', 9);
    setVal('#le-episode', 4);
    setVal('#le-notes', 'With Friends');
  `)
  await cdp.clickSelector('.editor-card.scoring button[role="switch"]')
  await sleep(150)
  const preSaveDiag = await cdp.evBlock(`
    const btn = document.querySelector('.editor-card.scoring .ui-btn-primary');
    const st = document.querySelector('#le-status')?.textContent?.trim();
    const sc = document.querySelector('#le-score')?.value;
    const ep = document.querySelector('#le-episode')?.value;
    const nt = document.querySelector('#le-notes')?.value;
    return { disabled: btn?.disabled, statusText: st, scoreVal: sc, epVal: ep, noteVal: nt };
  `)
  await sleep(180)
  await cdp.clickSelector('.editor-card.scoring .ui-btn-primary')

  await until('AniList SaveMediaListEntry + MAL cross-sync PUT completed', () => (
    mock.state.saveCalls.length >= 1 && mock.state.malPutCalls.length >= 1
  ), 15000).catch(async (e) => {
    const postDiag = await cdp.evBlock(`
      return {
        editorOpen: Boolean(document.querySelector('.editor-card.scoring')),
        toasts: [...document.querySelectorAll('[data-sonner-toast]')].map((t) => t.textContent?.trim())
      };
    `).catch(() => ({}))
    throw new Error(`${e.message} preSave=${JSON.stringify(preSaveDiag)} post=${JSON.stringify(postDiag)} saveCalls=${JSON.stringify(mock.state.saveCalls)} malPutCalls=${JSON.stringify(mock.state.malPutCalls)}`)
  })

  const alSaved = mock.state.anilistDb.get(154587)
  const malSynced = mock.state.malDb.get(52991)
  assert.equal(alSaved.status, 'CURRENT', 'AniList saved status=CURRENT')
  assert.equal(alSaved.progress, 4, 'AniList saved progress=4')
  assert.equal(alSaved.score, 9, 'AniList saved score=9 (scoreRaw=90)')
  assert.equal(alSaved.notes, 'With Friends', 'AniList saved notes')
  assert.equal(alSaved.private, true, 'AniList saved private=true')
  assert.equal(malSynced.status, 'watching', 'MAL cross-synced status=watching')
  assert.equal(malSynced.num_episodes_watched, 4, 'MAL cross-synced progress=4')
  assert.equal(malSynced.score, 9, 'MAL cross-synced score=9')
  assert.equal(malSynced.comments, '', 'AniList private note NOT leaked into secondary MAL profile')
  console.log('PASS 3: Scoring Save updated AniList AND cross-synced cleanly to secondary MAL profile')

  // Step 4: Wait for Save to finish closing editor, then reopen -> click Delete -> verify AniList delete + MAL empty-body 200 delete + ZERO error toasts!
  await until('Scoring editor closed after save', () => cdp.ev(`!document.querySelector('.editor-card.scoring')`), 8000, 100)
  await sleep(250)
  await cdp.clickSelector('.modal.show .scoring-labeled')
  await until('Scoring editor reopened with Delete button', () => cdp.ev(`Boolean(document.querySelector('.editor-card.scoring .ui-btn-danger-quiet'))`), 8000, 150).catch(async (e) => {
    const diag = await cdp.evBlock(`
      const btn = document.querySelector('.modal.show .scoring-labeled');
      const r = btn?.getBoundingClientRect();
      const hit = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
      return {
        editorOpen: Boolean(document.querySelector('.editor-card.scoring')),
        editorText: (document.querySelector('.editor-card.scoring')?.textContent || '').slice(0, 120),
        btnText: btn?.textContent?.trim(),
        btnDisabled: btn?.disabled,
        btnClass: btn?.className,
        hitTag: hit?.tagName,
        hitClass: hit?.className,
        hitText: (hit?.textContent || '').trim().slice(0, 40)
      };
    `).catch(() => ({}))
    throw new Error(`${e.message} diag=${JSON.stringify(diag)} reqs=${JSON.stringify(mock.state.reqLog.slice(-10))}`)
  })
  await sleep(180)
  await cdp.clickSelector('.editor-card.scoring .ui-btn-danger-quiet')

  await until('AniList DeleteMediaListEntry + MAL DELETE completed', () => (
    mock.state.deleteCalls.length >= 1 && mock.state.malDeleteCalls.length >= 1
  ), 15000)
  assert.equal(mock.state.anilistDb.has(154587), false, 'AniList entry deleted on server')
  assert.equal(mock.state.malDb.has(52991), false, 'MAL entry cross-deleted on server with empty-body 200 OK')
  await sleep(400)
  const errorToastsAfterDelete = await cdp.ev(`[...document.querySelectorAll('[data-sonner-toast][data-type="error"]')].map((e) => (e.textContent || '').trim())`)
  assert.equal(errorToastsAfterDelete.length, 0, `Zero error toasts on AniList+MAL delete (got: ${JSON.stringify(errorToastsAfterDelete)})`)
  // Close DetailsModal
  await cdp.clickSelector('.modal.show .details-close')
  console.log('PASS 4: Scoring Delete removed entry on AniList + empty-body 200 DELETE on MAL with zero error toasts')

  // Step 5: Switch Profile in ProfilesModal to secondary MyAnimeList (MalE2E) -> verify MAL primary CRUD + 401 refresh + empty-body DELETE!
  await openProfilesModal()
  await until('ProfilesModal open for switch', () => cdp.ev(`(document.querySelector('#profiles_modal')?.textContent || '').includes('MalE2E')`), 10000)
  await cdp.clickText('#profiles_modal .profile-item p', 'MalE2E')

  // Wait for reload into MAL primary
  await until('Reloaded with MALviewer active', () => cdp.ev(`Boolean(localStorage.getItem('MALviewer')) && !localStorage.getItem('ALviewer') && document.querySelectorAll('.sidebar .nav-link').length > 2`).catch(() => false), 25000, 250)
  await dismissStartupModals()
  await sleep(300)

  // Go to Library -> verify Cowboy Bebop loaded from MAL REST v2
  await cdp.clickSidebar('Library')
  await until('Cowboy Bebop card in MAL Library', () => cdp.ev(`Boolean(document.querySelector('.library-page')) && (document.querySelector('.library-page')?.textContent || '').includes('Cowboy Bebop')`), 20000)
  await openShowDetailsFromLibrary('Cowboy Bebop')

  // Edit Cowboy Bebop directly as MAL primary
  await cdp.clickSelector('.modal.show .scoring-labeled')
  await until('MAL Scoring editor open', () => cdp.ev(`Boolean(document.querySelector('.editor-card.scoring'))`), 10000)
  const malPutBefore = mock.state.malPutCalls.length
  await cdp.evBlock(`
    const setVal = (sel, val) => {
      const el = document.querySelector(sel);
      el.focus();
      el.value = String(val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.blur();
    };
    setVal('#le-score', 10);
    setVal('#le-episode', 6);
    setVal('#le-notes', 'MAL Direct Note');
  `)
  await sleep(180)
  await cdp.clickSelector('.editor-card.scoring .ui-btn-primary')
  await until('MAL primary PUT saved', () => mock.state.malPutCalls.length > malPutBefore, 15000)
  assert.equal(mock.state.malDb.get(1).num_episodes_watched, 6, 'MAL primary saved progress=6')
  assert.equal(mock.state.malDb.get(1).score, 10, 'MAL primary saved score=10')
  assert.equal(mock.state.malDb.get(1).comments, 'MAL Direct Note', 'MAL primary saved comments')

  // Force 401 invalid_token on next MAL DELETE -> verify automatic OAuth2 refresh + retry + empty-body 200 DELETE!
  await until('MAL Scoring editor closed after save', () => cdp.ev(`!document.querySelector('.editor-card.scoring')`), 8000, 100)
  await sleep(250)
  mock.state.forceNextMalDelete401 = true
  const malDelBefore = mock.state.malDeleteCalls.length
  await cdp.clickSelector('.modal.show .scoring-labeled')
  await until('MAL Scoring editor reopened for delete', () => cdp.ev(`Boolean(document.querySelector('.editor-card.scoring .ui-btn-danger-quiet'))`), 8000, 150).catch(async (e) => {
    const diag = await cdp.evBlock(`
      const btn = document.querySelector('.modal.show .scoring-labeled');
      return {
        editorOpen: Boolean(document.querySelector('.editor-card.scoring')),
        editorText: (document.querySelector('.editor-card.scoring')?.textContent || '').slice(0, 140),
        btnText: btn?.textContent?.trim(),
        btnClass: btn?.className
      };
    `).catch(() => ({}))
    throw new Error(`${e.message} diag=${JSON.stringify(diag)} reqs=${JSON.stringify(mock.state.reqLog.slice(-10))}`)
  })
  await sleep(180)
  await cdp.clickSelector('.editor-card.scoring .ui-btn-danger-quiet')
  await until('MAL 401 auto-refresh + DELETE retry completed', () => mock.state.malRefreshCalls >= 1 && mock.state.malDeleteCalls.length > malDelBefore, 15000)
  assert.equal(mock.state.malDb.has(1), false, 'MAL primary deleted Cowboy Bebop cleanly after 401 auto-refresh')
  await sleep(400)
  const malErrToasts = await cdp.ev(`[...document.querySelectorAll('[data-sonner-toast][data-type="error"]')].map((e) => (e.textContent || '').trim())`)
  assert.equal(malErrToasts.length, 0, `Zero error toasts on MAL 401 refresh + empty-body DELETE (got: ${JSON.stringify(malErrToasts)})`)
  await cdp.clickSelector('.modal.show .details-close')
  console.log('PASS 5: Profile switch to MAL primary + MAL Library + MAL PUT + 401 OAuth2 refresh + empty-body DELETE verified')

  // Step 6: Settings -> Changelog tab renders local GitHub Releases cleanly
  await cdp.clickSidebar('Settings')
  await until('Settings page open', () => cdp.ev(`(document.body.textContent || '').includes('Settings')`), 10000)
  // Switch to Advanced if currently on Simple view so Changelog tab is clickable
  await cdp.evBlock(`
    const adv = [...document.querySelectorAll('button')].find((e) => /show all|advanced|all settings/i.test((e.textContent || '').trim()) && e.getBoundingClientRect().width > 0);
    if (adv) adv.click();
  `)
  await sleep(300)
  await cdp.clickText('.tab-label, [role="tab"], .settings-nav button, .settings-tabs button, button', 'Changelog')
  await until('Changelog rendered v6.9.0 from local GitHub Releases server', () => cdp.ev(`(document.body.textContent || '').includes('6.9.0')`), 15000)
  console.log('PASS 6: Settings -> Changelog rendered local GitHub Releases payload cleanly')

  assert.equal(cdp.exceptions.length, 0, `Expected 0 uncaught JS exceptions, got: ${JSON.stringify(cdp.exceptions)}`)
  console.log('ALL REAL ELECTRON EXTERNAL SERVICES E2E TESTS PASSED (0 uncaught JS exceptions)!')
} catch (err) {
  if (cdp) {
    console.error('[E2E DIAG] exceptions:', JSON.stringify(cdp.exceptions))
    const diag = await cdp.evBlock(`return { modals: [...document.querySelectorAll('.modal.show')].map(m => ({ id: m.id, cls: m.className, title: m.querySelector('.details-title')?.textContent?.trim() })), detailsBtn: !!document.querySelector('.details-pane button[aria-label="Details"]') }`).catch(() => null)
    console.error('[E2E DIAG] dom:', JSON.stringify(diag))
  }
  throw err
} finally {
  clearTimeout(watchdog)
  try { cdp?.close() } catch {}
  try { proc?.kill('SIGKILL') } catch {}
  if (mock?.srv) await new Promise((r) => mock.srv.close(r))
  await sleep(300)
  try { rmSync(workDir, { recursive: true, force: true }) } catch {}
}
process.exit(0)
