# The audits that were made

Each audit below was a read of the code, the live server or the owner's messages against one question. Their files stay where they were written (under `D:/Projekty/Shiru/.local/`); this page says what each asked, what it found, and where its open findings live now. Every open finding of every audit is meant to be one line in `04-open-work.md`; that page's last section lists how many it took from each.

The head lines here were read from each audit's own first page on 2026-11-12. The findings themselves were not re-checked for this page.

| When | The question | What it found (its own words, shortened) | Its file |
|---|---|---|---|
| 2026-11-12 | Does the code, and everything planned, keep the owner's rules? (his order: "prepare an audit on the side chat against my rules and plicies") | 277 rules read against the code and the live server: 7 broken, 34 kept only partly, 5 not built in the running code | `owner-rules-audit-2026-11-12/ora-audit.md`, `ora-at-risk-rules.md` |
| 2026-11-12 | Which fixes were promised or half built and never finished? (his order: "check all sessions to make sure that those implied fixes but never realized are not skiupped") | 24 items (HB01 to HB24); most of the app ones were finished the same evening; the rest are in `04-open-work.md` | `half-built-audit-2026-11-12/hb-findings.md` |
| 2026-11-12 | When was the owner right and told otherwise? (his order: "condunt an indepth audiot ... in other times i were right and you were saying io was wrong") | 42 exchanges since 28 October; 8 of them still not built or still declined, 10 built but not where a viewer gets them; three working rules were taken from it (since 14 Nov, R416: clauses of handbook 01 rules 2.5, 3.2 and 3.3) | `owner-was-right-audit-2026-11-12/owr-cases.md`, `owr-proposed-rules.md` |
| 2026-11-11 | What does the app or the server remember as final? (his words: "doing anything as final is scary maybe we should likmit those cases to minimum") | 97 places; on 2026-11-12 at 23:00 89 were closed (the app's 53 of 53, the server's 36 of 44); 8 server ones are open | `final-decisions-audit-2026-11-11/final-decisions.md`, `server-cases-status-2026-11-12.md` |
| 2026-11-11 | Is it safe to let untrusted downloads be taken automatically by default? | A list of holes and weak points in how files are taken and written; fixes went into the app's updates of 11 and 12 November, and the audit's five attack tools read 0 holes on the main line of 2026-11-12; which findings are still open was not re-checked for this page (see `04-open-work.md`); requests to the server are in its second file | `untrusted-security-audit-2026-11-11/security-audit.md`, `server-fix-requests.md` |
| 2026-11-11 | Which of the app's tests check behaviour, and which only check text or file names? | Text and file-tree checks were moved out of the app's tests into a separate guards repo (`D:/Projekty/shiru-guards`, 22 guards on 2026-11-12) | `app-tests-audit-2026-11-11/app-tests-audit.md` |
| 2026-11-10 | Are we aligned with what Shiru is for? (against the product page, now page 01) | Aligned in direction, not yet in result; the largest gap is "for any anime, however obscure": on shows outside the current season most episodes were not delivered; more websites are not the fix | `app-audit-2026-11-10/alignment-2026-11-10.md` and its `findings-*.md` |
| 2026-11-09 | Design: what was built against what the project is for | Measured against "every answer is instant and already checked"; its tracker file lists what was accepted | `design-audit-2026-11-09.md`, `design-audit-2026-11-09-tracker.md` |
| 2026-11-06 | Where do the app and the server waste work? | A list of repeated or needless work in both; the owner's answer was "Yes, fix them"; fixes followed; not re-checked for this page | `audit-2026-11-06-waste.md` |
| 2026-11-03 to 2026-11-06 | Moving the release finder from the app to the server: is anything left behind? (several passes) | The finder lives only on the server since 3 November; the passes list what was moved, removed and still to remove | `port-audit-*.md` |
| 2026-11-04 | Promises made to the owner and not kept; a second pass over his rules | Earlier forms of the 12 November audits above | `promises-audit-2026-11-04.md`, `owner-audit-pass2-2026-11-04.md` |
| 2026-11-11, 2026-11-12 | Is the shared open list true? (lines closed without the work, lines open although done) | Corrections were applied to the open list itself | `registry-audit-2026-11-11/`, `registry-audit-2026-11-12/` |

## What these audits do not cover

- Nobody has audited the app screen by screen in a built app against the decisions; the audits read code. What was actually seen in a running app is listed in `03-state.md`.
- The audits before 12 November judged a code state that has since changed a great deal; only the three of 12 November and the "final" table were read against the code of that day.
- The owner's messages before 28 October and his chats in other tools were not part of the "times he was right" audit.
