"""Summarise a modal-vs-autograb-pools run (rows.jsonl[.gz] from modalcmp-shards.py or a local run).

    python modalcmp-report.py <run dir or rows file> [--json <flips.json>] [--samples N] [--base <run at the old commit>]

Counts, per pair of targets, the shows and the releases one lists and the other does not (a release = one info hash of the
show's recorded pool), grouped by the reason the refusing target gave; whether each target still lists the release AutoGrab
delivered live; and writes every old->new flip to --json for review.
"""
import argparse
import collections
import gzip
import json
import random
import sys
from pathlib import Path


# The shared judgement's wrong-show/episode refusals (the resolver's; every `listing:` conflict is one too). modalJudge.js
# `MODAL_IDENTITY_UNPROVEN` is the rest: shown, never hidden.
IDENTITY_JUDGEMENTS = {"resolve:no_match", "resolve:wrong_episode", "resolve:wrong_season", "resolve:wrong_sibling", "resolve:derivative_work",
                       "accept:wrong_episode"}


def rows_of(p: Path):
    if p.is_dir():
        p = p / "rows.jsonl.gz" if (p / "rows.jsonl.gz").exists() else p / "rows.jsonl"
    op = gzip.open if p.suffix == ".gz" else open
    with op(p, "rt", encoding="utf-8") as f:
        for line in f:
            if line.strip():
                yield json.loads(line)


def reason_class(why: str) -> str:
    if not why:
        return "?"
    head = why.split(" ")[0]
    # `listing:wrong_sibling:5` -> `listing:wrong_sibling`
    parts = head.split(":")
    return ":".join(parts[:2])


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("src")
    ap.add_argument("--json")
    ap.add_argument("--samples", type=int, default=0)
    ap.add_argument("--base", help="a run at the old commit (old and probe arms): the old modal as it ran, against this run's new")
    a = ap.parse_args()
    rows = list(rows_of(Path(a.src)))
    errors = [r for r in rows if r.get("error")]
    ok = [r for r in rows if not r.get("error")]
    print(f"rows {len(rows)}  errors {len(errors)}  pool releases {sum(r.get('pool', 0) for r in ok)}")
    for r in errors[:5]:
        print("  error", r["id"], r["error"][:160])
    pairs = [("old", "auto"), ("new", "auto"), ("new", "probe"), ("auto", "probe"), ("old", "new")]
    flips = []
    for x, y in pairs:
        shows, only_x, only_y = 0, collections.Counter(), collections.Counter()
        nx = ny = 0
        for r in ok:
            hit = False
            seen = set()
            for d in r.get("diff", []):
                if d["hash"] in seen:
                    continue
                if d.get(x) and not d.get(y):
                    only_x[reason_class(d["why"].get(y, ""))] += 1; nx += 1; hit = True; seen.add(d["hash"])
                elif d.get(y) and not d.get(x):
                    only_y[reason_class(d["why"].get(x, ""))] += 1; ny += 1; hit = True; seen.add(d["hash"])
            shows += hit
        print(f"\n{x} vs {y}: {shows} shows differ; {nx} releases only {x} lists, {ny} only {y} lists")
        if only_x:
            print(f"  only {x} lists, {y}'s reason: " + ", ".join(f"{k} {v}" for k, v in only_x.most_common(12)))
        if only_y:
            print(f"  only {y} lists, {x}'s reason: " + ", ".join(f"{k} {v}" for k, v in only_y.most_common(12)))
    print("\nAutoGrab's live delivery listed (rows with a delivery):")
    withd = [r for r in ok if r.get("deliveredListed")]
    for arm in ("auto", "old", "new", "probe"):
        miss = [r["id"] for r in withd if not r["deliveredListed"].get(arm)]
        print(f"  {arm:5}: {len(withd) - len(miss)}/{len(withd)} listed; not listed: {len(miss)} e.g. {miss[:10]}")
    lost = [r for r in withd if r["deliveredListed"].get("old") and not r["deliveredListed"].get("new")]
    print(f"  listed by old, not by new: {len(lost)} {[r['id'] for r in lost[:20]]}")
    for r in ok:
        seen = set()
        for d in r.get("diff", []):
            if d.get("old") != d.get("new") and d["hash"] not in seen:
                seen.add(d["hash"])
                flips.append({"id": r["id"], "show": r.get("title"), "format": r.get("format"), "hash": d["hash"], "title": d["title"],
                              "size": d.get("size"), "old": d.get("old"), "new": d.get("new"), "auto": d.get("auto"), "probe": d.get("probe"),
                              "why": d.get("why"), "delivered": d["hash"] == r.get("delivered")})
    dirn = collections.Counter("old->not new" if f["old"] else "new->not old" for f in flips)
    print(f"\nold->new flips: {len(flips)} releases in {len({f['id'] for f in flips})} shows: {dict(dirn)}")
    print("  of them the live delivery: " + str(sum(f["delivered"] for f in flips)))
    if a.json:
        Path(a.json).write_text(json.dumps(flips, ensure_ascii=False, indent=0), encoding="utf-8")
        print(f"  written {a.json}")
    if a.samples:
        rnd = random.Random(31)
        for f in rnd.sample(flips, min(a.samples, len(flips))):
            print(f"  [{f['id']} {f['show'][:40]}] {'OLD' if f['old'] else 'NEW'} {f['title'][:110]}  why={f['why']}")
    if a.base:
        cross_run(a, ok)
    return 0


def cross_run(a, ok):
    """The old modal as it ran (the base run's `old` arm: its target and its judge, at its commit) against this run's `new`."""
    base = {r["id"]: r for r in rows_of(Path(a.base)) if not r.get("error")}
    titles = {}
    for r in ok:
        for d in r.get("diff", []):
            titles[(r["id"], d["hash"][:12])] = (d["title"], d.get("why"))
    for r in base.values():
        for d in r.get("diff", []):
            titles.setdefault((r["id"], d["hash"][:12]), (d["title"], d.get("why")))
    dropped, added, shows = [], [], set()
    for r in ok:
        b = base.get(r["id"])
        if not b or "listedHashes" not in b or "listedHashes" not in r:
            continue
        before, after = set(b["listedHashes"]["old"]), set(r["listedHashes"]["new"])
        for h in sorted(before - after):
            dropped.append({"id": r["id"], "show": r.get("title"), "format": r.get("format"), "hash": h, "title": titles.get((r["id"], h), ("?", None))[0],
                            "why": titles.get((r["id"], h), (None, None))[1], "delivered": (r.get("delivered") or "")[:12] == h,
                            "auto": h in r["listedHashes"].get("auto", []), "folded": h in (r.get("foldHashes") or {}).get("new", [])})
        for h in sorted(after - before):
            added.append({"id": r["id"], "show": r.get("title"), "format": r.get("format"), "hash": h, "title": titles.get((r["id"], h), ("?", None))[0],
                          "why": titles.get((r["id"], h), (None, None))[1], "delivered": (r.get("delivered") or "")[:12] == h,
                          "inThisRunOld": h in r["listedHashes"].get("old", [])})
        if before != after:
            shows.add(r["id"])
    print(f"\nold modal at its commit ({Path(a.base).name}) vs new modal here: {len(shows)} of {len(ok)} shows differ;"
          f" {len(dropped)} releases dropped, {len(added)} added")
    print(f"  dropped that AutoGrab's target lists: {sum(x['auto'] for x in dropped)}; dropped live deliveries: {sum(x['delivered'] for x in dropped)};"
          f" dropped but shown as possible matches: {sum(x['folded'] for x in dropped)}")
    print(f"  added live deliveries: {sum(x['delivered'] for x in added)}; added by the judge's proof alone (this run's old arm lists them too): "
          f"{sum(x['inThisRunOld'] for x in added)}")
    withd = [r for r in ok if r.get("delivered")]
    bd = sum(1 for r in withd if base.get(r["id"]) and r["delivered"][:12] in base[r["id"]].get("listedHashes", {}).get("old", []))
    nd = sum(1 for r in withd if r["delivered"][:12] in r.get("listedHashes", {}).get("new", []))
    print(f"  live deliveries listed: old modal {bd}/{len(withd)}, new modal {nd}/{len(withd)}")
    # The owner's rule (2026-10-31): the modal hides a release only when the shared judgement calls it the wrong show or episode.
    hidden = [x for x in dropped if not x["folded"]]
    def why_new(x):
        w = (x.get("why") or {}).get("new") or ""
        return ":".join(w.split(" ")[0].split(":")[:2]) or "?"
    judged = collections.Counter(why_new(x) for x in hidden)
    not_identity = {k: v for k, v in judged.items() if not (k.startswith("listing:") or k in IDENTITY_JUDGEMENTS)}
    print(f"  hidden (neither listed nor shown as possibly inaccurate): {len(hidden)}; new's reason: "
          + ", ".join(f"{k} {v}" for k, v in judged.most_common(14)))
    print(f"  hidden for a reason that is not a wrong-show/episode judgement: {sum(not_identity.values())} {not_identity}")
    if a.json:
        Path(a.json).with_name(Path(a.json).stem + "-cross.json").write_text(json.dumps({"dropped": dropped, "added": added}, ensure_ascii=False, indent=0), encoding="utf-8")


if __name__ == "__main__":
    sys.exit(main())
