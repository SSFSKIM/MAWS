# The reader: report

Delivery 2 of [the current view of an app session](2026-12-24-rw5-current-view-design.md). The app can now open a session's launch light, draw what it holds whole, and read the rest as the person reaches it. It is off: the engine host does not list the capability, and with it off every open is as before.

## What a person sees when it is on

- The latest work, what runs and what waits are drawn at once. Rows begin after the last event whose content has not come. Above them stands "Loading earlier work".
- Scrolling up, a search, a jump, or anything that needs earlier content reads it. It takes its place by id, and the row being read stays where it is.
- A read that failed says "Earlier work didn't load" in the same line, with Retry.
- A turn that is held in part shows its time and what it cost, and no counts, files or outcome. Opened, its line says so and reads the rest.
- A result too large to come with the rest is drawn with its first words. Opened, it shows its beginning and its size, and reads the rest. If that fails it says so, with Retry. If it is past what one read may carry (16 MB), it says that.

## How it works

- **Two commands** on the engine host: `session.opening` and `session.content`, checked and bounded as `session.events` is. The capability's name is `ENGINE_OPENING_CAPABILITY`; no host lists it.
- **`transcript/source/launch.ts`** reads a launch through a small source, `LaunchReads`: `opening()` and `content(range)`. It keeps what it has read of a launch, one read at a time, newest first, about 1 MB a step. At the launch's first row it hands over to the transcript's own pages.
- **`transcript/model/cut.ts`** says which held events are cut. *Unread*: the content is on its way, and nothing is drawn from it or before it. *A head*: a call or result too large for a page; its row is drawn and says how large it is. A state that holds a launch whole has no such record, and every new path is skipped.
- **`replaceEvents`** (`reduce.ts`) puts whole events in the light ones' place without hydrating again. Only the turns they touch are derived again.
- **After the first paint**, when the page is idle, the running turn's content is read, up to 1 MB. A waiting prompt's text is read at once.
- **The test switch:** an e2e launch with `MAWS_E2E_OPENING=1` opens this Mac's sessions light.

## Every reader of the transcript

### Reads what it needs first

| Where | What it does while something is missing |
| --- | --- |
| Copy an answer, a turn, a message or a cell (`AnswerActions`, `TranscriptMenu`) | Reads the events it copies, then copies. If they do not come it copies nothing and says so. |
| "Review changes" (`tools/code/review`) | Reads the turn, and says it is not loaded until then. It never shows "no files changed" for a turn it holds in part. |
| A turn's opened line (`rows/Divider`) | Reads the turn. |
| A large result's detail (`LargeDetail`) | Reads the result. |
| "Edit prompt" on a request, and jump to a prompt (`request-card/variants/Dialog`) | Finds the prompt in what is held, reads it, then edits. If it does not come, the request stays open and says that the prompt did not load. |
| Take a waiting prompt back, or edit it (`composer/queue/stack-acts`) | Acts only on the whole text, which is read at once after the opening. |
| Jump to a row, a message or a part of the summary panel (`jumpTo`, `reachMessage`) | Reads back to it, then goes there. |
| Find | Reads earlier work step by step, as it reads older pages today. |

### Says less, or nothing, until it can say it

| Where | What it does |
| --- | --- |
| A turn's line, and copies of it (`Divider`, `serialize`) | Its state, time, cost and usage. No counts, files, outcome or refusals. |
| A run whose first calls are missing (`Group`) | The calls it has, with the last one's own words and no count. |
| A large call's line (`CellLine`, `Films`, edits, `told.ts`) | No outcome, no error words, no changed lines, no picture, no grant. It says the size. |
| The summary panel's last turn (`panel/summary/last-turn`) | No failure count for a turn held in part. Words that are cut end with an ellipsis, and are redrawn when they come. |
| "Review changes" for the latest turn | Skips nothing: a turn held in part offers it, and reads first. |
| Plugins (`transcript/surface/adapters`) | Not asked to draw a large result or a run held in part, so none is given cut text. |
| Browser activity older than the first row | Not drawn until that part of the session is. |
| The to-human view's first stretch | No stored label until the stretch is whole. |
| The bar for older pages | Hidden while the launch itself has earlier work. |

### Reads facts the light form never cuts

What runs, what waits, the agents and tasks, who asked for something (`request-card/requester`), questions and answers, rewind's list of prompts (`RewindWidget`), approvals, scheduled work, sources, files made, artifact titles, teammates, plugin status, session info, side cards. These read the events, or rows made from them for facts alone (`factRows`), and give what the whole launch gives.

Two were wrong until the host's rule changed (`light-event.ts`): a `ListAgents` answer, whose teammates vanished, and the list of files a session sent, which lost names. Neither is cut now.

### Asks the host, and never sees a light event

Export, fork, `/btw`, the unread preview, rename, the side card's delivery check, the submit check, store diagnostics, the agents panel's own read (until delivery 3), a child agent's transcript, and terminal sessions. What listens for live events (sounds, plugin toasts, panes) does not hear content: it comes by a path of its own.

### Accepted as it is

- Find does not search a large result past its beginning until it is opened. It does not search the hidden middle of a long result today either.
- The composer's own recall leaves out prompts above the first row. The host's list has them.
- The list of blocked calls counts what is loaded, as with older pages.
- "Promote" in a side thread, and "Edit prompt" on an error, are hidden while the prompt is above the first row.

## What the proof found

`src/engine-host/light-launch.test.ts` now draws made-up launches while their content comes in any order between live events. It compares each drawn row with the whole launch's, and every row and the whole state once all is held.

- **A row can have an earlier copy.** A block cut off in one turn and finished late, or an agent started again, has one id in two turns, and the transcript shows the first. The light view drew the later one and would have lost it when the first came. It now leaves it out, as the whole view does (`shownAbove` in `derive.ts`).

- **An event that streamed while the opening was made was applied twice**, found by the review: its text was doubled until the block ended.
- **A line and its rows must come in the same frame.** Content is handed over with the word that its read is over; one frame apart, the row under the reader's eyes moved. The e2e scene found it.

- **A jump asked while a session is read again could freeze the window.** The source had already let go of what the rows on screen still lack, answered "whole", and the jump asked again without end. What is asked for now waits until the session is read (`bringWhole`).
- **The exit of the launch before could end the turn that runs now**, when it was still on its way as the opening came.
- **A rewound branch could be shown with a cut notice in it.** Its rewind line now waits for all of the branch.

## The pictures

From a hosted Mac, each light and dark, in `~/.local/share/rw-fixes/reader/shots/` on the MacBook. The banner about ClaudeUsage is that Mac's, which has none.

| File | What it shows |
| --- | --- |
| `1-opened` | Opened at its latest work; a result too large to come, closed, with its size |
| `2-large-loading`, `3-large-failed` | That result opened: its beginning while the rest is read, and when the read failed |
| `4-earlier-failed`, `5-earlier-loading` | The line above the first row |
| `6-earlier-came` | Earlier work in its place, the row being read where it was |
| `7-nothing-earlier` | The launch's first row, with nothing above it |
| `8-large-open` | The large result once it came: as any other |

## Checked

- Static checks, all unit suites, `e2e:transcript`, `e2e:requests` and the cross-build check pass on a hosted Mac at `a12e4b6d1e` (run 52007063865).
- The reader's comparison over 200 made-up launches passes (run 52007065406); the gate runs 12. An earlier run of 1,500 found one difference that was left: a turn whose rows are all repeats of earlier ones keeps its line until the earlier ones come.
- Two reviews at `high` found 11 and 4 things. All are fixed but one part, a message over 16 MB, which is in the debt tracker. The fixes of the second were not reviewed again; the tests cover three of the four, and not the bound on reading large results ahead.
- Not measured: frames dropped while text streams and content comes in. Only the turns the content touches are derived again. Delivery 3's measurement on the paired rig is the place for it.

## Decided here

- **Rows are drawn from the last unread event on**, not whole turn by whole turn. A row above it could be right, but one below could still be missing.
- **Only calls and results stand as heads.** A person's or the agent's message that is too large for a page is read by itself, since acting on it (edit, copy) must have it whole.
- **A read ahead that failed says nothing.** Nobody asked for it, and the person's own step asks again.
- **An opening that cannot be had** (no launch, no light form, an error) opens as today.
- **A key opened again** keeps what was read of the same launch.
- **"Current" is the end of hydration**, as today: this read is not a stream, so RW4's ready mark (`ready`, behind `rl2.ready-mark`; `RemoteViewSchema` in `src/shared/ipc/schema/remote.ts`) does not reach it. It comes with the one subscription in delivery 3.

## For delivery 3

- Feed `LaunchReads` from main's subscription: the opening's events, then content by range. `launchPages` in `launch.ts` is the only place that calls the two commands.
- `opensLight` in `transcript/source/ipc.ts` is where to check the capability in place of the test switch.
- The opening's answer has no `cronHistory`, as a live answer today, and `olderMessage` only when something precedes the launch.
- The opening covers live events up to its `lastSeq`. Those that streamed while it was made must not be applied again (`untold` and `asRead` in `launch.ts`): text pieces would be drawn twice.
- What the reader keeps of a launch belongs to the session's source, which goes when the transcript store drops the key. So a session closed to this person (`lane-b/access-forget.ts`) takes it along, and a read under way finds nobody to give its content to. What main will hold needs its own rule.
- Never send content as `session.eventBatch`: sounds, toasts and panes would play it as new.
- The agents panel's reducer takes light events (checked with the transcript's), so one subscription can feed both.

