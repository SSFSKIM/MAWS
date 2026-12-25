# The older tool's questions on the question sheet's page

**The owner's words** (2026-12-25, to the Messages page's session): "for question sheet -- today we're only keeping questions asked through sheets, but some sessions didn't fully switched to the sheet tool yet and is still using previous queston tool (AskUserQuestion wrapper async questions) -- and I can't see those questions in question sheet today. Will it be possible to also allow me to view and answer those questions on question sheet page too? we can mark those from previous ask tool that they're not sheet tool."

Answered the same day: yes, in one list with the others, marked "Not a sheet question", answered as if in the terminal; the ones that hold a session up are there too and say so; a stopped session's are not listed until it runs again; no drafts kept across a reload and no history, at least at first.

**Why there are such sessions.** A session keeps the question tool it started with, so one begun before the sheet became the default (2026-12-24) goes on asking the older way until it ends. In the three days to 2026-12-25 the owner's Mac had 102 questions in 27 sessions asked so, against 31 in 9 sessions on the sheet.

## What it is

The page at `/` and `/s/<session>` lists the open questions of terminal and background sessions that no sheet holds: a call of sminos's `AskUserQuestion` before the sheet, asynchronous or not, and the engine's own.

- **Where they come from.** No record holds one. While its session runs, its sminos bridge says it is raised and MAWS already follows that for the app's "Needs you" (lane A, `src/services/lane-a/attention.ts`). `asks.ts` beside it lists the questions of that same list, so the page and the app show and hide one at the same moments, an accepted answer's five seconds' grace included. A session that starts again under the sheet has its older open questions imported to it once (the composite's §9), and its bridge then raises none, so none shows twice.
- **On the overview** they count on their session's one line, or make a line for a session with no sheet, and count in the tab's title.
- **On the session's page** they stand above the sheet's own cards: one card a call, since the tool takes one answer for the call's one to four questions. A choice and typed words may both be given; they go as the older tool joins them, `Zone fares, Season tickets, and …`. A question left alone in an answered card is left out.
- **A question its session waits on** says "The session is waiting for this answer." and has no Dismiss: declining one ends the agent's turn, which a button of that name does not say. The others have it, and the agent is told quietly, as after the terminal's own dismiss.
- **An answer** takes the road the app's card takes (`driver.answer`): refused if the terminal answered first or has the dialog up, its words then on the card.
- **What stays on screen.** An answer sent from the page stands as sent until the person goes to another place. One answered in the terminal leaves, unless something was written for it here: then the card says it was not sent. An answer whose fate is not known says so, and says to send it again only if the question stays. A card that ended while the person was elsewhere waits for them to have seen it on its session's page.

## On the page's server

The live connection's `ready` carries `asks`, the whole list, and `{ t: 'asks', asks }` follows when it changes (each `attention.changed`, told only where the list differs). Just after the services load, before each bridge has said what it holds (15 s at most), `ready` goes without `asks` and the page keeps the cards it has: an empty list would close them. `POST /api/asks` takes one answer or dismissal, under the composite's §8.2: the page's Host, exactly its Origin, the credential, and the pairing asked again once the body has come. An agent's words are text and Markdown on the card, as on a sheet's.

No wire version moves: the page server calls the service in process.

## Left out

- A session MAWS runs itself: its questions are its host's, and none was running on the owner’s Mac when this was written. The app's own card answers them.
- The outline: it lists the sheet's questions alone.
- Drafts across a reload, pasted pictures, and a history. The older tool ends with the sessions that have it.

## For the app's Inbox

`AskCard` (`src/renderer/src/sheet/`) draws one from what a surface hands it, and the spine's `asks` lists and answers them. The Inbox lists such a session as one line that opens it; with these it can answer in place.

## Acceptance

1. A running terminal session's open question, asked the older way, is on the page within seconds, on its session's line and in the tab's count, and its card is marked.
2. Answered on the page, the session goes on with the answer as from its terminal; answered in the terminal, it leaves the page.
3. One that holds its session up says so.
4. A stranger's page can neither read nor answer one.
