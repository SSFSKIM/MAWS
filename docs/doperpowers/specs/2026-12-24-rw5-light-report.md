# The host's light form: report

Delivery 1 of [the current view of an app session](2026-12-24-rw5-current-view-design.md). The engine host now keeps a light form of each launch it runs and can make an opening from it. Nothing sends one yet, and no view uses it.

## What there is

- **The rule**, `src/shared/graph/light-event.ts`: `lightOf(event)` gives the event with its long texts cut to 256 characters and a `light` mark, a list of where each cut stands and how long the text was. An event with nothing cut is the event itself and has no mark. A table names every event kind and every field that can hold free text, so a new kind or field does not compile until someone chooses.
- **The launch**, `src/engine-host/light-launch.ts`: every event light, and the newest ones whole. `SessionStream` adds to it as events pass. After a host restart the fold that already re-reads the journal fills it. It goes when the stream does. An error in it drops it, is logged, and touches nothing else.
- **Two reads**, on `SessionStream`: `opening()`, from memory; and `content(after, through, maxBytes)`, the whole events of a range, paged as `snapshot` is, by a cursor of its own.

## What the proof found

The proof (`src/engine-host/light-launch.test.ts`) reads made-up launches with the app's own reducers and compares whole states, so it does not say which facts matter. It runs 12 launches in the suite and as many as wanted by hand (`LIGHT_LAUNCHES`).

Facts that a cut or a dropped piece would have changed, each now kept:

- **MAWS's own answer message.** Cut, it reads as the person's message and draws a bubble. This is why two turns' closing times differed in the study: the message that opened those turns was such an answer. No dropped piece was involved.
- **A hook's answer** (JSON that says whether it blocked), and **the result that leaves a task running** (it names the task's output file).
- **The frame around a message** from an agent or another session, with sminos's receipt and sender lines.
- **What later rows read of earlier events**: an agent's name, an artifact's title, whom a message reached.
- **The pieces of an interrupted block.** Cut, they left a hole in its text that nothing showed. An engine can also write a half block before it says that it was interrupted; its pieces stay too.
- **A person's message that quotes a command's output tags.** Cut at the wrong place, it would read as that output and its turn would vanish.

The code review found the last three groups' harder cases; the generator then got them.

With each of 30 rules broken on purpose, the proof fails for 26, one of them only past the suite's 12 launches. The other four do no harm: two are about paths, which two rules keep and the rule's own unit test holds, and two only keep a few pieces more than they must.

## Size and cost

This Mac's 11 journals over 256 KB, with no content printed:

| Launch | Opening | Compressed |
| --- | --- | --- |
| 47.8 MB | 1,020 KB | 183 KB |
| 33.5 MB | 1,123 KB | 190 KB |
| 13.0 MB, 40,028 plugin requests | 165 KB | 33 KB |
| 1.7 MB, many interrupts | 473 KB | 68 KB |
| 0.3 to 1.0 MB (7) | 120 to 334 KB | 15 to 77 KB |

On the live path it costs about as much as writing the same events once as JSON: 2 to 35 µs an event, 157 ms in all for the largest launch, 7 ms for the worst single row. Making an opening takes 1 to 5 ms. The same reading over 19 real launches, at 12 points each, gave no difference in state, tasks or the standing of rows.

## Decided here

- The 128 KB counts only events that a cut would shorten. A call or result that alone is larger goes with an 8 KB head and does not end the newest part.
- The lists in `session.init` and `session.commands` are left out. They were over half of a short launch's light form. No reader takes them from the event: the slash menu reads the catalogue. Two host-side readers of `session.init` read it live and take only its style, version and plugins.
- "MAWS's own tools", never cut, are the question tools and the old file delivery. Results of its artifact tools stay JSON with their titles whole, since an artifact's content can be megabytes.
- Reports of agents have a head of 1 KB, because an earlier row shows their first line of plain words.
- A cut call with no result is kept whole up to 1 MB of such calls; past that, its late result stays light with it.

## For the reader (delivery 2)

- `opening()` can be null: the fold did not run, or the light form failed. Open as today.
- `lightThrough` is where the content to ask for ends. Content has the ids of the light events. It leaves out plugin requests and the pieces of finished blocks, as the opening does.
- **An empty list in a light `session.init` or `session.commands` never means "none"**: its `light` mark says how many entries were left out. The catalogue has them.
- A turn with no light event draws exactly as from the whole launch. A light event's own text, counts and outcome must not be drawn as complete.
- A light event can be among the newest: a very large one, with a longer head. `lightThrough` does not count it; its row fetches the rest when opened.
- A waiting request's event can be light. Its form comes from `session.pendingRequest`, as today.
- Readers outside the transcript and the agents panel (the summary panel, the unread preview) were not compared. The spec's open question on them stands.

## Not shown

The host's status and the transcript may disagree on which turn runs after an interrupt marker. The made-up launches are events, not engine frames, so they cannot show it, and nothing was logged.

## Review

Two rounds at `high`. The first found eight problems and the second four; all twelve are fixed. The worst: the newest part held very large events whole in memory, however old. It now holds copies of the size an opening carries.
