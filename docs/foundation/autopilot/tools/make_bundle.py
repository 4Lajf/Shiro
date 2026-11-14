"""Pack what a fresh PC needs beside the two GitHub repos into one zip (or two: the heavy data in a second one).

usage:
  python make_bundle.py --dry-run [--with-keys] [--with-history] [--with-server-data] [--with-registry-data]
  python make_bundle.py --out <file.zip> [--out-data <data.zip>] [--with-keys] [--with-history] [--with-server-data]
                        [--with-registry-data] [--force]

--with-registry-data  also packs the recorded data the waiting fixes of the registry read (tens of GB; the owner's word
                      of 13 Nov: "all of the registry is weekend work"). It switches on the server data copies too.
--out-data            puts the two data groups (server-data, registry-data) into this second zip; the first zip then
                      holds only the notes, tools, rules and keys and stays small. setup_pc.py takes it as --zip-data.
Work that exists only on this PC as a git branch (listed under branch_bundles in the list) is packed as a git bundle
made at pack time into repos-local/Shiru/.local/parked-work/, with a line for each in that folder's README.md; a branch
that is on GitHub already is not bundled.

What goes in is read from ../bundle-include.json. The zip holds, each under a top folder that says where it goes:
  repos-local/Shiru/...               files for the app repo's folder (its .local notes and tools)
  repos-local/anime-release-index/... files for the server repo's folder
  guards/                             the guard checks folder, and guards-history/guards.bundle (its git history)
  claude-home/                        the handbook's global rules, the command guard, the hill-climb skill
  keys/                               only with --with-keys (always in the first zip, never in the data zip): the key files,
                                      the hidden test sets and the one real episode the looks play; listed by name and size
                                      (a hidden test set by its folder, file count and bytes only), never shown
  old-pc-archive/                     only with --with-history: the old PC's rules, memory, notes and stop notes, as history;
                                      unpacked beside the repos, never where a chat loads it by itself
  kit/                                these three tools, so setup runs straight from the unpacked zip
  MANIFEST.json, README-FIRST.txt

Never packed: node_modules, .git, .claude and .cursor folders, build output, chat transcripts, links and junctions (listed
as skipped, never followed), files named CLAUDE.md or AGENTS.md (a chat would load them as live rules; only entries marked
rules_file may carry one), the old PC's account state (settings, plugins, scheduled tasks, retired hooks), anything that
looks like a key (also *.env, *-key and Cookies files), the hidden test sets (any folder named holdout or holdout-...:
never walked into), video files, files over the size limit unless the list raises it.
The three refusals "key", "holdout" and "video" are lifted for one entry only by its own "allow" field (for example
"allow": ["key"]), and only when that entry is in the keys group (packed only with --with-keys); an "allow" on any other
entry counts for nothing, so the same file reached through another entry is still refused ("env" is read as "key").
Nothing of a key or a hidden test set is ever opened or printed: the packer copies the bytes and the manifest records
size and checksum.
{user} in the list is this PC's own user folder (--user overrides it). An entry with "generate" packs a file made at
pack time instead of a copy (see GENERATE_KINDS): the server login's one SSH host block and its known_hosts lines, cut
out of the user's .ssh files so no other host's block or line goes in, and short head files beside a packed file.
Exit codes: 0 fine, 1 something the list needs is missing, 3 bad usage, 4 the tool itself broke.
"""
from __future__ import annotations

import argparse
import datetime as _dt
import hashlib
import json
import os
import re
import stat
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import clock  # noqa: E402  (the kit's one clock: AUTOPILOT_NOW when set)

HERE = Path(__file__).resolve().parent            # .../docs/foundation/autopilot/tools
KIT = HERE.parent                                  # .../docs/foundation/autopilot (the kit's own files)
# The autopilot folder for config and state: AUTOPILOT_DIR when set (practice runs and tests), like the other tools.
AUTOPILOT = Path(os.environ['AUTOPILOT_DIR']).resolve() if os.environ.get('AUTOPILOT_DIR') else KIT
APP_ROOT = KIT.parent.parent.parent                # the app repo this file sits in
INCLUDE_FILE = KIT / 'bundle-include.json'         # the packing list is part of the kit, never of a practice folder
# True when this file sits at <app repo>/docs/foundation/autopilot/tools. The kit/ copy in the zip does not: there
# APP_ROOT would be a guess (on 13 Nov it was D:/), so a kit copy must be told the folder (--root) or refuse.
IN_REPO = (HERE.name == 'tools' and KIT.name == 'autopilot' and KIT.parent.name == 'foundation'
           and (APP_ROOT / 'docs' / 'foundation').is_dir())


def outside_repo_text(tool: str, takes_root: bool) -> str:
    """The plain refusal of a kit tool started outside the app repo."""
    return (f'This copy of {tool} is not inside the app repo ({posix(HERE)}), so it cannot tell where the repos are. '
            f'Run me from the app repo: <folder for the repos>/{APP_NAME}/docs/foundation/autopilot/tools/{tool}'
            + (', or give --root <folder for the repos>.' if takes_root else '.'))

APP_NAME = 'Shiru'
SERVER_NAME = 'anime-release-index'
APP_URL = 'https://github.com/4Lajf/Shiru'

SKIP_DIRS = {
    'node_modules': 'installed packages (setup makes them again)',
    '.git': 'git history (the repos come from GitHub)',
    '__pycache__': 'Python build output',
    'dist': 'build output', 'build': 'build output', '.svelte-kit': 'build output', '.vite': 'build output',
    '.turbo': 'build output', '.cache': 'build output', 'venv': 'a Python environment only works on the PC that made it',
    '.venv': 'a Python environment only works on the PC that made it',
    '.claude': 'a chat folder (settings, worktrees) a chat would load',
    '.cursor': 'a chat folder a chat would load',
}
# Files a chat loads by itself as rules when they sit in a folder it works in.
RULES_NAMES = {'claude.md', 'claude.local.md', 'agents.md', 'gemini.md', '.cursorrules'}
# Parts of the old Claude folder that are never packed, whatever an entry says.
HOME_NEVER_DIRS = {'retired', 'scheduled-tasks', 'plugins', 'sessions', 'session-env', 'file-history', 'shell-snapshots',
                   'statsig', 'todos', 'ide', 'desktop-code-sessions', 'desktop-code-sessions-backups', 'backups', 'cache'}
HOME_NEVER_FILES = {'settings.json', 'settings.local.json', '.credentials.json', '.claude.json', 'policy-limits.json',
                    'remote-settings.json', 'mcp-needs-auth-cache.json'}
GROUPS = ('base', 'keys', 'history', 'server-data', 'registry-data')
DATA_GROUPS = ('server-data', 'registry-data')     # the heavy groups: into the second zip when --out-data is given
SKIP_SUFFIXES = {'.exe': 'build output', '.msi': 'build output', '.blockmap': 'build output', '.asar': 'build output',
                 '.pyc': 'Python build output', '.dll': 'build output', '.node': 'build output'}
VIDEO_SUFFIXES = {'.mkv', '.mp4', '.avi', '.m2ts', '.wmv', '.flv', '.mov'}
# A hidden test set: a folder named holdout or holdout-<anything>. Never walked into, never opened, never packed.
HIDDEN_TEST_RE = re.compile(r'^holdout($|[-_.])', re.I)
# Already compressed: stored as they are whatever their size (deflating them again costs time and gains nothing).
COMPRESSED_SUFFIXES = {'.gz', '.tgz', '.zst', '.xz', '.bz2', '.7z', '.zip', '.br', '.png', '.jpg', '.jpeg', '.webp',
                       '.webm', '.bundle'}
TRANSCRIPT_RE = re.compile(r'^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|agent-[0-9a-f]{6,})\.jsonl$', re.I)
KEYLIKE = ['*.key', 'key-*', '*token', '*token.txt', '*token.json', 'relay-token', 'credentials*.json', '.credentials.json',
           '.env', '*.env', '*-key', '*.pem', 'id_rsa*', 'id_ed25519*', 'cookies', 'cookies-journal', 'cookies.sqlite*']
PARKED_README = 'repos-local/Shiru/.local/parked-work/README.md'
PARKED_DIR = 'repos-local/Shiru/.local/parked-work'
TEXT_SUFFIXES = {'.md', '.py', '.mjs', '.cjs', '.js', '.sh', '.ps1', '.json', '.txt', '.html', '.tsv', '.yml', '.yaml', '.toml'}
# Refusals one keys-group entry may lift for itself with "allow" ("env" is another word for "key").
ALLOWABLE = {'key', 'env', 'holdout', 'video'}
HIDDEN_WHY = 'a hidden test set: never packed, never opened (it travels only through its own keys entry, with --with-keys)'
DEFAULT_MAX_FILE_MB = 100
DEFAULT_STORE_OVER_MB = 50
REPARSE = getattr(stat, 'FILE_ATTRIBUTE_REPARSE_POINT', 0x400)


class Usage(Exception):
    pass


# ---------------------------------------------------------------- shared helpers (setup_pc.py and preflight.py use them)

def posix(p) -> str:
    return str(p).replace('\\', '/')


def load_config(config_path: str | None = None, folder: Path | None = None) -> dict:
    """config.local.json wins over config.json; both optional. folder: another autopilot folder to read them from."""
    cfg: dict = {}
    base = Path(folder) if folder else AUTOPILOT
    files = [Path(config_path)] if config_path else [base / 'config.json', base / 'config.local.json']
    for f in files:
        if f.is_file():
            try:
                cfg.update(json.loads(f.read_text(encoding='utf-8')))
            except (OSError, ValueError) as e:
                raise Usage(f'the settings file {f.name} could not be read ({e})')
    return cfg


def memory_slug(app_repo: Path) -> str:
    """The folder name Claude Code gives a project's memory: the path with ':' and separators as '-' (D:/Projekty/Shiru ->
    D--Projekty-Shiru)."""
    return re.sub(r'[:\\/]', '-', str(Path(app_repo)))


def resolve_paths(cfg: dict, overrides: dict | None = None) -> dict:
    o = {k: v for k, v in (overrides or {}).items() if v}
    app = Path(o.get('app') or cfg.get('app_repo') or APP_ROOT)
    server = Path(o.get('server') or cfg.get('server_repo') or app.parent / SERVER_NAME)
    guards = Path(o.get('guards') or cfg.get('guards_dir') or app.parent / 'shiru-guards')
    home = Path(o.get('home') or cfg.get('claude_home') or Path.home() / '.claude')
    memory = Path(o.get('memory') or home / 'projects' / memory_slug(app) / 'memory')
    archive = Path(o.get('archive') or cfg.get('archive_dir') or app.parent / 'old-pc-archive')
    # the user's own folder ({user} in the list): the server login's files are under its .ssh (the owner's yes of 13 Nov)
    user = Path(o.get('user') or cfg.get('user_home') or Path.home())
    return {'app': app, 'server': server, 'guards': guards, 'home': home, 'memory': memory, 'archive': archive,
            'user': user}


def is_link(path: Path) -> bool:
    """A symbolic link or any Windows reparse point (junction). Never followed."""
    try:
        st = os.lstat(path)
    except OSError:
        return False
    return stat.S_ISLNK(st.st_mode) or bool(getattr(st, 'st_file_attributes', 0) & REPARSE)


_glob_cache: dict = {}


def glob_match(rel: str, pattern: str) -> bool:
    """`**` crosses folders, `*` and `?` do not. Patterns are relative to the entry's folder."""
    rx = _glob_cache.get(pattern)
    if rx is None:
        out, i = '', 0
        while i < len(pattern):
            c = pattern[i]
            if pattern.startswith('**/', i):
                out += '(?:.*/)?'; i += 3; continue
            if pattern.startswith('**', i):
                out += '.*'; i += 2; continue
            out += '[^/]*' if c == '*' else '[^/]' if c == '?' else re.escape(c)
            i += 1
        rx = _glob_cache[pattern] = re.compile('^' + out + '$', re.I)
    return bool(rx.match(rel))


def could_hold(dir_rel: str, pattern: str) -> bool:
    """Can a file under the folder dir_rel match pattern? Lets the walk skip folders no include pattern reaches."""
    d, p = dir_rel.split('/'), pattern.split('/')
    for i, seg in enumerate(d):
        if i >= len(p):
            return False
        if '**' in p[i]:
            return True
        if i == len(p) - 1:          # the pattern's last part names files at this depth, not folders
            return False
        if not glob_match(seg, p[i]):
            return False
    return True


def is_hidden_test(parts) -> bool:
    return any(HIDDEN_TEST_RE.match(x) for x in parts)


def looks_like_key(name: str) -> bool:
    if name.lower() == '.env.example':
        return False
    return any(glob_match(name, p) for p in KEYLIKE) or name.lower().startswith('.env.')


def dest_for(zip_path: str, paths: dict) -> Path | None:
    """Where a packed file belongs on the target PC (None: it is not copied as a file)."""
    parts = zip_path.split('/')
    top = parts[0]
    if top in ('repos-local', 'keys') and len(parts) > 2:
        base = {APP_NAME: paths['app'], SERVER_NAME: paths['server']}.get(parts[1])
        return base.joinpath(*parts[2:]) if base else None
    if top == 'guards' and len(parts) > 1:
        return Path(paths['guards']).joinpath(*parts[1:])
    if top == 'claude-home' and len(parts) > 1:
        if parts[1] == 'settings.hooks.json':
            return None
        return Path(paths['home']).joinpath(*parts[1:])
    if top == 'old-pc-archive' and len(parts) > 1:
        return Path(paths['archive']).joinpath(*parts[1:])
    return None


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def human(n: int) -> str:
    for unit in ('bytes', 'KB', 'MB', 'GB'):
        if n < 1024 or unit == 'GB':
            return f'{n} {unit}' if unit == 'bytes' else f'{n:.1f} {unit}'
        n /= 1024
    return str(n)


# ---------------------------------------------------------------- collecting

def fill(template: str, paths: dict) -> str:
    out = template
    for k, v in paths.items():
        out = out.replace('{' + k + '}', posix(v))
    return out.replace('{memory_name}', Path(paths['memory']).parent.name)


# ---------------------------------------------------------------- files made at pack time
# An entry with "generate" packs a file made when packing, never a copy of "from" as it is:
#   "ssh_host_block"  the one "Host" block of an SSH config ("from") that names "host", with its IdentityFile line pointed
#                     at ~/.ssh/<the key's file name>; no other block of that config goes in
#   "known_hosts_for" only the lines of a known_hosts file ("from") for that host, by every name and address the config
#                     block ("config") gives it (hashed lines too)
#   "text"            the entry's own "text" (a short head file beside a packed file; "from" is the file it describes)
# None of them opens a key: a config and a known_hosts file hold no secret, and they are read only to cut them down.
GENERATE_KINDS = ('ssh_host_block', 'known_hosts_for', 'text')


class Generated:
    """Bytes made at pack time; written to a temp file only when the zip is written."""

    def __init__(self, name: str, data: bytes, origin: str):
        self.name = name
        self.data = data
        self.origin = origin            # the file it was made from, for the listings
        self.suffix = Path(name).suffix

    def read_text(self, encoding='utf-8', errors='replace'):
        return self.data.decode(encoding, errors)

    def __str__(self):
        return f'{self.origin} (made when packing)'


def _ssh_lines(text: str):
    """(keyword in lower case, value, the line) for each line of an SSH config."""
    for line in text.splitlines():
        s = line.strip()
        if not s or s.startswith('#'):
            yield '', '', line
            continue
        m = re.match(r'(\S+?)\s*(?:=\s*|\s+)(.*)$', s)
        yield (m.group(1).lower(), m.group(2).strip(), line) if m else (s.lower(), '', line)


def ssh_host_block(text: str, host: str):
    """-> (block lines, names) of the first Host block whose patterns name host exactly; ([], []) when there is none.
    names: the block's own patterns (no wildcards) and its HostName."""
    block, names, inside = [], [], False
    for key, value, line in _ssh_lines(text):
        if key in ('host', 'match'):
            if inside:
                break
            pats = value.split() if key == 'host' else []
            if host in pats:
                inside = True
                names = [p for p in pats if not any(c in p for c in '*?!')]
                block.append(line)
            continue
        if inside:
            block.append(line)
            if key == 'hostname' and value and value not in names:
                names.append(value)
    while block and not block[-1].strip():
        block.pop()
    return block, names


def known_host_matches(field: str, names) -> bool:
    """Does the host field of a known_hosts line name one of names (plain, [name]:port, or hashed |1|salt|hash)?"""
    import base64
    import hmac
    for pat in field.split(','):
        if pat.startswith('|1|'):
            try:
                _, _, salt, digest = pat.split('|')
                salt_b, want = base64.b64decode(salt), base64.b64decode(digest)
            except (ValueError, TypeError):
                continue
            for n in names:
                for form in (n, f'[{n}]:22'):
                    if hmac.compare_digest(hmac.new(salt_b, form.encode(), hashlib.sha1).digest(), want):
                        return True
            continue
        plain = pat[1:].split(']:', 1)[0] if pat.startswith('[') else pat
        if plain.lstrip('!') in names and not pat.startswith('!'):
            return True
    return False


def generate_entry(entry: dict, paths: dict):
    """-> (files, problem): the one made file of a "generate" entry, or why it could not be made."""
    kind = entry['generate']
    src = Path(fill(entry['from'], paths))
    to = fill(entry['to'], paths).strip('/')
    name = to.rsplit('/', 1)[-1]
    if kind == 'text':
        if not src.is_file():
            return [], None
        data = str(entry.get('text') or '').encode('utf-8')
        return [(Generated(name, data, posix(src)), to, len(data), clock.now().timestamp())], None
    host = entry.get('host') or ''
    conf = Path(fill(entry.get('config') or entry['from'], paths))
    if not src.is_file() or not conf.is_file():
        return [], None
    try:
        block, names = ssh_host_block(conf.read_text(encoding='utf-8', errors='replace'), host)
    except OSError as e:
        return [], f'{posix(conf)} could not be read ({e.strerror})'
    if not block:
        return [], f'{posix(conf)} has no "Host" block for {host}'
    if kind == 'ssh_host_block':
        out = []
        for line in block:
            m = re.match(r'(\s*)(IdentityFile)(\s*=?\s*)(\S.*)$', line, re.I)
            if m:
                keyname = re.split(r'[/\\]', m.group(4).strip().strip('"'))[-1]
                line = f'{m.group(1)}{m.group(2)} ~/.ssh/{keyname}'
            out.append(line)
        data = ('\n'.join(out) + '\n').encode('utf-8')
    else:
        try:
            lines = src.read_text(encoding='utf-8', errors='replace').splitlines()
        except OSError as e:
            return [], f'{posix(src)} could not be read ({e.strerror})'
        keep = []
        for line in lines:
            parts = line.split()
            if not parts or parts[0].startswith('#'):
                continue
            field = parts[1] if parts[0].startswith('@') and len(parts) > 1 else parts[0]
            if known_host_matches(field, names):
                keep.append(line)
        if not keep:
            return [], f'{posix(src)} has no line for {host} ({", ".join(names)})'
        data = ('\n'.join(keep) + '\n').encode('utf-8')
    return [(Generated(name, data, posix(src)), to, len(data), src.stat().st_mtime)], None


def collect_entry(entry: dict, paths: dict, global_max_mb: float):
    """-> (files [(src Path, zip path, size, mtime)], skipped [(path, why)], links [path], missing: bool)"""
    src = Path(fill(entry['from'], paths))
    to = fill(entry['to'], paths).strip('/')
    group = entry.get('group', 'base')
    include, exclude = entry.get('include'), entry.get('exclude') or []
    max_b = float(entry.get('max_file_mb', global_max_mb)) * 1024 * 1024
    rules_ok = bool(entry.get('rules_file'))
    home = Path(paths['home']) if paths.get('home') else None
    files, skipped, links = [], [], []
    asked = {'key' if a == 'env' else a for a in (entry.get('allow') or [])}
    allow = asked if group == 'keys' else set()          # honoured only in the keys group, only for this entry
    not_here = ' (its "allow" counts only in the keys group)' if asked and group != 'keys' else ''

    def home_never(fp: Path):
        if home is None:
            return None
        try:
            rel_home = fp.resolve().relative_to(home.resolve())
        except (ValueError, OSError):
            return None
        parts = rel_home.parts
        if any(p in HOME_NEVER_DIRS for p in parts[:-1]) or (len(parts) == 1 and parts[0] in HOME_NEVER_FILES) \
                or (parts and parts[0] in HOME_NEVER_DIRS):
            return "the old PC's account state or a retired part: never packed"
        return None
    if is_link(src):
        return files, skipped, [posix(src)], False
    if is_hidden_test(src.parts[:-1] if src.is_file() else src.parts) and 'holdout' not in allow:
        return files, [(posix(src), HIDDEN_WHY + not_here)], links, False
    if not src.exists():
        return files, skipped, links, True

    def consider(fp: Path, rel: str):
        name = fp.name
        if include and not any(glob_match(rel, p) for p in include):
            return
        if any(glob_match(rel, p) for p in exclude):
            skipped.append((posix(fp), 'left out by the list'))
            return
        if name.lower() in RULES_NAMES and not rules_ok:
            skipped.append((posix(fp), 'a rules file a chat would load as live rules: never packed'))
            return
        why = home_never(fp)
        if why:
            skipped.append((posix(fp), why))
            return
        if TRANSCRIPT_RE.match(name):
            skipped.append((posix(fp), 'a chat transcript (chats do not move)'))
            return
        suf = fp.suffix.lower()
        if suf in SKIP_SUFFIXES:
            skipped.append((posix(fp), SKIP_SUFFIXES[suf]))
            return
        if suf in VIDEO_SUFFIXES and 'video' not in allow:
            skipped.append((posix(fp), 'a video file: an episode travels only through its own keys entry' + not_here))
            return
        if looks_like_key(name) and 'key' not in allow:
            skipped.append((posix(fp), 'looks like a key: keys go only through a keys entry that allows them, with --with-keys'
                            + not_here))
            return
        try:
            st = os.lstat(fp)
        except OSError as e:
            skipped.append((posix(fp), f'could not be read ({e.strerror})'))
            return
        if st.st_size > max_b:
            skipped.append((posix(fp), f'{human(st.st_size)}, over the {max_b / 1048576:g} MB limit of this entry'))
            return
        files.append((fp, f'{to}/{rel}' if rel else to, st.st_size, st.st_mtime))

    if src.is_file():
        consider(src, '' if not include else src.name)
        if include and files:   # a single file named with include: keep the given zip path
            files = [(f[0], to, f[2], f[3]) for f in files]
        return files, skipped, links, False

    for dirpath, dirnames, filenames in os.walk(src):
        dp = Path(dirpath)
        rel_dir = posix(dp.relative_to(src))
        rel_dir = '' if rel_dir == '.' else rel_dir
        keep = []
        for d in sorted(dirnames):
            full = dp / d
            rel = f'{rel_dir}/{d}' if rel_dir else d
            if is_link(full):
                links.append(posix(full))
                continue
            if d in SKIP_DIRS:
                skipped.append((posix(full), SKIP_DIRS[d]))
                continue
            if include and not any(could_hold(rel, p) for p in include):
                continue        # no include pattern reaches into this folder: do not go down
            if HIDDEN_TEST_RE.match(d) and 'holdout' not in allow:
                skipped.append((posix(full), HIDDEN_WHY + not_here))
                continue
            why = home_never(full / 'x')
            if why:
                skipped.append((posix(full), why))
                continue
            if any(p.endswith('/**') and glob_match(rel, p[:-3]) for p in exclude):
                skipped.append((posix(full), 'left out by the list'))
                continue
            keep.append(d)
        dirnames[:] = keep
        for f in sorted(filenames):
            full = dp / f
            rel = f'{rel_dir}/{f}' if rel_dir else f
            if is_link(full):
                links.append(posix(full))
                continue
            consider(full, rel)
    return files, skipped, links, False


def settings_hooks(home: Path):
    """Only the hooks block of settings.json and two harmless environment lines; never tokens, plugins or account state."""
    f = home / 'settings.json'
    if not f.is_file():
        return None
    try:
        st = json.loads(f.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return None
    out = {'hooks': st.get('hooks') or {}}
    env = {k: v for k, v in (st.get('env') or {}).items() if k in ('PYTHONUTF8', 'PYTHONIOENCODING')}
    if env:
        out['env'] = env
    return (json.dumps(out, indent=2) + '\n').encode('utf-8')


def git_out(repo: Path, *args) -> str:
    try:
        r = subprocess.run(['git', '-C', str(repo), *args], capture_output=True, text=True, timeout=60)
        return r.stdout.strip() if r.returncode == 0 else ''
    except (OSError, subprocess.SubprocessError):
        return ''


def git_run(repo: Path, *args, timeout=600):
    try:
        r = subprocess.run(['git', '-C', str(repo), *args], capture_output=True, text=True, timeout=timeout,
                           encoding='utf-8', errors='replace')
        return r.returncode, (r.stdout or '').strip(), (r.stderr or '').strip()
    except (OSError, subprocess.SubprocessError) as e:
        return None, '', str(e)


def branch_status(b: dict, paths: dict) -> dict:
    """What packing would do with one branch of branch_bundles: bundle it, or why not. Reads git only; writes nothing."""
    repo = Path(paths['app'] if b['repo'] == 'app' else paths['server'])
    out = {'spec': b, 'repo': repo, 'to': f'{PARKED_DIR}/{b["file"]}', 'bundle': False}
    code, tip, _ = git_run(repo, 'rev-parse', '--verify', '-q', f'refs/heads/{b["branch"]}^{{commit}}')
    if code != 0 or not tip:
        out['why'] = 'the branch is not in the repo on this PC (merged and deleted, or never here): nothing to bundle'
        return out
    out['tip'] = tip
    code, remotes, _ = git_run(repo, 'branch', '-r', '--contains', tip)
    if remotes:
        out['why'] = f'already on GitHub ({remotes.splitlines()[0].strip()}, as of this PC\'s last fetch): no bundle needed'
        return out
    base = 'refs/remotes/origin/master' if git_run(repo, 'rev-parse', '--verify', '-q', 'refs/remotes/origin/master')[0] == 0 \
        else 'refs/heads/master'
    _, ahead, _ = git_run(repo, 'rev-list', '--count', f'{base}..{tip}')
    out.update(bundle=True, base=base, ahead=ahead,
               why=f'on no remote: {ahead} commit(s) over {base.split("/", 2)[-1]}'
                   + ('' if tip.startswith(b.get('tip', '')) else f'; its tip moved from {b.get("tip")} to {tip[:10]}'))
    return out


def make_branch_bundles(statuses: list, tmpdir: Path) -> list:
    """-> [(status, bundle Path or None, error)]: git bundles made at pack time into tmpdir."""
    made = []
    for s in statuses:
        if not s['bundle']:
            continue
        f = tmpdir / s['spec']['file']
        code, _, err = git_run(s['repo'], 'bundle', 'create', str(f), f'refs/heads/{s["spec"]["branch"]}', f'^{s["base"]}')
        made.append((s, f if code == 0 and f.is_file() else None, '' if code == 0 else err[-300:]))
    return made


def parked_readme_lines(made: list) -> str:
    lines = ['', '## Work that was only on the old PC (bundled when this zip was made)', '',
             '| File | Repo | Branch and tip | What it is |', '|---|---|---|---|']
    for s, f, err in made:
        if f is None:
            continue
        b = s['spec']
        lines.append(f'| {b["file"]} | {"app" if b["repo"] == "app" else "server"} | refs/heads/{b["branch"]} at '
                     f'{s["tip"][:10]} | {b["why"]} |')
    lines += ['', 'To pick one up in its repo: `git fetch <this folder>/<file> refs/heads/<branch>:refs/heads/<branch>` '
              '(its base is on GitHub\'s master, so a fresh clone has it).', '']
    return '\n'.join(lines)


def plan(paths: dict, include_file: Path, with_keys: bool, with_server_data: bool, global_max_mb: float,
         with_history: bool = False, with_registry_data: bool = False) -> dict:
    spec = json.loads(include_file.read_text(encoding='utf-8'))
    with_server_data = with_server_data or with_registry_data     # the registry's data includes the server data copies
    groups = {'base'} | ({'keys'} if with_keys else set()) | ({'server-data'} if with_server_data else set()) \
        | ({'history'} if with_history else set()) | ({'registry-data'} if with_registry_data else set())
    entries, all_skipped, all_links, missing, problems, off = [], [], [], [], [], []
    seen = set()
    for e in spec['entries']:
        for k in ('from', 'to', 'why', 'needed_for'):
            if k not in e:
                raise Usage(f'an entry in {include_file.name} has no "{k}"')
        g = e.get('group', 'base')
        if g not in GROUPS:
            raise Usage(f'unknown group "{g}" in {include_file.name}')
        bad = [a for a in (e.get('allow') or []) if a not in ALLOWABLE]
        if bad or not isinstance(e.get('allow', []), list):
            raise Usage(f'the entry {e["from"]} in {include_file.name} has an "allow" that is not a list of '
                        f'{", ".join(sorted(ALLOWABLE))}: {bad or e.get("allow")}')
        if e.get('generate') is not None and e.get('generate') not in GENERATE_KINDS:
            raise Usage(f'the entry {e["from"]} in {include_file.name} has a "generate" that is not one of '
                        f'{", ".join(GENERATE_KINDS)}: {e.get("generate")}')
        if g not in groups:
            off.append(e)
            continue
        if e.get('generate'):
            files, prob = generate_entry(e, paths)
            skipped, links, miss = [], [], not files and prob is None
            if prob:
                (missing if e.get('optional') else problems).append(prob)
                continue
        else:
            files, skipped, links, miss = collect_entry(e, paths, global_max_mb)
        if miss:
            line = f'{fill(e["from"], paths)} is not on this PC'
            (missing if e.get('optional') else problems).append(line)
            continue
        uniq = []
        for f in files:
            if f[1] in seen:
                continue
            seen.add(f[1])
            uniq.append(f)
        entries.append({'entry': e, 'to': fill(e['to'], paths), 'from': fill(e['from'], paths), 'files': uniq,
                        'bytes': sum(f[2] for f in uniq)})
        all_skipped += skipped
        all_links += links
    branches = []
    for b in spec.get('branch_bundles', []):
        for k in ('repo', 'branch', 'file', 'why', 'needed_for'):
            if k not in b:
                raise Usage(f'a branch_bundles line in {include_file.name} has no "{k}"')
        branches.append(branch_status(b, paths))
    return {'entries': entries, 'skipped': all_skipped, 'links': all_links, 'missing_optional': missing,
            'problems': problems, 'off': off, 'groups': sorted(groups), 'branches': branches}


def count_hardcoded(entries, paths: dict) -> dict:
    """Occurrences of this PC's fixed folders in the packed text files (the old tools name them directly)."""
    roots = {posix(Path(paths['app']).parent), posix(Path(paths['home']).parent)}
    pats = {}
    for r in roots:
        pats[r] = re.compile(re.escape(r).replace('/', r'[/\\]{1,2}'), re.I)
    counts = {r: 0 for r in roots}
    files_with = {r: 0 for r in roots}
    for ent in entries:
        if ent['entry'].get('group') == 'keys' or ent['entry'].get('group') in DATA_GROUPS:
            continue        # keys are never opened; recorded data is not a tool or a note that looks for a folder
        for src, _, size, _ in ent['files']:
            if src.suffix.lower() not in TEXT_SUFFIXES or size > 2 * 1048576:
                continue
            try:
                text = src.read_text(encoding='utf-8', errors='replace')
            except OSError:
                continue
            for r, rx in pats.items():
                n = len(rx.findall(text))
                counts[r] += n
                files_with[r] += 1 if n else 0
    return {r: {'occurrences': counts[r], 'files': files_with[r]} for r in roots}


README_TEXT = """READ ME FIRST

This zip carries what a new PC needs beside the two repositories on GitHub: the notes and tools that were only on the
old PC, the guard checks, the working rules for chats, and (only if it was made with --with-keys) the keys.

1. Unpack the zip anywhere (for example C:/shiru-bundle). Then, on the new PC, in that folder:
     python kit/setup_pc.py --check-only --zip <this zip> --root <folder for the repos>
   It lists what the PC still needs (Git, Node, pnpm, Python, the GitHub tool) with the command to install each, and
   changes nothing. The same three tools are also in the app repo at docs/foundation/autopilot/tools/.
2. Then run the same command without --check-only. It clones or updates both repos, puts every packed file in its place
   (never over a newer file: the packed one is then kept beside it as <name>.from-bundle), writes this PC's paths into
   docs/foundation/autopilot/config.local.json, and runs the preflight check of the cloned app repo. It prints one line
   per packed folder (the line for every single file goes to a file it names) and ends with what is done and the next
   commands. Exit 0 means only those next steps are left.
   The copies in kit/ are for the set-up only. Every later check runs from the app repo, for example:
     python <folder for the repos>/Shiru/docs/foundation/autopilot/tools/preflight.py --quick
3. The global rules installed for every chat are the handbook's (docs/foundation/handbook/claude-home/CLAUDE.md in the
   app repo), not the old PC's. If this zip was made with --with-history, the old PC's rules, memory notes, open list,
   stop notes and audit notes are in old-pc-archive/; setup puts that folder beside the repos, where no chat loads it by
   itself. It is history to look things up in, not rules: a new start reads the foundation pages and the handbook.
4. Many older tools name the folder D:/Projekty directly, so every PC keeps that name on purpose: without --root the
   repos go to D:/Projekty itself; with --root elsewhere setup_pc.py makes D:/Projekty lead to that folder by itself (a
   folder link, or with no drive D: a drive letter given back at every sign-in), and stops without changing anything when
   D:/Projekty already holds something else. The few tools every check depends on also read the folders from Claude's
   settings and the scheduled tasks (SHIRU_APP_REPO, SHIRU_GUARDS_DIR, SHIRU_GUARDS_INDEX_CHECKOUT and ARI_HOME).
5. Keys: if this zip has a keys folder (made with --with-keys), it holds the key files, the two hidden test sets of the
   server repo (data/holdout and data/harness/local/holdout-2026-10-09) and the one real episode the looks play.
   setup_pc.py puts each at the same path in its repo as on the old PC and prints only its name and size (a hidden test
   set only by its folder, file count and bytes; never open it). Never send this zip to anyone and never upload it.

6. The recorded data (only if the zip was made with --with-server-data or --with-registry-data) may be in a second zip
   made with --out-data. Give it to setup as --zip-data <that zip> next to --zip; MANIFEST.json says whether one was made.
   Unpacked, the data needs about as much free disk as the zip's size again.

MANIFEST.json lists every packed file with its size and checksum; preflight.py --manifest checks the placed files
against it.
"""

DATA_README_TEXT = """READ ME FIRST (the data zip)

This second zip holds only recorded data for the server repo's folder (the site listing copies and the data the waiting
fixes of the registry read). It is placed by setup_pc.py together with the first zip:
     python kit/setup_pc.py --zip <the first zip> --zip-data <this zip> --root <folder for the repos>
(kit/ is in the first zip). MANIFEST.json here lists every file with its size and checksum. It holds no key and no hidden
test set: the key files of data/cloud are left out of it by name, and they travel in the first zip's keys folder.
"""


class _ZipWriter:
    """One zip being written: files streamed in with their checksum, stored without compressing when large or already
    compressed."""

    def __init__(self, out: Path, store_over: float):
        self.out = out
        self.part = out.with_name(out.name + '.part')
        self.store_over = store_over
        self.zf = zipfile.ZipFile(self.part, 'w', allowZip64=True)
        self.files = []

    def put_file(self, src: Path, arc: str, size: int, mtime: float, group: str):
        ct = zipfile.ZIP_STORED if (size > self.store_over or src.suffix.lower() in COMPRESSED_SUFFIXES | VIDEO_SUFFIXES) \
            else zipfile.ZIP_DEFLATED
        dt = _dt.datetime.fromtimestamp(max(mtime, 315532800 + 86400))
        zi = zipfile.ZipInfo(arc, date_time=dt.timetuple()[:6])
        zi.compress_type = ct
        zi.file_size = size
        h = hashlib.sha256()
        with open(src, 'rb') as fin, self.zf.open(zi, 'w', force_zip64=size > 0x7fffffff // 2) as fout:
            for chunk in iter(lambda: fin.read(1 << 20), b''):
                h.update(chunk)
                fout.write(chunk)
        self.files.append({'path': arc, 'size': size, 'sha256': h.hexdigest(), 'mtime': int(mtime), 'group': group})

    def put_bytes(self, arc: str, data: bytes, group: str, mtime: int = 0):
        self.zf.writestr(arc, data, compress_type=zipfile.ZIP_DEFLATED)
        self.files.append({'path': arc, 'size': len(data), 'sha256': hashlib.sha256(data).hexdigest(), 'mtime': mtime,
                           'group': group})

    def finish(self, manifest: dict, readme: str):
        self.zf.writestr('MANIFEST.json', json.dumps(manifest, indent=1, ensure_ascii=False) + '\n',
                         compress_type=zipfile.ZIP_DEFLATED)
        self.zf.writestr('README-FIRST.txt', readme.replace('\n', '\r\n'), compress_type=zipfile.ZIP_DEFLATED)
        self.zf.close()
        os.replace(self.part, self.out)


def build_zip(p: dict, out: Path, paths: dict, store_over_mb: float, with_keys: bool, include_file: Path, hard: dict,
              out_data: Path | None = None) -> dict:
    store_over = store_over_mb * 1048576
    keys_listed = []
    hooks_blob = settings_hooks(Path(paths['home']))
    tmpdir = Path(tempfile.mkdtemp(prefix='bundle-'))
    guards_bundle = None
    if (Path(paths['guards']) / '.git').is_dir():
        guards_bundle = tmpdir / 'guards.bundle'
        r = subprocess.run(['git', '-C', str(paths['guards']), 'bundle', 'create', str(guards_bundle), '--all'],
                           capture_output=True, text=True)
        if r.returncode != 0:
            guards_bundle = None
    made = make_branch_bundles(p.get('branches', []), tmpdir)
    made_ok = [m for m in made if m[1] is not None]
    main = _ZipWriter(out, store_over)
    data = _ZipWriter(out_data, store_over) if out_data else None
    try:
        parked_readme = None
        for ent in p['entries']:
            group = ent['entry'].get('group', 'base')
            w = data if (data is not None and group in DATA_GROUPS) else main
            for src, arc, size, mtime in ent['files']:
                if arc == PARKED_README and made_ok:
                    parked_readme = src      # written below with the lines for the bundles made now
                    continue
                if isinstance(src, Generated):   # made at pack time: into a temp file, removed with the temp folder
                    gen = tmpdir / f'gen-{len(main.files) + (len(data.files) if data else 0)}-{src.name}'
                    gen.write_bytes(src.data)
                    src = gen
                w.put_file(src, arc, size, mtime, group)
                if arc.startswith('keys/'):
                    keys_listed.append((arc, size))
        for s, f, err in made_ok:
            st = f.stat()
            main.put_file(f, s['to'], st.st_size, st.st_mtime, 'base')
        if made_ok:
            text = parked_readme.read_text(encoding='utf-8') if parked_readme else '# Parked work\n'
            main.put_bytes(PARKED_README, (text.rstrip('\n') + '\n' + parked_readme_lines(made_ok)).encode('utf-8'), 'base',
                           int(clock.now().timestamp()))
        for tool in ('make_bundle.py', 'setup_pc.py', 'preflight.py', 'clock.py', 'readiness.py', 'credit_probe.py'):   # so setup can run straight from the unpacked zip
            src = HERE / tool
            if src.is_file():
                st = src.stat()
                main.put_file(src, f'kit/{tool}', st.st_size, st.st_mtime, 'base')
        if hooks_blob is not None:
            main.put_bytes('claude-home/settings.hooks.json', hooks_blob, 'base')
        if guards_bundle is not None:
            st = guards_bundle.stat()
            main.put_file(guards_bundle, 'guards-history/guards.bundle', st.st_size, st.st_mtime, 'base')
        source = {
            'app_repo': posix(paths['app']), 'server_repo': posix(paths['server']), 'guards_dir': posix(paths['guards']),
            'claude_home': posix(paths['home']), 'memory_name': Path(paths['memory']).parent.name,
            'app_head': git_out(paths['app'], 'rev-parse', 'HEAD'),
            'server_head': git_out(paths['server'], 'rev-parse', 'HEAD'),
            'guards_head': git_out(paths['guards'], 'rev-parse', 'HEAD'),
            'app_remote': git_out(paths['app'], 'remote', 'get-url', 'origin') or APP_URL,
            'server_remote': git_out(paths['server'], 'remote', 'get-url', 'origin'),
        }
        made_at = clock.iso_now()
        branch_lines = [{'branch': s['spec']['branch'], 'repo': s['spec']['repo'], 'tip': s.get('tip', ''),
                         'packed_as': s['to'] if any(m[0] is s for m in made_ok) else None,
                         'why_not': next((m[2] for m in made if m[0] is s and m[1] is None), None) or
                         (None if s['bundle'] else s['why'])} for s in p.get('branches', [])]
        entries_of = lambda groups: [{'from': e['from'], 'to': e['to'], 'why': e['entry']['why'], 'files': len(e['files']),
                                      'bytes': e['bytes'], 'group': e['entry'].get('group', 'base')}
                                     for e in p['entries'] if e['entry'].get('group', 'base') in groups]
        data_groups = set(DATA_GROUPS) if data is not None else set()
        data_manifest = None
        if data is not None:
            data_manifest = {'made_at': made_at, 'made_by': 'make_bundle.py', 'part': 'data', 'main_zip': out.name,
                             'with_keys': False, 'groups': [g for g in p['groups'] if g in data_groups], 'source': source,
                             'entries': entries_of(data_groups), 'files': data.files, 'skipped': [], 'links_skipped': [],
                             'missing_optional': [], 'hardcoded_paths': {}}
            data.finish(data_manifest, DATA_README_TEXT)
        manifest = {
            'made_at': made_at,
            'made_by': 'make_bundle.py',
            'part': 'main',
            'with_keys': with_keys,
            'groups': p['groups'],
            'data_zip': ({'name': out_data.name, 'files': len(data.files), 'bytes': sum(f['size'] for f in data.files)}
                         if data is not None else None),
            'source': source,
            'entries': entries_of(set(GROUPS) - data_groups),
            'files': main.files,
            'branch_bundles': branch_lines,
            'skipped': [{'path': a, 'why': b} for a, b in p['skipped']],
            'links_skipped': p['links'],
            'missing_optional': p['missing_optional'],
            'hardcoded_paths': hard,
        }
        main.finish(manifest, README_TEXT)
    except BaseException:
        for w in (main, data):
            if w is not None:
                try:
                    w.zf.close()
                except Exception:
                    pass
        raise
    finally:
        for f in tmpdir.glob('*'):
            try:
                f.unlink()
            except OSError:
                pass
        try:
            tmpdir.rmdir()
        except OSError:
            pass
    return {'manifest': manifest, 'data_manifest': data_manifest, 'keys': keys_listed, 'bundles': made}


def part_label(e: dict) -> str:
    inc = e['entry'].get('include') or []
    if not inc:
        return e['to']
    return f'{e["to"]} [{", ".join(inc[:3])}{", ..." if len(inc) > 3 else ""}]'


def size_classes(p: dict, store_over_mb: float = DEFAULT_STORE_OVER_MB, groups=None) -> dict:
    """Bytes the packer would store as they are (already compressed, or over the size) and bytes it would deflate."""
    out = {'stored_compressed': 0, 'stored_large': 0, 'deflated': 0, 'files': 0}
    for e in p['entries']:
        if groups is not None and e['entry'].get('group', 'base') not in groups:
            continue
        for src, _, size, _ in e['files']:
            out['files'] += 1
            if src.suffix.lower() in COMPRESSED_SUFFIXES | VIDEO_SUFFIXES:
                out['stored_compressed'] += size
            elif size > store_over_mb * 1048576:
                out['stored_large'] += size
            else:
                out['deflated'] += size
    return out


def hidden_folder(zip_path: str):
    """The zip path of the hidden test set folder a file sits in, or None."""
    parts = zip_path.split('/')
    for i, x in enumerate(parts[:-1]):
        if HIDDEN_TEST_RE.match(x):
            return '/'.join(parts[:i + 1])
    return None


def keys_lines(keys) -> list:
    """One line per key file (zip path and size); a hidden test set as one line for its folder (file count and bytes),
    so no name inside it is ever listed."""
    lines, hidden = [], {}
    for _src, arc, size, _ in keys:
        h = hidden_folder(arc)
        if h is None:
            lines.append(f'{arc}  {size} bytes')
            continue
        if h not in hidden:
            hidden[h] = [0, 0]
            lines.append(h)
        hidden[h][0] += 1
        hidden[h][1] += size
    return [f'{l}/  (a hidden test set: {hidden[l][0]} files, {hidden[l][1]} bytes; names not listed)' if l in hidden else l
            for l in lines]


def report(p: dict, hard: dict, with_keys: bool, out=None, out_data: bool = False):
    w = lambda s='': print(s, file=out or sys.stdout)
    total = sum(e['bytes'] for e in p['entries'])
    files = sum(len(e['files']) for e in p['entries'])
    w('What would go into the zip (size, files, place in the zip, why):')
    for e in p['entries']:
        w(f'  {human(e["bytes"]):>10}  {len(e["files"]):6d}  {part_label(e)}  ({e["entry"]["why"]})')
    w('  plus claude-home/settings.hooks.json (only the hooks block of settings.json; tokens and account state stay)')
    w('  plus guards-history/guards.bundle (the guard folder\'s git history, made when packing)')
    w('  plus kit/ (make_bundle.py, setup_pc.py, preflight.py and the clock they share, so setup runs straight from the unpacked zip)')
    for s in p.get('branches', []):
        b = s['spec']
        w(f'  plus {s["to"]} (git bundle of {b["branch"]}, made when packing): {s["why"]}' if s['bundle'] else
          f'  no bundle for {b["branch"]}: {s["why"]}')
    w(f'Total: {human(total)} in {files} files.')
    by_group = {}
    for e in p['entries']:
        g = e['entry'].get('group', 'base')
        by_group[g] = by_group.get(g, 0) + e['bytes']
    w('By group: ' + '; '.join(f'{g} {human(b)}' for g, b in sorted(by_group.items(), key=lambda x: -x[1])))
    if out_data:
        data_b = sum(b for g, b in by_group.items() if g in DATA_GROUPS)
        w(f'Into the data zip (--out-data): {human(data_b)}; into the first zip: {human(total - data_b)}.')
    sc = size_classes(p)
    w(f'Stored as they are: {human(sc["stored_compressed"])} already compressed, {human(sc["stored_large"])} over the size '
      f'limit; deflated: {human(sc["deflated"])}.')
    big = sorted(p['entries'], key=lambda e: -e['bytes'])[:10]
    w('Ten largest parts: ' + '; '.join(f'{part_label(e)} {human(e["bytes"])}' for e in big))
    keys = [f for e in p['entries'] if e['entry'].get('group') == 'keys' for f in e['files']]
    if with_keys:
        w(f'Keys group ({len(keys)} files, {human(sum(f[2] for f in keys))}, into the first zip'
          + (', none into the data zip' if out_data else '') + '; names and sizes only):')
        for line in keys_lines(keys):
            w(f'  {line}')
    else:
        w('Keys: not packed (add --with-keys to pack them).')
    if p['off']:
        w('Parts left out because their switch was not given: ' + ', '.join(
            f'{e["from"]} ({e.get("group")}{", measured " + str(e["measured_mb"]) + " MB" if e.get("measured_mb") else ""})'
            for e in p['off']))
    w(f'Skipped ({len(p["skipped"])}):')
    for path, why in p['skipped']:
        w(f'  skipped {path}: {why}')
    w(f'Links and junctions, never followed ({len(p["links"])}):')
    for path in p['links']:
        w(f'  skipped link {path}')
    for line in p['missing_optional']:
        w(f'  not packed: {line} (the list marks it optional)')
    for r, c in hard.items():
        w(f'Packed text files that name {r}: {c["files"]} files, {c["occurrences"]} places.')
    for line in p['problems']:
        w(f'PROBLEM: {line}, and the list needs it')
    return total


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description='Pack the notes, tools and rules a fresh PC needs into one zip.')
    mode = ap.add_mutually_exclusive_group(required=True)
    mode.add_argument('--dry-run', action='store_true', help='print what would go in, write nothing')
    mode.add_argument('--out', help='the zip file to write')
    ap.add_argument('--with-keys', action='store_true', help='also pack the key files named in the keys group')
    ap.add_argument('--with-server-data', action='store_true', help='also pack the server data copies a replay packs (large)')
    ap.add_argument('--with-registry-data', action='store_true',
                    help='also pack the recorded data the waiting fixes of the registry read (tens of GB; includes --with-server-data)')
    ap.add_argument('--out-data', help='write the server-data and registry-data groups into this second zip')
    ap.add_argument('--with-history', action='store_true',
                    help="also pack the old PC's rules, memory, notes and stop notes as history under old-pc-archive/")
    ap.add_argument('--force', action='store_true', help='replace an existing zip at --out')
    ap.add_argument('--include', default=str(INCLUDE_FILE), help='the include list (default: ../bundle-include.json)')
    ap.add_argument('--config', help='a settings file instead of config.json / config.local.json')
    for k in ('app', 'server', 'guards', 'home', 'memory', 'user'):
        ap.add_argument(f'--{k}', help=f'the {k} folder (default: from the settings file or found next to this repo; '
                                       f'user: this PC\'s own user folder)' if k == 'user' else
                        f'the {k} folder (default: from the settings file or found next to this repo)')
    ap.add_argument('--max-file-mb', type=float, default=DEFAULT_MAX_FILE_MB, help='files bigger than this are left out')
    ap.add_argument('--store-over-mb', type=float, default=DEFAULT_STORE_OVER_MB, help='files bigger than this are stored without compression')
    try:
        a = ap.parse_args(argv)
    except SystemExit as e:
        return 0 if e.code == 0 else 3
    try:
        if not IN_REPO and not a.app:
            print(outside_repo_text('make_bundle.py', False) + ' (or name every folder with --app, --server, --guards, '
                  '--home and --include)')
            return 3
        paths = resolve_paths(load_config(a.config), {k: getattr(a, k) for k in ('app', 'server', 'guards', 'home', 'memory',
                                                                                   'user')})
        if a.out_data and not (a.with_server_data or a.with_registry_data):
            print('--out-data needs --with-server-data or --with-registry-data: without them there is no data to put in it')
            return 3
        p = plan(paths, Path(a.include), a.with_keys, a.with_server_data, a.max_file_mb, a.with_history,
                 a.with_registry_data)
        hard = count_hardcoded(p['entries'], paths)
        if a.dry_run:
            report(p, hard, a.with_keys, out_data=bool(a.out_data))
            return 1 if p['problems'] else 0
        out = Path(a.out)
        out_data = Path(a.out_data) if a.out_data else None
        for z in (out, out_data):
            if z is not None and z.exists() and not a.force:
                print(f'{z} already exists: add --force to replace it')
                return 3
        if out_data is not None and out_data.resolve() == out.resolve():
            print('--out and --out-data must be two different files')
            return 3
        if p['problems']:
            report(p, hard, a.with_keys, out_data=bool(out_data))
            print('Nothing was written: the list needs the parts named PROBLEM above.')
            return 1
        report(p, hard, a.with_keys, out_data=bool(out_data))
        res = build_zip(p, out, paths, a.store_over_mb, a.with_keys, Path(a.include), hard, out_data)
        print(f'Written: {out} ({human(out.stat().st_size)}), {len(res["manifest"]["files"])} files listed in MANIFEST.json.')
        if out_data is not None:
            print(f'Written: {out_data} ({human(out_data.stat().st_size)}), {len(res["data_manifest"]["files"])} files listed '
                  'in its MANIFEST.json.')
        for s, f, err in res['bundles']:
            if f is None:
                print(f'NOTE: the branch {s["spec"]["branch"]} could not be bundled ({err or "no answer"}); it is not in the zip.')
        return 0
    except Usage as e:
        print(str(e))
        return 3
    except Exception as e:  # the tool itself broke
        print(f'make_bundle broke: {type(e).__name__}: {e}')
        return 4


if __name__ == '__main__':
    sys.exit(main())
