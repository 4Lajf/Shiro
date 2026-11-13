#!/usr/bin/env python
"""The owner's orders, kept outside the chats (R380). A program reads what he typed from the chats' record files,
keeps one entry per order, and lists the ones nobody has answered or placed. Nothing is ever written into a chat,
and the record files are only read.

  orders.py scan [--since <ISO time>] [--projects <folder> ...]
  orders.py open [--older-than-min 15]
  orders.py done <id> --how "<what was done, where it can be seen>"
  orders.py placed <id> --ref <R-number | open-work item | weekend-list item | ledger entry>
  orders.py page
  orders.py stats [--day YYYY-MM-DD]

What counts as his message: a record of type user (or a message he typed while the chat was busy) whose text he
typed; dropped are summaries of earlier conversation, task notifications, system reminders, messages relayed from
other chats, hook feedback, slash commands and their output, briefs written by a model, and everything under a
chat's subagents folder. A message typed while the chat is busy is in the record twice (queued, then delivered): it
is counted once, at the time he typed it. A message with reply blocks ("<!-- reply -->" or "<!-- reply N -->", then
quoted "> " lines, then his words) gives one order per block, its quote kept.

Kinds, by fixed rules on his words: question (ends with "?" or starts with a question word), order (a sentence
starts with do, make, add, remove, check, fix, stop, upload, delete and the like, or "do that", "yes do"), answer
(yes, no, ok, keep, skip ... to a quoted question, or a short reply of that kind), remark (everything else; nothing
is dropped for not fitting).

An order stops being open only by one of:
  done <id> --how "..."    the proof: a file that exists, a commit that exists, a decision number (R380) that
                           exists, or the time of a reply (14:05)
  placed <id> --ref ...    a rule number on the decisions page (it must be there as "· R380"), an item number
                           of 04-open-work.md, an item id of the weekend list, or a ledger entry id
  auto                     a line of 02-decisions.md or 04-open-work.md written after his message quotes at
                           least 8 words of his in a row; or an answer or remark older than 24 hours
Never by reading what a chat replied.

State: <autopilot folder>/state/orders.jsonl (one entry per order), state/orders-scan.json (how far each record
file was read), state/orders-open.md (the page). The state folder is ignored by git: his words are private.
Folder: --root, or the environment AUTOPILOT_DIR, else the folder above this file. Record files: AUTOPILOT_RECORDS,
else <claude_home>/projects from config, else ~/.claude/projects.
Exit codes: 0 fine (open: nothing open over the limit), 1 refused, or open orders listed, 3 bad usage, 4 the tool
itself broke.
"""
import argparse
import datetime as dt
import hashlib
import io
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import clock  # noqa: E402  (the kit's one clock: AUTOPILOT_NOW when set)

OPEN_WORK_NUMBER = r'\d+\.\d+[a-z]?'
OPEN_WORK_ITEM = re.compile(r'^\s*[-*]\s+\*\*(' + OPEN_WORK_NUMBER + r')\b', re.M)
LOCK_STALE_S = 600
LOCK_WAIT_S = 120
CHUNK = 8 << 20
OPEN_AFTER_MIN = 15
QUIET_KINDS = ('answer', 'remark')     # need no action: closed by themselves after a day
QUIET_AFTER_H = 24
QUOTE_WORDS = 8
PENDING_GRACE_MIN = 60                 # a queued message never delivered counts after this long
SAME_FILE_S = 60                       # the same text in the same chat within a minute is one message
OTHER_FILE_S = 600                     # ... in another chat (a continuation) within 10 minutes, if 40+ characters
DEFAULT_SINCE_DAYS = 7
FOUNDATION_FILES = ('02-decisions.md', '04-open-work.md')

# ---- the few helpers every tool of the kit repeats (kept here on purpose) ----


def autopilot_dir(arg=None):
    if arg:
        return Path(arg).resolve()
    env = os.environ.get('AUTOPILOT_DIR')
    if env:
        return Path(env).resolve()
    return Path(__file__).resolve().parents[1]


def now_local():
    return clock.now()


def iso(t):
    return t.isoformat(timespec='seconds')


def parse_time(text):
    t = dt.datetime.fromisoformat(str(text).strip().replace('Z', '+00:00'))
    if t.tzinfo is None:
        t = t.astimezone()
    return t


def local(t):
    return t.astimezone(now_local().tzinfo)


def take_lock(adir):
    state = adir / 'state'
    state.mkdir(parents=True, exist_ok=True)
    lock = state / 'orders.lock'
    deadline = time.time() + LOCK_WAIT_S
    while time.time() < deadline:
        try:
            fd = os.open(str(lock), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            os.write(fd, json.dumps({'pid': os.getpid(), 'started': iso(now_local())}).encode('utf-8'))
            os.close(fd)
            return lock
        except FileExistsError:
            try:
                if time.time() - os.stat(str(lock)).st_mtime > LOCK_STALE_S:
                    os.remove(str(lock))  # its holder died: even a first full scan takes about a minute
                    continue
            except OSError:
                pass
            time.sleep(0.2)
    return None


def drop_lock(lock):
    try:
        os.remove(str(lock))
    except OSError:
        pass


def write_atomic(path, text):
    tmp = Path(str(path) + '.tmp%d' % os.getpid())
    with io.open(str(tmp), 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)
    for attempt in range(40):  # Windows: another process may hold the file open a moment
        try:
            os.replace(str(tmp), str(path))
            return
        except PermissionError:
            if attempt == 39:
                os.remove(str(tmp))
                raise
            time.sleep(0.2)


class Usage(Exception):
    pass


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise Usage(message)


def say(line):
    print(line)


def read_config(adir):
    cfg = {}
    for name in ('config.json', 'config.local.json'):
        p = adir / name
        if p.exists():
            try:
                with io.open(str(p), encoding='utf-8') as f:
                    part = json.load(f)
                if isinstance(part, dict):
                    cfg.update({k: v for k, v in part.items() if v not in (None, '')})
            except (ValueError, OSError):
                pass
    return cfg


def app_repo():
    return Path(os.environ.get('AUTOPILOT_APP_REPO') or Path(__file__).resolve().parents[4]).resolve()


def server_repo(adir):
    s = read_config(adir).get('server_repo') or os.environ.get('AUTOPILOT_SERVER_REPO')
    if s:
        return Path(s)
    guess = app_repo().parent / 'anime-release-index'
    return guess if guess.is_dir() else None


def records_root(adir):
    env = os.environ.get('AUTOPILOT_RECORDS')
    if env:
        return Path(env)
    home = read_config(adir).get('claude_home')
    return (Path(home) if home else Path.home() / '.claude') / 'projects'


def slug(repo):
    """The folder name Claude Code gives a project's records: the path with ':' and separators as '-'."""
    return re.sub(r'[:\\/]', '-', str(Path(repo)))


def short(text, n=80):
    t = ' '.join(str(text).split())
    return t if len(t) <= n else t[:n - 3] + '...'


# ---- keys and tokens never shown ----

SECRET_PATTERNS = [
    re.compile(r'(?i)\b(bearer\s+)([A-Za-z0-9._~+/=-]{12,})'),
    re.compile(r'(?i)\b((?:api[_ -]?)?(?:key|token|secret|password|passwd|pwd)s?\b["\'\s:=]*(?:is\s+)?)([A-Za-z0-9._~+/=-]{12,})'),
    re.compile(r'()\b((?:sk|pk|rk)-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|dtn_[A-Za-z0-9]{16,}|xox[abp]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})'),
    re.compile(r'()(?<![\w/\\.-])((?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{32,})(?![\w/\\.-])'),
]
UUID = re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', re.I)


def mask(text):
    """His words for showing: anything that looks like a key or token is replaced (the stored words stay exact)."""
    def hide(m):
        secret = m.group(2)
        if UUID.match(secret) or secret.isalpha() or '/' in secret and not re.search(r'\d', secret):
            return m.group(0)
        return m.group(1) + secret[:4] + '...(hidden)'
    t = str(text)
    for p in SECRET_PATTERNS:
        t = p.sub(hide, t)
    return t


# ---- which text is his ----

SKIP_PREFIX = ('<', '[SYSTEM', 'Caveat:', 'This session is being continued', 'Ignore any other conversation',
               '[Request interrupted', 'Base directory for this skill', 'Tool loaded', 'Background rule')
RELAY = re.compile(r'^(?:From |\[From |Message from |<cross-session|<side-sessions-event|<teammate-message|<ci-monitor-event'
                   r'|Background \(from the session|Task \(from the session|You are in a side chat|\[Cross-session)', re.I)
HOOK = re.compile(r'^(?:\w+ )?hook (?:feedback|error|blocking|output)\b|^(?:PreToolUse|PostToolUse|Stop|SubagentStop|'
                  r'UserPromptSubmit|SessionStart|Notification)\b[^\n]{0,40}\bhook\b', re.I)
SLASH = re.compile(r'^/[A-Za-z][\w:-]*(?:\s|$)')
REMINDER = re.compile(r'<system-reminder>.*?</system-reminder>', re.S)
MARK = re.compile(r'<!--\s*reply(?:\s+(\d+))?\s*-->', re.I)


def clean(text):
    return REMINDER.sub('', str(text)).strip()


def his_text(raw):
    """The cleaned text when it is something he typed, else None."""
    t = clean(raw)
    probe = MARK.sub('', t).strip()
    if not probe:
        return None
    if probe.startswith(SKIP_PREFIX) or RELAY.match(probe) or HOOK.match(probe) or SLASH.match(probe):
        return None
    return t


def norm(text):
    return ' '.join(str(text).split())


def text_hash(text):
    return hashlib.sha1(norm(text).encode('utf-8')).hexdigest()[:16]


def split_blocks(text):
    """[(number, quote, words)]: one per reply block; a message without blocks is one block numbered 0."""
    parts = MARK.split(text)
    out = []
    pre = parts[0].strip()
    if len(parts) == 1:
        q, w = split_quote(pre)
        return [(0, q, w)]
    if pre:
        q, w = split_quote(pre)
        out.append((0, q, w))
    num = 0
    for i in range(1, len(parts), 2):
        num = int(parts[i]) if parts[i] else num + 1   # "<!-- reply -->" after "<!-- reply 6 -->" is block 7
        q, w = split_quote(parts[i + 1])
        out.append((num, q, w))
    return out


def split_quote(block):
    """The leading "> " lines are the quote he answers; the rest are his words."""
    lines = block.strip('\n').split('\n')
    while lines and not lines[0].strip():
        lines.pop(0)
    quote, i = [], 0
    while i < len(lines):
        s = lines[i].lstrip()
        if s.startswith('>'):
            quote.append(s[1:][1:] if s[1:2] == ' ' else s[1:])
            i += 1
        elif not s and i + 1 < len(lines) and lines[i + 1].lstrip().startswith('>') and quote:
            quote.append('')
            i += 1
        else:
            break
    return '\n'.join(quote).strip(), '\n'.join(lines[i:]).strip()


# ---- kinds ----

QUESTION_WORDS = {'what', 'whats', "what's", 'why', 'how', 'hows', 'when', 'where', 'wheres', 'who', 'whom', 'whose', 'which',
                  'is', 'isnt', 'are', 'arent', 'can', 'cant', 'could', 'couldnt', 'does', 'doesnt', 'did', 'didnt',
                  'should', 'shouldnt', 'would', 'wouldnt', 'will', 'wont', 'was', 'wasnt', 'were', 'werent',
                  'havent', 'hasnt', 'shall', 'might', 'wdym', 'am', 'whether'}
ORDER_VERBS = {'do', 'make', 'add', 'remove', 'check', 'fix', 'stop', 'upload', 'delete', 'run', 'start', 'build', 'write',
               'put', 'move', 'merge', 'push', 'deploy', 'apply', 'update', 'change', 'use', 'go', 'show', 'give', 'send',
               'set', 'turn', 'create', 'launch', 'test', 'find', 'look', 'read', 'rename', 'drop', 'save', 'continue',
               'implement', 'try', 'ask', 'clean', 'finish', 'investigate', 'audit', 'measure', 'verify', 'compare',
               'research', 'rewrite', 'replace', 'revert', 'mark', 'kill', 'restart', 'install', 'open', 'close', 'list',
               'explain', 'tell', 'answer', 'focus', 'prepare', 'publish', 'wait', 'resume', 'rerun', 're-run', 'redo',
               'retry', 'commit', 'clear', 'cancel', 'record', 'note', 'include', 'exclude', 'ignore', 'search',
               'download', 'fetch', 'scan', 'count', 'split', 'join', 'bring', 'follow', 'handle', 'treat', 'prioritize',
               'prioritise', 'hand', 'review', 'lets', "let's", 'let', 'dont', "don't", 'never', 'always', 'stay',
               'enable', 'disable', 'archive', 'copy', 'report', 'confirm', 'ensure', 'fill', 'collect', 'gather'}
LEAD_FILLERS = {'yes', 'yeah', 'yep', 'ok', 'okay', 'so', 'and', 'also', 'then', 'please', 'pls', 'plz', 'now', 'just',
                'but', 'alright', 'sure', 'right', 'great', 'good', 'fine', 'well', 'hmm', 'btw', 'oh', 'and', 'ah',
                'cool', 'nice', 'perfect', 'first', 'next', 'finally', 'instead', 'actually', 'maybe', 'k'}
ANSWER_WORDS = {'yes', 'yeah', 'yep', 'y', 'no', 'nope', 'nah', 'ok', 'okay', 'k', 'sure', 'fine', 'agreed', 'agree',
                'correct', 'right', 'keep', 'skip', 'both', 'neither', 'none', 'all', 'true', 'false', 'approved',
                'accept', 'accepted', 'go', 'good', 'leave', 'later', 'n', 'not'}
ORDER_PHRASES = re.compile(r"\b(?:do (?:that|it|this|those|them|so)|yes,? do|go ahead|make sure|you should|you need to|"
                           r"i want you|i need you|i want (?:it|this|that|them)|go for it)\b", re.I)


def words_of(text):
    return re.findall(r"[a-z0-9]+(?:'[a-z]+)?", str(text).lower())


def first_real(tokens):
    i = 0
    while i < len(tokens) and tokens[i] in LEAD_FILLERS:
        i += 1
    return tokens[i] if i < len(tokens) else None


def kind_of(words, quote=''):
    """question, order, answer or remark, by fixed rules on his words."""
    w = str(words).strip()
    if not w:
        return 'remark'
    toks = words_of(w)
    if not toks:
        return 'remark'
    if w.rstrip().endswith('?'):
        return 'question'
    head = toks[0]
    lead = first_real(toks)
    if head in QUESTION_WORDS or (lead in QUESTION_WORDS and lead not in ('will', 'may')) or \
            (head == 'do' and len(toks) > 1 and toks[1] in ('you', 'we', 'i', 'they', 'these', 'those', 'it')) or head == 'wdym':
        return 'question'
    if ORDER_PHRASES.search(w):
        return 'order'
    for sentence in re.split(r'[.!;\n]+|,\s*(?:and|then)\s+', w):
        st = words_of(sentence)
        lead = first_real(st)
        if lead in ORDER_VERBS:
            return 'order'
    if head in ANSWER_WORDS and (quote or len(toks) <= 8):
        return 'answer'
    return 'remark'


# ---- the stores ----

def orders_path(adir):
    return adir / 'state' / 'orders.jsonl'


def scan_path(adir):
    return adir / 'state' / 'orders-scan.json'


def page_path(adir):
    return adir / 'state' / 'orders-open.md'


def read_orders(adir):
    out = []
    p = orders_path(adir)
    if not p.exists():
        return out
    with io.open(str(p), encoding='utf-8', errors='replace') as f:
        for raw in f:
            raw = raw.strip()
            if not raw:
                continue
            try:
                e = json.loads(raw)
            except ValueError:
                continue
            if isinstance(e, dict) and e.get('id'):
                out.append(e)
    return out


def write_orders(adir, entries):
    write_atomic(orders_path(adir), ''.join(json.dumps(e, ensure_ascii=False) + '\n' for e in entries))


def read_scan(adir):
    p = scan_path(adir)
    if p.exists():
        try:
            with io.open(str(p), encoding='utf-8', errors='replace') as f:
                s = json.load(f)
            if isinstance(s, dict):
                s.setdefault('files', {})
                s.setdefault('seen', [])
                s.setdefault('recent', {})
                s.setdefault('lines_seen', {})
                return s
        except (ValueError, OSError):
            pass
    return {'files': {}, 'seen': [], 'recent': {}, 'lines_seen': {}, 'since': None, 'next': 1}


def write_scan(adir, s):
    write_atomic(scan_path(adir), json.dumps(s, ensure_ascii=False))


# ---- reading the records ----

def project_folders(root, names):
    out = []
    if not root.is_dir():
        return out
    for d in sorted(os.listdir(str(root))):
        if any(d == n or d.startswith(n + '-') for n in names) and (root / d).is_dir():
            out.append(root / d)
    return out


def record_lines(path, offset):
    """(line, end offset) for each complete line from offset on. A last line without its newline is taken only when it
    is one complete record (a line still being written is left for the next scan)."""
    with io.open(str(path), 'rb') as f:
        f.seek(offset)
        pos, rest = offset, b''
        while True:
            chunk = f.read(CHUNK)
            if not chunk:
                break
            data = rest + chunk if rest else chunk
            lines = data.split(b'\n')
            rest = lines.pop()
            for line in lines:
                pos += len(line) + 1
                yield line, pos
        if rest.strip():
            try:
                json.loads(rest)
                pos += len(rest)
                yield rest, pos
            except ValueError:
                pass


TOOL_RESULT_HEADS = (b'"content":[{"type":"tool_result"', b'"content":[{"tool_use_id"')
ANSWERED_HEADS = (b'have been answered', b'has answered your question')


def wanted(line):
    """A cheap look at the start of a line, before parsing it: only the few kinds of lines that can hold his text."""
    head = line[:1500]
    if head.startswith(b'{"type":"queue-operation"'):
        return b'"enqueue"' in head
    if head.startswith(b'{"type":"custom-title"'):
        return True
    if b'"queued_command"' in head:
        return True
    if b'"type":"user"' in head:
        if any(h in head for h in TOOL_RESULT_HEADS):
            return any(h in head for h in ANSWERED_HEADS)
        return True
    return False


def user_text(e):
    """(text, answers): the typed text of a user record, or the question answers of a question form."""
    tur = e.get('toolUseResult')
    if isinstance(tur, dict) and isinstance(tur.get('answers'), dict) and tur['answers']:
        return None, tur['answers']
    c = (e.get('message') or {}).get('content')
    if isinstance(c, list):
        if any(isinstance(x, dict) and x.get('type') == 'tool_result' for x in c):
            return None, None
        c = '\n'.join(x.get('text', '') for x in c if isinstance(x, dict) and x.get('type') == 'text')
    return (c if isinstance(c, str) else None), None


class Scan:
    def __init__(self, adir, state, entries, since):
        self.adir, self.s, self.entries, self.since = adir, state, entries, since
        self.seen = set(state.get('seen') or [])
        self.new_msgs = 0
        self.new_orders = 0
        self.dropped_copies = 0
        self.last = max([int(e['id'][1:]) for e in entries if re.fullmatch(r'O\d+', str(e.get('id')))]
                        + [int(state.get('next') or 1) - 1])

    def next_id(self):
        self.last += 1
        self.s['next'] = self.last + 1
        return 'O%05d' % self.last

    def duplicate(self, h, at, rel, text):
        """The kept copy when this message is one already counted, else None. A copy found earlier than the kept one
        moves the kept one's time back (he typed it at the earlier time)."""
        for x in self.s['recent'].get(h, []):
            t, f = x[0], x[1]
            gap = abs((parse_time(t) - at).total_seconds())
            if (f == rel and gap < SAME_FILE_S) or (f != rel and gap <= OTHER_FILE_S and len(norm(text)) >= 40):
                if at < parse_time(t) and len(x) > 2:
                    for e in self.entries:
                        if e.get('msg') == x[2]:
                            e['at'] = iso(local(at))
                    x[0] = iso(at)
                return x
        return None

    def add_message(self, rel, at, uuid, text, source, answers=None):
        if self.since and at < self.since:
            return
        if uuid and uuid in self.seen:
            self.dropped_copies += 1
            return
        body = text if text is not None else json.dumps(answers, ensure_ascii=False, sort_keys=True)
        h = text_hash(body)
        if self.duplicate(h, at, rel, body):
            self.dropped_copies += 1
            if uuid:
                self.seen.add(uuid)
            return
        msg = 'M' + h[:10] + at.strftime('%H%M%S')
        self.s['recent'].setdefault(h, []).append([iso(at), rel, msg])
        if uuid:
            self.seen.add(uuid)
        if answers is not None:
            blocks = [(i + 1, str(q), str(a)) for i, (q, a) in enumerate(answers.items())]
            source = 'answer form'
        else:
            blocks = split_blocks(text)
        self.new_msgs += 1
        for num, quote, words in blocks:
            e = {'id': self.next_id(), 'at': iso(local(at)), 'chat': rel, 'msg': msg, 'block': num,
                 'blocks': len(blocks), 'quote': quote, 'words': words, 'kind': kind_of(words, quote),
                 'source': source, 'state': 'open', 'how': '', 'closed_at': ''}
            self.entries.append(e)
            self.new_orders += 1

    @staticmethod
    def home_chat(path, rel, session):
        """A record copied into a fork or a continuation keeps its chat's id: it belongs to that chat's file."""
        if session and not path.name.startswith(str(session)):
            own = path.parent / (str(session) + '.jsonl')
            if re.fullmatch(r'[0-9a-fA-F-]{8,64}', str(session)) and own.is_file():
                return rel.rsplit('/', 1)[0] + '/' + own.name
        return rel

    def read_file(self, path, rel):
        info = self.s['files'].setdefault(rel, {'offset': 0})
        try:
            size = path.stat().st_size
        except OSError:
            return 0
        if size < int(info.get('offset') or 0):
            info['offset'] = 0          # the file was rewritten: read it again (copies are counted once)
            info['pending'] = []
        start = int(info.get('offset') or 0)
        if size == start:
            return 0
        pending = info.setdefault('pending', [])
        pos = start
        for line, pos in record_lines(path, start):
            if not wanted(line):
                continue
            try:
                e = json.loads(line)
            except ValueError:
                continue
            if not isinstance(e, dict) or e.get('isSidechain'):
                continue
            typ = e.get('type')
            if typ == 'custom-title':
                if e.get('customTitle'):
                    info['title'] = str(e['customTitle'])
                continue
            try:
                at = parse_time(e.get('timestamp'))
            except (ValueError, TypeError):
                continue
            if typ == 'queue-operation':
                if e.get('operation') == 'enqueue' and isinstance(e.get('content'), str) and e['content'].strip():
                    if not (self.since and at < self.since):
                        pending.append({'t': norm(clean(e['content'])), 'raw': e['content'], 'at': iso(at)})
                continue
            if typ == 'attachment':
                a = e.get('attachment') or {}
                if a.get('type') != 'queued_command':
                    continue
                raw, answers = a.get('prompt') or '', None
                origin = a.get('origin') or {}
                meta = False
            elif typ == 'user':
                raw, answers = user_text(e)
                origin = e.get('origin') or {}
                meta = bool(e.get('isMeta') or e.get('isCompactSummary') or e.get('isVisibleInTranscriptOnly'))
            else:
                continue
            if isinstance(raw, list):
                raw = '\n'.join(x.get('text', '') for x in raw if isinstance(x, dict) and x.get('type') == 'text')
            typed_at = at
            if raw is not None:
                n = norm(clean(raw))
                keep = []
                for p in pending:
                    if p['t'] and parse_time(p['at']) <= at + dt.timedelta(seconds=5) and (p['t'] == n or p['t'] in n):
                        typed_at = min(typed_at, parse_time(p['at']))
                    else:
                        keep.append(p)
                pending[:] = keep
            if meta or (origin and origin.get('kind') not in (None, 'human')):
                continue
            home = self.home_chat(path, rel, e.get('sessionId'))
            if answers is not None:
                self.add_message(home, typed_at, e.get('uuid'), None, 'typed', answers=answers)
                continue
            if not isinstance(raw, str):
                continue
            t = his_text(raw)
            if t is None:
                continue
            self.add_message(home, typed_at, e.get('uuid'), t, 'queued' if typ == 'attachment' else 'typed')
        info['offset'] = pos
        info['size'] = size
        return pos - start

    def flush_pending(self, now):
        """A message he queued that no record ever delivered counts once it is an hour old."""
        for rel, info in self.s['files'].items():
            keep = []
            for p in info.get('pending') or []:
                at = parse_time(p['at'])
                if now - at < dt.timedelta(minutes=PENDING_GRACE_MIN):
                    keep.append(p)
                    continue
                t = his_text(p.get('raw') or '')
                if t is not None:
                    self.add_message(rel, at, None, t, 'queued, never delivered')
            info['pending'] = keep[-200:]

    def prune(self, now):
        cut = now - dt.timedelta(days=3)
        for h in list(self.s['recent']):
            kept = [x for x in self.s['recent'][h] if parse_time(x[0]) >= cut]
            if kept:
                self.s['recent'][h] = kept
            else:
                del self.s['recent'][h]
        self.s['seen'] = sorted(self.seen)


# ---- the foundation's lines, for the 8-word match ----

DATE = re.compile(r'\b(20\d\d-\d\d-\d\d)\b')


def foundation_lines(adir, state, remember):
    """{8-word tuple: [(file, line number, written-at)]}. A line's time is the latest date written in it, else when this
    tool first saw it."""
    grams = {}
    seen = state.setdefault('lines_seen', {})
    now = iso(now_local())
    for name in FOUNDATION_FILES:
        p = app_repo() / 'docs' / 'foundation' / name
        try:
            with io.open(str(p), encoding='utf-8', errors='replace') as f:
                lines = f.read().split('\n')
        except OSError:
            continue
        for n, line in enumerate(lines, 1):
            toks = words_of(line)
            if len(toks) < QUOTE_WORDS:
                continue
            dates = DATE.findall(line)
            if dates:
                when = ('date', max(dates))
            else:
                k = hashlib.sha1(line.encode('utf-8')).hexdigest()[:16]
                if k not in seen and remember:
                    seen[k] = now
                when = ('time', seen.get(k, now))
            for i in range(len(toks) - QUOTE_WORDS + 1):
                g = tuple(toks[i:i + QUOTE_WORDS])
                lst = grams.setdefault(g, [])
                if len(lst) < 4:
                    lst.append((name, n, when))
    return grams


def line_is_after(when, at):
    if when[0] == 'date':
        return when[1] >= at.date().isoformat()
    return parse_time(when[1]) >= at


def line_is_before(when, at):
    if when[0] == 'date':
        return when[1] < at.date().isoformat()
    return parse_time(when[1]) < at


def quoted_by(grams, words, at, test=line_is_after, files=FOUNDATION_FILES):
    toks = words_of(words)
    for i in range(len(toks) - QUOTE_WORDS + 1):
        for name, n, when in grams.get(tuple(toks[i:i + QUOTE_WORDS]), ()):
            if name in files and test(when, at):
                return name, n
    return None


def auto_close(adir, entries, state, remember=False):
    """Close what closes by itself; returns how many changed."""
    grams = foundation_lines(adir, state, remember)
    now = now_local()
    changed = 0
    for e in entries:
        if e.get('state') != 'open':
            continue
        at = parse_time(e['at'])
        hit = quoted_by(grams, e.get('words') or '', at)
        if hit:
            e.update(state='auto', how='quoted on docs/foundation/%s line %d (8 or more of his words in a row)' % hit,
                     closed_at=iso(now), closed_by='quote')
            changed += 1
        elif e.get('kind') in QUIET_KINDS and now - at > dt.timedelta(hours=QUIET_AFTER_H):
            e.update(state='auto', how='an %s older than %d hours needs no action' % (e['kind'], QUIET_AFTER_H),
                     closed_at=iso(now), closed_by='age')
            changed += 1
    return changed


# ---- commands ----

def locked(adir, fn):
    lock = take_lock(adir)
    if not lock:
        say('could not take the orders lock for %d seconds (another scan is running); nothing was changed' % LOCK_WAIT_S)
        return 4
    try:
        return fn()
    finally:
        drop_lock(lock)


def default_projects(adir):
    names = [slug(app_repo())]
    srv = server_repo(adir)
    if srv:
        names.append(slug(srv))
    return names


def cmd_scan(adir, a):
    def run():
        t0 = time.time()
        state = read_scan(adir)
        entries = read_orders(adir)
        now = now_local()
        stored = parse_time(state['since']) if state.get('since') else None
        if a.since:
            try:
                since = parse_time(a.since)
            except ValueError:
                say('refused: --since "%s" is not a time (write it like 2026-11-13T00:00)' % a.since)
                return 3
            if stored is None or since < stored:
                for info in state['files'].values():
                    info['offset'] = 0     # read again from the start: messages already kept are not added twice
                    info['pending'] = []
        elif stored is not None:
            since = stored
        else:
            since = (now - dt.timedelta(days=DEFAULT_SINCE_DAYS)).replace(hour=0, minute=0, second=0, microsecond=0)
        if stored is None or since < stored:
            state['since'] = iso(since)
        root = records_root(adir)
        names = a.projects or default_projects(adir)
        folders = project_folders(root, names)
        sc = Scan(adir, state, entries, since)
        files, bytes_read = 0, 0
        for d in folders:
            for p in sorted(d.glob('*.jsonl')):
                try:
                    if dt.datetime.fromtimestamp(p.stat().st_mtime).astimezone() < sc.since:
                        continue
                except OSError:
                    continue
                files += 1
                bytes_read += sc.read_file(p, d.name + '/' + p.name)
        sc.flush_pending(now)
        sc.prune(now)
        closed = auto_close(adir, entries, state, remember=True)
        write_orders(adir, entries)
        write_scan(adir, state)
        took = time.time() - t0
        still = sum(1 for e in entries if e.get('state') == 'open')
        say('read %d record file%s in %d project folder%s (%.1f MB new) in %.1f s, from %s on'
            % (files, '' if files == 1 else 's', len(folders), '' if len(folders) == 1 else 's', bytes_read / 1e6, took,
               local(sc.since).strftime('%d %b %Y %H:%M')))
        say('new: %d message%s he typed, %d order%s (a message with reply blocks gives one per block); %d copies counted once'
            % (sc.new_msgs, '' if sc.new_msgs == 1 else 's', sc.new_orders, '' if sc.new_orders == 1 else 's', sc.dropped_copies))
        say('closed by themselves now: %d; open now: %d (orders.py open lists them)' % (closed, still))
        if not folders:
            say('note: no project folder named %s under %s' % (' or '.join(names), root.as_posix()))
        return 0
    return locked(adir, run)


def chat_titles(state):
    return {rel: info.get('title') or '' for rel, info in (state.get('files') or {}).items()}


def age_words(minutes):
    m = int(minutes)
    if m < 60:
        return '%d min' % m
    if m < 48 * 60:
        return '%d h %02d min' % (m // 60, m % 60)
    return '%d days' % (m // 1440)


def when_words(at, now):
    t = local(parse_time(at))
    return t.strftime('%H:%M') if t.date() == now.date() else t.strftime('%d %b %H:%M')


def refresh(adir):
    """Read the stores and close what closes by itself (under the lock); returns (entries, state) or None."""
    out = {}

    def run():
        state = read_scan(adir)
        entries = read_orders(adir)
        if auto_close(adir, entries, state):
            write_orders(adir, entries)
        out['v'] = (entries, state)
        return 0
    code = locked(adir, run)
    return out.get('v') if code == 0 else None


def chat_name(rel, titles):
    t = titles.get(rel) or ''
    return ('"%s" (%s)' % (t, rel.split('/')[-1][:8])) if t else rel.split('/')[-1][:8]


def cmd_open(adir, a):
    got = refresh(adir)
    if got is None:
        return 4
    entries, state = got
    titles = chat_titles(state)
    now = now_local()
    limit = dt.timedelta(minutes=a.older_than_min)
    opened = sorted((e for e in entries if e.get('state') == 'open'), key=lambda e: e['at'])
    shown = [e for e in opened if now - parse_time(e['at']) >= limit]
    for e in shown:
        age = (now - parse_time(e['at'])).total_seconds() / 60
        say('%s  %s  open %s  %s  in %s: %s' % (e['id'], when_words(e['at'], now), age_words(age), e['kind'],
                                                chat_name(e['chat'], titles), mask(short(e['words'] or '(no words, only a quote)', 120))))
    quiet = sum(1 for e in entries if e.get('state') == 'auto' and e.get('closed_by') == 'age')
    say('%d open for longer than %d min; %d younger; %d answers and remarks closed by themselves after %d hours (they '
        'need no action)' % (len(shown), a.older_than_min, len(opened) - len(shown), quiet, QUIET_AFTER_H))
    if shown:
        say('close one with: orders.py done <id> --how "<what was done, where it can be seen>"   or   orders.py placed '
            '<id> --ref <R-number, open-work item, weekend-list item or ledger entry>')
    return 1 if shown else 0


def find_entry(entries, eid):
    for e in entries:
        if e.get('id') == eid:
            return e
    return None


def decision_numbers():
    p = app_repo() / 'docs' / 'foundation' / '02-decisions.md'
    try:
        with io.open(str(p), encoding='utf-8', errors='replace') as f:
            return set(re.findall(r'·\s*R(\d+)(?!\d)', f.read()))
    except OSError:
        return None


def open_work_numbers():
    p = app_repo() / 'docs' / 'foundation' / '04-open-work.md'
    try:
        with io.open(str(p), encoding='utf-8', errors='replace') as f:
            return set(OPEN_WORK_ITEM.findall(f.read()))
    except OSError:
        return None


def weekend_ids(adir):
    p = adir / 'weekend-list.json'
    try:
        with io.open(str(p), encoding='utf-8') as f:
            return {str(i.get('id')) for i in json.load(f).get('items', [])}
    except (OSError, ValueError, AttributeError):
        return set()


def ledger_ids(adir):
    p = adir / 'ledger.jsonl'
    try:
        with io.open(str(p), encoding='utf-8', errors='replace') as f:
            return set(re.findall(r'"id"\s*:\s*"(L\d+)"', f.read()))
    except OSError:
        return set()


def place_problem(adir, ref):
    m = re.fullmatch(r'R(\d+)', ref)
    if m:
        nums = decision_numbers()
        if nums is None:
            return 'the decisions page cannot be read'
        return None if m.group(1) in nums else 'the decisions page has no rule %s (looked for "· %s")' % (ref, ref)
    if re.fullmatch(OPEN_WORK_NUMBER, ref):
        nums = open_work_numbers()
        if nums is None:
            return 'the open-work list cannot be read'
        return None if ref in nums else 'the open-work list has no item %s (looked for "- **%s ")' % (ref, ref)
    if re.fullmatch(r'L\d{4,}', ref):
        return None if ref in ledger_ids(adir) else 'the ledger has no entry %s' % ref
    if ref in weekend_ids(adir):
        return None
    return ('"%s" is not a rule number on the decisions page (R380), an item number of the open-work list (9.47), an '
            'item id of the weekend list, or a ledger entry id (L0012)' % ref)


def proof_problem(adir, how, check_commit=None):
    """None when --how names a proof: a file that exists, a commit that exists, a decision number that exists, or the
    time of a reply."""
    how = (how or '').strip()
    if not how:
        return '--how is empty: say what was done and where it can be seen'
    found, bad = [], []
    nums = None
    for tok in how.split():
        tok = tok.strip('"\'(),;[]')
        if not tok:
            continue
        m = re.fullmatch(r'R(\d+)', tok.rstrip('.:'))
        if m:
            nums = decision_numbers() if nums is None else nums
            (found if nums and m.group(1) in nums else bad).append(('rule', tok.rstrip('.:')))
            continue
        if re.fullmatch(r'([01]?\d|2[0-3]):[0-5]\d', tok.rstrip('.')):
            found.append(('time', tok))
            continue
        if re.fullmatch(r'[0-9a-f]{7,40}', tok.rstrip('.')) and re.search(r'\d', tok) and re.search(r'[a-f]', tok):
            sha = tok.rstrip('.')
            ok = (check_commit or commit_exists)(adir, sha)
            (found if ok else bad).append(('commit', sha))
            continue
        if looks_like_path(tok):
            p = as_local_path(tok.rstrip('.:'))
            cands = [p] if p.is_absolute() else [Path.cwd() / p, app_repo() / p, adir / p]
            srv = server_repo(adir)
            if srv and not p.is_absolute():
                cands.append(srv / p)
            (found if any(c.exists() for c in cands) else bad).append(('file', tok))
    if bad:
        what = {'rule': 'rule %s is not on the decisions page', 'commit': 'commit %s is in neither repo',
                'file': 'the file %s does not exist'}
        return '; '.join(what[k] % v for k, v in bad)
    if not found:
        return ('"%s" names no proof: give a file that exists, a commit, a decision number (R380) or the time of the '
                'reply (14:05)' % short(how, 60))
    return None


def commit_exists(adir, sha):
    repos = [app_repo()]
    srv = server_repo(adir)
    if srv:
        repos.append(srv)
    for r in repos:
        if not Path(r).is_dir():
            continue
        try:
            if subprocess.run(['git', '-C', str(r), 'cat-file', '-e', sha + '^{commit}'], capture_output=True,
                              timeout=30).returncode == 0:
                return True
        except (OSError, subprocess.SubprocessError):
            pass
    return False


def looks_like_path(text):
    if re.match(r'^[a-z][a-z0-9+.-]*://', text, re.I):
        return False
    return bool(re.match(r'^[A-Za-z]:[\\/]', text) or text.startswith(('/', './', '../', '~')) or '/' in text
                or '\\' in text or re.search(r'\.(md|py|json|jsonl|js|mjs|ts|svelte|txt|log|html|csv)$', text))


def as_local_path(text):
    t = os.path.expanduser(text.strip())
    m = re.match(r'^/([A-Za-z])(/.*)?$', t)
    if m:
        t = m.group(1).upper() + ':' + (m.group(2) or '/')
    return Path(t)


def close_entry(adir, eid, state_name, how, by):
    def run():
        entries = read_orders(adir)
        e = find_entry(entries, eid)
        if e is None:
            say('refused: there is no order %s (orders.py open lists them)' % eid)
            return 1
        if e.get('state') in ('done', 'placed'):
            say('refused: %s is already %s (%s)' % (eid, e['state'], e.get('how')))
            return 1
        e['history'] = (e.get('history') or []) + ([{'from': e['state'], 'how': e.get('how'), 'at': e.get('closed_at')}]
                                                   if e.get('state') == 'auto' else [])
        e.update(state=state_name, how=how, closed_at=iso(now_local()), closed_by=by)
        write_orders(adir, entries)
        say('%s is now %s: %s' % (eid, state_name, how))
        return 0
    return locked(adir, run)


def cmd_done(adir, a):
    why = proof_problem(adir, a.how)
    if why:
        say('refused: ' + why)
        return 1
    return close_entry(adir, a.id, 'done', a.how.strip(), 'done')


def cmd_placed(adir, a):
    ref = (a.ref or '').strip()
    why = place_problem(adir, ref)
    if why:
        say('refused: ' + why)
        return 1
    return close_entry(adir, a.id, 'placed', ref, 'placed')


def day_of(at):
    return local(parse_time(at)).date().isoformat()


def counts_for(entries, day):
    typed = {e['msg'] for e in entries if day_of(e['at']) == day}
    orders = [e for e in entries if day_of(e['at']) == day]
    closed = [e for e in entries if e.get('closed_at') and day_of(e['closed_at']) == day]
    return typed, orders, closed


def cmd_page(adir, a):
    got = refresh(adir)
    if got is None:
        return 4
    entries, state = got
    titles = chat_titles(state)
    now = now_local()
    today = now.date().isoformat()
    typed, orders, closed = counts_for(entries, today)
    opened = sorted((e for e in entries if e.get('state') == 'open'), key=lambda e: e['at'])
    over = [e for e in opened if now - parse_time(e['at']) >= dt.timedelta(minutes=OPEN_AFTER_MIN)]
    by = lambda k: sum(1 for e in closed if e.get('state') == k)  # noqa: E731
    out = ['# His orders still open', '',
           'Written %s by orders.py page from the chats\' record files (read only). Nothing here was put into a chat.'
           % now.strftime('%d %b %Y %H:%M'), '',
           '## Today (%s)' % now.strftime('%d %b'), '',
           '- Messages he typed: %d (%d orders: one per reply block)' % (len(typed), len(orders)),
           '- Open for longer than %d min now: %d (all open: %d)' % (OPEN_AFTER_MIN, len(over), len(opened)),
           '- Closed today: done %d, placed %d, closed by themselves %d' % (by('done'), by('placed'), by('auto')), '']
    if not opened:
        out.append('Nothing is open.')
    groups = {}
    for e in opened:
        groups.setdefault(e['chat'], []).append(e)
    for rel in sorted(groups, key=lambda r: groups[r][0]['at']):
        out += ['## %s' % chat_name(rel, titles), '']
        for e in groups[rel]:
            age = (now - parse_time(e['at'])).total_seconds() / 60
            out.append('### %s, %s, open %s (%s)' % (e['id'], when_words(e['at'], now), age_words(age), e['kind']))
            out.append('')
            if e.get('quote'):
                out += ['> ' + l for l in mask(short(e['quote'], 400)).split('\n')]
                out.append('')
            out.append(mask(e['words']) if e.get('words') else '(no words, only the quote)')
            out += ['', 'Close it: `python docs/foundation/autopilot/tools/orders.py done %s --how "<what was done, where '
                    'it can be seen>"` or `python docs/foundation/autopilot/tools/orders.py placed %s --ref <R-number, '
                    'open-work item, weekend-list item or ledger entry>`' % (e['id'], e['id']), '']
    write_atomic(page_path(adir), '\n'.join(out).rstrip() + '\n')
    say('wrote %s: %d open, %d of them for longer than %d min' % (page_path(adir).as_posix(), len(opened), len(over),
                                                                    OPEN_AFTER_MIN))
    return 0


def cmd_stats(adir, a):
    got = refresh(adir)
    if got is None:
        return 4
    entries, state = got
    now = now_local()
    day = a.day or now.date().isoformat()
    try:
        d0 = dt.datetime.fromisoformat(day).replace(tzinfo=now.tzinfo)
    except ValueError:
        say('bad usage: --day "%s" is not a day (write it like 2026-11-13)' % day)
        return 3
    d1 = d0 + dt.timedelta(days=1)
    typed, orders, closed = counts_for(entries, day)
    late = {'act': 0, 'quiet': 0}
    for e in entries:
        start = parse_time(e['at']) + dt.timedelta(minutes=OPEN_AFTER_MIN)
        end = parse_time(e['closed_at']) if e.get('closed_at') else now
        if e.get('closed_by') == 'age':
            continue     # an answer or remark closed by itself is not counted as late
        if start < end and start < d1 and end > d0:
            late['quiet' if e.get('kind') in QUIET_KINDS else 'act'] += 1
    grams = foundation_lines(adir, state, False)
    answered = [e for e in orders if e.get('kind') == 'question'
                and quoted_by(grams, e.get('words') or '', parse_time(e['at']), test=line_is_before, files=('02-decisions.md',))]
    ways = {}
    for e in closed:
        k = e.get('closed_by') or e.get('state')
        ways[k] = ways.get(k, 0) + 1
    say('day %s' % day)
    say('1. messages he typed: %d (%d orders, one per reply block)' % (len(typed), len(orders)))
    say('2. orders open longer than %d min at some time that day: %d questions and orders, %d answers and remarks'
        % (OPEN_AFTER_MIN, late['act'], late['quiet']))
    say('3. questions he asked that an older line of the decisions page already answers (8 of his words in a row): %d%s'
        % (len(answered), (' (' + ', '.join(e['id'] for e in answered[:10]) + ')') if answered else ''))
    say('4. closed that day: done %d, placed %d, by a quote on the foundation %d, by age %d'
        % (ways.get('done', 0), ways.get('placed', 0), ways.get('quote', 0), ways.get('age', 0)))
    say('not counted here (they need reading what the chats replied): his replies that correct or re-ask; the '
        'coordinator\'s own take-backs; its own time corrections; questions the coordinator put to him that the '
        'decisions page already answered (number 3 counts his own questions instead). Number 2 counts orders not closed '
        'in this list within %d min, which is not the same as "no answer in the chat".' % OPEN_AFTER_MIN)
    return 0


def build_parser():
    p = Parser(prog='orders.py', description='The owner\'s orders, kept outside the chats.')
    p.add_argument('--root', help='the autopilot folder (default: AUTOPILOT_DIR or the folder above this tool)')
    sub = p.add_subparsers(dest='cmd', parser_class=Parser)
    s = sub.add_parser('scan', help='read new lines of the chats\' record files; one entry per order')
    s.add_argument('--since', help='ignore what he typed before this time (ISO); the first scan defaults to %d days back'
                   % DEFAULT_SINCE_DAYS)
    s.add_argument('--projects', nargs='+', help='record folder names (each also covers its worktree folders)')
    s = sub.add_parser('open', help='the orders still open, oldest first')
    s.add_argument('--older-than-min', type=int, default=OPEN_AFTER_MIN)
    s = sub.add_parser('done', help='close one order with the proof of what was done')
    s.add_argument('id')
    s.add_argument('--how', required=True)
    s = sub.add_parser('placed', help='close one order by where it was put')
    s.add_argument('id')
    s.add_argument('--ref', required=True)
    sub.add_parser('page', help='write state/orders-open.md')
    s = sub.add_parser('stats', help='the numbers that show after a week whether the list works')
    s.add_argument('--day')
    return p


def main(argv=None):
    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass
    p = build_parser()
    try:
        a = p.parse_args(argv)
    except Usage as e:
        say('bad usage: %s (see --help)' % e)
        return 3
    if not a.cmd:
        p.print_help()
        return 3
    adir = autopilot_dir(a.root)
    try:
        return {'scan': cmd_scan, 'open': cmd_open, 'done': cmd_done, 'placed': cmd_placed, 'page': cmd_page,
                'stats': cmd_stats}[a.cmd](adir, a)
    except Exception as e:  # the tool itself broke: never counts as a pass
        say('the orders tool broke: %s: %s' % (type(e).__name__, e))
        return 4


if __name__ == '__main__':
    sys.exit(main())
