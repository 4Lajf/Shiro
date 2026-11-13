"""One meaning of a path pattern for every tool of the kit (gate.py, worklist.py).

Paths are repo-relative with forward slashes. In a pattern:
  *      any run of characters inside one folder (never crosses a "/")
  ?      one character inside one folder
  **     any number of folders, also none ("a/**/b.js" covers "a/b.js" and "a/x/y/b.js"; "src/**" covers
         everything under src)
  a trailing "/"   the folder and everything under it ("deploy/" covers "deploy/x" and "deploy/a/b")
  a leading "./" is ignored; backslashes count as "/".
Nothing else is special: [ ] { } are plain characters.
"""
import re
from functools import lru_cache


@lru_cache(maxsize=4096)
def regex(pattern):
    p = str(pattern).strip().replace('\\', '/')
    if p.startswith('./'):
        p = p[2:]
    if p.endswith('/'):
        p += '**'
    out, i = '', 0
    while i < len(p):
        if p.startswith('**/', i):
            out += '(?:.*/)?'
            i += 3
        elif p.startswith('/**', i) and i + 3 == len(p):
            out += '(?:/.*)?'
            i += 3
        elif p.startswith('**', i):
            out += '.*'
            i += 2
        elif p[i] == '*':
            out += '[^/]*'
            i += 1
        elif p[i] == '?':
            out += '[^/]'
            i += 1
        else:
            out += re.escape(p[i])
            i += 1
    return re.compile(out + r'\Z')


def match(path, pattern):
    return regex(pattern).match(str(path).replace('\\', '/')) is not None


def matches(path, patterns):
    """True when the path matches any of the patterns."""
    path = str(path).replace('\\', '/')
    return any(regex(g).match(path) for g in patterns or [])
