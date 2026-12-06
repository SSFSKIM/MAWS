# Question sheet, C9 — a video on a question, HTML in an option's preview: the MAWS side (2026-12-06)

> **Composite:** `docs/doperpowers/specs/2026-11-23-question-sheet-design.md`, child **C9** (A video on a question, HTML in an option's preview). **Parent pin:** master `8cc53e0a4141f5434793128f2f0dda7f6dcd704f`, where the composite's SHA-256 is `dce55649f1c001ddacdd0062e85560a68e39bd841ce6c6839979f95d51cc49c8`. **Ticket:** none yet (the composite's C9 says "to come"). The child's section in the composite ("### C9: A video on a question, HTML in an option's preview") is its spec. Its design is the composite's §1 ("What C9 adds"), §2.3 ("A video"), §8 ("Files and HTML on a card", binding where it is marked), §8.2 (its four rules and "Frames on the page"), §8.4 ("Video and HTML previews on these surfaces"), Acceptance 21 and the entries of X1, X5 and X7 that name C9. This document carries the constraints, the decisions the composite left to this child, the interfaces and the milestones of the MAWS side, and nothing of the design.
>
> **Paid live runs: one rig, estimated at US$0.15, under the owner's cap.** M5 runs Acceptance 21 on a real engine with Haiku, for a terminal session and a MAWS-run one, in the app and on the page. The owner approved **US$0.50 for all of this child's live runs together** (E16); with the sminos side's live case (estimated US$0.05) they are estimated at US$0.20.
>
> **Two documents, two repositories.** This one is MAWS's: the pin to the released set, the reader and the service, the card, the hosts, the other surfaces and the owner's pictures. The sminos side (`docs/doperpowers/plans/2026-12-06-question-sheet-c9-sminos.md` in doperpowers, branch `question-sheet-c9`) captures a video, keeps it, takes the option's marker and publishes the set at version 5; its probe (its M0) is committed in this repository's `spikes/protocol-probe/`. A path that begins `sminos/` or `tests/output-styles/` is doperpowers'; every other path is MAWS's. Where this document says V5 or §S1, it cites that document.
>
> **Written against:** MAWS master at `8cc53e0a4` and doperpowers `origin/main` at `377e897ce` (sminos 1.90.0; the set at version 4, digest `70170b29…6994`). Every fact below about what exists was read there and names its file and symbol.
>
> **Read before M1:** the sminos side's §S1, §S7 and §S8; `test/fixtures/sheet/PROVENANCE.md`; `src/shared/sheet/model.ts`, `read.ts`, `bind.ts` and `view.ts`; `src/renderer/src/sheet/test-support/pin.ts`. **Before M2:** `src/services/sheet/files.ts`, and `bodyFrom`, `body`, `verifiedBody` and `registerSheet` in `service.ts`; `cardsBody` in `remote.ts`; `src/endpoint/by-effect.ts`; `src/mawsd/sheet-page/checks.ts`, `sheet-routes.ts`, `headers.ts` and `frames.ts`; `src/shared/attached-files/kinds.ts`. **Before M3:** B7's execution document in doperpowers (`docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md`), its "What B7 asks, and of whom", §35 and §36 with their "As built"; every file of `src/shared/attached-files/`, `src/shared/sealed-frame/`, `src/renderer/src/attached-files/` and `src/renderer/src/sealed-frame/`; `src/renderer/src/task-board/TaskMarkdown.tsx` and the two board hosts (`src/renderer/src/task-board-app/host.ts`, `apps/sheet-page/src/board/host.ts`) for the calling pattern; `QuestionCard.tsx`, `SheetMarkdown.tsx`, `ReferenceView.tsx` and `host.ts` in `src/renderer/src/sheet/`. **Before M5:** `e2e/support/sheet-look.ts`, `e2e/words-shots.rig.ts`, `apps/sheet-page/e2e/shots.spec.ts`, and the heads of `e2e/sheet-live.rig.ts`, `e2e/sheet-maws-live.rig.ts` and `apps/sheet-page/e2e/sheet-live.rig.ts`.

After this child a person judging a question watches the agent's screen recording on the card itself. Where the agent placed it in the question's context it stands as a player that loads and plays when pressed, and a placed picture is drawn where it stands. A person choosing between directions for an interface sees each as a running mockup: an option whose preview is HTML is drawn in a sealed frame, in the surface's colors, as tall as its content, with its script run. Both hold in the MAWS app and on the local page, for a terminal session and for a MAWS-run one on this machine. Today a video cannot be referenced at all, and HTML in a preview is drawn as its text.

The frame holds none of its surface's powers. An agent's text can come from an issue, a web page or a log, so the frame is built against who writes a question. The card reuses the Task Board's parts for it and builds no second viewer and no second frame, so there is one seal to review.

Nothing in use changes, with one exception that the design intends. A sheet with no video and no HTML reads, draws and delivers as before on every surface, under a sminos or a MAWS of the version before. The exception: a Markdown image that names one of the question's image references, which today is a link that opens the reference, is drawn in place in the app and on the page (E7).

How to see each of these is Concrete Steps. What closes the child is its acceptance in the composite; the clauses that are this side's are cut under "The acceptance, by clause".

## Progress

- [x] (2026-12-06) This document written against MAWS `8cc53e0a4` and doperpowers `377e897ce`. Three HTML mockups written and measured (`test/fixtures/sheet/html-previews/`; the sminos side's V10).
- [x] (2026-12-06) The buildability review of this document, run by the composite's holder on `aabc3fd53`: six P1 and three P2, verdict not to dispatch M1 yet. All nine taken. `sheet.file` is shown local at each boundary that admits a command, and `sheet.body` through each class of device with a control (§I2, M2; finding 1). The rehearsal runs a read and an answer on the mixed record with the unchanged code, on a commit of its own that carries its own provenance (M1, Concrete Steps; findings 2 and 3). The loaders hold each generation of fixtures to its own expectation (M1, M2; finding 4). A video with no `changed` is read at the receiving boundary, and the cross-build's peer is named (§I1, §I6, M4; finding 5). The seal's cases observe at the receiver, with a control that is reached (M3; finding 6). The page's route has its failures (M2; finding 7). The shown preview is kept while focus is in its frame (E10; finding 8). The live run has all four cells, in scenes of its own under an enforced budget (E16, M5; finding 9).
- [x] (2026-12-06) The owner approved the cap: US$0.50 for the child's live runs together (E16).
- [ ] The composite's writer rules the last section's entries.
- [ ] M1 — the pin at version 5, read by the reader as it stands (the rehearsal on the doperpowers pull request's head; then the pin from its merge).
- [ ] M2 — the model, the reader, the service and the wire carry a video; the two sealed entrances refuse it; the page's route.
- [ ] The first landing (M1, M2 and the probe's files; one pull request).
- [ ] M3 — the card draws a placed file and a frame, with B7's parts; the app's host and the page's.
- [ ] M4 — desk-web and another Mac draw what §8.4 says; the mixes.
- [ ] M5 — the pictures and the owner's look; the live run; the acceptance as written.
- [ ] The second landing (M3 to M5; one pull request).

## Words this document adds

- **The parts.** What the Task Board's B7 built once for both surfaces, in four directories that name neither the board nor the sheet: `src/shared/attached-files/` (the kinds' table, `AttachedFileHost`), `src/renderer/src/attached-files/` (`AttachedFile`, `AttachedFileScope`), `src/shared/sealed-frame/` (`sealedDocument`, `SEALED_FRAME_POLICY`, `isLocalAddress`, `SealedFrameHost`) and `src/renderer/src/sealed-frame/` (`SealedFrame`, `useFrameTheme`).
- **A file** of a question: one of its references or one of its videos, as `filesOf` lists them (§I1).
- **Placed.** A file is placed where a Markdown image names it (E7), and is drawn there.
- **The marker.** An option's `previewFormat`, which is `"html"` where its preview is one HTML document (the sminos side's V9). **An HTML preview** is the preview of an option that carries it.
- **A host.** What a surface hands the sheet's components (`SheetHost` in `src/renderer/src/sheet/host.ts`): the app's for this machine (`appSheetHost`), the app's for a session on another Mac (`remoteSheetHost`), the page's (`pageSheetHost`) and desk-web's.
- **The two sealed entrances.** The native `sheet.body` as a remote caller reaches it over the endpoint, and the phone's `sheet.cardsBody` (`cardsBody` in `src/services/sheet/remote.ts`).
- **The mockups.** The three HTML documents under `test/fixtures/sheet/html-previews/`, written for this child as an agent writes them.
- **The second Mac.** A Mac that is not the owner's laptop, where anything that starts an engine or a browser by hand runs, under the host alias the dispatch brief names.

## Verification

- This document and the sminos side's: one adversarial review of the two execution sections' buildability with nothing but the documents and the code (`doperpowers:adversarial-reviewer`), run by the composite's holder before M1 is dispatched; it is done (Progress), and what it led to is checked by the milestones' task reviews. Its lens for this document: whether any path from a sealed entrance reaches a video's bytes; whether any path puts an option's HTML into a document of the app's or of the page's origin; and whether each of B7's parts is used as built or was bent.
- Each milestone: the task review of doperpowers:subagent-driven-execution at its boundary. M2 is reviewed before M3 starts (M3's hosts call M2's command and route).
- **The first landing** (M1, M2): doperpowers:review-code at **medium**. It draws nothing. The lens: that neither sealed entrance can resolve a video's hash, shown by where the lookup is made and not by a test alone; that `sheet.file` has no row a remote caller is offered; that the page's route answers a type only from bytes it has read; and that every suite which walks the set observes the reader as it stands.
- **The second landing** (M3 to M5), which mounts the frame: doperpowers:review-code at **high**. A fault here runs a script an agent wrote in a document that holds the app's bridge or the page's credential. The lens: every place an option's preview goes once it is marked HTML, and that each is the frame's host or a text node; that the sheet's hosts hand the parts nothing the board's hosts do not; that no object URL is made of bytes whose type was not read from them; and that focus and pointing can neither mount a frame that is not shown nor leave one mounted that is not.
- A fix made after either branch review is reviewed at the same rung, once, narrowly.
- The owner looks at the built card before the second landing (M5, E15). Two of the three things they are asked change a ruling of theirs.

## Constraints on every milestone

**Before the first command, in every brief made from this document.** The machine an executor works on is kept clean, and a brief says so in its first lines, above the task: nothing is installed there, nothing is built there, and no test runner, Electron app, daemon, engine or browser is started there (the owner's rule). Every gate runs on GitHub Actions, from MAWS's main checkout: `scripts/ci-gate.sh <worktree> --gates static,unit,probes` for class 1a, and `--gates e2e:<group>` for an e2e group, which the script sends to its lane (the Electron groups to a Mac, `sheet-page` and `desk-web` to the pool). A call that names no gates is refused. What only a person's browser or a real model shows (M5) runs on the second Mac.

**Paid runs.** M5's live rig is the only one. It runs under the owner's cap (E16), and stops before a request that would pass what is left.

**Binding inheritance.**

- §8, "The sheet reuses B7's parts, and builds no second file viewer and no second frame." Nothing in the four directories of the parts is edited by this child; a change one of them needs is agreed with B7's holder first (the Task Board's X8).
- §8, "HTML runs only in an option's preview, and only in a frame." A preview is HTML only where its option carries the marker. The question, a label, a description, the context and a Markdown preview draw a tag as its text.
- §8, "Bytes reach a surface as data." No route of the page server, of main or of the endpoint serves a body by an address alone; an object URL is one the surface made, of bytes whose type it read from them, and is the source of an image or a player and of nothing else.
- §8, placement draws only what the question captured: a destination is matched against the question's files and against nothing on disk.
- §8.2's four rules, with the frame host as their one exception; on the page an option's HTML becomes a document only under the frame host.
- §8.4: neither sealed entrance serves a video's body, to any caller, whatever its size, and no byte of it is read for one.
- X1's additive representation; X5's boundary (a consumer of the sheet imports `src/shared/sheet/` and `src/renderer/src/sheet/`, which from this child import the parts).
- Light theme is the default; components use tokens only (the repository's rule). A frame takes its colors from `useFrameTheme`.
- Nothing in use changes, E7's exception apart. Each milestone's "Proves" says which existing suites show it.

**The repositories' rules.**

- **Both repositories are public**, and this one's gate refuses a change that adds a path under a person's home. No file, test, fixture, document, picture or commit message carries one, nor a machine's name, an account, a hostname or a socket path. Fixtures use invented paths (`/Users/me/…`). A picture put to the owner shows invented text alone.
- The pinned set under `test/fixtures/sheet/set/` is never edited; it is copied again whole by `PROVENANCE.md`'s procedure.
- Work in the worktree `.claude/worktrees/question-sheet-c9`, branch `question-sheet-c9`, which holds this document; the second landing's branch is cut from master once the first has merged.

**Edges.**

- *The Task Board's B7* has landed whole (#1039, #1065 and #1068), and its holder confirmed on 2026-12-05 that C9 builds on master as it is. Both edges the composite names are met.
- *The sminos side.* M1's rehearsal needs the doperpowers pull request's head; M1's pin needs its merge. M2 to M5 need nothing more of it. A MAWS that draws a video on a machine whose plugin is earlier finds none to draw.
- *The hosted store's H4, H7 and H8* take the sheet's video and frame to the hub, to Fleet Web and to the app for another Mac. Nothing here waits for them and nothing here builds what is theirs. H7 changes `SheetHost` in place (the store design's Z7); E6's two members are what it will find.
- *The wire.* `WIRE_MINOR` is 78 on master and other work moves it: M2 takes the next number at its rebase. The two-build check (`e2e:cross-build`) runs the tested tree beside a peer whose wire is a minor apart, by default a state of master, and refuses equal minors; once the first landing is on master, master's wire holds `sheet.file` (M4).

**Facts of the code at the pins.**

- **A stored reference is one of two kinds, in loose objects.** `StoredReferenceSchema` (`src/shared/sheet/model.ts`) is a discriminated union of `text` and `image`; a record that holds a third fails `SheetStateSchema` whole and reads `UNREADABLE.schema` (`readState` in `src/services/sheet/reader.ts`). A question and an option are loose objects: a member they do not name is taken, and travels. `modelOf` (`read.ts`) spreads a stored question and adds `changed` to each reference, so a member this build does not know is in its model as stored.
- **A command is admitted in three places.** A `sheet.*` command a window may send is named in `src/shared/ipc/names/sheet.ts` (bridged to the renderer), graded in `src/shared/ipc/grades/sheet.ts` (`{floor, byEffect: true}`: callable by a window of this machine, and by a caller the endpoint carries only where `BY_EFFECT` in `src/endpoint/by-effect.ts` holds a rule for it and `src/endpoint/offers.ts` a row), and given a time in `src/services/command-budgets.ts`. `sheet.cardsBody` is `internal`: the endpoint's own, for a phone's call it admitted, whose `allowed: false` it answers as `class` (`#cardsBody` in `src/endpoint/calls.ts`).
- **The remote view sends a question whole.** An open item is `{part: 'open', question}` (`view.ts`), so every member of every option and reference travels to another Mac's app and to the phone's page. An item that encodes to more than `SHEET_VIEW_PAGE_BYTES` (512 KiB) less `STUB_BYTES` (4096) is a stub. `cardsReferences` (`cards.ts`) is the set of hashes of `references` of open questions.
- **The digest names four members of an option and seven of a reference** (`boundQuestion` in `bind.ts`).
- **A body is read whole and travels in one message.** `readBody` (`src/services/sheet/files.ts`) answers a text or one of four raster types, refuses past `BODY_MAX_BYTES` (16 MiB), and reads the type from the bytes (`imageTypeOf`). `SheetBodySchema` carries an image as base64. `bodyFrom` (`service.ts`) resolves `{ref}` against the `references` of open questions and nothing else.
- **The two sealed entrances ask what they ask today.** `registerSheet`'s `sheet.body`, for a remote caller, answers `verifiedBody`'s result, and is graded `view` (`BY_EFFECT` in `src/endpoint/by-effect.ts`). `cardsBody` admits a hash only where `cardsReferences` holds it. Neither looks at a reference's kind or size; the endpoint answers `too-large` past `MESSAGE_MAX_BYTES` (4 MiB) less 1024.
- **The page's body route** (`bodyOf` in `src/mawsd/sheet-page/checks.ts`, answered in `sheet-routes.ts`) is `GET /api/sheets/<session>/body?ref=|text=|upload=`, under the credential, and answers `text/plain` or an image's type. The page's policy already holds `img-src 'self' data: blob:`, `media-src blob:` and `frame-src` for the frame host (`headers.ts`).
- **The frame host is served whatever the board's switch says.** `POST /api/frames` (`frames.ts`: the page's Origin and the credential; a document of at most `SEALED_DOCUMENT_MAX`, 256 KiB) answers `http://sealed-frame.localhost:<port>/<ticket>`; `FRAME_TICKETS_MAX` is 64 a browser, shared by the board and the sheet, the oldest dropped; an unknown ticket is 404. In `apps/sheet-page/src/api.ts` the calls `frame` and `file` are members of `BoardApi`, not of the sheet's `Api`.
- **In the app a frame is a token of main's.** `layout.sealedFrame({document})` answers `{token, url}` at `maws-artifact://<token>/frame.html` under `SEALED_FRAME_POLICY`, released by `layout.releaseFrame`. A window holds at most `FRAME_TOKENS_MAX` (32) tokens, shared with its file frames; a mint past it fails. Main's filter passes a sealed frame `https:` and `wss:` requests whose address `isLocalAddress` does not call local (`shouldCancelRequest` in `src/render/policies.ts`).
- **`SealedFrame` takes `{html, n, host, theme, fallback}`.** With a null host it draws `fallback` and mints nothing. It mints at every mount and every new document, unmounts when its place is more than 600 px from view (`NEAR_MARGIN`) and mints again on return, tries twice (`FRAME_REPORT_MS`, 10 s without a height), then draws `fallback`. It acts on a message only from its own frame's window, and hands an address to `host.open` only for a live press in that frame. "Not run here." is the board's copy, not the part's.
- **`sealedDocument` writes its own head and then the block as written.** The doctype, a `meta`, one `style` (the six variables, no margin, a transparent background, the color and the font on `html, body`), one `script` (the height's reports, a pressed link's address), then the HTML it was handed, untouched.
- **`AttachedFile` takes `{file: {id, name, kind, bytes}, host, as, alt, words}`** and is built of phrasing elements, so it stands inside a paragraph. A picture is read as its place nears the view and opens at full size on a press; a video is read only at its press, whole, and plays in its place. With a null host, or a read that failed, it draws the file's name and `words.cannotShow`. Reads are shared within an `AttachedFileScope` and released when it ends. `AttachedFileHost.file(id, kind, signal)` answers an object URL with its `release`.
- **The card shows one preview.** `previewOf` (`QuestionCard.tsx`) takes the pointed option's, else the focused one's, else the picked one's, else the recommended one's; `pointed` is cleared when the pointer leaves the option's row. The preview stands beside the options from 560 px by a container query on the card (`@min-[560px]:grid-cols-2`), under them below.
- **A Markdown image is a link to the sheet.** The transcript's sanitizer turns an image that is not `data:image/` into a `maws-image:<source>` link, which `SheetLink` (`SheetMarkdown.tsx`) draws: a source that is a reference's `path` or `abs` is a chip that opens that reference's viewer; any other is a path link in the app and refused elsewhere. `SheetMarkdown` passes the transcript's `Markdown` neither `image` nor `html`, so raw HTML is text.
- **A stored call's row draws labels.** `src/shared/sheet/call.ts` reads an entry's question, header and option labels, and no preview.
- **The loaders hold a fixture to one of two files.** The components' loader (`PIN_CASES` in `src/renderer/src/sheet/test-support/pin.ts`) and the Node suites that walk the set take a case's `earlier.*.json` where it has one and its `show.*.json` otherwise. C10's cases have both and are held to `earlier.*`: their `show.after.json` holds what this reader does not read yet (a press's stale dismissal).
- **Two of the three live rigs hold a budget.** `mawsLiveConfig` (`e2e/support/sheet-live.ts`) reads `SHEET_LIVE_CAP_USD` and its model stand-in forwards under it; the page's rig reads `SHEET_LIVE_BUDGET`. `liveConfig`, the terminal session's rig in the app (`e2e/sheet-live.rig.ts`), reads none.
- **A row's focus is the row's alone.** `QuestionCard` sets `focused` when an option's row takes focus and clears it when that row loses it, wherever focus went.

## What C9 asks, and of whom

Nothing is built in a tree this child does not hold. The page server, the endpoint's table and the sheet's two directories are the sheet's own. Three things are used as built and named here so that their holders know:

| | holder | what is used | what would change it |
|---|---|---|---|
| Q1 | B7's (the Task Board's X8) | `SealedFrame` is handed a whole HTML document as `html`. `sealedDocument` writes it after its own head, and an HTML parser folds the second doctype, `html`, `head` and `body` into the document it has begun, so the mockup's own style and script apply after the part's. | M3's e2e shows it in the app's engine and in the page's. If an engine draws it wrong, the fix is in `sealedDocument` and is B7's holder's to agree before it is made; until then such a preview is drawn as its text. |
| Q2 | the holder of main's file frames | a window's 32 frame tokens are shared by its file frames, the board's frames and now the sheet's | one preview is mounted a card and only near the view (E11), so a sheet adds a handful. Nothing is asked. |
| Q3 | B7's | the 64 tickets a browser, shared | the page's host mints at every mount and keeps no address (E6); the part's second try covers a ticket dropped as the oldest. Nothing is asked. |

Not used: `AttachedStageHost` (`admit`, `stage`). The human's video in an answer is outside this round (the composite's Deferred), so the sheet stages nothing. Not taken: the board's reading of a body (`src/shared/task-board/body.ts`), which is the board's own; the sheet reads no Markdown for HTML.

## Decisions settled at authoring

**E1 · The model keeps a video where the record does; one it cannot read is passed over, and one with no `changed` is read.** A question gains `videos`, beside `references`, in the stored shape, in the read model, in the view and in the cards, as the sminos side's §S1 states it; the read model adds `changed` to each. One function, `filesOf(question)`, lays the two lists out in the entry's order by `place`, and every component reads a question's files through it. An entry of `videos` that is not of the shape, a media type this build does not know among them, is left out of the model and the record is still read. That is X1's rule turned forward: a later type must not blank a sheet at this build, as a third kind of reference would have blanked one at every earlier build. A build before this one copies `videos` through as stored, with no `changed` (Facts), so a model, a view or a card that this build *receives* may hold a video without it: wherever one is parsed from another process, a missing `changed` is read as `null`, not known, and the video is kept. A video is never left out for lacking it.

**E2 · Only the exact marker makes a preview HTML.** `isHtmlPreview(option)` is `option.previewFormat === 'html'` with a `preview` present. Any other value, a marker with no preview, and every option of a multi-select question are Markdown or nothing. A reader of an earlier build never tests it and draws the document as text, which is what §8 says a surface that lacks a part draws.

**E3 · A video's bytes have a command of their own, in pages; `sheet.body` never answers one.** A video is up to 64 MiB and `sheet.body` carries a body as base64 in one message, so a video cannot be one more kind of `SheetBody`. `sheet.file` (§I2) reads a page of at most `ATTACHED_PAGE_BYTES` (1 MiB), as `taskBoard.file` does, and the renderer's host joins the pages into one `Blob`. The reader (`readVideo` in `files.ts`) opens `videos/<sha256>` in the record (the sminos side's V6) as `readBody` opens a body (no link, a regular file, in a directory that is one), holds one page in memory, and answers `gone` where the file's length is not the model's `bytes`, is past `VIDEO_MAX`, or its first bytes are not the model's `mediaType` by `kindOfBytes`. An image and a text go as they go today.

**E4 · The sealed entrances refuse a video by where it is stored.** A video is no entry of `references` and its bytes are not under `refs/` (V5, V6). `references` is all either entrance resolves a hash against and `refs/` the one directory it reads for one, so a request for a video's hash finds no reference and opens no file. That is true of every earlier MAWS as well. Two things make it a rule and not a property of the lookup. `bodyFrom` answers `gone` for a hash that a video of an open question carries, before it looks at `references`, so the refusal survives a later change of the lookup. And `sheet.file` is callable by a window of this machine alone: its handler answers a remote caller `gone` before it reads the model, `BY_EFFECT` holds `NO_RULE` for it, and `src/endpoint/offers.ts` has no row. The native entrance's answer is `gone` and the phone's is `class`, which are the answers each gives today for a hash it does not serve, so an earlier client reads them.

**E5 · The page serves a video on the body route, under one more name.** `GET /api/sheets/<session>/body?video=<sha256>`, held to the body route's checks in their order, answers the stored `mediaType` once the first page's bytes have been read as that type, with the stored `bytes` as its length, written a page at a time from `SheetService.file`. No range is answered: the page's script fetches the whole with the credential and plays it from memory (§8.2's fourth rule). It is a second query name and not a `ref=` that can be a video, so that `ref=` stays what `sheet.body` is and the two refusals of E4 are one rule on both paths.

**E6 · A host gains two optional members, and the opening it has is the frame's.** `file`, which answers one of a question's files as an object URL with its release, and `frame`, which answers an address for a frame's document with its release (§I4). `SealedFrameHost.open` is the `openLink` every host has, which opens only `http` and `https`. The card makes the parts' two hosts from these, once a host object, so a host rebuilt by a render reads and mints nothing again (the board's `useFileHost` and `useFrameHost` are the pattern). `file` takes the session, since one host serves every session and the parts' `file(id, kind, signal)` names none. The page's `frame` mints at every call and its `release` does nothing, as the board's.

**E7 · A Markdown image places a file wherever the sheet draws agent-written Markdown with the question's files: the context, and a Markdown preview.** The composite asks the plan to say which, the ruling having named the context. Both, for three reasons. One component draws both with the same files (`SheetMarkdown`), so placing in one and not the other is the case that would need code. A preview is where an agent shows what an option looks like, and a captured screenshot placed there is the plain version of what an HTML preview does with a frame. And it adds no power: the same component draws the same captured bytes. The rule of what is placed is `placedOf` (§I5).

A file placed in the context leaves the list of references, and one placed only in a preview keeps its row, because a preview is shown one at a time and a file must never be nowhere. One reading decides both: the list is drawn from what the context's Markdown pass reports it placed, not from a second parse of the text, so a file is in exactly one of the two places.

This changes how one thing in use is drawn: a Markdown image naming an image reference is a chip today. The ruling applies placement to an image ("the same act by the same component at no added risk"), so it is the design's intent, and it is said in this document's opening.

**E8 · A host with no `file` draws less.** An image placed stays today's chip, which opens the reference's viewer in the list, so that on the two sealed paths a body is still asked for only when its reference is opened (C6's rule, §8.4). A video, placed or in the list, is `AttachedFile` with a null host: its name and the sentence that it cannot be shown here.

**E9 · A frame is `SealedFrame`, handed the preview whole.** `html` is the option's `preview` as stored; `n` is the option's place, from 1; `theme` is `useFrameTheme()`; `fallback` is the sheet's own: "Not run here." over the preview's text, in the sheet's words (E13). The same fallback is drawn by a host that gives no address and by a frame that never reports. Nothing reads the document, trims it or checks it for a doctype: the part and the frame's policy are the seal, and the sheet adds no second filter that could be the one trusted.

**E10 · In a question that has an HTML preview, the previews stand under the options at the card's full width, and pointing shows none.** *This is the form the owner is shown, and theirs to rule (E15).* Two parts.

- *The place.* The composite recommends that a preview which holds a frame is drawn under the options at every width. It is built by the question and not by the preview shown: where any option of a question has an HTML preview, every preview of that question stands under the options. A card that changed from two columns to one as the shown preview changed would move under the person's pointer.
- *Which preview.* The focused option's, else the picked one's, else the recommended one's. Pointing changes nothing in such a question. With the frame under the options, every option below the one a person wants lies between it and its frame, so pointing would start a mockup at each row the pointer crosses and take away the frame it was heading for. Focus that moves from an option's row into the preview shown for it is still that option's: a row's focus is cleared today wherever focus goes (Facts), and with no pick and another option recommended, a press inside the frame would swap the frame for the recommended one's under the person's hand. So the shown option is kept while focus is inside its preview, and for as long as it stays there; when focus leaves the preview for anything but that option's row, the rule above decides again. Nothing is picked by this: no draft is made, and Send's count does not move. A person sees another option's mockup by focusing or picking it.

A question none of whose previews is HTML keeps today's rule and today's place, pointing included.

**E11 · One preview at a time, made when it is shown.** Only the shown preview's frame is mounted, and the part unmounts it away from the view. Moving between two options makes each frame anew, with a fresh token or ticket, and nothing a mockup's script did is kept between two showings. M5 measures what that costs (E15). Showing every option's frame together was the alternative the owner's own words raise ("side by side"), and it is put to them with the pictures.

**E12 · A card is one scope of files.** `AttachedFileScope`, keyed by the question's id and revision, wraps the card, so a picture placed in the context, the same picture in a preview and its full size share one read, and a card left, or a question revised, releases what it read.

**E13 · The sheet brings its own words to the parts, and they are the board's sentences.** The parts hold no string. The sheet's copy (`SHEET_WORDS` in `src/renderer/src/sheet/copy.ts`) gains: `Loading…`; `This video can’t be played here.`; `This file can’t be shown here.`; `Close`; `Play <name>`; a size as the board writes one; and `Not run here.`, which the composite already states. One person reads the same component on the board and on the sheet, on the same page, and two wordings for one thing would be a fault. In a reference's row a video says `video` where a text says its lines.

**E14 · The sheet's body reader stays its own.** No reader is shared with the board. The reasons are in the last section (entry 20), since proposing one was the composite's writer's call. What is shared is what B7 made neutral, and C9 uses all of it: `kindOfBytes`, `VIDEO_MAX`, `ATTACHED_PAGE_BYTES`, `isVideo`, the two components and the frame host.

**E15 · What the owner is shown, and asked, before the second landing.** The pictures of §I7, of the built card, with invented text. Three questions, each with the picture that answers it:

1. *The frame's width.* "A mockup is drawn under the options, across the whole card, on a narrow card and on a wide one. Your ruling of 2026-11-24 puts a preview beside the options from 560 px, which the last picture shows for the same mockup. Keep it under the options for a mockup? (Recommended: yes. A preview written as Markdown keeps your rule.)"
2. *One at a time.* "One mockup is shown at a time: the picked option's, or the recommended one's before you pick. Switching starts the other mockup afresh, which took ‹the measured time› here, and nothing you did in the first is kept. The other way is every option's mockup stacked under the options, each running while it is on screen. Keep one at a time? (Recommended: yes.)"
3. *Pointing.* "In a question with mockups, pointing at an option does not change the preview, as it does today for a text preview; you pick an option to see its mockup. Keep it so? (Recommended: yes; with the frame under the options, pointing would swap the mockup away as you move toward it.)"

The first two are the composite's own open point; the third comes with building the first. A "no" to any is a change to E10 or E11 alone and is built before the landing.

**E16 · One live run of all four cells, in scenes of its own, under the owner's cap of US$0.50 for the child.** Acceptance 21 names four cells: the app and the page, each for a terminal session and for a MAWS-run one. M5 runs all four on the second Mac, on Haiku, with two asks: the terminal session's question is read in the app and on a page paired to the same machine, and so is the MAWS-run session's, the page opened on the question the app's rig already has, which costs no turn. The scenes are C9's own, chosen by name, so a run pays for nothing of an earlier child's steps: each of the three rigs gains a scene that is run alone. Each is given what is left of the cap and checks it before every request that reaches the real model; the terminal session's rig in the app holds no budget today (Facts) and gains the same guard before its scene is run. The plugin under test is the released one, named by the doperpowers merge commit in the run's record. The estimate is US$0.15 for up to three full runs, and the sminos side's live case is estimated at US$0.05; the owner approved **US$0.50 for all of this child's live runs together** (2026-12-06). Everything else is proven without a model, on a record the test seeds.

**E17 · Two landings.** The first (M1, M2) pins the set and carries a video's bytes to nobody yet: no component asks for one. It is safe alone, and it lets the pin move before other work piles onto it. The second (M3 to M5) draws, and waits for the owner's look. Between the two a question with a video is drawn without it and an HTML preview as its text, which is what the surfaces of today already do with a sminos of this version.

**E18 · The wire grows by one command.** `sheet.file` raises `WIRE_MINOR` and moves the wire's manifest and fingerprint. An app of this build beside a `mawsd` of an earlier one is answered no such command: the host's `file` answers `failed` and the video says it cannot be shown here. A `mawsd` of this build beside an earlier app is asked nothing new.

## Interfaces and Dependencies

### §I1 · The model (M2)

`src/shared/sheet/model.ts`:

    SheetVideoSchema        a loose object: place (int ≥ 1), path, abs, sha256 (64 hex), bytes (int ≥ 1), kind 'video',
                            mediaType 'video/mp4' | 'video/quicktime' | 'video/webm', size, mtimeMs; in the read model, changed: boolean | null,
                            a missing `changed` read as null wherever a model, a view or a card is parsed from another process
    question.videos         optional, on the stored question and on the read one; an entry that fails the shape is left out (E1)
    isHtmlPreview(option): boolean                      E2
    SheetFile = SheetReference | SheetVideo
    filesOf(question): SheetFile[]                      both lists as one, in the entry's order by `place`

`modelOf` (`read.ts`) adds `changed` to a video by the function it hands a reference to; `changesOf` (`src/services/sheet/reader.ts`) stats a video's `abs` as it stats a reference's. `boundQuestion`, `cardsReferences`, the view's cut and the stub rule do not change. The receiving boundaries are the window's read of this machine's model (`sheet.read`, whose `mawsd` may be of the build before), `modelOfView` for another Mac's view, and the phone's cards. An option's `previewFormat` needs no schema: an option is a loose object, and `isHtmlPreview` is its one reader.

### §I2 · The service and the wire (M2)

    SheetService.file(session, video: string /* sha256 */, offset: number, length: number): Promise<SheetFileRead>
    SheetFileRead = { ok: true; kind: 'video/mp4' | 'video/quicktime' | 'video/webm'; bytes: number; content: string /* base64, one page */ }
                  | { ok: false; why: 'gone' | 'failed' }
    'sheet.file': { input: { session, video, offset (int ≥ 0), length (1 to ATTACHED_PAGE_BYTES) }, output: SheetFileRead, owner: 'machine' }

`file` answers only a hash that a video of an open question of the session's model carries, from `videos/` of the record that model was read from, and `gone` otherwise; every page of one read carries the same `kind` and `bytes`. The command is admitted as `sheet.body` is for a window and as nothing is for anyone else (Facts): named among the bridged commands, graded `{floor: 'view', byEffect: true}`, `NO_RULE` in `BY_EFFECT`, no row in `offers.ts`, a time in the budgets; and `registerSheet` answers a remote caller `gone` without reading. `bodyFrom` answers `gone` for `{ref}` naming a video's hash (E4). A stand-in for the service carries `file`.

### §I3 · The page server (M2)

    GET /api/sheets/<session>/body?video=<64 hex>       the body route's checks, in their order
        200  Content-Type: the video's stored type; Content-Length: its stored bytes; the standing headers and no-store; the bytes, a page at a time
        404  no such video on an open question, or its bytes are not that type or that length

No other route changes. `bodyOf` takes the fourth name; a query that holds more than one parameter names no body, as today. The type and the length are sent only once the first page has been read and its bytes are the stored type's; a mismatch is 404, with no header of a video sent. Each page is written and its drain waited for before the next is read, as the board's file route writes (`board-routes.ts`), and a client that closes ends the read. A read that fails after the first page destroys the response short of its length, which the page's script reads as a failure and makes no URL of. The frame host refuses the route as it refuses every route of the page.

### §I4 · The host (M3)

`src/renderer/src/sheet/host.ts`, both optional:

    file?(session: string, file: { sha256: string; kind: AttachedKind }, signal: AbortSignal): Promise<AttachedFileLoad>
    frame?(document: string): Promise<SealedFrameLoad>

What each surface's host supplies:

| host | `file` | `frame` |
|---|---|---|
| the app, this machine (`appSheetHost`) | an image through `sheet.body`; a video through `sheet.file`, page after page until `bytes` are read, each page's `kind` and `bytes` equal to the first's | `layout.sealedFrame`; its release is `layout.releaseFrame`, once |
| the app, a session on another Mac (`remoteSheetHost`) | none | the app's own, as above |
| the page (`pageSheetHost`) | an image through the body route; a video through `?video=`, the answer's blob | `POST /api/frames`; a release that does nothing; no address kept |
| desk-web | none | none |
| a stand-in (the harness, a test) | what its tests use | what its tests use |

Every `file` makes its object URL only after it has read the type from the bytes (`kindOfBytes` over their first 64) and found it the `kind` asked, within that kind's bound; anything else is `gone`. A read whose signal ends answers `failed`, makes no URL and asks for nothing more. The page's `frame` call is the one `BoardApi` has, moved to where both hosts reach it, with one implementation.

### §I5 · The components (M3)

`src/shared/sheet/placed.ts`:

    placedOf(destination: string, files: readonly SheetFile[]): SheetFile | null

- a destination with a scheme names nothing (a web image is not drawn, as before; a `data:image/` one is the transcript's, as before);
- it is decoded once, a malformed escape compared as written, and a leading `./` dropped;
- it names the file whose `path` or `abs` it equals;
- else, where it holds no `/`, the one file whose `path` ends in it as its last part; none where two do;
- only an image of the four raster types or a video is placed. A text reference is never placed and keeps its chip.

`SheetMarkdown` draws a Markdown image (a `maws-image:` link, Facts) that `placedOf` names as `AttachedFile` with `as="placed"`, its alternative text the image's own, where the host has `file`; otherwise as E8 says. It reports the files it placed to its caller. An image inside a link's text is drawn just after the link, the link kept, as the board draws one.

`ReferenceView`, for a video, is a row like any reference's, and opened it holds `AttachedFile` with `as="placed"`.

`QuestionCard`: E10's rule in `previewOf` and in the grid; an HTML preview drawn as E9 says; a Markdown preview drawn by `SheetMarkdown` as today; `AttachedFileScope` around the card (E12); the list of references drawn from `filesOf` less what the context placed (E7). The label line above a preview (`data-sheet-preview`) stays for both formats.

Nothing of `src/renderer/src/task-board/` is imported.

### §I6 · What each mix does on this side (M1 and M4 observe)

The sminos side's §S8 has the record's rows, 1 to 10. These are the builds' own:

| | the mix | what happens |
|---|---|---|
| 11 | this app, a `mawsd` of the build before | the model it is sent holds `videos` as stored, with no `changed`, which this app reads (E1). `sheet.file` is not answered, so a video says it cannot be shown here. An HTML preview runs, since the frame is the app's own. |
| 12 | this app for a session on another Mac whose MAWS is of the build before | the view carries `videos`, with no `changed`, and `previewFormat`, as that machine's reader passed them: the preview runs, the video is its name. |
| 13 | an app of the build before for a session on a Mac of this build | the sminos side's row 2. |
| 14 | this page server, a tab loaded before it was updated | the tab draws as the sminos side's row 1 until it reloads. |

### §I7 · The pictures (M5)

Each of the built card, from a record the scene seeds with invented text, the three mockups and one small recording made for the purpose:

1. a wide card with a picture and a video placed in its context, the video before its press;
2. the same with the video playing;
3. the same question's list, a video that was not placed, its row opened;
4. a wide card with two HTML previews, the first option picked: `settings-sidebar.html` under the options;
5. the same with the second picked: `settings-tabs.html`;
6. and 7. the same two on a narrow card (under 560 px);
8. picture 4 with the preview beside the options, as the standing rule would draw it. The scene makes it by setting the grid's class in the page, and nothing in the product can;
9. picture 4 in the dark theme;
10. picture 4 on the local page, in a browser;
11. the same question on desk-web at 390 by 844: the video as its name, each preview as its text;
12. a preview that did not run: "Not run here." over its text.

They come from the steps the gates already assert. The app's are steps of `e2e/support/sheet-look.ts`, which `e2e:lane-a` runs and which attach their pictures, so `--evidence` yields them. The page's are `apps/sheet-page/e2e/shots.spec.ts`'s, which writes only where `SHEET_SHOTS` names a directory, and desk-web's are `apps/desk-web/e2e-hub/cards-sheet.shots.ts`'s; both are run on the second Mac. With them goes one figure: the time from picking an option to its frame's first height, for each mockup, in the app and on the page, the median of five.

## The acceptance, by clause

The child's acceptance is the composite's Acceptance 21 and the list beside it. These are the clauses that are this side's; the sminos side's document holds A1 to A14.

| | the clause | proven in |
|---|---|---|
| L1 | in the app and on the page, for a terminal session and a MAWS-run one: a picture placed by a Markdown image is drawn where it was placed and a video as a player there, which loads and plays when pressed; a reference that is not placed keeps its collapsed viewer | M3 (a seeded record, both surfaces); M5 (live, all four cells) |
| L2 | each of two HTML previews is drawn in a frame in the surface's colors, as tall as its content, and its script has run | M3; M5 |
| L3 | from inside a frame on a card: the surface's own document, the page's credential and the app's bridge answer nothing; a plain `http:` request is refused on both surfaces, the page server's own host among them; in the app a request to a loopback, private, link-local, shared or tailnet address or to a local name is cancelled, and one to a public `https:` address passes | M3: one case a surface, the reporting document an option's preview on a card, judged at the receivers, with a public `https:` control that is reached. The part's own suites (B7's) hold the table of addresses |
| L4 | the frame host answers only a document the page minted, and refuses every page, pairing, body and live route | B7's `frames.test.ts` and route tests, unchanged; M2 adds the `?video=` route to the table of routes it refuses |
| L5 | the frame moves no page and opens no window; a web link pressed in it opens in the browser and no window of the surface, one opening for one press; a link to a local address, a message from another window, a message of another shape and a post with no live press open nothing | the part's suite, unchanged; M3: on a card, one press makes one real opening on each surface, and a message with no press makes none |
| L6 | a frame out of view is unmounted and made again on return; one that never reports its height is drawn as its text | the part's suite, unchanged; M3: a sheet scrolled away and back holds a frame newly minted, and a document minted and silent is asked for twice and then drawn as its text |
| L7 | a block of HTML in a context, a question, a label, a description and a preview written as Markdown is drawn as its text | M3 |
| L8 | no response of the page's origin carries an option's HTML as a document | M3: the page's case records every response of the page's origin while the card is drawn and a preview shown; none is of an HTML or SVG type but the shell, and the shell holds none of the preview |
| L9 | no request of the page server, of main or of the endpoint without its credential is answered with a body, a video's included; no element of the app's or the page's document loads a body from a route | M2 (the route without the credential, with another's Origin, under the frame's Host); M3 (the player's and the picture's source is a `blob:` address the surface made) |
| L10 | a direct request for a video's body over a sealed path, the video small enough for one sealed message, is refused before any byte of it is read: to a native device whose member may view the session and does not own it, to one whose member owns it, and to the phone | M2: each of the three through the entrance its class has, after an ordinary reference it is served as the control, with every open of a file under the record counted |
| L11 | desk-web's cards, and the app for a session on another Mac over C6.2's link, draw what §8.4 says, and such a question is answered from each | M4, a Send from each among it |
| L12 | a sheet that holds a question with a video, one with an HTML preview and one with neither is read and answered by MAWS's local reader, by the app on another Mac and by the phone's page, each at the build before this child; no Send of an earlier phone is refused for a digest that does not meet | M1, on `mixed`, before the doperpowers merge: master's reader, view, cards and digest, each held to `earlier.*.json`, and an answer to each question by each of the three ways, as far as the door's client. The door's half is the sminos side's row 8 |
| L13 | the set at version 5 is pinned by MAWS's tests | M1 |
| L14 | a sheet with no video and no HTML reads, draws and delivers as before, on every surface, under a MAWS of the version before | every existing suite and e2e group, unchanged but for E7's chip; `e2e:cross-build` |
| L15 | the owner has seen pictures of the built card, with a placed video and with two HTML previews on a narrow and on a wide card, before the last landing | M5 |
| L16 | the hosted page plays the video for an owner from the store's bytes and runs each preview in a frame of the store's frame origin | not this child's to observe: by the composite's words it is seen once both this child and the store's H4 have landed, and holds back neither landing |

## Plan of Work

M1 and M2 are the first landing. M3, M4 and M5 are the second.

### M1 — the pin at version 5, read by the reader as it stands

**At its end.** MAWS's pin is the set at version 5, and the gate shows that master's code, with no line of the reader, the view, the cards, the digest, the service or a component changed, reads every record of version 5 as its `earlier.*.json` says and takes an answer to each question of the mixed record. Its first run is a rehearsal on the doperpowers pull request's head, before that merges, on a commit of its own. Its second is the pin from the merge commit, whose digest is the rehearsed one.

**Touches.** `test/fixtures/sheet/set/` (copied again whole) and `PROVENANCE.md`; the suites that walk the set (`src/shared/sheet/*.test.ts`, `src/services/sheet/reader.test.ts`, `src/renderer/src/sheet/fixtures.test.tsx`) and the two loaders (`src/renderer/src/sheet/test-support/pin.ts`, `test/support/sheet-records.ts`), where a count or a list of cases must take the five new ones; new cases beside them for the rows below.

**Interfaces.** Consumes the sminos side's §S1, §S7 and §S8 as published.

**Decisions.**

- The rehearsal is a commit in a worktree of its own, cut from this branch, never merged and removed after its run. It holds the set copied from the pull request's head and a `PROVENANCE.md` row that names that head and its digest, since `pin.test.ts` reads the row against the manifest; the gate is run on that worktree, so the tree tested is the tree changed (Concrete Steps). A set whose digest moves after it is rehearsed again before the doperpowers merge.
- The pin itself is made in the landing's worktree from the merge commit, after the sminos side's M3. Its digest must be the one last rehearsed; where it is not, the pin stops and the rehearsal is made again on the merged set.
- A test that fails because the code as it stands cannot read or answer a record of version 5 is a finding against the set, sent to the sminos side while the number 5 can still change. It is never met by changing the reader here: that is M2.
- Both loaders go on taking a case's `earlier.*` where it has one. Every case new in version 5 publishes one, so at this milestone the unchanged reader is held to what a reader of version 4 computes, C10's cases and C9's alike.
- Two things are told apart, since an earlier reader copies a member it does not know (Facts): what is in the model, and what is drawn. `earlier.*.json` holds `videos` and `previewFormat` as stored; the components draw neither.

**Does not touch.** `src/shared/sheet/model.ts`, `read.ts`, `view.ts`, `cards.ts`, `bind.ts`; the service; any component.

**Proves.** L12, L13; the sminos side's §S8 rows 1 to 3. Behaviours its tests pin, each on master's code:

- for each of the five new fixtures and both sides, the reader's model equals `earlier.<side>.json`, the stored `videos` and `previewFormat` among its members;
- drawn from that model, the card of the question with a video shows its two references and no row and no player for a recording, and the card of the marked question shows each preview as its text, with no frame;
- the view and the cards of those records parse, and their open questions equal the earlier model's;
- `questionDigest` gives the vectors' digest for the two new vectors, which is the digest of the same question without the member;
- on `mixed`, a read and then an answer to each of its three questions, by each of the three ways an answer is made: this machine's window; a native device's put, judged on the record's keeper; and the phone's put, whose bound is the digest the phone's projection of the question gives. Each reaches the door's client with its lines whole, and none is refused before it, the phone's for a digest that does not meet among the refusals that must not happen. What the door itself then does with such a put is the sminos side's row 8;
- `service.body` and `cardsBody`, asked for a hash that a video of the record carries, answer `gone` and not allowed.

**Gate.** `scripts/ci-gate.sh <the rehearsal's worktree> --gates static,unit,probes`, and the same on the landing's worktree after the pin.


### M2 — the model, the reader, the service and the wire carry a video; the two sealed entrances refuse it; the page's route

**At its end.** The read model holds a question's videos and tells an HTML preview. A window of this machine reads a video's bytes in pages, and the page's script fetches one whole with its credential. Neither sealed entrance answers a video's bytes, to anyone. No component asks for any of it yet.

**Touches.** `src/shared/sheet/model.ts`, `read.ts`; `src/services/sheet/reader.ts` (`changesOf`), `files.ts` (`readVideo`), `service.ts` (`file`, `bodyFrom`, `registerSheet`) and the service's stand-ins; `src/shared/ipc/schema/sheet.ts`, `src/shared/ipc/wire.ts`, the wire's manifest and fingerprint; `src/endpoint/by-effect.ts` and `test/endpoint/by-effect.test.ts`; `src/mawsd/sheet-page/checks.ts` and `sheet-routes.ts`; the suites beside each.

**Interfaces.** Exposes §I1, §I2, §I3. Consumes the pin.

**Decisions.**

- E1 to E5, E18.
- From this milestone the loaders hold each generation of fixtures to its own expectation, in the Node suites and in the components' loader alike: a case of version 5 is read as its `show.*.json` says, and a case of version 4 that publishes `earlier.*` stays on it, since this reader still does not read what C10's cases hold beyond it. M1's cases that hold the unchanged reader to `earlier.*` are kept as what they are, a record of what the build before computes, read from the files and no longer from the reader under test.
- `readVideo` is beside `readBody` and shares its opening; it does not call it. `readBody`, `imageTypeOf` and `BODY_MAX_BYTES` do not change, so an image and a text are read by the lines that read them today.
- The type is read with `kindOfBytes` from `src/shared/attached-files/kinds.ts`, and the bounds are `VIDEO_MAX` and `ATTACHED_PAGE_BYTES` from the same file. The sheet writes no second table for a video.
- A read of several pages is not one snapshot: each page checks the file's length against the model's `bytes`, and the renderer's host refuses a read whose pages disagree (§I4). The record's step replaces a body by a rename and removes one only once no open question names it (the sminos side's V6, V8), so a read in flight sees one file or `gone`.
- The page's route writes from the service a page at a time, waits for each to drain, and never holds a video whole; the page server's own deadlines stand (§I3).
- That `sheet.file` is this machine's windows' alone is shown at each place that admits a command, with one valid request sent three ways, and not by the table's row alone.

**Does not touch.** `view.ts`, `cards.ts`, `bind.ts`; the door's client; `sheet.body`'s shape; the frame host; any component or host; main.

**Proves.** L9 (its half), L10, L4 (the route's row). Behaviours its tests pin:

- each fixture of version 5 reads as its `show.*.json` says, `videos` with `changed` among them, and `filesOf` gives the entry's order; each case of version 4 that publishes `earlier.*` reads as that says, as before; a model, a view and a card parsed from a build before, whose videos have no `changed`, keep each video with `changed` null; a `videos` entry with a media type this build does not know, and one with no `sha256`, is left out and the record's other questions and files are read;
- `isHtmlPreview`: the exact marker with a preview, and nothing else;
- `file`: a hash of an open question's video answers its pages, each of the same `kind` and `bytes`, their bytes together the record's file; a hash of a closed question's video, of a reference, of no file, a session with no record, and an offset past the end each answer `gone`; a body that is a link, a directory, of another length or of another type answers `gone`;
- L10, `sheet.body` through each class of device the endpoint admits: a native device whose member may view the session and does not own it, one whose member owns it, and the phone, each asking for a video of a few kilobytes. Each first reads an ordinary reference of the same question, which is answered, so the caller is shown to be one that is served. The video's answer is `gone` to the native callers and `class` to the phone, the endpoint's own word for the service's `allowed: false`. Every open of a file under the record is counted, and none is of `videos/`;
- `sheet.file`, one valid request for a video that exists, sent three ways: from the top frame of a window of this machine, it answers the bytes; from a sender that is not that (a frame inside the window, a sealed frame among them), main refuses it; from a caller the endpoint carries, a device of the owner's among them, it is refused. In the two refusals the service's `file` is never called, which the test sees on the service and not on the answer;
- `by-effect`'s table lists `sheet.file` as `NO_RULE`, the offers hold no row for it, and its grade is `{floor: 'view', byEffect: true}`;
- the route: with the credential, the stored type and length and the file's bytes; without it, with another's Origin, and under the frame's Host, refused as the body route refuses; a hash of no video is 404; a file whose bytes are not the stored type's is 404 with no header of a video sent; a read that fails after its first page ends the response short and destroyed, and a client that closes ends the read; each page waits for its drain.

**Gate.** `scripts/ci-gate.sh <worktree> --gates static,unit,probes`, and `--gates e2e:sheet-page,e2e:remote,e2e:cross-build`, the two-build check beside master as it stands, which is a minor behind. Then the first landing's review and pull request.

### M3 — the card draws a placed file and a frame, with B7's parts; the app's host and the page's

**At its end.** In the app and on the page, on a record a test seeds: a picture and a video placed in a context are drawn there, the video plays when pressed, and a file that was not placed has its row; an option's HTML preview runs in a frame under the options, in the surface's colors, and stops when another is shown or it leaves the view. Every clause of the seal is shown from a card.

**Touches.** `src/shared/sheet/placed.ts` (new); `src/renderer/src/sheet/` (`host.ts`, `SheetMarkdown.tsx`, `ReferenceView.tsx`, `QuestionCard.tsx`, `copy.ts`, `index.ts`, its test support and suites); `src/renderer/src/tools/sheet/host.ts` (`appSheetHost`); `apps/sheet-page/src/api.ts` and `host.ts`; `src/renderer/src/harness/sheet/SheetHarness.tsx`; `e2e/lane-a.spec.ts` with `e2e/support/sheet-look.ts`, and `apps/sheet-page/e2e/`, each with one playable recording of a few kilobytes made for the purpose.

**Interfaces.** Exposes §I4, §I5. Consumes §I1 to §I3 and the parts.

**Decisions.**

- E6 to E13.
- The parts are imported through their directories' `index.ts` and their shared files, and used with the props they have. A need one of them does not meet stops the milestone and goes to B7's holder (Q1); it is not met by a copy in the sheet's directory.
- The three mockups are the previews of the e2e cases and of the harness, read from `test/fixtures/sheet/html-previews/`.
- The seal's cases are built on B7's own support (`e2e/support/sealed-frame-app.ts`, `apps/sheet-page/e2e/sealed-frame.ts`), with the reporting document as an option's preview on a card. What the frame could reach is judged where a request would arrive and not by the frame's own word alone: a fetch that fails in the frame cannot tell a request that was blocked from one that arrived and could not be read. So each case has a control that must be reached, a public `https:` address served by the rig under a name it maps and a certificate the test browser accepts, as B7's witnesses are, and for each thing that must not be reached, a receiver that records whether a request arrived. An empty console proves nothing: a sealed frame's refusals are logged by design.
- A test of the card mounts the real `SealedFrame` and the real `AttachedFile` with stand-in hosts. A stand-in for a part proves nothing about the seal.
- The list of references waits for the context's reading where a context exists, and is drawn at once where none does.

**Does not touch.** The four directories of the parts; `src/renderer/src/task-board/`; main; the page server; desk-web's host and `remoteSheetHost` (M4's); the transcript's Markdown.

**Proves.** L1 to L3, L5 to L9 (its half). Behaviours its tests pin:

- `placedOf`: each rule of §I5, with a path that holds `%20`, a malformed escape, two files that end in one name, a text reference named by an image, and a web address;
- the context: a placed picture is an `img` whose source is a `blob:` address and its row is not in the list; a placed video is a button until pressed and a `video` after, and no byte of it is asked for before the press; a file named twice is read once; a file placed only in a preview keeps its row; a card left releases every URL it was handed, and a revise does;
- a host with no `file`: a placed image is today's chip and opens its row; a video is its name and the sentence;
- an HTML preview: the frame is handed the preview's text byte for byte; a Markdown preview holding a block of HTML, and the question, a label, a description and the context holding one, are text nodes with no element of the block's;
- E10: in a question with an HTML preview, pointing at each option in turn mounts nothing and unmounts nothing; picking the other option unmounts the first frame, releases its address and mints one for the second;
- focus into a preview that is not the picked one's: with nothing picked and another option recommended, an option is focused and its frame shown; focus then moves into the frame, and the frame's element is the same element, no second mint was asked, no draft exists and Send's count has not moved; focus moved on to the text field shows the recommended option's preview; the grid is one column at 400 px and at 800 px; a question with Markdown previews alone is drawn and behaves as before, pointing included;
- a host with no `frame`, and one whose `frame` fails twice, draw "Not run here." over the text;
- the app's host: a video read over three pages whose third names another `bytes` is `failed` and no URL is made; an aborted read asks for no further page; bytes whose signature is not the kind asked are `gone`;
- the page's host: every mount asks `POST /api/frames` again and no address is kept;
- e2e, each surface, from a card: the mockups run and report a height; Q1 holds (the document's own style applied over the part's, its script ran); the recording plays;
- L3, at the receivers: the control address received the frame's request; the surface's own document, the page's credential and the app's bridge gave the frame nothing; no request of the frame's arrived at the page server's own host or at a plain `http:` receiver, and in the app none arrived at a loopback one;
- L5: one press on a web link in the frame makes one real opening, a new tab of the test browser on the page and one call of the system's opener in the app, and a second message with no press makes none;
- L6: a card scrolled away and back holds a frame with a new address, asked for again; a document that is minted and never reports is asked for twice and then drawn as "Not run here." over its text;
- L8: every response of the page's origin while the card is drawn and each preview shown, recorded by the browser: none is of an HTML or SVG type but the shell, and none holds the preview's text but the read's JSON.

**Gate.** `scripts/ci-gate.sh <worktree> --gates static,unit,probes`, and `--gates e2e:lane-a,e2e:sheet-page`.

### M4 — desk-web and another Mac draw what §8.4 says; the mixes

**At its end.** On the phone's cards a question with a video and HTML previews shows the video as its name and each preview as its text, and is answered. In the app for a session on another Mac the previews run in the app's own frame and the video is its name. Each row of §I6 has been seen or is said not verified with its reason.

**Touches.** `src/renderer/src/tools/sheet/host.ts` (`remoteSheetHost`'s `frame`); `apps/desk-web/` where its build must resolve what the sheet's components now import, and its cards' suite and e2e; `e2e/remote.spec.ts`; `e2e/cross-build.spec.ts` for rows 11 and 12.

**Interfaces.** Consumes §I4, §I5.

**Decisions.**

- desk-web's host gains nothing: it has neither member, and the components draw less for it (E8, E9). What may need a line is its bundle, which takes two more directories of the renderer through the sheet's components.
- Over C6.2's link a placed image is today's chip and no body is asked until its row is opened; the test counts the calls.
- The two-build check names its peer. This milestone is built after the first landing, when master's own wire holds `sheet.file` and the default peer would be a build that has it, or one of the same minor, which the check refuses. Rows 11 and 12 need the build before M2, so the gate is run with `--peer` at the master commit just before the first landing's merge, a minor behind, and the run's transcript carries the peer's sha.

**Does not touch.** The endpoint; the sealed entrances (M2's); the hub; Fleet Web.

**Proves.** L11, the answer from each surface among it; §I6's rows. Behaviours its tests pin:

- desk-web: the card of each new fixture's question draws; the video's name and the sentence stand where it was placed; a preview is its text under "Not run here."; a Send from it is taken;
- the app for another Mac: a frame is minted through `layout.sealedFrame` for a preview that arrived in the view; `sheet.body` is never asked for a video's hash, and `sheet.file` is never sent to another machine; a Send from that card is taken by the other machine's door, for the question with the video and for the marked one;
- rows 11 and 12, in `e2e:cross-build` beside the named peer: the peer's model and view hold `videos` with no `changed`, this app keeps each video and draws its name and the sentence, and the preview runs.

**Gate.** `scripts/ci-gate.sh <worktree> --gates static,unit,probes`, and `--gates e2e:desk-web,e2e:desk-web-hub,e2e:remote,e2e:cross-build --peer <the master commit before the first landing>`.

### M5 — the pictures and the owner's look; the live run; the acceptance as written

**At its end.** The owner has the pictures of §I7 and the figure, and has answered E15's three questions; what they changed is built. Acceptance 21 has been run as written, live, in the app and on the page, for both kinds of session. Every clause above names its proof.

**Touches.** `e2e/support/sheet-look.ts`, `e2e/words-shots.rig.ts`, `apps/sheet-page/e2e/shots.spec.ts`, `apps/desk-web/e2e-hub/cards-sheet.shots.ts` (the scenes of §I7); `e2e/sheet-live.rig.ts`, `e2e/sheet-maws-live.rig.ts` and `apps/sheet-page/e2e/sheet-live.rig.ts` (one scene each, run alone by its name), and `e2e/support/sheet-live.ts` (the budget `liveConfig` lacks); `docs/tech-debt-tracker.md` for a limit accepted; this document's Progress and Outcomes.

**Interfaces.** Consumes everything above.

**Decisions.**

- E15, E16.
- The pictures are put to the owner through the composite's holder, as one message with the three questions, each beside its picture. The second landing waits for the answers.
- The four cells are two asks. The terminal session's scene reads its question in the app and then on a page paired to the same scratch machine; the MAWS-run session's scene does the same, the page opened on the question it already has. Neither page costs a turn.
- Each scene is chosen by name and runs none of its rig's earlier steps. Before every request that goes to the real model it compares the spend so far with what it was given, and stops rather than send one that would pass it; the terminal session's rig in the app gains that guard here. The run's record names the doperpowers merge commit whose plugin it loaded.
- The live scene's prompt names the files and gives the two previews' text (a few hundred characters each, with a script that writes a word the scene reads), so the model's output is short. The mockups are the pictures', not the live run's.
- The live scene then asserts Acceptance 21's sentences in order: the placed picture and player; the press and the playing; the row of a file not placed; the two frames' heights and the word each script wrote; a third option's Markdown preview and a context, each with a block of HTML drawn as text; a recording outside the working directory and a text under a video's name refused, with nothing of either under the sheet's directory.
- The spend is read from the gateway's ledger and written into Progress.

**Does not touch.** Anything the pictures did not change.

**Proves.** L15; L1 and L2 live, in all four cells. The whole of "The acceptance, by clause" is read against Progress, and each clause either names its proof or is said not verified with its reason.

**Gate.** `scripts/ci-gate.sh <worktree> --gates all` on the head of the second landing, and M4's two-build check beside its named peer; the live rig; the branch review (high); the pull request.

## Concrete Steps

**Before any command:** the first two paragraphs of "Constraints on every milestone". `scripts/ci-gate.sh` is run from MAWS's main checkout and tests the head of the worktree it is given; a command that changes files is run in the worktree it names.

**M1, the rehearsal.** With the doperpowers pull request's head at `<head>`, in a worktree made for it and for nothing else:

    git worktree add .claude/worktrees/question-sheet-c9-rehearsal -b question-sheet-c9-rehearsal question-sheet-c9
    cd .claude/worktrees/question-sheet-c9-rehearsal
    rm -rf test/fixtures/sheet/set && T="$(mktemp -d)"
    git -C <doperpowers> archive <head> sminos/types/sheet | tar -x -C "$T"
    cp -R "$T/sminos/types/sheet" test/fixtures/sheet/set

In that worktree `PROVENANCE.md`'s row is set to `<head>`, the pull request's sminos version, version 5 and the digest its `MANIFEST.json` holds, marked as a rehearsal's, with M1's cases; all of it is committed there. Then, from MAWS's main checkout:

    scripts/ci-gate.sh .claude/worktrees/question-sheet-c9-rehearsal --gates static,unit,probes

Expect the run green, `pin.test.ts` among it, and the digest it read written into Progress. The worktree and its branch are then removed; nothing of them is merged but M1's cases, which are carried to the landing's branch as their own commit.

**M1, the pin.** After the sminos side's M3, with the doperpowers merge commit at `<merge>`, in the landing's worktree:

    rm -rf test/fixtures/sheet/set && T="$(mktemp -d)"
    git -C <doperpowers> archive <merge> sminos/types/sheet | tar -x -C "$T"
    cp -R "$T/sminos/types/sheet" test/fixtures/sheet/set

The copy's digest must be the one the last rehearsal read. Where it is, `PROVENANCE.md`'s row is written for the merge (the commit, the sminos version it published, version 5, the digest), the change is committed, and the gate is run on that worktree. Where it is not, nothing is committed and the rehearsal is made again on `<merge>`.


**M2 to M4.** For each milestone's head:

    scripts/ci-gate.sh <worktree> --gates static,unit,probes
    scripts/ci-gate.sh <worktree> --gates e2e:<the groups its Gate names>
    scripts/ci-gate.sh <worktree> --gates e2e:cross-build --peer <the master commit before the first landing>     # M4 and after

Expect each job's conclusion `success`, and for the two-build check the transcript's line naming the peer it resolved. A red e2e job's report is downloaded by the script, whose last lines say where.

**The pictures (M5).**

    scripts/ci-gate.sh <worktree> --gates e2e:lane-a,e2e:sheet-page --evidence

keeps a green run's reports, which hold the app's pictures. The page's and desk-web's are written only where a directory is named, so they are taken on the second Mac:

    SHEET_SHOTS=<a directory> pnpm --filter sheet-page exec playwright test e2e/shots.spec.ts
    SHOTS_OUT=<a directory> pnpm --filter desk-web exec playwright test -c playwright.sheet-shots.config.ts

**The live run (M5).** On the second Mac, with the model gateway's keys in the environment, a doperpowers checkout at the merge commit that released the plugin, and what is left of the owner's cap. Each rig runs its C9 scene alone, by the knob its head comment names for choosing a scene, with its own configuration:

    SHEET_LIVE_CAP_USD=<left> pnpm exec playwright test --config e2e/sheet-live.config.ts            # a terminal session: the app, then the page
    SHEET_LIVE_CAP_USD=<left> pnpm exec playwright test --config e2e/sheet-maws-live.config.ts       # a MAWS-run session: the app, then the page
    SHEET_LIVE_BUDGET=<left> pnpm --filter sheet-page exec playwright test --config live.config.ts   # the page's own rig, its scene

Each prints the plugin's commit and the budget it was given before its first request. Expect the scene's steps each passed, all four cells among them, and the spend each prints under what it was given; a run that stops at its budget names the request it did not send.


**To see it by hand** (the second Mac, the app built from the branch, a terminal session with the released plugin): ask the agent for one question that references a short screen recording in its working directory and a screenshot, places both in the context, and gives two options an HTML preview that draws a button. Open the session's sheet. Expect the screenshot in the text, a tile with a play mark where the recording was placed, which plays when pressed, and under the options the recommended option's mockup, as tall as its content. Pick the other option and expect its mockup in the same place. Then open `http://sheet.localhost:47590/` and expect the same card.

**The order the two repositories land in.**

1. The sminos side's probe (its M0): its files are committed on this branch under `spikes/protocol-probe/` and merge with the first landing. Nothing here waits for that.
2. The doperpowers pull request (the sminos side's M1 and M2). M1's rehearsal runs on its head.
3. The doperpowers merge, which is the release. From it a question may hold a video or a marked option on any machine whose plugin updates, and every MAWS draws it as the sminos side's §S8 rows 1 and 2 say.
4. The first landing here (M1's pin from the merge, M2).
5. The owner's look (M5's pictures), then the second landing here (M3 to M5).

## Outcomes & Retrospective

Pending.

## For the composite's writer

Each entry is a sentence of the composite this side's work overturns or sharpens, with the replacement proposed and a line of evidence. Entries 1 to 10, and 23 on, are the sminos side's document's.

11. **X5:** "A surface's host gains what those parts ask of one: a file's bytes, which `body` answers today for an image and then for a video too, an address for a frame's document, and the opening of a web address that the frame part has checked." **Replacement:** "A surface's host gains two optional members: `file`, which answers one of a question's files as an object URL of the surface's making with its release, an image and a video alike, and `frame`, which answers an address for a frame's document with its release. The opening of a checked web address is the `openLink` a host has. `body` is unchanged and answers no video." **Evidence:** `AttachedFileHost.file(id, kind, signal)` in `src/shared/attached-files/host.ts` answers `{ok, url, release}`; `SheetBodySchema` carries an image as base64 in one message and `readBody` refuses past 16 MiB.
12. **§8, "A reference is placed by a Markdown image":** "or by the path's last part where one reference alone ends in it, which is how B7 names a file." **Sharpened:** the rule stands; the clause about B7 does not describe it. B7 compares the destination's last part with a file's name, names being distinct within a task (`fileOfImage` in `src/shared/task-board/body.ts`), and that reading is the board's own, so the sheet has its own function (`placedOf`, §I5). **Evidence:** `body.ts`'s head: "the question sheet's frames do not take it".
13. **§8, the same bullet, and C9's "the ruling names the context, and the plan says which":** **Settled:** a Markdown image places a file in the context and in a preview written as Markdown. A file placed in the context leaves the list of references; one placed only in a preview keeps its row (E7). **Evidence:** `SheetMarkdown` draws both with one list of references.
14. **§8.4:** "On the two sealed paths a placed image stands folded where it was placed and is fetched when the person opens it." **Sharpened:** "…a placed image is drawn as the link it is today, which opens the reference's row, where it is fetched." (E8). **Evidence:** `SheetLink`'s reference branch; a folded viewer inside a paragraph would be a second drawing of a reference.
15. **§8, "HTML runs only in an option's preview":** "One that reports no height within 10 seconds is made once more, and then drawn as its text under 'Not run here.'"; "off screen it is unmounted". **Sharpened:** the frame part draws a fallback its surface hands it, so the words are the sheet's own copy of the same sentence; and "off screen" is more than 600 px from the view of its nearest scrolling ancestor (`NEAR_MARGIN`). **Evidence:** `SealedFrame`'s `fallback` prop; `notRun` is in the board's `copy.ts`.
16. **§8.2, "Frames on the page":** the four facts of B7's. **One more, for the app:** "In the app a window holds at most 32 frame tokens, shared with its file frames; a mint past it fails and is one of the frame's two tries." **Evidence:** `FRAME_TOKENS_MAX` in `src/main/file-frames/tokens.ts`.
17. **§8, "The card":** "the options with the focused option's preview (under the options below 560 px of card width, beside them from 560 px …; with no option focused, the picked option's preview, else the recommended one's)", and C9's "focus that moves into a frame must change neither which preview is shown nor whether its frame is mounted". **As built today,** pointing at an option shows its preview and leaving its row takes it away (`previewOf` is handed `pointed ?? focused`). **Proposed, for the owner with M5's pictures (E10, E15):** "In a question that has an HTML preview, the previews stand under the options at every width, and the preview shown is the focused option's, else the picked one's, else the recommended one's; pointing changes none, and an option whose preview holds the focus stays the one shown. A question whose previews are all Markdown is drawn as before." It changes the owner's ruling of 2026-11-24, so it stands as built only once they have ruled.
18. **§8.4:** "Both entrances … refuse a video's body by its stored kind before any byte of it is read". **Sharpened:** "…refuse a video's body by where it is stored: a video is no entry of `references` and its bytes are not under `refs/`, which is all either entrance resolves a hash against and reads; and the one command that reads a video's bytes is offered to no remote caller." (E4; the directory is the sminos side's entry 24). **Evidence:** `bodyFrom` and `cardsReferences`.
19. **§8.2, the fourth rule:** "sent as plain text, as a raster image type or, from C9, as one of three video types". **Sharpened:** the video is on the body route under its own name, `?video=<hash>`, with the stored type and length, written in pages and with no range (E5).
20. **C9's "a reader shared by both is this document's holder's to propose": recommended against.** The two readers read different stores under different gates. The board's asks sminos for a file (`sminos task file`), whose lock and sweep are sminos's; the sheet's opens a file of a record, `refs/<hash>` or for a video `videos/<hash>`, only for a hash its own read model names on an open question. A shared reader would share the twenty lines that open a file and read its type, and would take both gates as parameters, which is where a mistake would hide. The refusal at the two sealed entrances is the sheet's rule alone and is easier to review in a reader with one caller. And what is worth sharing is already shared and neutral: the kinds' table and its bounds, the two components, the frame and its host. One thing is written twice on purpose, the renderer's loop that joins pages into an object URL (about thirty lines in each app host). Fleet Web's host reads the hub by fetch, so no third copy is coming; if one does, that is when to lift it into `src/renderer/src/attached-files/`, with B7's holder.
21. **Terms, "The Task Board's B7":** "as cited here for a frame's network, links and life off screen on the branch `task-board-b7-m1` at `d78814cc1` until that lands". **Replacement:** B7 landed in MAWS as #1039, #1065 and #1068, and its execution document is on doperpowers `main`.
22. **C9's acceptance, "nothing in use changes: a sheet with no video and no HTML reads, draws and delivers as before this child, on every surface".** **Sharpened:** "…, but for a Markdown image that names one of the question's image references, which is drawn where it stands in the app and on the page (§8)." (E7). **Evidence:** such an image is a link today (`SheetLink`), and §8 applies placement to an image by design.

**For the owner, through the writer:** the cap is given (US$0.50, E16). Still theirs, with M5's pictures: E15's three questions. **For the dispatcher:** nothing open; the second Mac is named in the dispatch brief. **The notes carried from B7's holder landed here:** `AttachedFileHost.file` takes a signal (§I4, and the hosts' proofs in M3); `admit` and `stage` are not used, since the sheet stages nothing ("What C9 asks"); and the 64 tickets a browser are met by minting at every mount (E6, Q3).
