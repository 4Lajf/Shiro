# Owner Decisions (Restructured 2026-12-10)

The 274 KB append-only decision log was split on **2026-12-10** so agents can reliably follow active rules without burning ~68.5k tokens:

- **Active rules (read this):** [`active-rules.md`](active-rules.md) — concise, topical, final-winning Shiru rules (~14 KB), each tagged with its `R`-ID(s).
- **Visual & UI rules (mandatory before any frontend edit):** [`../design-canvas.md`](../design-canvas.md)
- **Verbatim provenance archive (`R1`–`R530`):** [`archive/02-decisions-log.md`](archive/02-decisions-log.md) — every owner quote preserved verbatim for lookup and audit traceability.

When recording a new real owner decision (R417):
1. Append the verbatim quote line (`· R<next> · STATE: ...`) to `archive/02-decisions-log.md`.
2. Add or update the corresponding concise active rule in `active-rules.md` with its `(R<next>)` tag.
3. Run `python -I docs/foundation/check.py`.
