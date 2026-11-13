#!/usr/bin/env python
"""Claude Code PreToolUse hook: look in the project before looking outside (the owner's "yes" of 13 Nov 2026, R380).

On 13 Nov at 18:12 a chat read a web site's public pages about pixeldrain, while the project's own pages already
named pixeldrain, the tool to use and his decision (R156). This hook catches that shape on the CALL, never on a reply.

For the tools that look outside (WebSearch, WebFetch, the browser's navigate / preview_start with an outside address,
and an Agent call whose subagent_type is web-fetch) it takes the distinctive words of the call:
  - of an address: the host name without "www." and without its last part (pixeldrain.com -> pixeldrain);
  - of a search: the words of 5 or more letters that are not common English (the STOP list below);
and looks them up, ignoring case, in the project's own pages: docs/foundation/*.md, docs/foundation/handbook/*.md,
both repos' CLAUDE.md and the server repo's docs/*.md (an index of their words, kept in the kit's state folder and
made again when it is older than 10 minutes).
When a page mentions one of the words, it refuses THAT call once, with one line naming up to five files and lines.
The same call again within 30 minutes goes through (the refusals are remembered in the state folder).
No match: it allows and prints nothing. It never refuses local addresses, the project's own sites, or the
documentation hosts in DOC_HOSTS. When it breaks itself, it allows.
It never reads or answers a chat's reply. Installed from
docs/foundation/autopilot/claude-home/settings.hooks.lookup-and-agent.json.
"""
import json
import sys

OUTSIDE_TOOLS = {'WebSearch', 'WebFetch'}
BROWSER_SUFFIXES = ('__navigate', '__preview_start')
INDEX_MAX_AGE_S = 600
PASS_AGAIN_S = 1800
MAX_PLACES = 5

DOC_HOSTS = {
    'docs.python.org', 'developer.mozilla.org', 'learn.microsoft.com', 'docs.anthropic.com', 'docs.claude.com',
    'code.claude.com', 'support.claude.com', 'nodejs.org', 'electronjs.org', 'svelte.dev', 'git-scm.com',
    'docs.github.com', 'pypi.org', 'npmjs.com', 'docs.npmjs.com',
}
# The project's own sites (named on its pages): anime.anithing.moe (the release finder), app.coolify.io (the
# server's control page), and the old Cloudflare addresses of the index.
OWN_HOSTS = ('anithing.moe', 'app.coolify.io')
OWN_HOST_PREFIXES = ('anime-release-index.', 'anime-release-search.')
HOST_SKIP = {'www', 'api', 'cdn', 'docs', 'app', 'm', 'en', 'static', 'files', 'download', 'web', 'blog'}

# Common English and everyday computer words of 5 or more letters: a search word in this list is not distinctive.
STOP = set('''
about above across actually adding after again against almost along already also although always among amount
another answer answers anything anyway apply around asked based basic because become before being below best
better between beyond bigger build building built called cannot cause change changed changes check checking
choose class clean clear close closed code coming command common compare complete computer config configure
connect content copy correct could count create created current daily default delete different directory
disable doing download downloads during early easy either enable enough entire error errors every example
except exist exists explain false faster fetch field files find first fixed follow following found free from
further getting given going great group guide handle happen happens having header heavy hello history however
image include install installed instead issue issues itself known large later latest least limit limits linux
local location login looking machine major makes making manual maximum means method might minimum minute
minutes missing modern month months moving multiple named native never newer next night normal number offline
often online option options order other others output overview package packages page pages parse partial
people place plain please point possible power press print private problem process program public python query
quick quickly quite rather reason recent release releases remote remove replace report request require
required reset result results return right running script search second seconds secure select server servers
service services session setting settings setup shell short should show shows simple since single sites
small source speed start started state still storage store string support switch system table taking target
their there these thing things think those three through times today together token tools total tutorial
under unless until update updated upload usage useful users using value values version versions video
which while whole will window windows within without works world would write written wrong years yesterday
github google reddit stack overflow stackoverflow microsoft apple android chrome firefox browser javascript
typescript nodejs website online offline account accounts price prices pricing review reviews official
ability absolute accept access according achieve action active actual added address admin advance advanced
advice affect agent agree allow allowed allows alone alternative amazing analysis analyze ancient angle animal
annual apart appear application applications approach approve april archive argument arguments array article
articles artist assume attach attempt audio august author authority automatic automatically available average
avoid aware backup balance basis battle beach beautiful began begin beginner beginning behavior behaviour behind
believe benefit benefits billion birth black blank block blocks board bottom brand break bridge brief bright
bring broad broken brown budget buffer buildings button buyer cache camera capable capital caption careful carry
catch category cells center central century certain chain chance channel chapter character characters charge
chart cheap child children choice circle cities citizen claim classes classic client clients clock cloud
collect college color colors colour column columns combine comment comments commit company complex component
components concept condition conditions connection consider console constant contact contain contains context
continue contract control convert cookie copies corner costs country couple course cover crash credit cross
crowd culture custom customer cycle damage dance dashboard database dates david death debate debug december
decide decision deep define definition degree delay delivery demand depend deploy describe description design
desktop detail details detect develop developer device devices dialog difference digital dinner direct direction
disk display distance document documentation documents domain double download driver drive driving earlier
earth easily economic economy edition editor effect effective effort eight element elements email emails empty
energy engine english enter entries entry environment equal error event events everyone everything evidence exact
exactly examples excel exchange execute expect expensive experience expert explained export express extension
extra failed failure family famous feature features february feedback figure filter final finally finance
financial finish floor focus folder folders force foreign forest format forms forum forward frame france friday
friend friends front function functions future games garden general generate german germany global goals golden
graph green ground grow growth guess handler happy hardware health heart height helps hidden higher highest
history holiday house human hundred ideas identify images impact implement import important improve increase
index india individual industry information input inside instance install instructions interest interface
internal international internet into issue itself january japan japanese javascript joint journal judge
july junior justice keyboard kitchen label language languages larger largest layer layout leader learn learning
leave legal length lesson letter level levels library license light limited lines links listing little lives
loaded loading logic login logout london loose lower lunch macos manage management manager march market master
match material matter maybe meaning media medium meeting member members memory message messages metal middle
million mind minor mobile model models modify monday money monitor morning mother mouse movie movies music
national natural nature needed needs network never newest news notes notice novel november object objects
october offer office older opened opening operation order orders organization original outside owner panel
paper parent party password paste patch pattern payment peace perfect perform performance period person phone
photo phrase picture pictures piece pieces plans plant platform player players plays plugin pocket policy
popular portal position positive post posts potential practice prefer premium prepare present president pretty
prevent preview primary print printer prior priority problems product production products profile progress
project projects proper property protect proxy purpose quality question questions queue radio random range
ratio reach react ready realtime really receive record records reduce reference region register regular related
relation remain remember render repair repeat replace reply repository request research reset resource
resources response restart restore return reverse river round route router rules safety sample saturday
scale schedule school science score screen section security sense september series serve sessions seven shape
share sharing sheet shift short shortcut signal similar sister skill sleep slide smart social software solid
solution solve sound space spanish special specific spring staff stage standard stars state statement states
station status steps stock stone stop stories story strategy street strong student students study style
subject success suggest summer sunday super support sure surface sync table tables talk teacher technical
technology template terms terminal testing texas thank theme theory third thursday ticket timer title topic
tower track trade traffic train training transfer travel trial trouble trust tuesday tutorials types typical
union united universal university unknown upgrade upper urban useful valid variable variables various vector
verify video videos view viewer virtual visit visual voice volume watch water wednesday weekly weight welcome
western white whose wider width winter woman women wonder words worker workflow working write years young
youtube zones expression expressions regex install format formats convert converter player'''.split())


def _host_of(url):
    from urllib.parse import urlsplit
    u = (url or '').strip()
    if not u or u in ('back', 'forward'):
        return None, None
    if '://' not in u:
        if u.startswith(('about:', 'chrome:', 'file:', 'data:', 'javascript:', 'blob:')):
            return None, None
        u = 'https://' + u
    parts = urlsplit(u)
    if parts.scheme not in ('http', 'https'):
        return None, None
    return (parts.hostname or '').lower().rstrip('.'), parts


def is_local(host):
    if not host:
        return True
    if host in ('localhost', '0.0.0.0', '::1', '[::1]') or host.endswith('.localhost') or host.startswith('127.'):
        return True
    if host.endswith(('.test', '.local', '.internal')) or '.' not in host:
        return True
    if host.startswith(('10.', '192.168.')) or any(host.startswith('172.%d.' % i) for i in range(16, 32)):
        return True
    return False


def is_exempt(host):
    if is_local(host):
        return True
    h = host[4:] if host.startswith('www.') else host
    if h in DOC_HOSTS:
        return True
    if any(h == o or h.endswith('.' + o) for o in OWN_HOSTS) or h.startswith(OWN_HOST_PREFIXES):
        return True
    return False


def host_words(host):
    h = host[4:] if host.startswith('www.') else host
    parts = h.split('.')
    if len(parts) > 1:
        parts = parts[:-1]
        if len(parts) > 1 and parts[-1] in ('co', 'com', 'org', 'net', 'ac', 'gov'):
            parts = parts[:-1]
    out = []
    for p in parts:
        for w in p.replace('_', '-').split('-') + ([p] if '-' in p else []):
            w = w.lower()
            if len(w) >= 3 and w not in HOST_SKIP and w not in STOP and not w.isdigit():
                out.append(w)
    return out


def query_words(text):
    import re
    words = []
    for w in re.findall(r'[A-Za-z0-9][A-Za-z0-9.-]*', text or ''):
        lw = w.lower().strip('.-')
        if '.' in lw and re.match(r'^[a-z0-9-]+(\.[a-z0-9-]+)+$', lw) and re.search(r'\.[a-z]{2,}$', lw):
            host, _ = _host_of(lw)
            if host and not is_exempt(host):
                words += host_words(host)
            continue
        for part in re.findall(r'[a-z0-9]+', lw):
            if len(part) >= 5 and part not in STOP and not part.isdigit():
                words.append(part)
    seen, out = set(), []
    for w in words:
        if w not in seen:
            seen.add(w)
            out.append(w)
    return out


def call_words(tool, ti):
    """(the distinctive words of a call that looks outside, or None when the call is not one this hook judges)."""
    import re
    if tool == 'WebSearch':
        return query_words(ti.get('query') or '')
    if tool == 'WebFetch' or tool.endswith(BROWSER_SUFFIXES):
        url = ti.get('url')
        if not isinstance(url, str) or not url.strip():
            return None
        host, _ = _host_of(url)
        if not host or is_exempt(host):
            return None
        return host_words(host)
    if tool in ('Agent', 'Task') and str(ti.get('subagent_type') or '') == 'web-fetch':
        words = []
        for url in re.findall(r'https?://[^\s)>\]"\'`]+', str(ti.get('prompt') or '')):
            host, _ = _host_of(url)
            if host and not is_exempt(host):
                words += [w for w in host_words(host) if w not in words]
        return words or None
    return None


def judged(tool):
    return tool in OUTSIDE_TOOLS or tool.endswith(BROWSER_SUFFIXES) or tool in ('Agent', 'Task')


# ---- the project's pages and their index ----

def paths():
    import os
    from pathlib import Path
    tools = Path(__file__).resolve().parents[1]
    app = tools.parents[3]
    adir = Path(os.environ.get('AUTOPILOT_DIR') or tools.parent)
    server = os.environ.get('AUTOPILOT_SERVER_REPO')
    if not server:
        for name in ('config.local.json', 'config.json'):
            try:
                cfg = json.loads((tools.parent / name).read_text(encoding='utf-8'))
            except (OSError, ValueError):
                continue
            if cfg.get('server_repo'):
                server = cfg['server_repo']
                break
    server = Path(server) if server else app.parent / 'anime-release-index'
    app = Path(os.environ.get('AUTOPILOT_APP_REPO') or app)
    return app, server, adir / 'state'


def page_files(app, server):
    """The pages in the order a reader should open them: the handbook (how things are done) first, then the
    foundation pages, the two CLAUDE.md files, the server repo's docs."""
    f = app / 'docs' / 'foundation'
    out = []
    for root, files in ((app, sorted((f / 'handbook').glob('*.md'))), (app, sorted(f.glob('*.md'))),
                        (app, [app / 'CLAUDE.md']), (server, [server / 'CLAUDE.md']),
                        (server, sorted((server / 'docs').glob('*.md')))):
        for p in files:
            if p.is_file():
                out.append((p, '%s/%s' % (root.name, p.relative_to(root).as_posix())))
    return out


PER_FILE = 2


def build_index(app, server):
    """{word: [up to MAX_PLACES "file:line", at most PER_FILE from one file]} over the project's pages."""
    import re
    idx, per = {}, {}
    tok = re.compile(r'[a-z0-9]{3,}')
    for p, shown in page_files(app, server):
        try:
            text = p.read_text(encoding='utf-8', errors='replace').lower()
        except OSError:
            continue
        per.clear()
        for n, line in enumerate(text.split('\n'), 1):
            for w in set(tok.findall(line)):
                places = idx.get(w)
                if places is None:
                    idx[w] = ['%s:%d' % (shown, n)]
                    per[w] = 1
                elif len(places) < MAX_PLACES and per.get(w, 0) < PER_FILE:
                    places.append('%s:%d' % (shown, n))
                    per[w] = per.get(w, 0) + 1
    return idx


def load_index(state, app, server, now):
    import os
    f = state / 'lookup-index.json'
    try:
        if now - f.stat().st_mtime < INDEX_MAX_AGE_S:
            return json.loads(f.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        pass
    idx = build_index(app, server)
    try:
        state.mkdir(parents=True, exist_ok=True)
        tmp = f.with_name(f.name + '.%d.tmp' % os.getpid())
        tmp.write_text(json.dumps(idx, separators=(',', ':')), encoding='utf-8')
        os.replace(tmp, f)
    except OSError:
        pass
    return idx


def call_key(tool, ti):
    import hashlib
    return hashlib.sha256((tool + '\n' + json.dumps(ti, sort_keys=True, ensure_ascii=True)).encode('utf-8')).hexdigest()[:32]


def decide(tool, ti, now=None):
    """(True, '') to allow, or (False, the one line why)."""
    import time
    if not judged(tool) or not isinstance(ti, dict):
        return True, ''
    words = call_words(tool, ti)
    if not words:
        return True, ''
    now = time.time() if now is None else now
    app, server, state = paths()
    refusals_file = state / 'lookup-guard-refusals.json'
    try:
        refusals = json.loads(refusals_file.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        refusals = {}
    refusals = {k: v for k, v in refusals.items() if isinstance(v, (int, float)) and now - v < PASS_AGAIN_S}
    key = call_key(tool, ti)
    if key in refusals:
        return True, ''
    idx = load_index(state, app, server, now)
    for w in words:
        places = idx.get(w)
        if places:
            refusals[key] = now
            try:
                import os
                state.mkdir(parents=True, exist_ok=True)
                tmp = refusals_file.with_name(refusals_file.name + '.%d.tmp' % os.getpid())
                tmp.write_text(json.dumps(refusals), encoding='utf-8')
                os.replace(tmp, refusals_file)
            except OSError:
                return True, ''     # a refusal that cannot be remembered would refuse forever: allow instead
            return False, ('the project\'s own pages mention %s: %s. Read them first; the same call again goes '
                           'through.' % (w, ', '.join(places[:MAX_PLACES])))
    return True, ''


def main():
    try:
        raw = sys.stdin.buffer.read().decode('utf-8', 'replace')
        data = json.loads(raw)
        tool = str(data.get('tool_name') or '')
        if not judged(tool):
            return 0
        ok, reason = decide(tool, data.get('tool_input') or {})
        if ok:
            return 0
        out = {'hookSpecificOutput': {'hookEventName': 'PreToolUse', 'permissionDecision': 'deny',
                                      'permissionDecisionReason': 'Look in the project first: ' + reason}}
        sys.stdout.write(json.dumps(out) + '\n')   # ASCII only: the console's code page cannot break it
        sys.stdout.flush()
        return 0
    except Exception:  # noqa: BLE001 - a broken guard allows rather than blocking every lookup
        return 0


if __name__ == '__main__':
    try:
        code = main()
    except BaseException:  # noqa: BLE001
        code = 0
    sys.exit(code)
