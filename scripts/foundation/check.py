# Checks foundation doc & rule integrity across the repository:
# 1. Verbatim provenance archive (`docs/99 - Meta/Archive/Decisions Log.md`):
#    every archived R-id appears once (no doubled IDs, non-empty log).
# 2. Standing rules registry (`docs/05 - Rules & State/Active Owner Rules.md`):
#    defines unique, gap-free sequential rules R1..RN (`- **R<n> — ...**`).
# 3. Active doc R-ID integrity: every R-id cited in CLAUDE.md, AGENTS.md,
#    .github/copilot-instructions.md, all non-archive docs/**/*.md, and docs/**/*.canvas
#    exists in the active R1..RN registry (blocks stale archive IDs from creeping back).
# 4. Anti-rot bloat & wall-of-text budgets across all active agent/wiki docs.
# 5. Zero broken backticked repo paths, Obsidian [[wikilinks]], or .canvas file nodes.
# 6. Exact timestamp & state-source checks (`autopilot/tools/timecheck.py`, `statecheck.py`).
#
# usage: python -I scripts/foundation/check.py     (from the app repo's root)
# exit 0: all checks pass.
# exit 1: any rule numbering, traceability, bloat, link/path, time, or state check fails.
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
ACTIVE_RULES_REL = 'docs/05 - Rules & State/Active Owner Rules.md'

ROOT_AGENT_DOCS = [
    'CLAUDE.md',
    'AGENTS.md',
    '.github/copilot-instructions.md',
]

# Generous sanity caps to catch accidental multi-KB append-only diary dumps without forcing artificial line wrapping.
FILE_BYTE_LIMITS = {
    'CLAUDE.md': 8_000,
    'AGENTS.md': 5_000,
    '.github/copilot-instructions.md': 3_000,
    'docs/03 - Design System/Design Canvas.md': 24_000,
    'docs/04 - Platforms & Operations/Testing & Live Verification.md': 20_000,
    ACTIVE_RULES_REL: 12_000,
}
DEFAULT_ACTIVE_DOC_MAX_BYTES = 16_000
MAX_PROSE_LINE_CHARS = 2_000
MAX_TABLE_LINE_CHARS = 2_000

REPO_PATH_PREFIXES = (
    'common/', 'electron/', 'capacitor/', 'scripts/', 'docs/', '.github/',
    'watch-worker/', 'signal-worker/', 'artwork-worker/', 'turn-server/',
    'vendor/', 'extensions/', 'client/', 'patches/',
)
RE_BACKTICK = re.compile(r'`([^`\n]+)`')
RE_FENCE = re.compile(r'```[\s\S]*?```')
RE_WIKILINK = re.compile(r'\[\[([^\]\n]+)\]\]')
RE_R_ID = re.compile(r'\b(R(?:-ONCE|[0-9]+[a-z]?))\b')
RE_RULE_DEF = re.compile(r'^-\s+\*\*(R[0-9]+)\s+[—-]', re.M)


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


def byte_limit_for(rel: str) -> int:
    return FILE_BYTE_LIMITS.get(rel, DEFAULT_ACTIVE_DOC_MAX_BYTES)


def parse_active_rule_registry(root: Path = REPO_ROOT) -> tuple[set[str], list[str]]:
    """Extracts sequential R1..RN definitions from Active Owner Rules.md and reports any numbering errors."""
    errors: list[str] = []
    rules_path = root / ACTIVE_RULES_REL
    if not rules_path.is_file():
        return set(), [f'MISSING FILE: {ACTIVE_RULES_REL}']
    raw = rules_path.read_text(encoding='utf-8')
    defs = RE_RULE_DEF.findall(raw)
    if not defs:
        return set(), [f'NO RULES DEFINED: {ACTIVE_RULES_REL} must define sequential `- **R1 — ...**` rules']
    expected = [f'R{i}' for i in range(1, len(defs) + 1)]
    if defs != expected:
        errors.append(
            f'RULE NUMBERING: {ACTIVE_RULES_REL} defines {defs}, expected sequential R1..R{len(defs)}'
        )
    return set(defs), errors


def check_active_docs(
    root: Path = REPO_ROOT,
    valid_ids: set[str] | None = None,
) -> tuple[list[str], dict[str, int]]:
    """Checks all active docs and canvases for sequential R-IDs, byte/line-length caps, repo paths, and wikilinks."""
    errors: list[str] = []
    if valid_ids is None:
        valid_ids, reg_errors = parse_active_rule_registry(root)
        errors.extend(reg_errors)

    targets = obsidian_targets(root)
    files = active_doc_files(root)
    cited_all: set[str] = set()
    total_bytes = 0

    for p in files:
        rel = rel_posix(p, root)
        raw = p.read_text(encoding='utf-8')
        size = len(raw.encode('utf-8'))
        total_bytes += size

        # Byte budget
        limit = byte_limit_for(rel)
        if size > limit:
            errors.append(f'BLOAT: {rel} is {size} bytes (limit {limit})')

        # Line-length cap (prevents stuffing mega-paragraphs/cells onto single lines)
        in_fence = False
        for lineno, line in enumerate(raw.splitlines(), 1):
            stripped = line.lstrip()
            if stripped.startswith('```'):
                in_fence = not in_fence
                continue
            if in_fence:
                continue
            max_chars = MAX_TABLE_LINE_CHARS if stripped.startswith('|') else MAX_PROSE_LINE_CHARS
            if len(line) > max_chars:
                errors.append(
                    f'LONG LINE: {rel}:{lineno} is {len(line)} chars (limit {max_chars})'
                )

        # Active R-ID check
        if valid_ids:
            file_ids = set(RE_R_ID.findall(raw))
            cited_all |= file_ids
            unknown = sorted(file_ids - valid_ids)
            if unknown:
                errors.append(f'UNKNOWN ACTIVE R-IDs in {rel} (not in R1..R{len(valid_ids)}): {" ".join(unknown)}')

        # Backticked repo paths & Obsidian wikilinks (outside fenced code blocks)
        clean = RE_FENCE.sub('', raw)
        for lineno, line in enumerate(clean.splitlines(), 1):
            for m in RE_BACKTICK.finditer(line):
                cand = m.group(1).strip()
                if not any(cand.startswith(pre) for pre in REPO_PATH_PREFIXES):
                    continue
                if any(ch in cand for ch in ('*', '{', '}', ' ', '<', '>', '...')):
                    continue
                if not (root / cand.rstrip('/')).exists():
                    errors.append(f'MISSING PATH: {rel}:{lineno} -> `{cand}`')

            for m in RE_WIKILINK.finditer(line):
                inner = m.group(1).strip()
                target = re.split(r'\\?\|', inner, maxsplit=1)[0].split('#', 1)[0].strip()
                if target and target not in targets:
                    errors.append(f'BROKEN WIKILINK: {rel}:{lineno} -> [[{target}]]')

    # Canvas file-node & R-ID integrity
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
                elif node.get('type') == 'text' and valid_ids:
                    c_ids = set(RE_R_ID.findall(node.get('text', '')))
                    cited_all |= c_ids
                    unknown = sorted(c_ids - valid_ids)
                    if unknown:
                        errors.append(
                            f'UNKNOWN ACTIVE R-IDs in {rel} (node {node.get("id")}): {" ".join(unknown)}'
                        )

    stats = {
        'files': len(files),
        'bytes': total_bytes,
        'defined_rules': len(valid_ids),
        'cited_ids': len(cited_all),
    }
    return errors, stats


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

    # 2. Active standing rules R1..RN, bloat caps, line-length caps, repo paths, wikilinks & canvases
    doc_errors, stats = check_active_docs(REPO_ROOT)
    print(
        f'active docs check: {stats["files"]} files | {stats["bytes"]} bytes total | '
        f'R1..R{stats["defined_rules"]} defined ({stats["cited_ids"]} cited) | {len(doc_errors)} issue(s)'
    )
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
