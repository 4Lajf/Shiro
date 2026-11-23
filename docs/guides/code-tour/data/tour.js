// Shiru Code Tour: 6 chapters, 43 stops, 11 interactive SVG diagrams, 43 checks, 8 live playgrounds.
// Pinned to anime-release-index@ce39e780 (certified matcher pin 8d5d7a945adb) and Shiru@371bce057.
// Shorthand in prose: [[a-b]] jumps to and flashes lines in the editor; {{stop-id|text}} jumps to another stop.
(function () {
  const D = {}

  D.topology = { w: 780, h: 300, nodes: [
    { id: 'app', x: 16, y: 122, w: 136, h: 58, t: 'Shiru app', s: 'client list, AutoGrab', c: 'app', ext: true, stop: 'clientlist' },
    { id: 'proxy', x: 186, y: 122, w: 124, h: 58, t: 'Coolify proxy', s: 'TLS + keepalive', c: 'deploy', ext: true },
    { id: 'web', x: 344, y: 122, w: 140, h: 58, t: 'web', s: 'Caddy on :80', c: 'serve', stop: 'caddy' },
    { id: 'index', x: 562, y: 30, w: 202, h: 58, t: 'index', s: 'node vps-server.mjs :8787', c: 'pipeline', stop: 'requests' },
    { id: 'data', x: 562, y: 214, w: 202, h: 58, t: 'data', s: 'shiru-data-refresh.mjs', c: 'catalog' },
    { id: 'vol', x: 344, y: 218, w: 140, h: 50, t: 'ri-data volume', s: '/data (SQLite + gz)', c: 'builds', store: true }
  ], edges: [
    ['app', 'proxy', ''], ['proxy', 'web', ''], ['web', 'index', 'API routes'], ['web', 'vol', 'reads files (ro)'],
    ['index', 'vol', 'writes answers', { dashed: false }], ['data', 'vol', 'refreshes']
  ] }

  D.ingest = { w: 980, h: 270, nodes: [
    { id: 'nyaa', x: 16, y: 22, w: 148, h: 54, t: 'Nyaa / Sukebei', s: 'HTML + 60s RSS', c: 'sources', ext: true, stop: 'crawl' },
    { id: 'at', x: 16, y: 106, w: 148, h: 54, t: 'Anime Tosho NEW', s: 'feed/json + gap fill', c: 'sources', ext: true, stop: 'atnew' },
    { id: 'cn', x: 16, y: 190, w: 148, h: 54, t: 'dmhy / Mikan', s: 'CN anime feeds', c: 'sources', ext: true, stop: 'egress' },
    { id: 'eg', x: 222, y: 106, w: 164, h: 58, t: 'Decodo egress pool', s: '10 IPs, 15m renew', c: 'deploy', stop: 'egress' },
    { id: 'jsonl', x: 486, y: 106, w: 164, h: 58, t: 'append-only JSONL', s: 'listing + live rows', c: 'builds', store: true },
    { id: 'db', x: 760, y: 106, w: 204, h: 58, t: 'releases.sqlite (v4)', s: 'WAL + Int32 postings', c: 'pipeline', store: true, stop: 'releasedb' }
  ], edges: [
    ['nyaa', 'eg', ''], ['at', 'eg', ''], ['cn', 'eg', ''],
    ['eg', 'jsonl', 'crawled rows'], ['jsonl', 'db', 'every 15 s']
  ] }

  D.pipeline = { w: 880, h: 330, nodes: [
    { id: 'req', x: 16, y: 26, w: 140, h: 54, t: 'POST /requests', s: 'or airing, re-judge', c: 'serve', stop: 'requests' },
    { id: 'ask', x: 186, y: 26, w: 140, h: 54, t: 'askPipeline()', s: 'poller → worker', c: 'jobs', stop: 'askpipeline' },
    { id: 'ans', x: 356, y: 26, w: 140, h: 54, t: 'answer()', s: 'pipeline.mjs', c: 'pipeline', stop: 'answer' },
    { id: 'tgt', x: 526, y: 26, w: 146, h: 54, t: 'buildGrabTarget', s: 'grabTarget.js', c: 'catalog', stop: 'target' },
    { id: 'cas', x: 702, y: 26, w: 162, h: 54, t: 'cascadeSearch', s: 'cascadeSearch.js', c: 'pipeline', stop: 'cascade' },
    { id: 'jud', x: 702, y: 142, w: 162, h: 54, t: 'judgeRelease', s: '+ acceptCandidate', c: 'pipeline', stop: 'identity' },
    { id: 'walk', x: 400, y: 142, w: 194, h: 54, t: 'selectVerifiedRelease', s: 'the walk, ≤ 15 tries', c: 'pipeline', stop: 'walk' },
    { id: 'row', x: 16, y: 142, w: 170, h: 54, t: 'row + receipt', s: 'pin 8d5d7a945adb', c: 'builds', stop: 'receipt' },
    { id: 'insp', x: 420, y: 258, w: 156, h: 54, t: 'inspect()', s: 'file proof + memo', c: 'pipeline', stop: 'inspect' },
    { id: 'use', x: 214, y: 258, w: 156, h: 54, t: 'Usenet fallback', s: 'AT NZB, ameNZB, …', c: 'usenet', stop: 'usenet' },
    { id: 'file', x: 16, y: 258, w: 156, h: 54, t: 'episode + list', s: '{ep}.json + .list.gz', c: 'serve', store: true, stop: 'listfile' },
    { id: 'store', x: 702, y: 258, w: 162, h: 54, t: 'releases.sqlite', s: '5-site local store', c: 'builds', store: true, stop: 'releasedb' }
  ], edges: [
    ['req', 'ask', ''], ['ask', 'ans', ''], ['ans', 'tgt', ''], ['tgt', 'cas', ''], ['cas', 'jud', 'every row'], ['jud', 'walk', 'ranked pool'], ['walk', 'insp', 'each attempt'], ['walk', 'row', 'accepted'],
    ['walk', 'use', 'nothing delivered', { dashed: true }], ['use', 'row', 'certified post', { dashed: true }], ['row', 'file', 'write + listFile'],
    ['store', 'cas', 'local search', { via: [[872, 285], [872, 53]] }]
  ] }

  D.walk = { w: 1000, h: 300, nodes: [
    { id: 'pick', x: 16, y: 40, w: 148, h: 56, t: 'picker(remaining)', s: 'best untried row', c: 'pipeline' },
    { id: 'ex', x: 244, y: 40, w: 156, h: 56, t: 'confirmExists', s: 'fail-open unless 404', c: 'avail', gate: true, stop: 'deletionrule' },
    { id: 'insp', x: 484, y: 40, w: 156, h: 56, t: 'inspectCandidate', s: 'which file is it', c: 'pipeline', stop: 'inspect' },
    { id: 'av', x: 724, y: 40, w: 156, h: 56, t: 'seeders?', s: 'seederAvailability', c: 'avail', gate: true },
    { id: 'ok', x: 724, y: 190, w: 156, h: 56, t: 'verified_delivery', s: 'return the attempt', c: 'serve' },
    { id: 'del', x: 244, y: 190, w: 156, h: 56, t: 'deleted (R341)', s: 'drop every row of it', c: 'avail' },
    { id: 'budget', x: 464, y: 196, w: 196, h: 50, t: 'budgetSpent()', s: '15 tries, unlisted free', c: 'builds', gate: true }
  ], edges: [
    ['pick', 'ex', 'candidate'], ['ex', 'insp', 'not deleted'], ['insp', 'av', 'proven'], ['av', 'ok', 'live or held'],
    ['ex', 'del', '404'], ['del', 'pick', 're-pick', { via: [[322, 270], [90, 270]] }],
    ['av', 'pick', 'refused: next', { via: [[802, 22], [90, 22]], dashed: true }]
  ] }

  D.requests = { w: 960, h: 280, nodes: [
    { id: 'post', x: 16, y: 30, w: 124, h: 54, t: 'POST /requests', s: '{ id, episode }', c: 'app', ext: true },
    { id: 'org', x: 174, y: 30, w: 122, h: 54, t: 'Origin ok?', s: 'post-origin.mjs', c: 'deploy', gate: true, stop: 'origin' },
    { id: 'lim', x: 338, y: 30, w: 124, h: 54, t: 'under limit?', s: 'client + global', c: 'serve', gate: true },
    { id: 'guard', x: 504, y: 30, w: 124, h: 54, t: 'guard ok?', s: 'core.guard()', c: 'builds', gate: true, stop: 'guard' },
    { id: 'aw', x: 672, y: 30, w: 204, h: 54, t: 'answerWithin(id, n)', s: 'queue + race timeout', c: 'pipeline', stop: 'judges' },
    { id: 'r403', x: 174, y: 180, w: 122, h: 50, t: '403', s: 'foreign origin', c: 'deploy' },
    { id: 'r429', x: 338, y: 180, w: 124, h: 50, t: '429', s: 'busy, retry', c: 'deploy' },
    { id: 'r503', x: 504, y: 180, w: 124, h: 50, t: '503', s: 'retry-after 3600', c: 'deploy' },
    { id: 'r202', x: 672, y: 180, w: 96, h: 50, t: '202', s: 'queued, poll', c: 'jobs' },
    { id: 'r200', x: 780, y: 180, w: 96, h: 50, t: '200', s: 'episode', c: 'serve' }
  ], edges: [
    ['post', 'org', ''], ['org', 'lim', 'yes'], ['lim', 'guard', 'yes'], ['guard', 'aw', 'yes'],
    ['org', 'r403', 'no'], ['lim', 'r429', 'no'], ['guard', 'r503', 'no'],
    ['aw', 'r202', 'not done', { fromX: 720 }], ['aw', 'r200', 'judged', { fromX: 828 }]
  ] }

  D.guard = { w: 860, h: 230, nodes: [
    { id: 'b', x: 16, y: 40, w: 120, h: 54, t: 'a build', s: 'builds/<id>/', c: 'builds', store: true },
    { id: 'm', x: 166, y: 40, w: 140, h: 54, t: 'meta.pipeline', s: '=== "shiru"', c: 'builds', gate: true },
    { id: 'c', x: 336, y: 40, w: 146, h: 54, t: '9 certified pins', s: 'ends 8d5d7a94', c: 'builds', gate: true },
    { id: 'r', x: 512, y: 40, w: 140, h: 54, t: 'every receipt', s: 'complete, its pin', c: 'builds', gate: true },
    { id: 'p', x: 682, y: 40, w: 164, h: 54, t: 'parity.json', s: 'R303 approvals', c: 'builds', gate: true },
    { id: 'pub', x: 682, y: 156, w: 164, h: 54, t: 'served', s: 'current.json, files', c: 'serve' },
    { id: 'no', x: 336, y: 156, w: 236, h: 54, t: 'refuse (mode enforce)', s: 'old files stay; no new answers', c: 'deploy' }
  ], edges: [
    ['b', 'm', ''], ['m', 'c', 'ok'], ['c', 'r', 'ok'], ['r', 'p', 'ok'], ['p', 'pub', 'ok'],
    ['m', 'no', 'any fails', { dashed: true }], ['p', 'no', '', { dashed: true }]
  ] }

  D.loop = { w: 860, h: 250, nodes: [
    { id: 't', x: 16, y: 90, w: 120, h: 56, t: 'every 60 s', s: 'runForever(loop)', c: 'jobs' },
    { id: 'g', x: 170, y: 90, w: 120, h: 56, t: 'guard()', s: 'frozen?', c: 'builds', gate: true },
    { id: 'a', x: 330, y: 20, w: 176, h: 56, t: 'airing targets due', s: 'server: airing lane', c: 'pipeline', stop: 'lanes' },
    { id: 's', x: 330, y: 100, w: 176, h: 56, t: 'shared counts', s: 'bumps scrape only', c: 'avail' },
    { id: 'w', x: 330, y: 180, w: 176, h: 56, t: 'swarm.dueAsync', s: 'age bands + zeroWatch', c: 'avail', stop: 'bands' },
    { id: 'f', x: 560, y: 90, w: 140, h: 56, t: 'write()', s: 'touched eps only', c: 'serve' },
    { id: 'st', x: 730, y: 90, w: 114, h: 56, t: 'poller-state', s: 'health reads it', c: 'builds', store: true }
  ], edges: [
    ['t', 'g', ''], ['g', 'a', 'answering', { dashed: true }], ['g', 's', ''], ['g', 'w', 'always'], ['a', 'f', 'touched', { dashed: true }], ['s', 'f', ''], ['w', 'f', 'changed'], ['f', 'st', '']
  ] }

  D.sweep = { w: 960, h: 300, nodes: [
    { id: 'tm', x: 16, y: 30, w: 148, h: 54, t: 'poll timer', s: '300 s, first 10 s', c: 'app' },
    { id: 'ev', x: 16, y: 144, w: 148, h: 54, t: 'latest.json event', s: 'reportShow / wake', c: 'jobs' },
    { id: 'gu', x: 16, y: 232, w: 148, h: 54, t: 'stuck / beside', s: '3m race · 12m give-up', c: 'avail', stop: 'rematch' },
    { id: 'rs', x: 210, y: 90, w: 132, h: 54, t: 'runSweep()', s: 'on, signed in', c: 'app', gate: true },
    { id: 'wq', x: 388, y: 90, w: 172, h: 54, t: 'buildGrabWorkQueue', s: 'today, one per show', c: 'app', stop: 'workqueue' },
    { id: 'pt', x: 616, y: 90, w: 144, h: 54, t: 'processTarget', s: '600 ms apart', c: 'app', stop: 'gates' },
    { id: 'cap', x: 616, y: 196, w: 144, h: 48, t: 'caps', s: '10 asks, 8 takes', c: 'builds', gate: true },
    { id: 'nx', x: 806, y: 90, w: 138, h: 54, t: 'scheduleNextPoll', s: 'nextPollDelaySec', c: 'app' }
  ], edges: [
    ['tm', 'rs', 'checkNow()'], ['ev', 'rs', 'one show'], ['gu', 'rs', 'next release', { from: 'right', to: 'left' }], ['rs', 'wq', ''], ['wq', 'pt', 'each'], ['pt', 'cap', '', { dashed: true }], ['pt', 'nx', 'done']
  ] }

  D.decide = { w: 940, h: 310, nodes: [
    { id: 'pf', x: 16, y: 30, w: 146, h: 54, t: 'prefetch(target)', s: '{ep}.json file', c: 'app', stop: 'indexclient' },
    { id: 'req', x: 16, y: 150, w: 146, h: 54, t: 'POST /requests', s: 'on 404, re-read', c: 'serve', stop: 'requests' },
    { id: 'sd', x: 222, y: 30, w: 166, h: 54, t: 'servedDeliveryFor', s: 'take / refuse / local', c: 'app', gate: true, stop: 'served' },
    { id: 'lf', x: 222, y: 142, w: 166, h: 54, t: '.list.json.gz', s: 'local order & pick', c: 'serve', stop: 'clientlist' },
    { id: 'rank', x: 222, y: 238, w: 166, h: 50, t: 'POST /rank', s: '404 / override fallback', c: 'jobs' },
    { id: 'pre', x: 444, y: 30, w: 158, h: 54, t: 'servedPreflight', s: 'still on Nyaa?', c: 'avail', gate: true, stop: 'preflight' },
    { id: 'enq', x: 648, y: 30, w: 126, h: 54, t: 'enqueue', s: 'hash check', c: 'app', stop: 'enqueue' },
    { id: 'br', x: 648, y: 150, w: 126, h: 54, t: 'status bridge', s: '5 s, idle 1 min', c: 'app', stop: 'bridge' },
    { id: 'led', x: 816, y: 90, w: 104, h: 54, t: 'ledger', s: 'ledger.json', c: 'builds', store: true }
  ], edges: [
    ['pf', 'req', '404', { dashed: true }], ['pf', 'sd', 'answer'], ['sd', 'pre', 'take'], ['sd', 'lf', 'prefs / retry'],
    ['lf', 'pre', 'local pick', { from: 'right', to: 'bottom' }], ['lf', 'rank', '404 / override', { dashed: true }],
    ['rank', 'pre', '', { via: [[523, 263]], dashed: true }], ['pre', 'enq', 'take'], ['enq', 'led', 'queued'], ['br', 'led', 'status']
  ] }

  D.ledger = { w: 900, h: 240, nodes: [
    { id: 'q', x: 16, y: 86, w: 132, h: 56, t: 'queued', s: 'enqueue wrote it', c: 'app' },
    { id: 'd', x: 236, y: 86, w: 132, h: 56, t: 'downloading', s: 'progress > 1 %', c: 'jobs' },
    { id: 'r', x: 456, y: 86, w: 136, h: 56, t: 'ready', s: 'exact file proven', c: 'serve' },
    { id: 'f', x: 456, y: 176, w: 166, h: 50, t: 'failed', s: 'done, diskProof no', c: 'deploy' },
    { id: 's', x: 644, y: 12, w: 240, h: 56, t: 'given up: dead_swarm', s: '0 keptBytes 12m (3m race)', c: 'avail' },
    { id: 'n', x: 644, y: 126, w: 240, h: 56, t: 'next release', s: '3 tries; reopens 24h / event', c: 'pipeline' }
  ], edges: [
    ['q', 'd', 'bytes'], ['d', 'r', 'file proven'], ['d', 'f', 'unproven', { dashed: true }],
    ['q', 's', 'deadSwarmVerdict', { via: [[82, 40]] }], ['d', 's', 'or stalls', { via: [[302, 40]] }], ['s', 'n', 'retry', { dashed: true }]
  ] }

  D.map = { w: 1020, h: 480, nodes: [
    { id: 'nyaa', x: 16, y: 18, w: 148, h: 50, t: 'Nyaa / Sukebei', s: 'HTML + 60s RSS', c: 'sources', ext: true, stop: 'crawl' },
    { id: 'at', x: 16, y: 84, w: 148, h: 50, t: 'AT NEW / dmhy / Mikan', s: '5-site Decodo pool', c: 'sources', ext: true, stop: 'egress' },
    { id: 'store', x: 194, y: 50, w: 144, h: 56, t: 'releases.sqlite', s: 'SQLite v4 WAL store', c: 'builds', store: true, stop: 'releasedb' },
    { id: 'meta', x: 194, y: 150, w: 144, h: 54, t: 'metadata', s: 'AniList, ani.zip, SeaDex', c: 'catalog', stop: 'target' },
    { id: 'pipe', x: 388, y: 86, w: 180, h: 72, t: "Shiru's matcher", s: 'pin 8d5d7a945adb', c: 'pipeline', stop: 'answer' },
    { id: 'use', x: 388, y: 198, w: 180, h: 50, t: 'Usenet fallback', s: 'AT NZB, ameNZB, sites', c: 'usenet', stop: 'usenet' },
    { id: 'guard', x: 604, y: 18, w: 150, h: 50, t: 'publish guard', s: '9 pins, R303 parity', c: 'builds', gate: true, stop: 'guard' },
    { id: 'files', x: 604, y: 98, w: 150, h: 56, t: 'published files', s: '{ep}.json + .list.gz', c: 'serve', store: true, stop: 'listfile' },
    { id: 'jobs', x: 388, y: 304, w: 180, h: 54, t: 'refresh + lanes', s: 'R341, bands, R330 needs', c: 'jobs', stop: 'loop' },
    { id: 'day', x: 194, y: 304, w: 144, h: 54, t: 'Daytona re-judge', s: 'nightly, equal R355', c: 'jobs', ext: true, stop: 'rolling' },
    { id: 'api', x: 604, y: 198, w: 150, h: 54, t: 'Caddy + index API', s: 'Origin guard, reports', c: 'serve', stop: 'requests' },
    { id: 'app', x: 846, y: 98, w: 158, h: 56, t: 'Shiru client list', s: 'local order + AutoGrab', c: 'app', ext: true, stop: 'clientlist' },
    { id: 'dl', x: 846, y: 304, w: 158, h: 54, t: 'download + ledger', s: '3m race · 12m watchdog', c: 'app', stop: 'bridge' }
  ], edges: [
    ['nyaa', 'store', ''], ['at', 'store', ''], ['store', 'pipe', 'rows'], ['meta', 'pipe', 'target'], ['pipe', 'use', '', { dashed: true }],
    ['pipe', 'files', ''], ['guard', 'files', 'gates writes', { dashed: true }], ['files', 'api', ''], ['api', 'app', 'fallback'], ['files', 'app', 'GET .list.gz'],
    ['jobs', 'files', 'counts, R341', { dashed: true }], ['day', 'jobs', '', { dashed: true }], ['app', 'dl', 'take']
  ] }

  const chapters = [
    { id: 'c0', title: 'The big picture', color: 'deploy', stops: [
      { id: 'welcome', title: 'How to use this tour', file: 'compose', focus: [1, 59], marks: [[2, 8]], diagram: 'map',
        body: `
<p>Follow one core question straight through two live repositories: <b>"For this AniList ID and episode, which release should Shiru download — and can we prove it is still alive?"</b></p>
<p>The server (<code>anime-release-index</code>) ingests five release sources into SQLite, judges every episode with Shiru's certified matcher inside <code>src/shiru/</code>, and publishes compact <code>.list.json.gz</code> files alongside each episode JSON. The app (<code>Shiru</code>) reads those static files directly, re-orders and picks locally for every viewer's settings with zero <code>POST /rank</code> calls, and verifies every file on disk.</p>
<h4>How each stop works</h4>
<ul>
<li><b>Real pinned source</b>: every line in the editor comes verbatim from <code>anime-release-index@ce39e780</code> (certified matcher pin <code>8d5d7a945adb</code>) and <code>Shiru@371bce057</code>. Yellow highlights mark the focus lines; the gutter dot shows where to start.</li>
<li><b>Jump links</b>: click references like [[2-8]] to scroll and flash exact lines in the editor, or click any box in a diagram to hop straight to its stop.</li>
<li><b>Interactive checks</b>: every stop has a click-the-line or multiple-choice check saved in your browser.</li>
<li><b>Live playgrounds</b>: eight stops embed the real functions from the codebase so you can tweak inputs — or edit the code — right inside your browser.</li>
</ul>
<p>Shortcuts: <kbd>→</kbd> / <kbd>←</kbd> step through the tour, <kbd>Ctrl</kbd>+<kbd>P</kbd> opens the quick switcher, <kbd>Alt</kbd>+<kbd>Z</kbd> toggles line wrap. Start at [[2-8]]: the three Docker services that run the entire backend.</p>`,
        quiz: { type: 'choice', prompt: 'Which container runs Shiru\'s certified matcher on the server?', options: ['web (Caddy)', 'index (node vps-server.mjs)', 'data (shiru-data-refresh)', 'The Shiru desktop app'], correct: 1,
          explain: 'The index container runs the HTTP API, five-site ingest, schedulers, and Shiru\'s matcher on dedicated worker threads (lines 2-4, 86-93). Caddy only serves static files and reverse-proxies API paths; data refreshes metadata inputs.' } },

      { id: 'topology', title: 'Three containers, one volume', file: 'compose', focus: [147, 210], marks: [[26, 28], [170, 196], [209, 210]], diagram: 'topology',
        body: `
<p>Everything on the VPS deploys as one Coolify Docker Compose stack sharing a single named volume, <code>ri-data</code> [[209-210]]:</p>
<ul>
<li><b>index</b> [[26-28]]: runs <code>vps-server.mjs</code>, the 5-site crawlers, the SQLite release store (<code>RI_RELEASE_DB</code> [[48]]), the judge worker [[86]], the site writer thread [[89]], and a dedicated viewer-only worker [[93]] for fallback <code>POST /rank</code> calls. Notice what is <em>gone</em>: the old 2-minute <code>RI_RANK_CACHE_SECONDS</code> in-memory list cache has been retired, replaced by published <code>.list.json.gz</code> files. New knobs guard cross-origin POSTs (<code>RI_POST_ORIGINS</code>, <code>RI_POST_ORIGIN_NULL</code> [[133-134]]) and nightly equal-treatment rolling runs [[57-58]].</li>
<li><b>data</b> [[157-168]]: refreshes SeaDex, fansub tiers, AniDB titles, manami, and catalog aliases behind acceptance gates.</li>
<li><b>web</b> [[170-202]]: Caddy, mounting <code>ri-data:/data:ro</code> read-only [[180]] so the public web tier can never mutate an answer. Labels at [[191-195]] raise Coolify's proxy keepalive pool to 4,096 idle connections per host so 13,000+ concurrent viewers never exhaust ephemeral ports.</li>
</ul>
<p>Two separate healthchecks keep reads resilient: <code>index</code> stays healthy while its poll loop is under 25 minutes old [[149-155]] (with 30 minutes of start grace), while <code>web</code> checks Caddy itself [[196-202]] so static episode and list files keep serving even while <code>index</code> restarts.</p>
<p class="why"><b>Why split web from index:</b> static JSON and gzip files need zero Node CPU. Even a cold restart or heavy SQLite load in <code>index</code> leaves the read path completely untouched.</p>`,
        quiz: { type: 'line', prompt: 'Click the line that makes it impossible for the web container to modify any answer file.', answer: [[180, 180]],
          explain: 'ri-data:/data:ro mounts the shared data volume read-only inside Caddy\'s container.' } },

      { id: 'caddy', title: 'The front door: Caddy', file: 'caddy', focus: [30, 110], marks: [[49, 70], [72, 95], [97, 107]],
        body: `
<p>Every request from Shiru or a browser lands in this Caddyfile first, evaluated top to bottom:</p>
<ol>
<li><b>HSTS &amp; privacy</b> [[36-42]]: the production host locks browsers onto HTTPS for a year [[36-37]]. Under <b>R459</b> [[39-42]], Caddy reads only Coolify's <code>{client_ip}</code> into <code>ri_client</code> — Cloudflare's <code>Cf-Connecting-Ip</code> header and IP-range list were deleted outright as unnecessary complexity. There is no access log at all [[12]], only internal handler counters on <code>:2020/metrics</code> [[26-28]].</li>
<li><code>@list-file</code> [[53-70]]: serves each episode's ONE complete published list (<code>/anime/anilist/{id}/{ep}.list.json</code>) by rewriting straight to its single gzip copy on disk (<code>{path}.gz</code>) with <code>Content-Encoding: gzip</code> [[63-66]]. Keeping one ~22 KB gzip file instead of three copies lets 268k+ lists fit comfortably on disk.</li>
<li><code>@api-file</code> [[72-95]]: serves episode files (<code>/anime/anilist/*/*.json</code>), <code>/latest.json</code>, <code>/health.json</code>, and <code>/airing-arrivals.json</code> directly from disk with precompressed zstd/gzip. The legacy <code>/anime/pool/*</code> buckets are retired and gone from this matcher.</li>
<li><code>@api</code> [[97-107]]: anything missing on disk (like an unjudged episode) or dynamic (<code>POST /requests</code>, <code>POST /rank</code>, existence, reports) proxies to <code>index:8787</code> while stripping <code>X-Forwarded-For</code>, <code>X-Real-IP</code>, and <code>Cf-Connecting-Ip</code> [[102-104]] and passing only <code>X-RI-Client</code> [[105]] for hourly-salted rate-limit hashing.</li>
</ol>`,
        quiz: { type: 'line', prompt: 'Click a line that strips a forwarded or Cloudflare IP header before proxying to the index.', answer: [[102, 104], [139, 141]],
          explain: 'header_up -X-Forwarded-For, -X-Real-IP, and -Cf-Connecting-Ip strip every raw forwarding header; only X-RI-Client passes through for salted rate-limit hashing.' } }
    ] },

    { id: 'c1', title: 'Server · releases in', color: 'sources', stops: [
      { id: 'crawl', title: 'Crawling Nyaa politely', file: 'crawl', focus: [38, 120], marks: [[39, 61], [81, 90]], diagram: 'ingest',
        body: `
<p>Shiru's matcher never hits live trackers during a search; it queries a local store fed continuously by five ingest crawlers (Nyaa, Sukebei, Anime Tosho NEW, dmhy, and Mikan). Nyaa's RSS ignores pagination, so this crawler parses HTML listing pages (75 rows each) [[1-5]], paired with a 60-second RSS head poll for near-instant arrivals.</p>
<h4>Inside <code>parseListing</code> [[39-61]]</h4>
<ul>
<li>Each <code>&lt;tr&gt;</code> row carries a CSS class [[41]]: <code>default</code>, <code>success</code>, or <code>danger</code>.</li>
<li>That class <em>is</em> Nyaa's uploader trust flag [[53-54]]: green means trusted uploader, red means remake — a signal AutoGrab later uses for unattended trust rules.</li>
<li><code>decodeEntities</code> [[28-34]] decodes both named and numeric HTML references in a single pass so search-page <code>&amp;#34;</code> quotes never cause duplicate rows against listing-page <code>&amp;quot;</code>.</li>
</ul>
<h4>The politeness gate [[81-90]]</h4>
<p><code>startSlot()</code> chains every request start onto a single promise so concurrent workers always respect <code>gapMs</code>. Failed pages retry up to three times with linear backoff [[98-107]], and the crawl halts as soon as a page's oldest row predates <code>--since</code> [[114]].</p>`,
        quiz: { type: 'line', prompt: 'Click the line that reads Nyaa\'s green/red row class into trusted and remake booleans.', answer: [[54, 54]],
          explain: 'trusted: cls === \'success\', remake: cls === \'danger\' turns Nyaa\'s row CSS class directly into structured flags.' },
        run: { where: 'anime-release-index', cmd: 'node scripts/nyaa-crawl.mjs --out /tmp/listing.jsonl --max-pages 2', note: 'Fetches two live listing pages from nyaa.si into JSONL.' } },

      { id: 'atnew', title: 'Anime Tosho NEW & gap recovery', file: 'atnew', focus: [16, 110], marks: [[21, 31], [66, 85]],
        body: `
<p>Anime Tosho's JSON feed runs every 10 minutes through the Decodo pool [[1-6]]. Unlike Nyaa's HTML crawl, it catches uploads across trackers and surfaces their Nyaa IDs early:</p>
<ul>
<li><code>atnewItems</code> [[21-31]] keeps only rows with a valid 40-hex info hash and a title, setting <code>files: null</code> [[28]] because the feed omits file manifests (fetched on demand later if the matcher actually walks that release).</li>
<li>A fresh install reads only one page [[66]] (<code>head ? maxPages : 1</code>) so it never backfills the entire historical feed.</li>
<li><b>Gap recovery</b> [[82-108]]: if downtime pushed more than <code>MAX_PAGES</code> (5) pages past <code>state.lastId</code>, the poller records a <code>state.gap</code> range [[84]] and drains it across subsequent polls, 5 pages per tick, until the floor ID is reached [[94-107]].</li>
<li>Errors never crash the loop [[109-112]]: the message is saved in state and the next tick retries cleanly.</li>
</ul>
<p class="why">Line [[5]] states a core invariant: AniDB tags in the feed are <i>discovery, never proof</i>. Every candidate still has to pass Shiru's own matcher.</p>`,
        quiz: { type: 'line', prompt: 'Click the line that limits a brand-new install\'s very first poll to a single page.', answer: [[66, 66]],
          explain: 'page <= (head ? maxPages : 1): when lastId (head) is 0, the loop runs exactly once.' } },

      { id: 'egress', title: 'Decodo 10-IP pool & 15-min renewal', file: 'egress', focus: [39, 148], marks: [[42, 47], [56, 71], [129, 147]], diagram: 'ingest',
        body: `
<p>All five release sources — plus Syoboi TV schedules and Usenet search sites — share one Decodo fixed-IP datacenter proxy pool inside the <code>index</code> process:</p>
<ul>
<li><b>Five-site routing</b> [[56-71]]: Nyaa, Sukebei, Anime Tosho, and binsearch travel through Shiru's egress pool (<code>POOL_HOSTS</code> [[56]]), while dmhy, Mikan (<code>CN_HOSTS</code> [[64]]), Syoboi [[67]], NZBKing, and nzbindex share dedicated per-port <code>ProxyAgent</code> instances (<code>AGENT_HOSTS</code> [[70]]). Direct VPS IP egress is never used for scraped sites.</li>
<li><b>Dynamic IP cooldown</b> [[42-44]]: a 429, 403, timeout, or proxy error cools that port off exponentially from 30 s (<code>COOL_BASE_MS</code>) up to 15 min (<code>COOL_MAX_MS</code>), hopping to another healthy IP for up to 3 attempts.</li>
<li><b>Automatic 15-minute pool renewal</b> [[46-47]], [[129-147]]: after consecutive proxy failures, Shiru's underlying pool permanently retires an IP for the lifetime of the pool (<code>EGRESS_RETIRED</code>). During a multi-hour outage, every port got retired and ingest stalled until manual restart. Now <code>RENEW_AFTER_MS = COOL_MAX_MS</code> (15 minutes) triggers <code>renew()</code> [[135-147]], spinning up a fresh pool on the same ports, carrying over the byte meter, and closing the old agents 60 seconds later once in-flight requests drain.</li>
</ul>`,
        quiz: { type: 'line', prompt: 'Click the line that sets how long after the first retired-IP error the Decodo pool automatically rebuilds itself.', answer: [[46, 46]],
          explain: 'RENEW_AFTER_MS = COOL_MAX_MS (15 minutes) guarantees a temporary network outage never leaves all proxy ports permanently retired.' } },

      { id: 'releasedb', title: 'SQLite releases.sqlite: the shared store', file: 'releasedb', focus: [16, 78], marks: [[25, 40], [63, 78]], diagram: 'ingest',
        body: `
<p>Tailing multi-hundred-megabyte JSONL dumps into raw JavaScript objects hits V8's string limit and creates multi-second GC pauses. <code>releases.sqlite</code> (schema v4 [[16]], using Node's built-in <code>node:sqlite</code>) replaces those monolithic in-memory tables:</p>
<ul>
<li><b>One writer, concurrent readers</b> [[25-40]]: the main judge worker opens the database read-write in WAL mode (<code>PRAGMA journal_mode = WAL</code> [[29]]), incrementally ingesting Nyaa, Sukebei, dmhy, Mikan, and Anime Tosho from byte offsets every 15 seconds. The viewer worker opens the exact same file with <code>readOnly: true</code> and a 2-second <code>busy_timeout</code> [[37]], so two workers never duplicate gigabytes of heap.</li>
<li><b>Packed Int32 postings</b> [[63-78]]: each site gets <code>_rows</code>, a separate <code>_files</code> table (keeping the main row scan tiny), <code>_words</code>, and <code>_postings</code> storing sorted little-endian <code>Int32</code> row-ID BLOBs [[73]] alongside an uncompacted <code>_post_new</code> delta table [[74]] and a <code>_flags_log</code> [[77]] so read-only workers catch trust/seeder flag updates instantly.</li>
</ul>`,
        quiz: { type: 'line', prompt: 'Click the line that enables Write-Ahead Logging so read-only viewer workers can query alongside the writer.', answer: [[29, 29]],
          explain: 'PRAGMA journal_mode = WAL lets the viewer worker read releases.sqlite concurrently without blocking the writer\'s 15-second ingest.' } }
    ] },

    { id: 'c2', title: 'Server · one answer', color: 'pipeline', stops: [
      { id: 'answer', title: 'answer(): the whole pipeline in one call', file: 'pipeline', focus: [1005, 1133], marks: [[1032, 1041], [1160, 1165], [1227, 1240]], diagram: 'pipeline', hl: 'ans',
        body: `
<p>This is the core orchestrator on the {{judgeworker|judge worker}}. One call judges one <code>(anilistId, episode)</code> end to end using Shiru's certified matcher (pin <code>8d5d7a945adb</code>):</p>
<ol>
<li><b>Fresh target</b> [[1032-1041]]: clones a per-call copy of <code>ident.targetFor</code> (preventing alias mutations from leaking across calls), attaches cross-catalog aliases via <code>addCatalogAliases</code>, and returns early if no target exists [[1041]].</li>
<li><b>Fail-open existence</b> [[1060-1066]]: builds a fresh per-call checker with <code>failOpen = true</code> (N3) — unknown Nyaa responses pass, while confirmed deletions still fail closed.</li>
<li><b>Walk rules &amp; memos</b> [[1088-1133]]: wires the certified walk ledger (health floor, curated-yields-to-size, <code>unlistedFree</code>, <code>exactSinglesPastLimit</code>, <code>pendingNeverEmpty</code>) plus <code>judgeFacts</code> and <code>proofMemo</code> so every row's identity and manifest proof are computed once and saved into the episode's snapshot and <code>.list.json.gz</code>.</li>
<li><b>Cascade</b> [[1160-1165]]: runs <code>cascadeSearch</code> against the local <code>releases.sqlite</code> store on a virtual replay clock (<code>createReplayPacingClock()</code>) — or <code>storedCascade</code> when re-ranking a stored list offline.</li>
<li><b>Walk &amp; Usenet fallback</b> [[1227-1266]]: runs <code>selectVerifiedRelease</code> over the ranked pool, then falls back to Usenet if torrents failed or stayed uncounted.</li>
<li><b>Receipt &amp; needs</b> [[1284-1343]]: stamps every served row with a cryptographic pipeline receipt and returns <code>needs</code> (missing view pages, .torrent manifests, Anime Tosho records, scrapes) for polite fetching.</li>
</ol>`,
        quiz: { type: 'line', prompt: 'Click the line that hands the cascade\'s ranked candidate pool into the delivery walk.', answer: [[1228, 1229]],
          explain: 'selectVerifiedRelease({ items: cascade.items, target, settings: SETTINGS, initialResult: cascade, ... }) takes over from the cascade.' } },

      { id: 'target', title: 'The grab target: defining "this episode"', file: 'target', focus: [140, 260], marks: [[190, 201], [225, 226], [229, 244]], diagram: 'pipeline', hl: 'tgt',
        body: `
<p>Before a single query fires, <code>buildGrabTarget</code> compiles every fact a release will be judged against into one immutable contract (kept in <code>src/shiru/</code> so the server and offline tests never drift [[38-46]]):</p>
<ul>
<li><b>Titles &amp; search stems</b> [[147-171]]: merges AniList romaji/English/synonyms, ani.zip mapping titles, and locale keys into match titles and search queries, keeping separate search readings when a trailing Roman numeral like <code>X</code> is ambiguous.</li>
<li><b>Multi-system numbering</b> [[190-201]]: resolves seasonal episode, absolute episode, sequel-chain offset, TVDB slot, air dates (blocking pre-air fakes), and sub-series offsets via <code>targetEpisodeFacts</code>.</li>
<li><b>AniDB anchors</b> [[225-226]]: extracts <code>anidbAid</code> and <code>anidbEid</code> (falling back to a first-season record for multi-part continuations), plus <code>anidbEpisodes</code> [[288]] when AniDB counts a longer continuous run than AniList.</li>
<li><b>Sibling guards</b> [[320]], [[330]]: attaches direct relations, sequel chains, and catalog <code>aliasOwners</code> so a prequel, sequel, or unrelated show sharing a short alias is refused outright.</li>
</ul>`,
        quiz: { type: 'line', prompt: 'Click the line that derives the episode\'s AniDB episode ID (anidbEid) from ani.zip mappings.', answer: [[226, 226]],
          explain: 'anidbEidFromMappings(idMappings, nextEpisode) extracts the exact AniDB episode ID used for episode-addressed lookups.' } },

      { id: 'cascade', title: 'cascadeSearch: five hosts, one ranked pool', file: 'cascade', focus: [614, 720], marks: [[661, 673], [1021, 1027]], diagram: 'pipeline', hl: 'cas',
        body: `
<p><code>cascadeSearch</code> fans out across every eligible source, deduplicates by info hash, and ranks the unified pool once at the end:</p>
<ul>
<li><b>No alias pollution in queries</b> [[616]]: <code>searchTargetOf(target)</code> strips cross-catalog aliases before searching — aliases may verify a hit, never invent a search string.</li>
<li><b>Adult gate</b> [[643-659]]: if the viewer's adult policy blocks this work, the search returns <code>adult_blocked</code> immediately without touching any host.</li>
<li><b>Host selection</b> [[661-673]]: <code>hostsFor</code> schedules SeaDex (by AniList ID), Anime Tosho (by <code>anidbEid</code>), Nyaa/Sukebei, configured Usenet indexers, and — for Chinese works — <code>dmhy</code> and <code>mikan</code> [[671-672]].</li>
<li><b>Full ladder merge</b> [[693-720]]: <code>mergeAllQueries: true</code> and <code>pickBest: !modal</code> guarantee AutoGrab finishes its whole query ladder instead of settling for whichever host replied first.</li>
<li><b>Single final pick</b> [[1021-1027]]: merges release-index rows, tags foreign-language candidates, and calls <code>pickAcceptableRelease</code> — which runs {{identity|judgeRelease}} on every row.</li>
</ul>`,
        quiz: { type: 'line', prompt: 'Click the line that ranks the fully merged pool and picks AutoGrab\'s top candidate.', answer: [[1027, 1027]],
          explain: 'const pick = await pickAcceptableRelease(items, target, seasonalSettings, ledgerOpts) performs the single final pick.' } },

      { id: 'identity', title: 'judgeRelease: dual-gate identity & memo', file: 'identity', focus: [80, 137], marks: [[95, 110], [121, 136]], diagram: 'pipeline', hl: 'jud',
        body: `
<p>Every candidate row in the pool passes through <code>judgeRelease</code> [[95-110]]:</p>
<ul>
<li><b>Event-loop courtesy &amp; memoization</b> [[97-109]]: between rows, <code>__shiruLoopTurn</code> yields to incoming server work, while <code>__shiruJudgeMemo</code> caches each row's judgement by <code>hash + gate</code> so subsequent resolution passes and snapshot builds never re-parse the same title twice.</li>
<li><b>Two independent readers</b> [[121-127]]: <code>resolveReleaseToTarget</code> parses the title (anitomy + indexer metadata) and maps it to target numbering; if it passes, <code>listingRefusal</code> (or <code>listingContradiction</code> for the modal) cross-checks for season mismatches, unread delivery requirements, or unproven adult-tracker rows. Whichever gate is stricter wins.</li>
<li><b>External proof override</b> [[130-136]]: a verified proof outside the title (index hash, SeaDex entry, or matching episode title) can admit a row whose name failed — except an unproven adult-tracker row, which only an exact hash proof may lift [[134]].</li>
</ul>
<p class="why">Every refusal string returned at [[136]] feeds directly into the answer's <code>skipReasons</code> breakdown.</p>`,
        quiz: { type: 'line', prompt: 'Click the line where an external proof admits a candidate whose release title was refused.', answer: [[135, 135]],
          explain: 'if (proof) return { ok: true, ... } runs only after the adult-tracker hash-only guard on line 134 has passed.' } },

      { id: 'filters', title: 'acceptCandidate: the hard eligibility gates', file: 'filters', focus: [211, 318], marks: [[211, 219], [293, 317]], diagram: 'pipeline', hl: 'jud',
        body: `
<p>Once identity passes, <code>acceptCandidate</code> [[232-318]] enforces the hard rules that decide whether AutoGrab may touch a release at all:</p>
<ul>
<li><b>Work-kind guards</b> [[236-266]]: refuses episodic TV uploads for movie targets, rejects bare OVA/OAD labels on films [[247-255]], and blocks "OVA1" / "Bonus Stage" from masquerading as episode 1 on non-OVA targets (<code>MARKER_IS_TARGET_IDENTITY_RE</code> [[100]]).</li>
<li><b>Episode check</b> [[270-285]]: demands a positive episode number and checks <code>allowedSearchEpisodes</code> unless the resolver already converted per-show absolute/offset numbering (<code>!ledgerFlags.episodeResolved</code> [[283]]).</li>
<li><b>Group, remake, trust, resolution, duplicates</b> [[293-315]]: rejects blacklisted groups (unless pinned for this show), disallowed remakes [[297]], disallowed untrusted uploads [[302-306]], wrong resolutions [[308-311]], and already-seen hashes [[313-315]].</li>
<li><b>Three-valued trust</b> [[211-219]]: <code>untrustedPolicy</code> returns <code>allow</code>, <code>never</code>, or <code>last</code> (marking the row <code>untrustedLast</code> [[317]] so it ranks behind every trusted copy). Every automatic download — airing or finished — honors this setting.</li>
</ul>`,
        quiz: { type: 'line', prompt: 'Click the line that rejects a remake release when remakes are disabled.', answer: [[297, 297]],
          explain: 'if (!settings.allowRemake && item.remake) return { ok: false, reason: \'remake\' }' } },

      { id: 'walk', title: 'The walk: proving copies until one delivers', file: 'walk', focus: [1457, 1674], marks: [[1457, 1485], [1581, 1655]], diagram: 'walk',
        body: `
<p>Ranking picks the best-looking candidate; <code>selectVerifiedRelease</code> proves it can actually deliver the right file and walks down the pool when it cannot:</p>
<ul>
<li><b>Smart budget</b> [[1457-1485]]: up to <code>MAX_DELIVERY_ATTEMPTS</code> (15 [[197]]) inspections, with two crucial modern escapes — under <code>unlistedFree</code> [[1670-1673]], a copy with no file list yet refunds its attempt slot, and <code>exactOpen</code> [[1470-1471]] reserves extra tries past the limit for exact single-episode uploads.</li>
<li><b>Adaptive re-picking</b> [[1515-1520]]: each failure teaches the next picker pass — pushing contradicted sibling families, loosely named matches, and past-count packs to the back, while opening late trusted leads in the final two attempts [[1191-1196]].</li>
<li><b>Existence gate</b> [[1581-1655]]: wrapped with <code>existenceFailOpen</code> [[1016]] (see <code>existenceFailOpen.js</code> in the Explorer). Unconfirmed checks proceed; confirmed 404 deletions prune the candidate, its hash twins, and every NZB referencing that deleted view page [[1640-1641]].</li>
<li><b>File proof, swarm &amp; holds</b> [[1663-1879]]: inspects the manifest, checks live seeders [[1689-1690]], screens dangerous files and private trackers, and holds back joined multi-episode files [[1808]], weak 1–2 seeder copies when a 10+ seeder copy remains (<code>healthFloor</code> [[1827-1863]]), or uncounted batches while a seeded single remains [[1864-1879]].</li>
</ul>`,
        quiz: { type: 'line', prompt: 'Click the line where a confirmed Nyaa deletion strips the candidate and all its matching pool rows.', answer: [[1640, 1641]],
          explain: 'pool = pool.filter(...) removes the refused item, every row with the same info hash, and every row pointing to that deleted view URL.' } },

      { id: 'inspect', title: 'inspect(): proving the exact file inside', file: 'pipeline', focus: [817, 945], marks: [[825, 840], [868, 880], [923, 943]], diagram: 'pipeline', hl: 'insp',
        body: `
<p>A 28-episode season batch holds dozens of videos. <code>inspect()</code> proves which exact file index belongs to the target episode without blocking on live torrent downloads:</p>
<ul>
<li><b>Store-first manifests</b> [[825-833]]: reads the file list from held <code>.torrent</code> manifests, <code>releases.sqlite</code>, Nyaa view pages, or Anime Tosho records. If none is available (or a second-hand list has no positive seeder count [[832]]), it adds the hash to <code>sf.needs.files</code> [[833]] and returns <code>no_file_list</code> so the needs loop fetches it politely.</li>
<li><b>Seeder hydration &amp; R-ONCE proof memo</b> [[834-854]]: hydrates swarm counts (refusing measured <code>0</code> with <code>no_seeders</code> [[839]]), then checks <code>proofMemo</code> [[846-854]] before calling <code>inspectCandidateManifest</code> so proofs are computed once per copy and reused across every viewer list.</li>
<li><b>Partial &amp; second-hand honesty</b> [[868-880]]: a partial Anime Tosho list or second-hand page list can <em>prove</em> an episode it contains, but never <em>refuse</em> a copy — short of a verified file, the real <code>.torrent</code> is requested via <code>sf.needs.files</code>.</li>
<li><b>Bounded live announce scrape</b> [[923-943]]: a verified torrent with no counted swarm gets a live announce scrape bound to its raw <code>.torrent</code> (excluding <code>tracker.anirena.com</code> via <code>announce-live.mjs</code>). Offline re-ranks skip live trackers completely [[923]].</li>
</ul>`,
        quiz: { type: 'line', prompt: 'Click the line that records a missing file list into sf.needs.files for polite background fetching.', answer: [[833, 833]],
          explain: 'if (!files?.length) { sf.needs.files.add(hash); ... } lets the pipeline finish fast while queuing the .torrent fetch.' } },

      { id: 'usenet', title: 'The Usenet fallback chain', file: 'pipeline', focus: [1243, 1344], marks: [[1243, 1266], [1312, 1319]], diagram: 'pipeline', hl: 'use',
        body: `
<p>Usenet only activates when torrents fail to deliver a counted release — and never during offline re-ranks [[1243-1244]]:</p>
<ol>
<li><b>Trigger</b> [[1244]]: fires if the cascade picked nothing, the walk delivered nothing, or the walk delivered only a torrent whose swarm no tracker could count (<code>unknownSwarmDelivery</code>).</li>
<li><b>Pool NZBs &amp; ameNZB</b> [[1252-1256]]: <code>fallbackRun</code> screens Anime Tosho NZB posts by their actual file lists first, then queries ameNZB if an indexer client is attached (otherwise the poller queues the episode for the rate-budgeted ameNZB worker).</li>
<li><b>Open Usenet sites</b> [[1259-1265]]: when ameNZB certifies nothing and no Anime Tosho NZB is pending — or when ameNZB will not ask this episode (<code>sitesWithoutAmenzb</code>) — the chain queries NZBKing, nzbindex, and binsearch through the Decodo pool.</li>
<li><b>Delivery &amp; secret guard</b> [[1312-1318]]: a certified post replaces the torrent rows [[1316]] unless <code>usenetOff</code> is set (in which case it is still listed for viewers, never forced onto a client without Usenet). Line [[1318]] is an absolute kill-switch: if any ameNZB key ever leaks into a row, the answer throws and nothing is served.</li>
</ol>`,
        quiz: { type: 'line', prompt: 'Click the line where a certified Usenet post replaces the torrent rows for Usenet-capable viewers.', answer: [[1316, 1316]],
          explain: 'if (nzbRow && !usenetOff) rows.splice(0, rows.length, nzbRow) swaps the certified NZB post in as the served delivery.' } },

      { id: 'receipt', title: 'Receipts: proving the matcher signed every row', file: 'receipt', focus: [1, 63], marks: [[22, 27], [30, 39], [52, 57]], diagram: 'pipeline', hl: 'row', play: 'receipt',
        body: `
<p>Every served row must carry a four-field receipt: <code>{ pipeline: 'shiru', commit, target, verdict }</code> [[5]], [[12-14]]. This makes it structurally impossible for any side-channel script or legacy heuristic to slip an uncertified row onto the server:</p>
<ul>
<li><code>targetHash</code> [[17-19]]: 16 hex chars of SHA-256 over the grab target JSON.</li>
<li><code>makeReceipt</code> [[22-27]]: validates itself before returning and throws on any missing or malformed field.</li>
<li><code>receiptProblem</code> [[30-39]]: verifies the pipeline tag, a full 40-hex commit SHA, and — when checked against the publish guard — either the current pinned SHA (<code>8d5d7a945adb…</code>) [[36]] or the <code>Set</code> of 9 certified pins [[37]].</li>
<li><code>writeServedRecord</code> [[52-57]]: refuses to write any build record unless every single episode row passes <code>assertRecordReceipts</code> [[53]].</li>
</ul>
<p>Try the live playground below: change the short commit hash to a full 40-hex SHA and see <code>receiptProblem</code> flip to <code>null</code>.</p>`,
        quiz: { type: 'line', prompt: 'Click the line that blocks writing a show record if any row is missing a valid receipt.', answer: [[53, 53]],
          explain: 'assertRecordReceipts(record, commit) throws before JSON serialization or disk write can execute.' } }
    ] },

    { id: 'c3', title: 'Server · publish & serve', color: 'serve', stops: [
      { id: 'guard', title: 'Publish guard, R303 approvals & 9 certified pins', file: 'guard', focus: [171, 199], marks: [[33, 44], [172, 191]], diagram: 'guard', play: 'guard',
        body: `
<p><code>checkPublish</code> [[172-191]] is the hard gate protecting both full builds and live on-demand answering. Today <code>config/shiru-commit.json</code> carries <b>9 certified pins</b> ending at <code>8d5d7a945adb</code> (certified with 9,291 parity rows, +52 verified gains, 0 lost):</p>
<ol>
<li><b>Pipeline check</b> [[181]]: <code>meta.pipeline</code> must be <code>"shiru"</code>.</li>
<li><b>Certified pin check</b> [[182]]: the build's commit must appear in <code>certifiedPins()</code> [[129-140]]. Earlier certified pins stay live while the nightly rolling job migrates rows forward — removing a bad pin with <code>--uncertify</code> refuses its rows immediately.</li>
<li><b>Row receipts</b> [[184]]: every served row's receipt must match the build's commit.</li>
<li><b>Parity &amp; R303 approvals</b> [[33-44]], [[187-189]]: every differing row in <code>parity.json</code> (and in <code>config/pin-parity/&lt;pin&gt;.json</code> [[117-122]] for earlier-pin builds) must be explained by an owner-approved class (never <code>DEFECT</code>, <code>WORSE</code>, or <code>UNSURE</code> [[33]]) or a row approval. Under <b>R303</b> [[35-39]], a coordinator approval on the owner's behalf counts <em>only</em> when it explicitly carries <code>by: 'coordinator'</code>, <code>onBehalfOf: 'owner'</code>, the delegation <code>quote</code>, and <code>delegatedTo</code> — classes stay owner-only.</li>
</ol>
<p>In <code>enforce</code> mode [[190]], any failure freezes new answers while keeping existing published files readable. Test R303 approvals in the playground below.</p>`,
        quiz: { type: 'line', prompt: 'Click the line that rejects a build whose recorded commit is not in the certified pin list.', answer: [[182, 182]],
          explain: 'if (!recorded || !certified.includes(recorded)) reasons.push(...) enforces the certified pin list.' } },

      { id: 'origin', title: 'POST Origin guard: blocking drive-by POSTs', file: 'origin', focus: [1, 42], marks: [[30, 42]], diagram: 'requests', play: 'origin',
        body: `
<p>Read routes (<code>GET</code>) stay open to every origin with <code>Access-Control-Allow-Origin: *</code>. Write routes (<code>POST /requests</code>, <code>POST /rank</code>, seeder posts, and reports) are different: an arbitrary website a viewer visits could otherwise trigger expensive POSTs from that viewer's IP.</p>
<p><code>postOriginAllowed</code> [[30-42]] enforces a clean browser-origin boundary before any POST body is even read:</p>
<ul>
<li><b>Native clients allowed</b> [[31]]: requests with no <code>Origin</code> header (Electron desktop app, Android native HTTP, CLI tools) pass straight through to per-client rate limits.</li>
<li><b>Sandboxed frames blocked by default</b> [[33]]: <code>Origin: null</code> is refused unless <code>RI_POST_ORIGIN_NULL=1</code> is explicitly enabled.</li>
<li><b>Local &amp; own origins allowed</b> [[34-41]]: permits <code>file://</code>, explicitly configured <code>RI_POST_ORIGINS</code>, <code>localhost</code> / <code>127.0.0.1</code> / <code>[::1]</code> (dev builds and Android WebView), and the server's own host. Any third-party website gets HTTP <code>403</code> (and preflight <code>OPTIONS</code> receives no CORS grant).</li>
</ul>
<p>Experiment with real <code>Origin</code> + <code>Host</code> combinations in the playground below.</p>`,
        quiz: { type: 'line', prompt: 'Click the line that blocks sandboxed iframe Origin: null POSTs unless allowNull is opted in.', answer: [[33, 33]],
          explain: 'if (o === \'null\') return allowNull blocks Origin: null by default because any third-party site can spoof it via a sandboxed iframe.' } },

      { id: 'requests', title: 'POST /requests & viewer report routes', file: 'server', focus: [652, 697], marks: [[658, 662], [678, 696]], diagram: 'requests',
        body: `
<p>When an app hits 404 on an episode file, it posts to <code>/requests</code>. Every branch returns a distinct HTTP status with clear semantics:</p>
<ul>
<li><b>403</b> [[658-662]]: blocked by the {{origin|POST Origin guard}} before touching rate limiters or reading JSON.</li>
<li><b>429</b> [[666]]: per-client or global rate bucket exhausted before reading the request body.</li>
<li><b>400 / crosswalk</b> [[669-676]]: validates positive integer IDs and translates <code>malId</code> / <code>anidbId</code> to AniList IDs via <code>id-crosswalk.mjs</code>.</li>
<li><b>503 (Retry-After: 3600)</b> [[678-679]]: publish guard refuses the build — clients back off for an hour instead of hammering.</li>
<li><b>429 (queue full)</b> [[683]]: persisted queue hit its cap — tells clients "busy, retry in 300 s".</li>
<li><b>202 Queued</b> [[688-693]]: flushes the question to disk (<code>await questionsWritten()</code> [[692]]) <em>before</em> replying with <code>retryAfterSeconds</code> (5–300 s), queue position, and the <code>poll</code> episode URL.</li>
<li><b>200 OK</b> [[696]]: already judged and on disk — returns the episode JSON immediately.</li>
</ul>
<h4>Viewer report routes (R346 &amp; R471)</h4>
<p>Below <code>/rank</code>, the same server accepts three zero-PII viewer feedback POSTs: <code>/releases/{btih}/link-mismatch</code> [[772-787]] (triggers an automatic listing re-check), <b>R346</b> <code>/releases/{btih}/wrong-episode</code> [[815-824]], and <b>R471</b> <code>/usenet/{indexer}/{id}/not-this-post</code> [[829-839]] — both bounded to 20,000 lines/day and 10 MB for a future admin console.</p>`,
        quiz: { type: 'line', prompt: 'Click the line that returns 202 Queued with poll path and retryAfterSeconds.', answer: [[693, 693]],
          explain: 'return send(req, res, 202, { queued: true, ..., retryAfterSeconds: after, file, poll: file, queue, ...cw }, ...)' } },

      { id: 'judges', title: 'Judges, global limiters & retired rankCache', file: 'server', focus: [336, 548], marks: [[340, 341], [462, 495], [526, 547]], diagram: 'requests',
        body: `
<p>Because judging is CPU-intensive, <code>vps-server.mjs</code> schedules work cleanly on the main thread while delegating heavy execution to worker threads:</p>
<ul>
<li><b>Bounded concurrency</b> [[340-341]]: <code>acquire()</code> admits up to <code>JUDGES</code> (2) concurrent jobs and queues excess callers in <code>waiters</code>.</li>
<li><b>Per-caller + global buckets</b> [[358-394]]: every route enforces a per-caller bucket first and a shared <code>*All</code> bucket second (sized for 13,000+ concurrent viewers), stopping distributed floods without penalizing normal traffic.</li>
<li><b>Deduplicated jobs</b> [[462-495]]: <code>jobs</code> keys by <code>id:n</code> so simultaneous asks share one run. On completion, it writes only that episode's file [[480]], refreshes tracker counts in the background [[483]], updates the 80/20 judge-time EMA [[438]], and queues list-file generation [[492]].</li>
<li><b>Jobs outlive callers</b> [[526-547]]: <code>answerWithin</code> races <code>job</code> against <code>JUDGE_TIMEOUT_MS</code> (default <code>0</code> s). The caller gets 202 instantly while the job finishes in the background.</li>
<li><b>Retired 2-minute <code>rankCache</code></b> [[726-727]]: the old in-memory <code>POST /rank</code> cache was removed after live data showed near-zero hit rate — static {{listfile|.list.json.gz}} files now absorb standard viewers at Caddy before Node is ever touched.</li>
</ul>`,
        quiz: { type: 'line', prompt: 'Click the line that caps how many episode judgements may execute concurrently.', answer: [[340, 340]],
          explain: 'acquire = () => active < JUDGES ? (active++, Promise.resolve()) : new Promise((resolve) => waiters.push(resolve))' } },

      { id: 'judgeworker', title: 'The judge & viewer worker threads', file: 'judgeworker', focus: [1, 170], marks: [[1, 11], [78, 97], [136, 152]], diagram: 'pipeline', hl: 'ans',
        body: `
<p>Worker-thread judging is now the server's <b>only</b> mode — the legacy main-thread judging path was removed so HTTP request handling never freezes behind matcher CPU spikes:</p>
<ul>
<li><b>Single-owner RPC</b> [[5-9]]: the worker runs <code>pipeline.mjs</code> and reads <code>releases.sqlite</code> locally, calling back to the main thread via <code>judge-rpc.mjs</code> only for single-owner state: the Decodo egress pool, Nyaa existence checks, swarm scrapes, Usenet indexer clients, and tracker HTTP GETs.</li>
<li><b>Up to two needs rounds</b> [[78-97]]: <code>ask()</code> runs the pipeline once [[87]], fetches missing manifests/views/records/scrapes politely if needed, and re-runs up to twice [[89]] — stopping early as soon as a round learns nothing new [[92]].</li>
<li><b>Two specialized workers</b>: <code>vps-server.mjs</code> boots this script twice in sequence (<code>startInTurn</code> in <code>judge-host.mjs</code>, in the Explorer) so two pipelines never race during startup GC: the main worker owns <code>ask</code>, <code>storedList</code> [[130-134]], <code>listFile</code> [[137-141]], and <code>needsLine</code> [[108-117]]; the read-only <code>viewer-worker</code> warms up before accepting traffic and serves fallback <code>POST /rank</code> [[99-104]] without waiting behind background judging.</li>
</ul>`,
        quiz: { type: 'line', prompt: 'Click the line that bounds the worker\'s needs-fetching loop to at most two rounds.', answer: [[89, 89]],
          explain: 'for (let round = 0; round < 2 && needsOn && !arm && hasNeeds(...); round++) caps re-asks at two rounds.' } },

      { id: 'sitewriter', title: 'The site writer thread', file: 'sitewriter', focus: [1, 76], marks: [[1, 6], [54, 63]],
        body: `
<p>Writing precomputed episode JSON and precompressed copies used to stall the main HTTP thread for up to 29.6 seconds under disk pressure [[2-5]]. <code>site-writer.mjs</code> moves all static file writes — and disk-backed <code>/status</code> scans [[71]] — onto a dedicated worker thread:</p>
<ul>
<li><b>Same bytes, off-thread</b> [[1-6]]: the poller keeps its write queue, ordering, and publish guard; the worker simply runs <code>writeSiteAsync</code> and <code>writeShowEpisodesAsync</code> off the request loop.</li>
<li><b>Graceful fallback</b> [[54-63]]: if the worker is not ready after 120 seconds or exits mid-write (<code>SITE_WRITER_EXIT</code>), the write seamlessly falls back onto the main thread (<code>state.ranHere++</code>) while the worker restarts 5 seconds later [[47]].</li>
<li><b>Live deletion sync</b> [[69]]: whenever <code>existence.mjs</code> records a deletion or restore, <code>existenceChanged</code> pushes that single entry immediately over the MessagePort so the very next file write omits deleted copies.</li>
<li><b>No pool buckets</b>: per-episode writes only touch the changed episode JSONs and their zstd/gzip copies — the old <code>/anime/pool/</code> bucket rewrite storm is retired.</li>
</ul>`,
        quiz: { type: 'line', prompt: 'Click a line where a write falls back to the main thread because the site-writer worker is unavailable.', answer: [[56, 56], [61, 61]],
          explain: 'state.ranHere++; return here(o) guarantees a worker crash never drops a pending file write.' } },

      { id: 'askpipeline', title: 'askPipeline & recordAnswer: durable state', file: 'poller', focus: [274, 400], marks: [[285, 308], [326, 370]], diagram: 'pipeline', hl: 'file',
        body: `
<p><code>poller.mjs</code> wraps every pipeline call in two clean phases: <code>askPipeline</code> [[277-309]] obtains a verified result, and <code>recordAnswer</code> [[316-373]] persists it safely:</p>
<ol>
<li><b>Worker call + key check</b> [[285-293]]: invokes <code>judge.ask()</code> and re-checks on the main thread (which owns the real keys) that no ameNZB key ever leaked into <code>res.rows</code> [[293]].</li>
<li><b>Async detail split</b> [[328]]: writes bulky answer detail to its own file asynchronously before committing the slim index record.</li>
<li><b>Transient resilience (<code>keepsServed</code>)</b> [[337-351]]: if an episode already serves a working release and a re-ask fails only for a transient reason, the working delivery stays served instead of flapping to empty.</li>
<li><b>Stale tracking &amp; instant miss checks</b> [[352-353]], [[381-389]]: rows dropped by a newer answer stay visible as stale (unless deleted); <code>settleMisses</code> immediately HEAD-checks any newly dropped Nyaa release so deleted uploads disappear fast.</li>
<li><b>Event stream</b> [[358-369]]: emits <code>ANSWER_CHANGED</code> whenever a previously empty episode gains a delivery, plus fresh release events to <code>latest.json</code> so apps wake AutoGrab right away.</li>
</ol>`,
        quiz: { type: 'line', prompt: 'Click the line that caps the non-worker fallback needs loop at two rounds.', answer: [[301, 301]],
          explain: 'for (let round = 0; round < 2 && needsOn && hasNeeds(...); round++) mirrors the worker\'s two-round cap.' } },

      { id: 'snapshot', title: 'Stored list snapshots & lookingUp 503', file: 'pipeline', focus: [3189, 3261], marks: [[3039, 3043], [3219, 3228]],
        body: `
<p>Whenever <code>answerNow</code> judges an episode [[3039-3043]], it immediately saves a compact <b>list snapshot</b> containing the full search pool, per-resolution variants, identity judgements, and verified file proofs. That snapshot feeds two paths:</p>
<ul>
<li><b>Primary path — static <code>.list.json.gz</code></b> ({{listfile|next stop}}): <code>listFileEpisode</code> [[3141-3157]] calls <code>proveRows</code> once and publishes the complete gzip list straight to Caddy for client-side ordering in Shiru.</li>
<li><b>Fallback path — <code>rankEpisode</code></b> [[3189-3261]]: handles older clients, missing <code>.list.json.gz</code> files during rollout, and viewers with custom show-level title/numbering overrides (<code>overridesOf</code> [[3206]]).</li>
<li><b>Fast exits</b>: works blocked by the viewer's adult policy return an empty list instantly with zero disk reads [[3199-3202]]; never-judged episodes return <code>{ lookingUp: true }</code> [[3220-3222]] (HTTP 503 + <code>Retry-After: 20</code>) and trigger one background judge run; snapshots from an older pin listed in <code>pin-affected</code> re-judge on the fly [[3233-3237]].</li>
</ul>`,
        quiz: { type: 'line', prompt: 'Click a line of the branch that returns "still being looked up" for an episode never judged yet.', answer: [[3220, 3222]],
          explain: 'if (noSnapshot && !judged && lookingUpOn()) returns { lookingUp: true }, which vps-server turns into 503 Retry-After 20 while queuing the episode.' } },

      { id: 'listfile', title: 'Published .list.json.gz: one file for every viewer', file: 'listfile', focus: [1, 156], marks: [[31, 45], [101, 131], [137, 154]], diagram: 'decide',
        body: `
<p>Instead of ranking on the server per viewer preference, <code>list-file.mjs</code> implements the owner's core scaling shift: <b>publish ONE complete list per episode and let the Shiru app re-order and filter locally</b> [[1-7]].</p>
<ul>
<li><b>Single atomic gzip copy</b> [[31-45]]: <code>packListFile</code> compresses the v2 JSON payload with gzip level 6 (~22 KB vs ~220 KB plain) and <code>writeListFile</code> writes <code>{ep}.list.json.gz.tmp</code> then atomically renames it into place so Caddy never serves a partial file.</li>
<li><b>Zero-decompress head peek</b> [[19-29]]: <code>listFileHead</code> reads only the first 4 KB and runs a streaming sync-flush gunzip to inspect <code>madeAt</code>, <code>answerAt</code>, and <code>build</code> without unpacking the entire list.</li>
<li><b>Background queue &amp; stale eviction</b> [[101-154]]: <code>createListFiles</code> builds lists one at a time behind viewer traffic, while <code>removeIfOlder</code> [[137-143]] and <code>remove</code> [[145-154]] immediately delete any list file superseded by a newer answer or a confirmed R341 deletion.</li>
</ul>
<p class="why">Together with {{clientlist|orderedList.js &amp; listOrderRules.js}} in the app, this eliminates <code>POST /rank</code> traffic for virtually every modal open and AutoGrab sweep.</p>`,
        quiz: { type: 'line', prompt: 'Click the line that gzip-compresses the published list file bytes before atomic write.', answer: [[35, 35]],
          explain: 'export const packListFile = (file) => zlib.gzipSync(JSON.stringify(file), { level: 6 }) produces the exact bytes Caddy serves with Content-Encoding: gzip.' } }
    ] },

    { id: 'c4', title: 'Server · staying fresh', color: 'jobs', stops: [
      { id: 'loop', title: 'The 60-second poll loop', file: 'poller', focus: [973, 1131], marks: [[980, 983], [1044, 1084], [1101, 1120]], diagram: 'loop',
        body: `
<p>Every 60 seconds, <code>poller.mjs</code> runs one tick of <code>loop()</code> [[974-1131]]:</p>
<ol>
<li><b>Cleanup &amp; guard</b> [[977-983]]: removes files for episodes past a finished show's episode count, then evaluates <code>guard()</code>. If frozen, answering stops — but deletion removals and tracker scrapes keep running.</li>
<li><b>Airing delegated</b> [[1002]]: on the VPS, <code>pipelinePerLoop</code> is <code>0</code> so slow tracker scrapes never delay freshly aired episodes — {{lanes|the airing lane}} handles them concurrently.</li>
<li><b>Shared counts as a bump</b> [[1029-1041]]: counts posted by apps are stored separately (<code>seedersShared</code>) and bump those hashes to the front of the server's own tracker scrape without overriding measured counts.</li>
<li><b>Swarm + zeroWatch</b> [[1044-1084]]: scrapes the most overdue hashes by upload-age band, then uses leftover loop room to probe watched dead copies (<code>ZERO_WATCH</code> [[1061-1064]]) so revived torrents are spotted within a day.</li>
<li><b>Targeted writes &amp; heartbeat</b> [[1101-1128]]: rewrites only the episode files touched by changed counts (or a full write on a new build/layout), then stamps <code>poller-state.json</code> for Docker's healthcheck. Every step is time-bounded by <code>step()</code> [[933-945]].</li>
</ol>`,
        quiz: { type: 'choice', prompt: 'When the publish guard refuses the current build, what still runs inside loop()?', options: ['Nothing; loop() returns on line 981', 'Airing re-asks run but files are not written', 'Tracker count scrapes and deletion removals still run; no new answers are judged', 'Everything runs normally with warnings'], correct: 2,
          explain: 'answering becomes false when frozen (line 983), while swarm scrapes keep running and deletions write via write([...removedIds], { removal: true }) on line 1102.' } },

      { id: 'bands', title: 'Tracker counts, age bands & anirena exclusion', file: 'swarm', focus: [49, 132], marks: [[49, 67], [75, 88], [115, 132]], play: 'bands',
        body: `
<p>Most indexed torrents are months or years old; scraping everything hourly would burn tracker budgets on static archives. <code>swarm.mjs</code> solves this with six diminishing age bands and multi-tracker aggregation:</p>
<ul>
<li><b>Six trackers, <code>tracker.anirena.com</code> excluded</b> [[49-67]]: scrapes each torrent's own tracker (Nyaa or Sukebei) plus four public UDP trackers (<code>opentrackr</code>, <code>stealth</code>, <code>torrent.eu.org</code>, and <code>demonii</code> at 37 hashes/req). <code>tracker.anirena.com</code> is deliberately excluded here [[56-58]] <em>and</em> stripped by <code>LEFT_OUT_HOSTS</code> in <code>announce-live.mjs</code> (in the Explorer) so neither background scrapes nor live per-answer announce scrapes waste time on its 8-hash batches.</li>
<li><b>Six age bands</b> [[75-88]]: &lt;3 h → 15 min, &lt;24 h → 1 h, &lt;7 d → 24 h, &lt;30 d → 48 h, &lt;90 d → 7 d, 90 d+ → 30 d. <code>periodOf</code> uses a plain <code>for</code> loop to avoid closure allocations across 1.39M+ hashes per tick.</li>
<li><b>Anti-spoofing in <code>countsOf</code></b> [[115-132]]: takes the max seeder and download count across real trackers only — unauthenticated app-posted counts (<code>entry.app</code>) are never mixed in, preventing spoofed 0s or 9,999s from poisoning rankings.</li>
</ul>
<p>Drag the upload age in the playground below to test <code>periodOf</code> live.</p>`,
        quiz: { type: 'choice', prompt: 'How often does swarm.mjs re-scrape a release uploaded 10 days ago?', options: ['Every hour', 'Every 24 hours', 'Every 48 hours', 'Every 7 days'], correct: 2,
          explain: '10 days exceeds the 7-day band and falls under 30 days, matching { upTo: 30 * DAY, every: 2 * DAY } (every 48 hours).' },
        run: { where: 'anime-release-index', cmd: 'node --test test/swarm.test.mjs test/publish-guard.test.mjs test/existence.test.mjs', note: 'Runs the unit tests pinning all six age bands, R303 publish guard, and R341 deletion control checks.' } },

      { id: 'deletionrule', title: 'R341 deletion rule & control check', file: 'deletionrule', focus: [1, 63], marks: [[28, 32], [39, 41], [60, 63]], play: 'deletionrule',
        body: `
<p>A deleted torrent can indicate malware, corrupted encodes, or DMCA takedowns — yet a brief site outage returning 404s must never wipe out healthy releases. <b>R341</b> (<code>deletion-rule.mjs</code>) defines one unified rule across Nyaa, Sukebei, dmhy, and Mikan:</p>
<ol>
<li><b>Control check required</b> [[7-9]], [[30-32]]: a 404 counts <em>only</em> if a known-present control page on that same site answers 200 within <code>CONTROL_FRESH_MS</code> (60 s), trying up to <code>CONTROL_TRIES</code> (3) recent pages. If the control fails, the 404 is treated as an outage and sets no mark.</li>
<li><b>Gone at once</b> [[10-15]], [[39]], [[60-63]]: a control-backed 404 becomes <code>final: true</code> immediately via <code>finalOf()</code>. Final marks are omitted from search answers, never scraped, and never re-asked — the sole way back costs zero requests when a site's own crawl listing displays that hash again (<code>listedAgain</code>).</li>
<li><b>Settling legacy marks</b> [[18-19]], [[41]], [[47-54]]: pre-control marks (<code>isOldMark</code>) or ambiguous pages with no hash get a daily check via <code>lookDueAt</code> until settled.</li>
</ol>
<p>Test how <code>isFinal</code>, <code>isOldMark</code>, and <code>finalOf</code> classify marks in the playground below.</p>`,
        quiz: { type: 'line', prompt: 'Click the line that decides whether a deletion mark is permanently settled (gone at once).', answer: [[39, 39]],
          explain: 'isFinal checks status === \'deleted\' and either final === true or a control-backed mark without restoreRefused.' } },

      { id: 'existence', title: 'Existence checker: shared HEADs & restores', file: 'existence', focus: [100, 245], marks: [[123, 153], [180, 188], [218, 245]],
        body: `
<p><code>existence.mjs</code> implements R341 for Nyaa while sharing one check across thousands of apps:</p>
<ul>
<li><b>Control verification</b> [[102-134]]: <code>controlPicks</code> grabs the 3 most recently confirmed-present Nyaa IDs; <code>askControl</code> HEAD-checks them (or the front page on a fresh volume), and <code>controlFor</code> caches a valid control for 60 seconds.</li>
<li><b>HEAD check &amp; outage shield</b> [[135-153]]: a 200 refreshes the control for free [[148]]; a 404 requires <code>controlFor()</code> to succeed [[149-153]], else it increments <code>counts.outage</code> and leaves state untouched.</li>
<li><b>Verified restore</b> [[162-177]]: if an unsettled deleted mark starts returning 200 again, <code>ownPage()</code> fetches the HTML and verifies the info hash matches — preventing reused Nyaa IDs pointing to a different torrent from lifting a deletion mark.</li>
<li><b>Instant short-circuit &amp; caller budget</b> [[218-245]]: settled final marks answer <code>deleted</code> directly from memory with zero network traffic [[221-224]]; live caller rechecks share in-flight promises (max 50 pending [[237]]) and enforce a 10,000/day caller cap [[26]], [[232-236]].</li>
</ul>`,
        quiz: { type: 'line', prompt: 'Click the line that maps Nyaa\'s HTTP status code to present, deleted, or null (unknown).', answer: [[139, 139]],
          explain: 'status = res.status === 200 ? \'present\' : res.status === 404 ? \'deleted\' : null' } },

      { id: 'lanes', title: 'Background lanes & newest-air-date needs', file: 'ops', focus: [140, 298], marks: [[184, 197], [238, 278], [294, 298]],
        body: `
<p>While the poll loop refreshes counts and writes static files, four cooperative background lanes keep answers and lists fresh — always yielding whenever an app request is active:</p>
<ul>
<li><b>Airing lane</b> [[141-200]]: re-judges recently aired episodes from both the catalog and AniList's live schedule (up to 20 per pass), pausing at [[192]] whenever <code>appBusy()</code> is true.</li>
<li><b>Re-judge + list-sweep turn</b> [[238-278]]: scans {{rejudge|the re-judge queue}} every 5 minutes and processes triggers behind app requests and the airing lane. After each re-judge, <code>sweepTurnNow()</code> [[238-243]], [[275]] gives the list sweep a bounded turn (default 10 s) so background re-judging never starves <code>.list.json.gz</code> generation.</li>
<li><b>Needs lane (R330 newest-air-date order)</b> [[296-298]]: fetches missing view pages, <code>.torrent</code> manifests, and Anime Tosho records recorded by builds and nightly runs. Check <code>needs-lane.mjs</code> in the Explorer: under <b>R330</b> ("treat every show equally"), worklist lines are ordered strictly by <b>newest air date first across all shows</b> — popularity sorting is completely gone.</li>
<li><b>Watchdog</b> [[52-53]]: any lane stalled past <code>LANE_STALL_EXIT_MS</code> (30 min) exits with code 4 so Docker restarts cleanly without losing saved disk state.</li>
</ul>`,
        quiz: { type: 'line', prompt: 'Click the line where the airing lane pauses between episodes while an app request is in flight.', answer: [[192, 192]],
          explain: 'while (appBusy() && !stopped) await sleep(500) guarantees live viewer requests always preempt background lanes.' } },

      { id: 'rejudge', title: 'The re-judge queue: priority without waste', file: 'rejudge', focus: [1, 281], marks: [[46, 47], [222, 249], [266, 281]],
        body: `
<p><code>rejudge.mjs</code> tracks every event-driven reason to re-ask Shiru's matcher outside the airing schedule and the 30-day rolling pass:</p>
<ul>
<li><b>Strict priority order</b> [[47]]: <code>deleted</code> / <code>restored</code> (0) → <code>voided</code> (0.5) → <code>pin</code> (1, uncertified pin only) → <code>metadata</code> (2) → <code>listing-flag</code> / <code>viewer-empty</code> (3) → <code>needs</code> / <code>seeders-appeared</code> / <code>list-copy</code> (4) → <code>new-release</code> (5) → <code>dead-swarm</code> (6) → <code>file</code> (7) → <code>no-target</code> (9).</li>
<li><b>No empty-answer retry clock</b> [[14-17]]: periodic re-polling of empty episodes found 0 of 157 on live data and was deleted. Empty episodes now wake on <code>new-release</code> (including airing spin-offs via <code>airingKin</code> [[103-122]]), <code>seeders-appeared</code>, or the 30-day rolling job.</li>
<li><b>Priority-preserving eviction</b> [[222-249]]: deduplicates by <code>id:episode</code>, upgrades priority in place [[225]], and once full at 20,000 entries [[71]] evicts only a strictly lower-priority trigger (noting evicted <code>new-release</code> wakes in <code>state.missed</code> so they aren't lost).</li>
<li><b>Build pull cleanup</b> [[266-281]]: <code>dropCovered</code> removes <code>new-release</code> and <code>file</code> triggers already absorbed by a newer build's input pull.</li>
</ul>`,
        quiz: { type: 'line', prompt: 'Click the line where a higher-priority reason upgrades an already-queued episode in place.', answer: [[225, 225]],
          explain: 'if (had) { if (PRIORITY[reason] < PRIORITY[had.reason]) had.reason = reason; return false }' } },

      { id: 'rolling', title: 'Nightly Daytona rolling re-judge (R355 / R330)', file: 'rollimport', focus: [1, 150], marks: [[30, 35], [66, 82], [120, 141]],
        body: `
<p>Instead of disruptive full-catalog rebuilds, episodes age on a 30-day rolling window re-judged nightly on up to 24 rented Daytona sandboxes (up to 40,000 pairs/night):</p>
<ol>
<li><b>Equal-treatment selection (R355 &amp; R330)</b>: inspect <code>scripts/rolling-due.mjs</code> in the Explorer. After uncertified recalls and pin-affected tiers, every list — never-judged, file-arrived, seeders-appeared, 30+ day old, and pin-undelivered across <em>all</em> shows (R355 removed the old 20,000-popularity cutoff) — sorts via <code>ageOrder</code>: <b>longest since last judgement first, ties broken by newest air date</b>. Zero popularity bias.</li>
<li><b>Offline judging &amp; diff merge</b>: sandboxes judge against a frozen data snapshot with no internet; unchanged answers write a lightweight timestamp stamp, while changed answers append to <code>live/rolling-import.jsonl</code> and feed any new missing files into the needs lane.</li>
<li><b>Paced import &amp; stamp voiding</b> [[30-35]], [[66-82]], [[120-141]]: <code>rolling-import.mjs</code> streams changed lines one by one between app requests (200 ms pace [[16]]), preserving <code>amenzb</code> deferred/waiting marks [[30-35]] and recording through <code>core.recordJudged</code> [[128]] (the exact same path as live answers). If an import ever fails, <code>voidStamps()</code> [[66-82]] voids its timestamp so the next night automatically retries it.</li>
</ol>`,
        quiz: { type: 'line', prompt: 'Click the line that passes each imported Daytona answer through the poller\'s standard recording path.', answer: [[128, 128]],
          explain: 'core.recordJudged calls poller.mjs recordAnswer so keepsServed, stale rows, and latest.json events behave identically to live answers.' } }
    ] },

    { id: 'c5', title: 'App · client ranking & AutoGrab', color: 'app', stops: [
      { id: 'clientlist', title: 'Client-side ranking over .list.json.gz', file: 'orderedlist', focus: [1, 261], marks: [[63, 96], [108, 168], [216, 261]], diagram: 'decide',
        body: `
<p>Now cross into the <code>Shiru@371bce057</code> app repository. The entire matcher lives on the server, while <b>per-viewer ordering, filtering, and AutoGrab picking now run locally inside Shiru</b> over each episode's single published <code>.list.json.gz</code> file:</p>
<ul>
<li><b>Precomputed default view</b> [[63-96]]: <code>defaultListFromFile</code> expands the server's compact section index arrays into the exact modal row shape when the viewer's settings match the default profile.</li>
<li><b>Pure local re-ordering</b> [[108-168]]: for any custom settings (resolution, preferred group, size band, continuity, untrusted policy, languages), <code>orderListFile</code> in <code>listOrderRules.js</code> (Explorer) computes the viewer's order locally with zero network calls, and <code>listInOrder</code> lays it over the file's releases — keeping one shared row object across sections [[114-118]] and keeping private-tracker rows untouched [[127]].</li>
<li><b>Separate AutoGrab choice</b> [[185-195]], [[216-261]]: the modal's display order never decides an automatic download. <code>downloadRowsForResolution</code> unpacks AutoGrab's resolution variant, <code>chooseListFileDownload</code> (<code>listOrderRules.js</code>) picks over the file's stored <code>proofs</code> and <code>existence</code> marks, and <code>downloadFromChoice</code> wraps it for AutoGrab. Open <code>rankedModal.js</code> in the Explorer to see the modal try <code>.list.json</code> first and fall back to <code>POST /rank</code> only on 404 or show-level search overrides.</li>
</ul>`,
        quiz: { type: 'line', prompt: 'Click the line that strips private-tracker rows when adultBlocked is true while otherwise keeping them untouched.', answer: [[127, 127]],
          explain: 'sections.private = order.adultBlocked === true ? [] : privateRowsOf(file) preserves private rows outside viewer sorting.' } },

      { id: 'sweep', title: 'AutoGrab sweep: timers, events & caps', file: 'client', focus: [763, 942], marks: [[768, 786], [850, 863], [892, 907]], diagram: 'sweep', play: 'poll',
        body: `
<p><code>startGrabClient</code> [[909-942]] boots AutoGrab inside Shiru's renderer: wiring the {{bridge|status bridge}} (both <code>onGaveUp</code> and the 3-minute <code>secondBeside</code> racer [[915]]), starting waited-for-release tracking [[917]], subscribing to settings, and connecting to <code>latest.json</code> events [[941]].</p>
<ul>
<li><b>Adaptive timer</b> [[892-907]]: runs its first check 10 seconds after startup or toggle-on (<code>FIRST_POLL_SEC</code> [[47]]), then every 300 seconds (<code>POLL_INTERVAL_SEC</code> [[81]]). If a busy index returned <code>retryAfterSeconds</code>, <code>nextPollDelaySec</code> [[94-98]] pulls the next poll forward (floored at 15 s).</li>
<li><b>Top-level gates</b> [[768-786]]: checks AutoGrab enabled, signed-in list available, and quiet hours (checks blocked by quiet hours are queued in <code>stoppedByQuiet</code> and fire automatically when quiet hours end!).</li>
<li><b>Paced loop &amp; events</b> [[850-863]], [[1020-1044]]: processes targets 600 ms apart on automatic polls (<code>SEARCH_GAP_MS</code> [[856]]), bounded to 10 searches and 8 enqueues per sweep. Incoming <code>latest.json</code> events drop the cached episode [[1022]] and wake airing shows (or a just-finished show's finale [[1036]]) immediately.</li>
</ul>
<p>Try <code>nextPollDelaySec</code> below with different <code>retryAfterSeconds</code> values (e.g. <code>5</code>, <code>30</code>, <code>900</code>).</p>`,
        quiz: { type: 'line', prompt: 'Click the line that spaces out automatic poll targets by 600 ms.', answer: [[856, 856]],
          explain: 'if (!manual && i > 0) await sleep(SEARCH_GAP_MS) keeps automatic sweeps polite.' } },

      { id: 'workqueue', title: 'Work queue: what am I behind on today?', file: 'workqueue', focus: [73, 166], marks: [[106, 111], [123, 129], [161, 165]], diagram: 'sweep', hl: 'wq',
        body: `
<p><code>buildGrabWorkQueue</code> [[73-166]] turns the viewer's AniList watching list into a prioritized list of lightweight work items (<code>workTarget</code> [[22-47]] — carrying only IDs, episode, and UI metadata, since all matching targets live on the server):</p>
<ul>
<li><b>No music entries</b> [[92]]: skips <code>MUSIC</code> format outright.</li>
<li><b>Today + finale grace</b> [[106]]: automatic sweeps look only at shows scheduled today, reported shows, or shows in their <code>grace</code> window — because a show flips to <code>FINISHED</code> the instant its final episode airs, right while fansubbers are uploading the finale.</li>
<li><b>Finished shows stay in the modal</b> [[109]]: closed shows are skipped unless the viewer explicitly forced an episode by hand.</li>
<li><b>One episode in order</b> [[123-129]]: takes the forced episode or <code>nextInOrder</code> (the first aired, unwatched, un-taken episode).</li>
<li><b>Furthest behind first</b> [[161-165]]: sorts by <code>behind</code> descending so shows missing the most episodes catch up first.</li>
</ul>`,
        quiz: { type: 'line', prompt: 'Click the line that sorts the shows furthest behind to the front of the work queue.', answer: [[162, 162]],
          explain: 'if (b.behind !== a.behind) return b.behind - a.behind puts the highest episode backlog first.' } },

      { id: 'gates', title: 'processTarget: ledger gates before any network', file: 'client', focus: [130, 270], marks: [[161, 197], [231, 266]],
        body: `
<p>Before touching the index, <code>processTargetBody</code> checks local ledger state and short-circuits settled episodes:</p>
<ul>
<li><b>Sweep caps</b> [[131-132]]: stops at 10 searches or 8 enqueues per sweep.</li>
<li><b>Declined</b> [[161-171]]: episodes the viewer deleted or dismissed are never auto-grabbed again (a manual grab clears the decline [[168-171]]).</li>
<li><b>Claimed &amp; active</b> [[173-185]]: skips already-claimed episodes and active <code>queued</code>/<code>downloading</code>/<code>ready</code> rows within their 60-day standing window (<code>rowStands</code>).</li>
<li><b>Dead-swarm cap with reopen</b> [[189-197]]: after 3 stuck picks, sweeps skip the episode — but under the no-permanent-dead-end rule, it automatically reopens after 24 hours or on a fresh server event (<code>giveUpReopens</code> [[191]]).</li>
<li><b>Usenet job check, local disk, adult &amp; Shiru source</b> [[202-266]]: polls finished/failed external NZB jobs, marks already-local files ready [[231-244]], enforces adult settings [[246-263]], and requires the Shiru source to be enabled [[266]].</li>
</ul>
<p class="why">Manual actions (<code>opts.manual</code>) bypass the ledger gates so "Grab next" and Retry can always override a previous skip.</p>`,
        quiz: { type: 'line', prompt: 'Click the line that skips an episode the viewer explicitly deleted or dismissed.', answer: [[161, 161]],
          explain: 'if (flags?.declined && !opts.manual) respects user deletions on every unattended sweep.' } },

      { id: 'askindex', title: 'Ask the index: served answer → local .list.json → /rank', file: 'client', focus: [277, 434], marks: [[327, 335], [401, 419]], diagram: 'decide',
        body: `
<p>AutoGrab runs a three-tier resolution ladder that keeps server load near zero while honoring every viewer preference:</p>
<ol>
<li><b>Episode file fast path</b> [[286-335]]: reads the episode JSON, gathers tried/stuck/wrong-episode hashes [[292-309]] and R471 "Not this Usenet post" exclusions [[325-326]], then compares viewer prefs against the default profile. If they match, <code>servedDeliveryFor</code> decides <code>take</code>, <code>refuse</code>, or escalate [[327-335]].</li>
<li><b>Local <code>.list.json.gz</code> pick (ZERO <code>POST /rank</code>)</b> [[401-419]]: inside <code>rankCached</code>, whenever the show has no search-changing overrides, Shiru fetches the static <code>.list.json</code> and runs <code>chooseListFileDownload</code> + <code>downloadFromChoice</code> locally over the server's stored rows and proofs!</li>
<li><b><code>POST /rank</code> fallback</b> [[421-433]]: called only when <code>.list.json</code> returns 404, lacks the viewer's resolution variant, or the show has custom title/numbering overrides (cached up to 10 minutes per episode version).</li>
</ol>
<p>If a Usenet pick turns out unusable (missing indexer key or failed job), AutoGrab retries once with <code>usenet.enabled: false</code> [[344-350]] before handing the winner to {{preflight|servedPreflight}}.</p>`,
        quiz: { type: 'line', prompt: 'Click the lines where AutoGrab checks for .list.json first to compute the download choice locally.', answer: [[401, 403]],
          explain: 'if (!hasSearchOverrides(prefs) && typeof indexClient.listFile === \'function\') reads the published .list.json and picks locally with zero POST /rank call.' } },

      { id: 'indexclient', title: 'The index client: HTTPS, ETag .list.json & 202 queue', file: 'indexclient', focus: [69, 190], marks: [[72, 80], [144, 188]],
        body: `
<p><code>releaseIndexClient.js</code> owns all HTTP communication with the server:</p>
<ul>
<li><b>TLS-only base URL</b> [[59-67]]: refuses plain HTTP to any non-localhost host so picks and hashes cannot be tampered with in transit.</li>
<li><b><code>.list.json</code> cache &amp; paths</b> [[72-80]]: defines <code>episodePath</code>, <code>rankFilePath</code>, and <code>listFilePath</code> (<code>/anime/anilist/{id}/{ep}.list.json</code>), caching fetched list files for 2 minutes in memory and revalidating via <code>If-None-Match</code> ETag on refresh.</li>
<li><b><code>requestEpisode</code> (<code>POST /requests</code>)</b> [[144-188]]:
  <ul>
  <li><b>200</b> [[158-161]]: stores the episode answer immediately.</li>
  <li><b>202</b> [[162-172]]: saves the live queue place (<code>ahead</code>, <code>waitSeconds</code>) in <code>queuePlaces</code> for the release window (R224), clamps the poll delay to 5–300 seconds [[167]], validates the <code>poll</code> path matches this episode [[169]], and schedules one re-read.</li>
  <li><b>503 / 429</b> [[173-182]]: retries a short server-loading 503 after its <code>retry-after</code> (≤ 300 s), while backing off at least 10 minutes (or 1 hour on guard refusal) for 429/refused responses.</li>
  </ul></li>
</ul>`,
        quiz: { type: 'line', prompt: 'Click the line that clamps the 202 re-read delay between 5 and 300 seconds.', answer: [[167, 167]],
          explain: 'const wait = Math.min(300, Math.max(5, Number.isFinite(seconds) ? seconds : 5))' } },

      { id: 'served', title: 'servedDeliveryFor: reading the served answer', file: 'served', focus: [80, 167], marks: [[83, 96], [116, 128], [155, 166]], diagram: 'decide', hl: 'sd',
        body: `
<p>A pure decision function: served answer in, <code>take</code> / <code>refuse</code> / <code>rank</code> out:</p>
<ul>
<li><b>No answer</b> [[81]] → escalate to local list / rank.</li>
<li><b>Server delivered nothing</b> [[83-96]] → <code>refuse</code> stands (carrying <code>serverWords</code> for waited-for groups while formatting reason copy through the app's own plain-language table).</li>
<li><b>Usenet verification</b> [[100-112]]: requires a valid <code>{ indexer, id }</code> identity and checks <code>nzbBlocked</code> (client configured, indexer key present, not marked failed or R471 "Not this post").</li>
<li><b>Safety &amp; deduplication</b> [[117-128]]: refuses private-tracker-only releases [[117-119]], escalates already-tried hashes [[121]] or missing rows [[126]], and screens every selected file path with <code>dangerousIn</code> [[127-128]].</li>
<li><b>Continuity check</b> [[137-154]]: if the viewer watched earlier episodes in a different group/resolution/size line and the answer offers that line, escalates so continuity wins.</li>
<li><b>Take</b> [[155-166]]: returns the item, server hand-off, proven <code>selectedFiles</code>, and release line.</li>
</ul>`,
        quiz: { type: 'line', prompt: 'Click the lines that refuse a release served only by a private tracker.', answer: [[117, 119]],
          explain: 'answer.privatelyAvailable matches return { decision: \'refuse\', reason: \'private_tracker_only\' }.' },
        run: { where: 'Shiru', cmd: 'node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module common/modules/seasonal/grab/servedDelivery.selftest.mjs', note: 'Runs the standalone selftest covering servedDeliveryFor and servedPreflight.' } },

      { id: 'preflight', title: 'Preflight: one question before downloading', file: 'preflight', focus: [1, 63], marks: [[57, 63]], diagram: 'decide', hl: 'pre', play: 'preflight',
        body: `
<p>Right before staging a torrent or NZB, <code>servedPreflight</code> asks one final safety question: <b>is this upload still listed on Nyaa?</b></p>
<ul>
<li><b>Zero-request fast check</b> [[21-31]]: <code>listedExistenceOf</code> reads the existence status already stamped onto the episode's rows by the server.</li>
<li><b>Fallback check</b> [[39-49]]: only when those rows say nothing about the picked hash does <code>servedExistenceOf</code> call <code>GET /releases/{btih}/existence</code> (treating stale, malformed, or unreachable replies as unknown).</li>
<li><b>Fail-open rule</b> [[57-63]]: only a confirmed <code>'deleted'</code> refuses (with <code>nyaa_deleted</code>, even for a Usenet post whose source torrent was deleted). Present, unknown, stale, or unreachable all proceed — seeder counts are never re-scraped here, because the {{rematch|12-minute watchdog}} handles silent swarms by observed bytes.</li>
</ul>
<p>Test every combination of row state and server reply in the playground below.</p>`,
        quiz: { type: 'line', prompt: 'Click the line that lets every non-deleted status proceed to download.', answer: [[61, 61]],
          explain: 'if (listed !== \'deleted\') return { take: true } enforces fail-open on unknown/unreachable and fail-closed on confirmed deletions.' } },

      { id: 'enqueue', title: 'enqueueCandidate: hand-off & hash integrity', file: 'enqueue', focus: [168, 237], marks: [[193, 207]], diagram: 'decide', hl: 'enq',
        body: `
<p><code>enqueueCandidate</code> [[180-237]] stages the picked release into Shiru's stock WebTorrent client (or SABnzbd/NZBGet for Usenet) without planning anything on its own:</p>
<ul>
<li><b>Strict contract</b> [[181-188]]: requires a served delivery plan; Usenet posts branch immediately to <code>enqueueNzbCandidate</code> [[186-188]].</li>
<li><b>Fail-closed hash identity</b> [[193-202]]: extracts the expected v1 info hash and places the server's own <code>.torrent</code> URL first in <code>directMetadataUrls</code> (only when the served answer delivered that exact hash [[200]]). Downstream, the payload resolver proves the downloaded <code>.torrent</code> bytes hash to that exact btih — any mismatch fails closed and fires a <code>link-mismatch</code> report.</li>
<li><b>Local short-circuit</b> [[214-237]]: if <code>isAlreadyLocal</code> confirms the exact episode file is already on disk, marks the ledger <code>ready</code> and skips downloading.</li>
</ul>`,
        quiz: { type: 'line', prompt: 'Click the lines that prioritize the index server\'s direct .torrent URL ahead of other metadata mirrors.', answer: [[200, 201]],
          explain: 'servedTorrentMetadataUrl(...) goes first inside directMetadataUrls while the payload resolver still verifies the bytes\' btih.' } },

      { id: 'bridge', title: 'Status bridge: beside race, disk proof & ledger', file: 'bridge', focus: [131, 172], marks: [[131, 172], [326, 373]], diagram: 'ledger',
        body: `
<p>Every 5 seconds while downloads are active (once a minute when idle [[31]], [[517-519]]), <code>statusBridge.js</code> reconciles WebTorrent state onto AutoGrab's ledger:</p>
<ul>
<li><b>Exact-file readiness &amp; restart disk proof</b> [[131-172]]: marks <code>ready</code> <em>only</em> when <code>isAlreadyLocal</code> proves the exact episode file [[142]]. If a torrent finishes without an in-memory proof, it retries after 250 ms [[152]], then asks the engine to verify the file on disk (<code>diskProofFor</code> [[155]]) before ever failing with <code>delivery_unverified</code> [[156-160]].</li>
<li><b>3-minute beside race</b> [[296-331]]: if a staged download keeps zero bytes of its target file for 3 minutes (<code>secondDue</code> [[327]]), Shiru starts the next-best torrent <em>alongside</em> it — whichever keeps bytes first wins and removes the loser cleanly [[307-319]].</li>
<li><b>12-minute watchdog &amp; instant <code>wantsNoFile</code></b> [[335-373]]: if nothing arrives after 12 minutes (or immediately if a pack matched zero wanted files [[339]]), pauses/drops the stuck torrent and triggers the next release right away unless retries are exhausted.</li>
</ul>`,
        quiz: { type: 'line', prompt: 'Click the lines that mark a finished torrent as failed (delivery_unverified) instead of ready when no exact file is proven.', answer: [[156, 160]],
          explain: 'Completion alone never grants ready; without isAlreadyLocal or diskProofFor confirmation, nextState returns status: \'failed\', reason: \'delivery_unverified\'.' } },

      { id: 'rematch', title: 'Stuck downloads: 12-minute keptBytes watchdog', file: 'rematch', focus: [1, 119], marks: [[27, 39], [58, 63], [81, 93]], diagram: 'ledger', hl: 's', play: 'rematch',
        body: `
<p>Seeder counts and library-reported transfer speeds both lie — 40 live weak-swarm recordings showed zero-byte stalls reporting nonzero protocol chatter speed two-thirds of the time, while working 1–2 seeder torrents took up to 11 minutes to keep their first payload byte [[10-25]].</p>
<p><code>hashRematch.js</code> bases every give-up strictly on observed payload bytes (<code>keptBytes</code>):</p>
<ul>
<li><b>12-minute threshold</b> [[27]]: <code>DEAD_SWARM_MS = 720_000</code> (raised from 5 minutes after live recordings showed 5 min dropped working slow-start torrents).</li>
<li><b><code>createStallClock</code></b> [[47-70]]: tracks <code>keptBytes</code> (never reported speed!) and continuously resets the clock while a download is held behind higher-priority items or while offline [[62]].</li>
<li><b><code>deadSwarmVerdict</code></b> [[81-93]]: gives up a <code>queued</code> or <code>downloading</code> (unpaused) grab once 12 minutes have elapsed since the later of last kept bytes and <code>ev.updatedAt</code> [[88-89]], marking the episode <code>exhausted</code> on its 3rd stuck try (<code>MAX_DEAD_RETRIES = 3</code> [[30]]).</li>
<li><b>24-hour reopen</b> [[39]]: exhausted episodes automatically reopen after <code>GIVE_UP_REOPEN_MS</code> (24 h) or a new server release event so transient VPN/network glitches never permanently lock out an episode.</li>
</ul>
<p>That completes the tour! Try the live <code>deadSwarmVerdict</code> playground below, or jump back to the {{welcome|system map}} to revisit any module.</p>`,
        quiz: { type: 'choice', prompt: 'A download sits at 40% with 2 connected peers, has kept 0 new bytes for 13 minutes, and deadRetries is 2. What does deadSwarmVerdict return?', options: ['{ dead: false } because it already reached 40%', '{ dead: false } because peers are connected', '{ dead: true, exhausted: false }', '{ dead: true, exhausted: true }'], correct: 3,
          explain: 'Only elapsed time without keptBytes matters: 13 min (780 s) ≥ 12 min (720 s), and retries 2 + 1 ≥ 3 marks exhausted: true.' } }
    ] }
  ]

  const PLAYS = {
    bands: { title: 'Run periodOf(uploadedMs)', file: 'src/cloud/swarm.mjs', inputs: [
      { id: 'age', label: 'Upload age', type: 'logrange', max: 4320, value: 30 }],
      call: (fn, inp) => {
        const now = Date.now()
        const uploaded = now - inp.age * 3600e3
        const band = fn.BANDS.findIndex((b) => now - uploaded < b.upTo)
        return { ageHours: inp.age, band, refreshEveryMinutes: fn.periodOf(uploaded, now) / 60e3 }
      } },
    receipt: { title: 'Run receiptProblem(receipt, commit)', file: 'src/live/receipt.mjs', inputs: [
      { id: 'receipt', label: 'receipt (JSON)', type: 'json', value: '{ "pipeline": "shiru", "commit": "8d5d7a945adb", "target": "4ecb1e5af6b9db3f", "verdict": "82c402d558a4b683" }' },
      { id: 'commit', label: 'pinned commit (blank = any 40-hex)', type: 'text', value: '' }],
      call: (fn, inp) => ({ problem: fn.receiptProblem(inp.receipt, inp.commit || null) }) },
    guard: { title: 'Run unexplainedRows(parity) with R303 approvals', file: 'src/live/publish-guard.mjs', inputs: [
      { id: 'parity', label: 'parity.json (JSON)', type: 'json', value: '{\n  "approvals": [\n    { "class": "NEWER_RELEASE", "by": "owner", "quote": "fine" },\n    { "class": "DEFECT: x", "by": "owner", "quote": "ok" }\n  ],\n  "differ": [\n    { "anilistId": 1, "episode": 1, "reason": "newer", "class": "NEWER_RELEASE" },\n    { "anilistId": 2, "episode": 3, "reason": "bug", "class": "DEFECT: x" },\n    { "anilistId": 3, "episode": 2, "reason": "delegated", "approved": { "by": "coordinator", "onBehalfOf": "owner", "quote": "owner delegated", "delegatedTo": "decision #303" } }\n  ]\n}' }],
      call: (fn, inp) => {
        const left = fn.unexplainedRows(inp.parity)
        return { unexplained: left.length, rows: left.map((d) => d.anilistId + ':' + d.episode + ' ' + (d.class || '(no class)')) }
      } },
    origin: { title: 'Run postOriginAllowed({ origin, host, allowNull })', file: 'src/live/post-origin.mjs', inputs: [
      { id: 'origin', label: 'Origin header (blank = no header)', type: 'text', value: 'https://evil.example' },
      { id: 'host', label: 'Server Host header', type: 'text', value: 'anime.anithing.moe' },
      { id: 'allowNull', label: 'RI_POST_ORIGIN_NULL', type: 'select', options: ['0 (default)', '1 (allow null)'], value: '0 (default)' },
      { id: 'extra', label: 'RI_POST_ORIGINS (comma-separated)', type: 'text', value: '' }],
      call: (fn, inp) => ({
        allowed: fn.postOriginAllowed({
          origin: inp.origin === '' ? null : inp.origin,
          host: inp.host,
          allowNull: inp.allowNull.startsWith('1'),
          extra: fn.parseOrigins(inp.extra)
        })
      }) },
    deletionrule: { title: 'Run isFinal / isOldMark / finalOf (R341)', file: 'src/live/deletion-rule.mjs', inputs: [
      { id: 'entry', label: 'Existence entry (JSON)', type: 'json', value: '{ "nyaa": 1234567, "status": "deleted", "checkedAt": "2026-11-14T10:00:00.000Z", "ctl": 1999999, "final": true }' },
      { id: 'ctl', label: 'Control Nyaa ID for finalOf()', type: 'number', value: 1999999 }],
      call: (fn, inp) => ({
        isFinal: fn.isFinal(inp.entry),
        isOldMark: fn.isOldMark(inp.entry),
        lookDueAt: fn.lookDueAt(inp.entry) ? new Date(fn.lookDueAt(inp.entry)).toISOString() : null,
        asFinal: fn.finalOf(inp.entry, { at: new Date().toISOString(), ctl: inp.ctl })
      }) },
    poll: { title: 'Run nextPollDelaySec(intervalSec, retryAfterSeconds)', file: 'common/modules/seasonal/grab/client.js', inputs: [
      { id: 'interval', label: 'intervalSec (Shiru passes 300)', type: 'number', value: 300 },
      { id: 'retry', label: 'retryAfterSeconds (blank = none)', type: 'text', value: '30' }],
      call: (fn, inp) => ({ nextPollInSeconds: fn.nextPollDelaySec(inp.interval, inp.retry === '' ? null : Number(inp.retry)) }) },
    rematch: { title: 'Run deadSwarmVerdict(ev, { now, idleSince })', file: 'common/modules/seasonal/grab/hashRematch.js', inputs: [
      { id: 'status', label: 'ev.status', type: 'select', options: ['queued', 'downloading', 'ready'], value: 'downloading' },
      { id: 'paused', label: 'ev.reason', type: 'select', options: ['(none)', 'paused'], value: '(none)' },
      { id: 'idle', label: 'Minutes since last keptBytes (idleSince)', type: 'range', min: 0, max: 20, step: 0.5, value: 13 },
      { id: 'changed', label: 'Minutes since record changed (ev.updatedAt)', type: 'range', min: 0, max: 20, step: 0.5, value: 15 },
      { id: 'retries', label: 'ev.deadRetries', type: 'number', value: 2 }],
      call: (fn, inp) => {
        const now = Date.now()
        return fn.deadSwarmVerdict({ status: inp.status, reason: inp.paused === 'paused' ? 'paused' : null, updatedAt: now - inp.changed * 60e3, deadRetries: inp.retries }, { now, idleSince: now - inp.idle * 60e3 })
      } },
    preflight: { title: 'Run servedPreflight({ item, rows, existence })', file: 'common/modules/seasonal/grab/servedPreflight.js', inputs: [
      { id: 'kind', label: 'item.kind', type: 'select', options: ['torrent', 'nzb'], value: 'torrent' },
      { id: 'rows', label: "the episode's rows say (existence)", type: 'select', options: ['present', 'deleted', 'checked, not confirmed', 'nothing about this release'], value: 'nothing about this release' },
      { id: 'exist', label: 'the server says, when asked', type: 'select', options: ['present', 'deleted', 'unknown (null)', 'stale', 'request fails'], value: 'deleted' }],
      call: async (fn, inp) => {
        const h = '6fcbcb05847247bcc96908e96e5927b08ba13eb8'
        const rows = inp.rows.startsWith('nothing') ? [] : [{ btih: h, existence: { status: inp.rows.startsWith('checked') ? null : inp.rows } }]
        let asked = false
        const existence = async () => {
          asked = true
          if (inp.exist === 'request fails') throw new Error('down')
          if (inp.exist === 'stale') return { status: 'deleted', stale: true }
          return { status: inp.exist.startsWith('unknown') ? null : inp.exist }
        }
        const result = await fn.servedPreflight({ item: { kind: inp.kind, infoHash: h }, rows, existence })
        return { rowsSay: fn.listedExistenceOf(h, rows), serverAsked: asked, result }
      } }
  }

  window.TOUR = { chapters, diagrams: D, plays: PLAYS }
})()
