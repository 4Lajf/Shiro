# What Shiru is

**Status: a draft that the owner has not yet confirmed line by line.** It was written on 2026-11-10 from his own messages (after his "comeup with a copyt") and is copied here unchanged except for the one sentence marked below. Until he confirms or corrects it, his decisions in `02-decisions.md` win over this page wherever they differ.

Changed on 2026-11-12, after his decision of that evening ("do re-ordering on the client"): the list for an episode is ordered and filtered for your settings by the app, from the one complete list the server publishes; the server keeps nothing per setting or per viewer.

One page. Every decision in the app and on the server should follow from it; a rule that is not here is a detail, and a change that fights this page is wrong even if its tests pass.

## The promise
Open the app and watch anime with as little waiting, clicking and reading as possible.

1. **What's on.** The first screen shows what you follow: what aired, what is next and when, what is ready to watch. It works the first time you open it, with no account, and it shows your last known list at once when AniList is slow or down.
2. **The right release, already found — for any anime, however obscure.** The point of the app is to "search the entire internet for the one anime": an old OVA or a DVD-only show matters as much as this season's hit. For any show and episode the server has already found, checked and ordered the releases. Asking is reading a stored answer: well under a second, the same answer for the same question, sorted and filtered to your preferences on the spot. For every show in the catalogue we either deliver each episode or say plainly which of three things is true: it exists only as an official stream, it exists but nobody is sharing it right now, or no release of it has ever been found. We look wherever a copy can actually be downloaded from, torrents and Usenet alike, and we keep looking.
3. **It arrives by itself.** New episodes of shows you follow download on their own, in the release line you have been watching (same group, size, resolution), without asking and without surprising you. The same holds for the long tail: an episode you wanted and could not get is remembered, and it arrives by itself the day a copy appears.
4. **Your disk is yours.** Nothing downloads that you did not want, nothing is deleted that you did not ask to delete, and what the screen says about a file is true.
5. **Plain words.** Dates, countdowns and states a viewer understands. No internal terms, no log text, nothing on screen that carries no information.

## How it is built (and why)
- **The server does the finding, once.** Searching, identifying, proving files and counting seeders happen on the server when something changes (a new release, new metadata, a deletion) or when an answer gets old — never when a viewer asks. The app never searches or judges.
- **A viewer's settings are a filter and a sort** over what the server stored, done by the app on the one complete list the server publishes for each episode (owner 2026-11-12). They never cause a new search, and the server keeps nothing per setting or per viewer.
- **The app owns the experience:** lists, metadata, playback, downloads, the library. It asks the server one kind of question: "releases for this show and episode".
- **One source of truth per fact.** Which episode a file is, whether a file is on disk, how many seeders a release has: each has one owner, and everything else reads it.
- **Work happens on events, not on timers**, except where a timer is the only way to see the world change (source polls, seeder recounts on the owner's schedule).

## How we know it is good
- **By what a viewer waits and sees**, measured in the running app and on the live server: seconds to first useful screen, seconds from a click to a list and to video, wrong or missing picks, on shows people watch now and on the long tail alike, things that jump, break or read badly.
- **A scoreboard written every night:** the share of aired episodes delivered, by how popular the show is, and the seconds a viewer waits for the first screen, a list and a video. "However obscure" has a number, and it has to move.
- Benchmarks, gates and checklists exist to protect that, and are worth their cost only while they do.

## What it is not
- Not a second, different release finder inside the app.
- Not a settings panel for every internal knob: if the app can do the right thing, it has no setting for it.
- Not a fork that drifts from the original player by accident: we change the original's files as little as possible and keep taking its fixes.
- Not a list of websites. A source earns its place by delivering episodes nothing else delivers, measured; a site that adds none is not searched.
- Not a taker only. When a seeding limit is set, the downloads with the fewest other seeders are the ones kept shared: a viewer who holds the only copy of an old show keeps it alive.
