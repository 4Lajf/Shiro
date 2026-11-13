#!/usr/bin/env python
"""The delete guard (guardrail G14): looks at one shell command line before it
runs and refuses a recursive delete that could reach data through a folder link.

  delete_guard.py --shell bash|powershell [--cwd <folder>] [--] "<command line>"
  delete_guard.py --shell bash|powershell [--cwd <folder>]        (the command line on stdin)

Prints one line, "ALLOW: <reason>" (exit 0) or "REFUSE: <reason>" (exit 2).
Bad usage exits 3.

What counts as a recursive delete: rm -r/-R/-rf/-fr/--recursive, rimraf,
find ... -delete, xargs rm -r, Remove-Item -Recurse (and its aliases ri, rm,
rmdir, rd, del, erase), rmdir /s, rd /s, del /s (cmd), git clean with -d and
-f, git worktree remove, shutil.rmtree in python -c or a python here-document,
fs.rmSync/rm/rmdirSync with recursive in node -e,
[System.IO.Directory]::Delete(..., $true), robocopy ... /MIR or /PURGE onto a
folder that exists. Commands inside bash -c, sh -c, eval, cmd /c,
powershell -Command and -EncodedCommand are looked at too.

REFUSE when a target
  (a) holds a folder link or junction anywhere under it (walked with os.scandir,
      never following a link; Windows reparse points are found by
      st_file_attributes),
  (b) is itself a link or junction,
  (c) is a drive root, the root of a git repo (a folder holding a .git folder),
      a .git folder, the server repo's data folder or anything in it, a .local
      folder, the user's home, Claude's folder, or a folder that holds the app
      repo, the server repo, the home or Claude's folder,
  (d) cannot be known for certain: a variable, a wildcard, a command's output,
      paths read from another command, a relative path when the folder the
      command runs in is not known ("write the exact path"),
  or the walk passes 50,000 entries ("too large to check, delete in parts") or
  15 seconds, or a folder cannot be read.
ALLOW everything else: commands that delete nothing recursively, and recursive
deletes of plain folders named exactly that hold no links. A target that does
not exist is allowed (there is nothing to delete).

The guard never raises: any error of its own is a REFUSE that names it. It
never follows a link. It does not see what a script file does when it is run
(python x.py, a .ps1, a .sh): only the command line itself.
The app repo is this repo (AUTOPILOT_APP_REPO overrides); the server repo is
config.local.json's or config.json's server_repo, else AUTOPILOT_SERVER_REPO,
else the folder anime-release-index beside the app repo.
"""
import argparse
import base64
import io
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import time
from pathlib import Path

MAX_ENTRIES = 50000
MAX_SECONDS = 15.0
REPARSE = 0x400       # FILE_ATTRIBUTE_REPARSE_POINT
DIRECTORY = 0x10      # FILE_ATTRIBUTE_DIRECTORY
EXACT = 'write the exact path'

# A command line that matches none of these deletes nothing recursively: it is allowed at once.
QUICK = re.compile(r'(?i)(?:^|[^a-z0-9_-])(?:rm|rmdir|rd|del|erase|ri|remove-item|rimraf|robocopy|rmtree|rmsync|rmdirsync'
                   r'|clean|worktree|-delete|xargs|delete|-e|-ec|-en|-enc|-encodedcommand|eval)(?:$|[^a-z0-9_-])'
                   r'|\brm\(|rmtree\(|::delete')

RM_ALIASES_PS = {'remove-item', 'ri', 'rm', 'rmdir', 'rd', 'del', 'erase'}
SHELL_PREFIXES = {'sudo', 'command', 'builtin', 'exec', 'nohup', 'time', 'nice', 'env', 'stdbuf', 'timeout'}
PS_VALUE_PARAMS = {'filter', 'include', 'exclude', 'credential', 'stream', 'erroraction', 'ea', 'warningaction', 'wa',
                   'informationaction', 'infa', 'errorvariable', 'ev', 'outvariable', 'ov', 'outbuffer', 'ob',
                   'pipelinevariable', 'pv', 'warningvariable', 'wv', 'informationvariable', 'iv'}


class Refuse(Exception):
    pass


class Word:
    __slots__ = ('text', 'dynamic', 'glob', 'quoted')

    def __init__(self, text='', dynamic=False, glob=False, quoted=False):
        self.text, self.dynamic, self.glob, self.quoted = text, dynamic, glob, quoted

    def __repr__(self):
        return 'Word(%r%s%s)' % (self.text, ' dyn' if self.dynamic else '', ' glob' if self.glob else '')


class Segment:
    def __init__(self, pipe_index=0):
        self.words = []
        self.heredocs = []
        self.pipe_index = pipe_index


# ---- where things are ----

def tools_dir():
    return Path(__file__).resolve().parent


def autopilot_dir():
    env = os.environ.get('AUTOPILOT_DIR')
    return Path(env) if env else tools_dir().parent


def read_config():
    cfg = {}
    for name in ('config.json', 'config.local.json'):
        p = autopilot_dir() / name
        try:
            if p.exists():
                with io.open(str(p), encoding='utf-8') as f:
                    part = json.load(f)
                if isinstance(part, dict):
                    cfg.update({k: v for k, v in part.items() if v not in (None, '')})
        except (ValueError, OSError):
            pass
    return cfg


def norm(p):
    return os.path.normcase(os.path.abspath(str(p))).rstrip('\\/') or os.path.normcase(os.path.abspath(str(p)))


def protected_places():
    """{normalised path: plain name} of the places nothing may delete, or delete a folder that holds them."""
    cfg = read_config()
    app = os.environ.get('AUTOPILOT_APP_REPO') or str(tools_dir().parents[3])
    server = cfg.get('server_repo') or os.environ.get('AUTOPILOT_SERVER_REPO') or ''
    if not server:
        guess = Path(app).parent / 'anime-release-index'
        if guess.is_dir():
            server = str(guess)
    home = str(Path.home())
    claude = cfg.get('claude_home') or os.environ.get('CLAUDE_CONFIG_DIR') or str(Path(home) / '.claude')
    places = {norm(app): 'the app repo', norm(home): 'your home folder', norm(claude): "Claude's folder"}
    for h in (os.environ.get('USERPROFILE'), os.environ.get('HOME')):
        if h and os.path.isabs(h):
            places.setdefault(norm(h), 'your home folder')
    data = None
    if server:
        places[norm(server)] = 'the server repo'
        data = norm(Path(server) / 'data')
    for p, name in list(places.items()):          # each place also by its real path (a place named through a folder link)
        try:
            places.setdefault(norm(os.path.realpath(p)), name)
        except (OSError, ValueError):
            pass
    return places, data


# ---- turning a word into a path ----

def bash_path(text):
    """Git Bash forms: /d/x -> D:/x; other absolute MSYS paths (/tmp, /usr) through cygpath."""
    m = re.match(r'^/([A-Za-z])(/.*)?$', text)
    if m and os.name == 'nt':
        return m.group(1).upper() + ':' + (m.group(2) or '/')
    if text.startswith('/') and not text.startswith('//') and os.name == 'nt':
        exe = shutil.which('cygpath')
        if not exe:
            raise Refuse('the path "%s" is a Git Bash path this guard cannot translate; %s' % (text, EXACT))
        try:
            r = subprocess.run([exe, '-m', text], capture_output=True, text=True, timeout=5)
        except (OSError, subprocess.TimeoutExpired):
            raise Refuse('the path "%s" could not be translated; %s' % (text, EXACT))
        out = r.stdout.strip()
        if r.returncode != 0 or not out:
            raise Refuse('the path "%s" could not be translated; %s' % (text, EXACT))
        return out
    return text


def resolve(word, ctx):
    """The absolute path a word names, or Refuse when it cannot be known for certain."""
    if word.dynamic:
        raise Refuse('the path "%s" holds a variable or a command\'s output; %s' % (word.text, EXACT))
    if word.glob:
        raise Refuse('the path "%s" holds a wildcard; %s' % (word.text, EXACT))
    t = word.text
    if not t.strip():
        raise Refuse('an empty path was given; %s' % EXACT)
    if t == '~' or t.startswith('~/') or t.startswith('~\\'):
        t = str(Path.home()) + t[1:]
    elif t.startswith('~'):
        raise Refuse('the path "%s" names another user\'s home; %s' % (word.text, EXACT))
    if ctx['shell'] == 'bash':
        if t.strip('/') == '':
            raise Refuse('"%s" is the root of the whole file system' % word.text)
        t = bash_path(t)
    if not os.path.isabs(t):
        if re.match(r'^[A-Za-z]:(?![\\/])', t):
            raise Refuse('the path "%s" is relative to a drive\'s own current folder; %s' % (word.text, EXACT))
        if ctx['cwd'] is None:
            raise Refuse('the path "%s" is relative and the folder the command runs in is not known; %s' % (word.text, EXACT))
        t = os.path.join(ctx['cwd'], t)
    return os.path.abspath(t)


# ---- the checks on one target ----

def is_link(path):
    """True for a symbolic link or a Windows junction (or any other folder reparse point)."""
    try:
        st = os.lstat(path)
    except OSError:
        return False
    if stat.S_ISLNK(st.st_mode):
        return True
    attrs = getattr(st, 'st_file_attributes', 0)
    return bool(attrs & REPARSE)


def check_target(path, ctx, kind):
    """Raises Refuse when deleting path recursively is not safe; returns a short note otherwise."""
    shown = path.replace('\\', '/')
    if not os.path.lexists(path):
        return '%s does not exist' % shown
    if is_link(path):
        raise Refuse('%s is itself a folder link; remove only the link (rmdir on Windows, unlink in Git Bash), never with a recursive delete' % shown)
    n = norm(path)
    drive, rest = os.path.splitdrive(os.path.abspath(path))
    if rest in ('', '/', '\\') or (not drive and os.path.abspath(path) == os.sep):
        raise Refuse('%s is a drive root' % shown)
    base = os.path.basename(n)
    if base == '.git':
        raise Refuse('%s is a .git folder (the history of a repo)' % shown)
    if base == '.local':
        raise Refuse('%s is a .local folder; delete only named folders inside it' % shown)
    places, data = ctx['places']
    # the path as written and its real path: a folder link above it (D:/Projekty leading to the repos on another PC)
    # must not hide a protected place
    forms = [n]
    try:
        real = norm(os.path.realpath(path))
        if real != n:
            forms.append(real)
    except (OSError, ValueError):
        pass
    datas = [d for d in ([data] + ([norm(os.path.realpath(data))] if data else [])) if d]
    for m in forms:
        if m in places:
            raise Refuse('%s is %s' % (shown, places[m]))
        for p, name in places.items():
            if p.startswith(m + os.sep) or (m.endswith(os.sep) and p.startswith(m)):
                raise Refuse('%s holds %s' % (shown, name))
        for d in datas:
            if m == d or m.startswith(d + os.sep):
                raise Refuse('%s is the server repo\'s data folder or inside it' % shown)
            if d.startswith(m + os.sep):
                raise Refuse('%s holds the server repo\'s data folder' % shown)
    if kind != 'worktree' and os.path.isdir(os.path.join(path, '.git')) and not is_link(os.path.join(path, '.git')):
        raise Refuse('%s is the root of a git repo' % shown)
    if not os.path.isdir(path):
        return '%s is a file' % shown
    walk(path, ctx)
    return '%s holds no links' % shown


def walk(top, ctx):
    stack = [top]
    while stack:
        d = stack.pop()
        try:
            it = os.scandir(d)
        except OSError as e:
            raise Refuse('could not look inside %s (%s); delete it by hand after checking it' % (d.replace('\\', '/'), type(e).__name__))
        with it:
            for entry in it:
                ctx['budget'][0] += 1
                if ctx['budget'][0] > ctx['max_entries']:
                    raise Refuse('too large to check (more than %d entries), delete in parts' % ctx['max_entries'])
                if ctx['budget'][0] % 2000 == 0 and time.monotonic() > ctx['deadline']:
                    raise Refuse('too large to check in %d seconds, delete in parts' % MAX_SECONDS)
                try:
                    st = entry.stat(follow_symlinks=False)
                except OSError as e:
                    raise Refuse('could not read %s (%s)' % (entry.path.replace('\\', '/'), type(e).__name__))
                attrs = getattr(st, 'st_file_attributes', 0)
                if entry.is_symlink() or attrs & REPARSE:
                    folder = bool(attrs & DIRECTORY)
                    if not folder and entry.is_symlink():
                        try:
                            folder = os.path.isdir(entry.path)  # a stat of where it points; nothing is walked there
                        except OSError:
                            folder = False
                    if folder:
                        raise Refuse('%s holds a folder link at %s; unlink it first (rmdir on Windows, unlink in Git Bash), then delete'
                                     % (top.replace('\\', '/'), entry.path.replace('\\', '/')))
                    continue  # a link to a file: deleting it deletes only the link
                if stat.S_ISDIR(st.st_mode):
                    stack.append(entry.path)


# ---- one decision for a list of targets ----

def targets_ok(words, ctx, what, kind='plain'):
    if not words:
        raise Refuse('%s names no path (the paths come from elsewhere); %s' % (what, EXACT))
    notes = []
    for w in words:
        notes.append(check_target(resolve(w, ctx), ctx, kind))
    ctx['notes'].append('%s: %s' % (what, '; '.join(notes)))


# ---- bash ----

def split_bash(text):
    """Segments of simple commands. Quotes are removed; a word knows whether it holds $, a backtick or a wildcard."""
    segs, seg = [], Segment()
    w, in_word = Word(), False
    pending_heredocs = []
    i, n = 0, len(text)
    pipe = 0

    def end_word():
        nonlocal w, in_word
        if in_word:
            seg.words.append(w)
        w, in_word = Word(), False

    def end_seg(new_pipe):
        nonlocal seg, pipe
        end_word()
        if seg.words or seg.heredocs:
            segs.append(seg)
        pipe = new_pipe
        seg = Segment(pipe)

    while i < n:
        c = text[i]
        if c == '\n':
            end_word()
            # here-document bodies start on the next line
            j = i + 1
            for owner, delim, strip_tabs in pending_heredocs:
                body = []
                while j < n:
                    k = text.find('\n', j)
                    line = text[j:] if k < 0 else text[j:k]
                    j = n if k < 0 else k + 1
                    if (line.lstrip('\t') if strip_tabs else line) == delim:
                        break
                    body.append(line)
                owner.heredocs.append('\n'.join(body))
            pending_heredocs = []
            i = j
            end_seg(0)
            continue
        if c in ' \t\r':
            end_word()
            i += 1
            continue
        if c == '#' and not in_word:
            k = text.find('\n', i)
            i = n if k < 0 else k
            continue
        if c == '\\':
            if i + 1 < n and text[i + 1] == '\n':
                i += 2
                continue
            if i + 1 < n:
                w.text += text[i + 1]
                in_word = True
            i += 2
            continue
        if c == "'":
            k = text.find("'", i + 1)
            k = n if k < 0 else k
            w.text += text[i + 1:k]
            w.quoted, in_word = True, True
            i = k + 1
            continue
        if c == '"':
            j = i + 1
            while j < n and text[j] != '"':
                if text[j] == '\\' and j + 1 < n:
                    if text[j + 1] in '$`"\\':
                        w.text += text[j + 1]
                        j += 2
                        continue
                if text[j] in '$`':
                    w.dynamic = True
                w.text += text[j]
                j += 1
            w.quoted, in_word = True, True
            i = j + 1
            continue
        if c == '$' or c == '`':
            w.dynamic, in_word = True, True
            if c == '`':
                k = text.find('`', i + 1)
                k = n if k < 0 else k
                w.text += text[i:k + 1]
                i = k + 1
                continue
            if i + 1 < n and text[i + 1] in '({':
                close = ')' if text[i + 1] == '(' else '}'
                depth, j = 0, i + 1
                while j < n:
                    if text[j] == text[i + 1]:
                        depth += 1
                    elif text[j] == close:
                        depth -= 1
                        if depth == 0:
                            break
                    j += 1
                w.text += text[i:j + 1]
                i = j + 1
                continue
            w.text += c
            i += 1
            continue
        if c in '*?[':
            w.glob, in_word = True, True
            w.text += c
            i += 1
            continue
        if c == '{' and in_word is False and i + 1 < n and text[i + 1] in ' \t\n':
            i += 1  # a { ... } group: its commands are read as they come
            continue
        if c == '}' and not in_word:
            end_seg(0)
            i += 1
            continue
        if c == '{':
            k = text.find('}', i)
            if k > 0 and ',' in text[i:k]:
                w.glob = True
            w.text += c
            in_word = True
            i += 1
            continue
        if c in '()':
            end_seg(0)
            i += 1
            continue
        if c == ';':
            end_seg(0)
            i += 2 if text[i:i + 2] == ';;' else 1
            continue
        if c == '&':
            if text[i:i + 2] == '&&':
                end_seg(0)
                i += 2
                continue
            if text[i:i + 2] != '&>':
                end_seg(0)
                i += 1
                continue
        if c == '|':
            if text[i:i + 2] == '||':
                end_seg(0)
                i += 2
            else:
                end_seg(pipe + 1)
                i += 2 if text[i:i + 2] == '|&' else 1
            continue
        if c in '<>' or (c == '&' and text[i:i + 2] == '&>'):
            if in_word and w.text.isdigit():
                w, in_word = Word(), False  # the fd number of 2> belongs to the redirection
            else:
                end_word()
            if text[i:i + 3] == '<<<':
                i += 3
                kind = 'word'
            elif text[i:i + 2] == '<<':
                i += 2
                strip_tabs = text[i:i + 1] == '-'
                if strip_tabs:
                    i += 1
                while i < n and text[i] in ' \t':
                    i += 1
                m = re.match(r'''(['"]?)([^\s'";&|<>()]+)\1''', text[i:])
                delim = m.group(2) if m else ''
                i += m.end() if m else 0
                pending_heredocs.append((seg, delim, strip_tabs))
                continue
            else:
                i += 1
                while i < n and text[i] in '<>&|':
                    i += 1
                kind = 'word'
            while i < n and text[i] in ' \t':
                i += 1
            # the redirection's target word is read and dropped
            m = re.match(r'''("[^"]*"|'[^']*'|[^\s;&|<>()]+)''', text[i:])
            if m:
                i += m.end()
            continue
        w.text += c
        in_word = True
        i += 1
    end_seg(0)
    return segs


def strip_prefixes(words):
    ws = list(words)
    while ws:
        t = ws[0].text
        if re.match(r'^[A-Za-z_][A-Za-z0-9_]*=', t) and not ws[0].quoted:
            ws = ws[1:]
            continue
        if t in SHELL_PREFIXES:
            ws = ws[1:]
            if t == 'env':
                while ws and (ws[0].text.startswith('-') or '=' in ws[0].text):
                    ws = ws[1:]
            if t == 'timeout':
                while ws and (ws[0].text.startswith('-') or re.match(r'^\d', ws[0].text)):
                    ws = ws[1:]
            if t in ('nice', 'stdbuf'):
                while ws and ws[0].text.startswith('-'):
                    ws = ws[1:]
            continue
        break
    return ws


def prog_name(text):
    t = re.split(r'[\\/]', text)[-1].lower()
    for ext in ('.exe', '.cmd', '.bat'):
        if t.endswith(ext):
            t = t[:-len(ext)]
    return t


def bash_segment(seg, ctx):
    ws = strip_prefixes(seg.words)
    if not ws:
        return
    name = prog_name(ws[0].text)
    args = ws[1:]
    if name in ('cd', 'pushd'):
        go_to(args[0] if args else Word('~'), ctx)
    elif name == 'rm':
        recursive, targets, opts_done = False, [], False
        for a in args:
            t = a.text
            if not opts_done and t == '--':
                opts_done = True
            elif not opts_done and t.startswith('--') and not a.quoted:
                recursive = recursive or t == '--recursive'
            elif not opts_done and t.startswith('-') and len(t) > 1 and not a.quoted:
                recursive = recursive or 'r' in t[1:] or 'R' in t[1:]
            else:
                targets.append(a)
        if recursive:
            targets_ok(targets, ctx, 'rm -r')
    elif name == 'rimraf':
        targets_ok([a for a in args if not a.text.startswith('-')], ctx, 'rimraf')
    elif name in ('npx', 'pnpx', 'bunx') or (name in ('pnpm', 'yarn') and args and args[0].text in ('dlx', 'exec')):
        rest = args if name in ('npx', 'pnpx', 'bunx') else args[1:]
        rest = [a for a in rest if not a.text.startswith('-')]
        if rest and prog_name(rest[0].text) == 'rimraf':
            targets_ok([a for a in rest[1:]], ctx, 'rimraf')
    elif name == 'find':
        texts = [a.text for a in args]
        deletes = '-delete' in texts
        for k, t in enumerate(texts):
            if t in ('-exec', '-execdir', '-ok', '-okdir') and k + 1 < len(texts):
                sub = prog_name(texts[k + 1])
                flags = ''.join(x for x in texts[k + 2:] if x.startswith('-'))
                if (sub == 'rm' and ('r' in flags or 'R' in flags)) or sub == 'rimraf' or sub == 'rmdir':
                    deletes = True
        if deletes:
            paths = []
            for a in args:
                if a.text.startswith('-') or a.text in ('(', '!', ')') and not a.quoted:
                    break
                paths.append(a)
            targets_ok(paths or [Word('.')], ctx, 'find with delete')
    elif name == 'xargs':
        rest = [a.text for a in args]
        for k, t in enumerate(rest):
            p = prog_name(t)
            if p == 'rimraf' or (p == 'rm' and any(x.startswith('-') and ('r' in x[1:] or 'R' in x[1:] or x == '--recursive') for x in rest[k + 1:])):
                raise Refuse('xargs feeds paths from another command into a recursive delete; %s' % EXACT)
            if p in ('sh', 'bash'):
                raise Refuse('xargs runs a shell whose commands cannot be checked; %s' % EXACT)
    elif name == 'git':
        git_segment(args, ctx)
    elif name == 'cmd':
        cmd_from_words(args, ctx)
    elif name in ('powershell', 'pwsh'):
        powershell_from_words(args, ctx)
    elif name in ('bash', 'sh', 'zsh', 'dash'):
        for k, a in enumerate(args):
            if a.text == '-c' or (a.text.startswith('-') and not a.text.startswith('--') and 'c' in a.text[1:]):
                if k + 1 < len(args):
                    if args[k + 1].dynamic:
                        if QUICK.search(args[k + 1].text):
                            raise Refuse('a shell is given a command built from variables; %s' % EXACT)
                    decide_text(args[k + 1].text, 'bash', ctx)
                break
    elif name == 'eval':
        decide_text(' '.join(a.text for a in args), 'bash', ctx)
    elif name in ('python', 'python3', 'py', 'pythonw'):
        python_args(args, seg.heredocs, ctx)
    elif name in ('node', 'bun', 'deno'):
        node_args(args, ctx)
    elif name == 'robocopy':
        robocopy(args, ctx)


def go_to(word, ctx):
    try:
        ctx['cwd'] = resolve(word, ctx) if word.text != '-' else None
    except Refuse:
        ctx['cwd'] = None


# ---- git ----

def repo_top(start):
    d = os.path.abspath(start)
    while True:
        if os.path.exists(os.path.join(d, '.git')):
            return d
        parent = os.path.dirname(d)
        if parent == d:
            return None
        d = parent


def git_segment(args, ctx):
    k, here = 0, ctx['cwd']
    while k < len(args):
        t = args[k].text
        if t == '-C' and k + 1 < len(args):
            try:
                base = dict(ctx)
                base['cwd'] = here
                here = resolve(args[k + 1], base)
            except Refuse:
                here = None
            k += 2
            continue
        if t in ('-c', '--git-dir', '--work-tree', '--namespace') and k + 1 < len(args):
            k += 2
            continue
        if t.startswith('-'):
            k += 1
            continue
        break
    if k >= len(args):
        return
    sub, rest = args[k].text, args[k + 1:]
    local = dict(ctx)
    local['cwd'] = here
    if sub == 'clean':
        flags, paths, after = '', [], False
        for a in rest:
            if after or not a.text.startswith('-'):
                paths.append(a)
            elif a.text == '--':
                after = True
            elif a.text.startswith('--'):
                flags += {'--force': 'f', '--dry-run': 'n', '--interactive': 'i'}.get(a.text.split('=')[0], '')
            else:
                flags += a.text[1:]
        if 'd' in flags and 'f' in flags and 'n' not in flags and 'i' not in flags:
            if not paths:
                if here is None:
                    raise Refuse('git clean -d would delete untracked folders in a repo whose folder is not known; %s' % EXACT)
                top = repo_top(here)
                if top is None:
                    raise Refuse('git clean -d runs outside a repo the guard can find; %s' % EXACT)
                raise Refuse('git clean -d -f on the whole repo %s; name the exact folders to clean' % top.replace('\\', '/'))
            targets_ok(paths, local, 'git clean')
    elif sub == 'worktree' and rest and rest[0].text == 'remove':
        paths = [a for a in rest[1:] if not a.text.startswith('-')]
        targets_ok(paths, local, 'git worktree remove', kind='worktree')


# ---- robocopy ----

def robocopy(args, ctx):
    pos, opts = [], set()
    for a in args:
        t = a.text
        if not a.quoted and re.match(r'^(?:/{1,2}|-)[A-Za-z]+(?::\S*)?$', t):
            opts.add(re.sub(r'^(?:/{1,2}|-)', '', t).split(':')[0].lower())
        else:
            pos.append(a)
    if not ({'mir', 'purge'} & opts):
        return
    if len(pos) < 2:
        raise Refuse('robocopy /MIR without a clear destination; %s' % EXACT)
    dest = resolve(pos[1], ctx)
    if not os.path.lexists(dest):
        ctx['notes'].append('robocopy /MIR: %s does not exist yet' % dest.replace('\\', '/'))
        return
    ctx['notes'].append('robocopy /MIR onto ' + check_target(dest, ctx, 'plain'))


# ---- python and node code given on the command line ----

STR_LIT = r"(?P<pre>[rRuUbBfF]{0,2})(?P<q>'''|\"\"\"|'|\")(?P<s>.*?)(?<!\\)(?P=q)"


def literal_targets(code, call_rx, what, ctx):
    for m in re.finditer(call_rx, code):
        tail = code[m.end():]
        lm = re.match(r'\s*' + STR_LIT + r'\s*[,)]', tail, re.S)
        if not lm or 'f' in lm.group('pre').lower():
            raise Refuse('%s is given a path that is worked out by the code; %s' % (what, EXACT))
        s = lm.group('s')
        if 'r' not in lm.group('pre').lower():
            s = s.replace('\\\\', '\\')
        word = Word(s)
        local = dict(ctx)
        local['shell'] = 'powershell'  # a plain Windows or relative path: no Git Bash forms
        targets_ok([word], local, what)


def python_code(code, ctx):
    if re.search(r'rmtree\s*\(', code):
        literal_targets(code, r'rmtree\s*\(', 'shutil.rmtree', ctx)


def python_args(args, heredocs, ctx):
    for k, a in enumerate(args):
        if a.text == '-c' and k + 1 < len(args):
            if args[k + 1].dynamic and 'rmtree' in args[k + 1].text:
                raise Refuse('python -c with shutil.rmtree built from shell variables; %s' % EXACT)
            python_code(args[k + 1].text, ctx)
            return
        if not a.text.startswith('-'):
            return  # a script file: what it does is not on the command line
    for body in heredocs:
        python_code(body, ctx)


def node_args(args, ctx):
    for k, a in enumerate(args):
        if a.text in ('-e', '--eval', '-p', '--print') and k + 1 < len(args):
            code = args[k + 1].text
            if re.search(r'recursive\s*:\s*true', code):
                literal_targets(code, r'\b(?:rmSync|rmdirSync|rm|rmdir)\s*\(', 'a recursive delete in node', ctx)
            return


# ---- cmd ----

def split_cmd(text):
    segs, cur, i, quote = [], '', 0, False
    while i < len(text):
        c = text[i]
        if c == '"':
            quote = not quote
            cur += c
        elif not quote and c in '&|\n':
            segs.append(cur)
            cur = ''
            if text[i:i + 2] in ('&&', '||'):
                i += 1
        elif not quote and c == '^' and i + 1 < len(text):
            cur += text[i + 1]
            i += 1
        else:
            cur += c
        i += 1
    segs.append(cur)
    out = []
    for s in segs:
        words = []
        for m in re.finditer(r'"([^"]*)"?|([^\s"]+)', s):
            t = m.group(1) if m.group(1) is not None else m.group(2)
            words.append(Word(t, dynamic=bool(re.search(r'%[^%\s]+%|![^!\s]+!', t)), glob=bool(re.search(r'[*?]', t)),
                              quoted=m.group(1) is not None))
        if words:
            out.append(words)
    return out


def cmd_text(text, ctx):
    local = dict(ctx)
    local['shell'] = 'cmd'
    for words in split_cmd(text):
        name = prog_name(words[0].text)
        args = words[1:]
        sw, plain = set(), []
        for a in args:
            if not a.quoted and re.fullmatch(r'(?:/+[A-Za-z?](?::\S*)?)+', a.text):
                sw.update(x.lower() for x in re.findall(r'/+([A-Za-z?])', a.text))  # /s/q is /s and /q
            else:
                plain.append(a)
        if name == 'cd' or name == 'chdir' or name == 'pushd':
            if plain:
                go_to(Word(' '.join(a.text for a in plain)), local)
        elif name in ('rd', 'rmdir') and 's' in sw:
            targets_ok(plain, local, 'rmdir /s')
        elif name in ('del', 'erase') and 's' in sw:
            targets_ok(plain, local, 'del /s')
        elif name == 'robocopy':
            robocopy(args, local)
        elif name == 'cmd':
            cmd_from_words(args, local)
        elif name in ('powershell', 'pwsh'):
            powershell_from_words(args, local)
        elif name == 'git':
            git_segment(args, local)


def cmd_from_words(args, ctx):
    for k, a in enumerate(args):
        if re.match(r'^/+[cCkK]$', a.text):
            rest = args[k + 1:]
            if any(w.dynamic for w in rest) and QUICK.search(' '.join(w.text for w in rest)):
                raise Refuse('cmd is given a command built from variables; %s' % EXACT)
            text = ' '.join(('"%s"' % w.text) if (w.quoted and ' ' in w.text and len(rest) > 1) else w.text for w in rest)
            cmd_text(text, ctx)
            return


# ---- PowerShell ----

def split_ps(text):
    segs, seg = [], Segment()
    w, in_word = Word(), False
    i, n, pipe = 0, len(text), 0

    def end_word():
        nonlocal w, in_word
        if in_word:
            seg.words.append(w)
        w, in_word = Word(), False

    def end_seg(new_pipe):
        nonlocal seg, pipe
        end_word()
        if seg.words:
            segs.append(seg)
        pipe = new_pipe
        seg = Segment(pipe)

    while i < n:
        c = text[i]
        if c in ' \t\r':
            end_word()
            i += 1
            continue
        if c == '\n' or c == ';' or c in '{}':
            end_seg(0)
            i += 1
            continue
        if c == '#' and not in_word:
            k = text.find('\n', i)
            i = n if k < 0 else k
            continue
        if text[i:i + 2] == '<#':
            k = text.find('#>', i)
            i = n if k < 0 else k + 2
            continue
        if c == '`':
            if i + 1 < n and text[i + 1] == '\n':
                i += 2
                continue
            if i + 1 < n:
                w.text += text[i + 1]
                in_word = True
            i += 2
            continue
        if text[i:i + 2] in ("@'", '@"') and not in_word:
            q = text[i + 1]
            k = text.find('\n' + q + '@', i)
            k = n if k < 0 else k
            body = text[i + 2:k]
            w = Word(body.lstrip('\r\n'), dynamic=(q == '"' and '$' in body), quoted=True)
            in_word = True
            i = k + 3
            continue
        if c == "'":
            j = i + 1
            while j < n:
                if text[j] == "'" and text[j + 1:j + 2] == "'":
                    w.text += "'"
                    j += 2
                    continue
                if text[j] == "'":
                    break
                w.text += text[j]
                j += 1
            w.quoted, in_word = True, True
            i = j + 1
            continue
        if c == '"':
            j = i + 1
            while j < n and text[j] != '"':
                if text[j] == '`' and j + 1 < n:
                    w.text += text[j + 1]
                    j += 2
                    continue
                if text[j] == '$' and j + 1 < n and re.match(r'[\w{(:]', text[j + 1]):
                    w.dynamic = True
                w.text += text[j]
                j += 1
            w.quoted, in_word = True, True
            i = j + 1
            continue
        if c in '$@' and (c == '$' or text[i + 1:i + 2] == '('):
            w.dynamic, in_word = True, True
            if i + 1 < n and text[i + 1] == '(' or (c == '@' and text[i + 1:i + 2] == '('):
                start = i + 1
                depth, j = 0, start
                while j < n:
                    if text[j] == '(':
                        depth += 1
                    elif text[j] == ')':
                        depth -= 1
                        if depth == 0:
                            break
                    j += 1
                w.text += text[i:j + 1]
                i = j + 1
                continue
            w.text += c
            i += 1
            continue
        if c == '(':
            depth, j = 0, i
            while j < n:
                if text[j] == '(':
                    depth += 1
                elif text[j] == ')':
                    depth -= 1
                    if depth == 0:
                        break
                j += 1
            w.text += text[i:j + 1]
            w.dynamic, in_word = True, True
            i = j + 1
            continue
        if c in '*?[':
            w.glob, in_word = True, True
            w.text += c
            i += 1
            continue
        if c == ',':
            end_word()
            i += 1
            continue
        if c == '|':
            if text[i:i + 2] == '||':
                end_seg(0)
                i += 2
            else:
                end_seg(pipe + 1)
                i += 1
            continue
        if c == '&' and text[i:i + 2] == '&&':
            end_seg(0)
            i += 2
            continue
        if c == '&' and not in_word:
            end_word()
            i += 1
            continue
        if c == '>' or (c in '*0123456789' and text[i + 1:i + 2] == '>' and not in_word):
            end_word()
            while i < n and text[i] in '*0123456789>&':
                i += 1
            while i < n and text[i] in ' \t':
                i += 1
            m = re.match(r'''("[^"]*"|'[^']*'|[^\s;|&<>(){}]+)''', text[i:])
            if m:
                i += m.end()
            continue
        w.text += c
        in_word = True
        i += 1
    end_seg(0)
    return segs


def ps_param(word):
    """For an unquoted -Name or -Name:value: (name lower, value or None); else None."""
    if word.quoted or not word.text.startswith('-') or len(word.text) < 2 or word.text[1].isdigit():
        return None
    body = word.text[1:]
    if ':' in body:
        name, value = body.split(':', 1)
        return name.lower(), value
    return body.lower(), None


def ps_segment(seg, prior, ctx):
    ws = list(seg.words)
    while ws and ws[0].text in ('&', '.') and not ws[0].quoted:
        ws = ws[1:]
    if not ws:
        return
    name = prog_name(ws[0].text.split('\\')[-1]) if not ws[0].dynamic else ''
    args = ws[1:]
    if name in ('cd', 'sl', 'set-location', 'chdir', 'push-location', 'pushd'):
        target = None
        k = 0
        while k < len(args):
            p = ps_param(args[k])
            if p and ('path'.startswith(p[0]) or 'literalpath'.startswith(p[0]) or p[0] == 'lp'):
                target = Word(p[1]) if p[1] else (args[k + 1] if k + 1 < len(args) else None)
                k += 2
                continue
            if p is None and target is None:
                target = args[k]
            k += 1
        go_to(target or Word('~'), ctx)
    elif name in RM_ALIASES_PS:
        recursive, whatif, targets, k = False, False, [], 0
        while k < len(args):
            a = args[k]
            p = ps_param(a)
            if p:
                pname, value = p
                if len(pname) >= 1 and 'recurse'.startswith(pname):
                    recursive = value is None or value.strip().lower() not in ('$false', '0')
                elif 'whatif'.startswith(pname) and len(pname) >= 2:
                    whatif = value is None or value.strip().lower() not in ('$false', '0')
                elif pname in ('lp', 'pspath') or (len(pname) >= 2 and 'path'.startswith(pname)) or 'literalpath'.startswith(pname):
                    if value is not None:
                        targets.append(Word(value))
                    elif k + 1 < len(args):
                        targets.append(args[k + 1])
                        k += 1
                elif pname in PS_VALUE_PARAMS and value is None:
                    k += 1
            elif re.match(r'^/+[A-Za-z]$', a.text) and not a.quoted:
                if a.text[-1] in 'sS':
                    recursive = True  # cmd's habit, rmdir /s /q, typed in PowerShell
            else:
                targets.append(a)
            k += 1
        if whatif:
            return
        upstream_recurse = any(ps_param(x) and len(ps_param(x)[0]) >= 1 and 'recurse'.startswith(ps_param(x)[0])
                               for words in prior for x in words)
        if seg.pipe_index > 0 and not targets and (recursive or upstream_recurse):
            raise Refuse('Remove-Item takes its paths from a search through subfolders; %s' % EXACT)
        if recursive:
            targets_ok(targets, ctx, 'Remove-Item -Recurse')
    elif name == 'cmd':
        cmd_from_words(args, ctx)
    elif name in ('powershell', 'pwsh'):
        powershell_from_words(args, ctx)
    elif name in ('bash', 'sh'):
        for k, a in enumerate(args):
            if a.text == '-c' and k + 1 < len(args):
                local = dict(ctx)
                local['shell'] = 'bash'
                decide_text(args[k + 1].text, 'bash', local)
                break
    elif name == 'git':
        git_segment(args, ctx)
    elif name in ('python', 'python3', 'py', 'pythonw'):
        python_args(args, [], ctx)
    elif name == 'node':
        node_args(args, ctx)
    elif name == 'robocopy':
        robocopy(args, ctx)


def powershell_from_words(args, ctx):
    for k, a in enumerate(args):
        p = ps_param(a)
        if not p:
            continue
        pname = p[0]
        if pname in ('command', 'c', 'co', 'com', 'comm', 'comma', 'comman'):
            text = ' '.join(w.text for w in args[k + 1:])
            local = dict(ctx)
            local['shell'] = 'powershell'
            decide_text(text, 'powershell', local)
            return
        if pname in ('encodedcommand', 'e', 'ec', 'en', 'enc', 'enco', 'encod', 'encode', 'encoded', 'encodedc') and k + 1 < len(args):
            try:
                text = base64.b64decode(args[k + 1].text).decode('utf-16-le')
            except Exception:  # noqa: BLE001
                raise Refuse('powershell is given an encoded command the guard cannot read; write the command plainly')
            local = dict(ctx)
            local['shell'] = 'powershell'
            decide_text(text, 'powershell', local)
            return
        if pname in ('file', 'f'):
            return


def ps_dotnet(text, ctx):
    for m in re.finditer(r'(?i)Directory\]::Delete\s*\(', text):
        tail = text[m.end():]
        lm = re.match(r'''\s*(?:'((?:[^']|'')*)'|"([^"`$]*)")\s*,\s*\$true\s*\)''', tail, re.I)
        if lm:
            path = lm.group(1).replace("''", "'") if lm.group(1) is not None else lm.group(2)
            if not os.path.isabs(path):
                raise Refuse('Directory.Delete is given a relative path; .NET reads it from another folder than PowerShell; %s' % EXACT)
            targets_ok([Word(path)], ctx, 'Directory.Delete')
        elif re.match(r'[^)]*,\s*\$true', tail, re.I) or not re.match(r'''\s*(?:'[^']*'|"[^"]*")\s*\)''', tail):
            raise Refuse('Directory.Delete with subfolders on a path the guard cannot read; %s' % EXACT)
    if re.search(r'(?i)\.Delete\s*\(\s*\$true\s*\)', text):
        raise Refuse('a folder object is deleted with its subfolders (.Delete($true)); %s' % EXACT)


# ---- the whole decision ----

def decide_text(text, shell, ctx):
    if not QUICK.search(text):
        return
    if shell == 'bash':
        for seg in split_bash(text):
            bash_segment(seg, ctx)
    else:
        ps_dotnet(text, ctx)
        prior = []
        for seg in split_ps(text):
            if seg.pipe_index == 0:
                prior = []
            ps_segment(seg, prior, ctx)
            prior.append(seg.words)


def decide(command, shell='bash', cwd=None, max_entries=MAX_ENTRIES):
    """(True, reason) to allow, (False, reason) to refuse. Never raises."""
    try:
        if not isinstance(command, str):
            return False, 'the command is not text'
        if shell not in ('bash', 'powershell'):
            return False, 'unknown shell "%s"' % shell
        if not QUICK.search(command):
            return True, 'not a recursive delete'
        ctx = {'shell': shell, 'cwd': os.path.abspath(cwd) if cwd else os.getcwd(), 'places': protected_places(),
               'budget': [0], 'max_entries': max_entries, 'deadline': time.monotonic() + MAX_SECONDS, 'notes': []}
        decide_text(command, shell, ctx)
        if ctx['notes']:
            return True, 'recursive delete checked: ' + ' | '.join(ctx['notes'])
        return True, 'not a recursive delete'
    except Refuse as e:
        return False, str(e)
    except RecursionError:
        return False, 'the command is nested too deeply to check; write it plainly'
    except Exception as e:  # noqa: BLE001 - a guard that breaks refuses
        return False, 'the delete guard could not check this command (%s: %s); write the exact path' % (type(e).__name__, e)


def main(argv=None):
    for s in (sys.stdout, sys.stderr):
        try:
            s.reconfigure(encoding='utf-8', errors='replace')
        except (AttributeError, ValueError):
            pass
    ap = argparse.ArgumentParser(prog='delete_guard.py', description='Refuses a recursive delete that could reach data through a folder link.')
    ap.add_argument('--shell', required=True, choices=('bash', 'powershell'))
    ap.add_argument('--cwd', help='the folder the command runs in (default: this one)')
    ap.add_argument('--max-entries', type=int, default=MAX_ENTRIES, help=argparse.SUPPRESS)
    ap.add_argument('command', nargs='?', help='the command line (default: read from stdin)')
    try:
        a = ap.parse_args(argv)
    except SystemExit as e:
        return 0 if e.code == 0 else 3
    try:
        text = a.command if a.command is not None else sys.stdin.read()
    except Exception as e:  # noqa: BLE001
        print('REFUSE: the command could not be read (%s)' % type(e).__name__)
        return 2
    ok, reason = decide(text, a.shell, a.cwd, a.max_entries)
    print(('ALLOW: ' if ok else 'REFUSE: ') + reason)
    return 0 if ok else 2


if __name__ == '__main__':
    sys.exit(main())
