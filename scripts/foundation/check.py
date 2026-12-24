# Checks what must stay true about the docs, never how they are written:
# 1. Archive (`docs/99 - Meta/Archive/Decisions Log.md`): it is not empty and every R number appears once.
# 2. Every repo path in backticks, Obsidian [[wikilink]] and .canvas file node in the active docs exists.
# 3. Exact timestamp & state-source checks (`autopilot/tools/timecheck.py`, `statecheck.py`).
#
# usage: python -I scripts/foundation/check.py     (from the app repo's root)
# exit 0: all checks pass.
# exit 1: an archive, link/path, time, or state check fails.
# exit 2: a required file could not be read.
from __future__ import annotations

import json
import re
import sys
from collections import Counter
from pathlib import Path

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
if hasattr(sys.stderr, 'reconfigure'):
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parents[1]
DOCS = REPO_ROOT / 'docs'
LOG_PAGE = DOCS / '99 - Meta' / 'Archive' / 'Decisions Log.md'

ROOT_AGENT_DOCS = [
    'CLAUDE.md',
    'AGENTS.md',
    '.github/copilot-instructions.md',
]

REPO_PATH_PREFIXES = (
    'common/', 'electron/', 'capacitor/', 'scripts/', 'docs/', '.github/',
    'watch-worker/', 'signal-worker/', 'artwork-worker/', 'turn-server/',
    'vendor/', 'extensions/', 'client/', 'patches/',
)
RE_BACKTICK = re.compile(r'`([^`\n]+)`')
RE_FENCE = re.compile(r'```[\s\S]*?```')
RE_WIKILINK = re.compile(r'\[\[([^\]\n]+)\]\]')


def rel_posix(path: Path, root: Path = REPO_ROOT) -> str:
    return path.resolve().relative_to(root.resolve()).as_posix()


def active_doc_files(root: Path = REPO_ROOT) -> list[Path]:
    docs_dir = root / 'docs'
    files: list[Path] = []
    for name in ROOT_AGENT_DOCS:
        p = root / name
        if p.is_file():
            files.append(p)
    if docs_dir.is_dir():
        for p in sorted(docs_dir.rglob('*.md')):
            rel = rel_posix(p, root)
            if rel.startswith(('docs/99 - Meta/Archive/', 'docs/99 - Meta/Templates/')):
                continue
            files.append(p)
    return files


def obsidian_targets(root: Path = REPO_ROOT) -> set[str]:
    docs_dir = root / 'docs'
    targets: set[str] = set()
    if docs_dir.is_dir():
        for p in docs_dir.rglob('*'):
            if p.is_file() and p.suffix in ('.md', '.canvas'):
                targets.add(p.stem)
                targets.add(p.name)
    return targets


def check_active_docs(root: Path = REPO_ROOT) -> tuple[list[str], int]:
    """Every repo path, wikilink and canvas file named in the active docs exists. Returns the errors and the file count."""
    errors: list[str] = []
    targets = obsidian_targets(root)
    files = active_doc_files(root)

    for p in files:
        rel = rel_posix(p, root)
        raw = p.read_text(encoding='utf-8')
        # Backticked repo paths & Obsidian wikilinks (outside fenced code blocks)
        clean = RE_FENCE.sub(lambda m: '\n' * m.group(0).count('\n'), raw)  # as many lines as there were
        for lineno, line in enumerate(clean.splitlines(), 1):
            for m in RE_BACKTICK.finditer(line):
                cand = m.group(1).strip()
                if not any(cand.startswith(pre) for pre in REPO_PATH_PREFIXES):
                    continue
                if any(ch in cand for ch in ('*', '{', '}', '<', '>', '...')):
                    continue
                # A space means a command or a sentence, except in the docs folder, whose own names have spaces.
                if ' ' in cand and not (cand.startswith('docs/') and cand.endswith(('.md', '.canvas'))):
                    continue
                if not (root / cand.rstrip('/')).exists():
                    errors.append(f'MISSING PATH: {rel}:{lineno} -> `{cand}`')

            for m in RE_WIKILINK.finditer(line):
                inner = m.group(1).strip()
                target = re.split(r'\\?\|', inner, maxsplit=1)[0].split('#', 1)[0].strip()
                if target and target not in targets:
                    errors.append(f'BROKEN WIKILINK: {rel}:{lineno} -> [[{target}]]')

    # Canvas file nodes
    docs_dir = root / 'docs'
    if docs_dir.is_dir():
        for cf in sorted(docs_dir.rglob('*.canvas')):
            rel = rel_posix(cf, root)
            raw_cf = cf.read_text(encoding='utf-8')
            try:
                data = json.loads(raw_cf)
            except ValueError as e:
                errors.append(f'INVALID CANVAS JSON: {rel}: {e}')
                continue
            for node in data.get('nodes', []):
                if node.get('type') == 'file':
                    fp = node.get('file', '')
                    if fp and not (root / fp).exists() and not (docs_dir / fp).exists():
                        errors.append(f'BROKEN CANVAS FILE NODE: {rel} -> {fp}')

    return errors, len(files)


def main() -> int:
    try:
        doc = LOG_PAGE.read_text(encoding='utf-8')
    except OSError as e:
        print('could not read:', e)
        return 2

    # 1. Provenance archive uniqueness & state summary
    entries = [m for m in re.findall(r'·\s*(R[0-9A-Za-z-]+)\s*·\s*STATE', doc) if m != 'R-number']
    count = Counter(entries)
    doubled = sorted(k for k, v in count.items() if v > 1)
    states = Counter(re.findall(r'STATE:\s*(KEPT|PARTLY|BROKEN|NOT BUILT|PROCESS|REPLACED|UNCLEAR)', doc))

    print(
        f'archive provenance: log entries {len(entries)} | '
        f'unique {len(count)} | doubled {len(doubled)}'
    )
    print('archive states:', ', '.join(f'{k} {v}' for k, v in states.most_common()))
    if doubled:
        print('DOUBLED in Decisions Log.md:', ' '.join(doubled))

    # 2. Repo paths, wikilinks & canvases of the active docs
    doc_errors, doc_count = check_active_docs(REPO_ROOT)
    print(f'active docs check: {doc_count} files | {len(doc_errors)} issue(s)')
    for err in doc_errors:
        print(' ', err)

    # 3. Exact timestamp & state-source checks on modified foundation pages
    exact_failed = False
    sys.path.insert(0, str(HERE / 'autopilot' / 'tools'))
    for tool in ('timecheck', 'statecheck'):
        if not (HERE / 'autopilot' / 'tools' / f'{tool}.py').is_file():
            print(f'{tool}: not run (autopilot/tools/{tool}.py is not in this copy)')
            continue
        try:
            code = __import__(tool).main([])
        except Exception as e:  # noqa: BLE001
            print(f'{tool} broke: {type(e).__name__}: {e}')
            code = 2
        exact_failed = exact_failed or code != 0

    failed = bool((not entries) or doubled or doc_errors or exact_failed)
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
