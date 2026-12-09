# Question sheet, C9 — a video on a question, HTML in an option's preview: the MAWS side (2026-12-06)

> **Composite:** `docs/doperpowers/specs/2026-11-23-question-sheet-design.md`, child **C9** (A video on a question, HTML in an option's preview). **Parent pin:** master `8cc53e0a4141f5434793128f2f0dda7f6dcd704f`, where the composite's SHA-256 is `dce55649f1c001ddacdd0062e85560a68e39bd841ce6c6839979f95d51cc49c8`. **Ticket:** none yet (the composite's C9 says "to come"). The child's section in the composite ("### C9: A video on a question, HTML in an option's preview") is its spec. Its design is the composite's §1 ("What C9 adds"), §2.3 ("A video"), §8 ("Files and HTML on a card", binding where it is marked), §8.2 (its four rules and "Frames on the page"), §8.4 ("Video and HTML previews on these surfaces"), Acceptance 21 and the entries of X1, X5 and X7 that name C9. This document carries the constraints, the decisions the composite left to this child, the interfaces and the milestones of the MAWS side, and nothing of the design.
>
> **Two tracks** (the composite's holder's direction of 2026-12-06). The child is built as two, in this document and in the sminos side's. **Track H**, the HTML preview, is first and waits on nothing of the video's: the pin to the set at version 5, the frame on the card, the hosts, desk-web and another Mac, the frame's proofs, its own live run and landings, and the owner's look at its pictures (M1 to M4). **Track V**, the video, is second: the pin to version 6, the reader, the service and `sheet.file`, the page's video route, the card's placed files, and pictures of its own (M5 to M8). It follows the sminos side's probe (its M0), which has run: outcome B on engine build 2.1.337, ruled by the owner on 2026-12-06, so a video is captured, under a stated limit, on the engine builds the plugin lists (the sminos side's V1, V18).
>
> **Paid live runs: two, estimated at US$0.18 together, under the owner's cap.** One run a track (M4, M8), each two sessions on a real engine with Haiku, a terminal session's and a MAWS-run one's, read in the app and on the page. The owner approved **US$0.50 for all of this child's live runs together** (E16); with the sminos side's two live cases (estimated US$0.08) they are estimated at US$0.26.
>
> **Two documents, two repositories.** This one is MAWS's: the pins to the released sets, the reader and the service, the card, the hosts, the other surfaces and the owner's pictures. The sminos side (`docs/doperpowers/plans/2026-12-06-question-sheet-c9-sminos.md` in doperpowers, branch `question-sheet-c9`) takes the option's marker and publishes the set at version 5, then captures a video and publishes version 6; its probe is committed in this repository's `spikes/protocol-probe/`. A path that begins `sminos/` or `tests/output-styles/` is doperpowers'; every other path is MAWS's. Where this document says V5 or §S1, it cites that document.
>
> **Written against:** MAWS master at `8cc53e0a4` and doperpowers `origin/main` at `377e897ce` (sminos 1.90.0; the set at version 4, digest `70170b29…6994`). Every fact below about what exists was read there and names its file and symbol.
>
> **Read before M1:** the sminos side's §S1, §S7 and §S8; `test/fixtures/sheet/PROVENANCE.md`; `src/shared/sheet/model.ts`, `read.ts`, `bind.ts` and `view.ts`; `src/renderer/src/sheet/test-support/pin.ts` and `test/support/sheet-records.ts`. **Before M2:** B7's execution document in doperpowers (`docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md`), its "What B7 asks, and of whom" and §36 with its "As built"; every file of `src/shared/sealed-frame/` and `src/renderer/src/sealed-frame/`; `src/renderer/src/task-board/TaskMarkdown.tsx` and the two board hosts (`src/renderer/src/task-board-app/host.ts`, `apps/sheet-page/src/board/host.ts`) for the calling pattern; `QuestionCard.tsx` and `host.ts` in `src/renderer/src/sheet/`; `src/mawsd/sheet-page/frames.ts`. **Before M4:** `e2e/support/sheet-look.ts`, `e2e/words-shots.rig.ts`, `apps/sheet-page/e2e/shots.spec.ts`, and the heads of `e2e/sheet-live.rig.ts`, `e2e/sheet-maws-live.rig.ts` and `e2e/support/sheet-live.ts`. **Before M5:** `src/services/sheet/files.ts`, and `bodyFrom`, `body`, `verifiedBody` and `registerSheet` in `service.ts`; `cardsBody` in `remote.ts`; `src/endpoint/by-effect.ts`; `src/mawsd/sheet-page/checks.ts`, `sheet-routes.ts` and `headers.ts`; `src/shared/attached-files/kinds.ts`; the charter's rule on validators (`docs/charter.md`, "Validation library"). **Before M6:** B7's §35 with its "As built"; every file of `src/shared/attached-files/` and `src/renderer/src/attached-files/`; `SheetMarkdown.tsx` and `ReferenceView.tsx`.

After Track H a person choosing between directions for an interface sees each as a running mockup: an option whose preview is HTML is drawn in a sealed frame, in the surface's colors, as tall as its content, with its script run, in the MAWS app and on the local page, for a terminal session and for a MAWS-run one on this machine. Today HTML in a preview is drawn as its text.

After Track V a person judging a question watches the agent's screen recording on the card itself. Where the agent placed it in the question's context it stands as a player that loads and plays when pressed, and a placed picture is drawn where it stands. Today a video cannot be referenced at all.

The frame holds none of its surface's powers. An agent's text can come from an issue, a web page or a log, so the frame is built against who writes a question. The card reuses the Task Board's parts for it and builds no second viewer and no second frame, so there is one seal to review.

Nothing in use changes, with one exception that the design intends, which is Track V's. A sheet with no video and no HTML reads, draws and delivers as before on every surface, under a sminos or a MAWS of the version before. The exception: a Markdown image that names one of the question's image references, which today is a link that opens the reference, is drawn in place in the app and on the page (E7).

How to see each of these is Concrete Steps. What closes the child is its acceptance in the composite; the clauses that are this side's are cut under "The acceptance, by clause".

## Progress

- [x] (2026-12-06) This document written against MAWS `8cc53e0a4` and doperpowers `377e897ce`. Three HTML mockups written and measured (`test/fixtures/sheet/html-previews/`; the sminos side's V10).
- [x] (2026-12-06) The buildability review of this document, run by the composite's holder on `aabc3fd53`: six P1 and three P2, verdict not to dispatch M1 yet. All nine taken. `sheet.file` is shown local at each boundary that admits a command, and `sheet.body` through each class of device with a control (§I2, M2; finding 1). The rehearsal runs a read and an answer on the mixed record with the unchanged code, on a commit of its own that carries its own provenance (M1, Concrete Steps; findings 2 and 3). The loaders hold each generation of fixtures to its own expectation (M1, M2; finding 4). A video with no `changed` is read at the receiving boundary, and the cross-build's peer is named (§I1, §I6, M4; finding 5). The seal's cases observe at the receiver, with a control that is reached (M3; finding 6). The page's route has its failures (M2; finding 7). The shown preview is kept while focus is in its frame (E10; finding 8). The live run has all four cells, in scenes of its own under an enforced budget (E16, M5; finding 9).
- [x] (2026-12-06) The owner approved the cap: US$0.50 for the child's live runs together (E16).
- [x] (2026-12-06) The second review, on `ca41af541`: one P1 and four P2, converging. All five taken, and the document rewritten to the composite's holder's direction of the same day, which cut the child into Track H and Track V. A video's wire shape accepts what an earlier build sends unchanged, and a model adapter reads it (E1, §I1; finding 1). Each live run is two sessions under a guard that counts what is spent, in flight and asked (E16; finding 2). Track V's live run names an engine build the probe approved and checks it before paying (M8; finding 3). The page's host has its refusals (M6; finding 4). The two-build check always names its peer, and its scene is guarded on the peer's wire (M7, Concrete Steps; finding 5).
- [ ] The composite's writer rules the last section's entries.
  - (2026-12-06) Entries 2 and 4 of the sminos side's list (the marker's name and values; the two bounds) are ruled and folded into the composite on master (#1082), the dispatcher's confirmation of the same day.
- [x] (2026-12-06) Track H's M1, the first rehearsal: the set of doperpowers `f1a159f6b` (sminos 1.92.0, version 5, digest `9921c3bc…7a8a`) read by master's code, green (run 47618583338); every new case proven able to fail on a throwaway that broke what it covers. No finding against the set. The cases are on this branch as their own commit, red here until the pin. Rehearsed again as the sminos side's reviews moved the set: on `b23de6b72` (a 9,222-character HTML preview in `html-preview`; run 47619867151) and on `b84edaa10` (the README's `put --storage`; digest `35ce991e…6a85`, run 47622281953), each case asserting a preview past 8,000 characters arrives whole on the reader, the window, the view and the cards.
- [x] (2026-12-06 08:15Z) **Track H.** M1 — the pin at version 5, read by the reader as it stands. Pinned from doperpowers #787's merge `b29c30b5f` (sminos 1.93.0, version 5, digest `35ce991e…6a85`, equal to the last rehearsal's, the copy byte for byte the rehearsal's) at `3c2941e39`; master merged at `6dd06440b`. Master had meanwhile landed the hosted store's H4, whose reader is one of version 4 and whose loaders and press suites read `show.*`: the pin's run is therefore the first to show that *today's* reader takes version 5 unchanged, which it does (for version 5's two cases `show.*` equals `earlier.*` byte for byte). The cases' task review: approved, two Minors folded. Track H's first landing.
  - (2026-12-06) The first landing's branch review (medium, `ff712a5da..ec7fa1b88`): three P2s, all of test strength, fixed in `5aaabe33b`. The cases now take each reply through its command's production output validator (`sheet.read`, `sheet.view`, `sheet.lookup`, `sheet.cards`, `sheet.put`), compare whole open questions on all four sides of both fixtures, and give the recording door its paths as environment values. Its narrow re-review: correct, one P3 left (the native case's page loop is bounded by the test's timeout and not by the first page's count).
- [x] (2026-12-06) **Track H.** M2 — the card draws an HTML preview in a frame, with B7's part; the app's host and the page's; the frame's proofs. Built `2922952b2..e5c0a048d`, the task review's fixes at `4b86cc6b3` (the focus hold ends when the frame unmounts; the seal is checked where the page server takes its requests; L8 reads the bodies; all three mockups on both surfaces). Recorded, not fixed: the hold isn't cleared when the whole preview box is detached by a live update; L8 exempts 3xx responses with no body; the token helper is duplicated (E14's intent); B7's refocus guard.
- [x] (2026-12-06) **Track H.** M3 — desk-web and another Mac; the mixes. Built `4b86cc6b3..48b4dc9d6`, task review clean. Its one Minor, that desk-web's e2e checked only the mockups' titles, went into M4.
- [x] (2026-12-07 03:15Z) **Track H.** M4 — the pictures and the owner's look; the live run; the track's acceptance. Then Track H's second landing (M2 to M4; one pull request).
  - (2026-12-06) The pictures of §I7 1 to 9 were taken, with the figure. The median time from a pick to the frame's first height:
    - the app on hosted CI: 184 ms (Sidebar), 206 (Tabs), 251 (Dashboard);
    - the app on a Mac: 92, 94, 106;
    - the page: about 24.
  - (2026-12-06) The owner answered E15's three questions, each with the recommended option. Mockups stay under the options at the card's full width. One mockup shows at a time. Pointing at an option does nothing in a question with a mockup: you pick it to see the mockup. Nothing built changes (E15, *Answered*).
  - (2026-12-07) The live run is done: all four cells of Acceptance 21 observed, on the owner's engine 2.1.337 and claude-haiku-5-5.
    - The terminal scene passed on 2026-12-06 for US$0.004.
    - The MAWS-run scene passed on 2026-12-07 for US$0.004, the Columns frame wholly on screen in both of its pictures.
    - Three earlier lines ran nothing paid, each for a rig fault: the guard's bare preflight drew the relay's 429; the go reached the run too late for the MAWS world; the MAWS scene ran on engine 2.1.312, older than the hooks sminos 1.93.0 calls.
    - Track H spent about US$0.021 of the owner's US$0.50, the sminos side included.
  - (2026-12-07) The branch review (high) converged in three rounds; the Outcomes say what it changed.
- [x] (2026-12-06) **Track V.** The sminos side's probe ran (outcome B) and the owner ruled it; that side's storage is revised to it. Of this side only what the outcome touches moved: when M5 may start, what the live run asks of the engine's build and of where its recording lies (M8), and entry 31, on a MAWS-run session's added folders.
- [x] (2026-12-06) **Track V.** The one narrow review of the revision (five P1, six P2, on the sminos side's `844130273` and this side's `125ba8ef0`) folded. On this side: a directory given at launch counts only where the settings' read names it (M8, entry 31); the probe's rerun command has a landing of its own here (Edges); and a file the plugin copies is held to what it saw when it decided, which changes nothing this side reads.
- [x] (2026-12-06) **Track V.** That hold removed again on the sminos side, on the composite's holder's ruling that the composite's §2.3 stands: permission is on a path, and a file rewritten in place is kept as the bytes then read. It changes nothing this side reads either: a video's stored `size` and `mtimeMs` are the plugin's copy's, and `SheetVideo` (§I1) is as it was.
- [x] (2026-12-07) **Track V.** M5 — the pin at version 6; the model, the reader, the service and the wire carry a video; the two sealed entrances refuse it; the page's route. Track V's first landing. Pinned from doperpowers #795's merge `38c9ce630` (sminos 1.95.0, version 6, digest `78c07a59…70f5`), with the same bytes as the rehearsal's copy. WIRE_MINOR is 82, after B8's 81. `sheet.file` is answered only to main's window bridge. Task review and landing review: their findings fixed; the narrow re-review was clean.
- [x] (2026-12-07) **Track V.** M6 — the card draws a placed file, with B7's part; the app's host and the page's. Task review: two rounds, its findings fixed. On the composite's holder's ruling, a link to a placed file brings it into view.
- [x] (2026-12-07) **Track V.** M7 — desk-web and another Mac; the mixes. Rows 22 and 23 were seen beside peer `e2fcc4202`. Row 24 is not run-verified: no gate puts an earlier app on the remote link, and the earlier build's source takes a model carrying `videos`. Row 25's earlier page is read from the source.
- [x] (2026-12-07) **Track V.** M8 — the pictures and the owner's look; the live run; the track's acceptance. The pictures of §I7 10 to 14 are taken. Both `[c9-video]` scenes passed live on 2026-12-07 at `81e7875bc` (engine 2.1.337, plugin `38c9ce630`) for US$0.0087 together. The branch review (medium) found five P2s, all fixed. (2026-12-07) The owner ruled the placed video's look: a compact tile before the press, and the recording at its own size when it plays, never scaled up.
- [x] (2026-12-09) **Track V.** Rows 24 and 25 are now run, not read: `e2e:cross-build` drives an earlier app over the remote link against a `mawsd` of the tested build, and an earlier desk-web (built at the peer, served by the tested build's hub) receiving its cards (MAWS #1136). Beside peer `e2fcc4202`, the earlier app takes B's view with both recordings, draws the placed one as its alt text in a path link and the listed one not at all, and its Send reaches B's door; the earlier page receives cards carrying both recordings, draws the placed one as its alt text in a refused link and the listed one not at all, and its Send reaches the door. Each scene draws by the peer's renderer, so a peer from Track V's M6 on takes the name-and-sentence branch.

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

- This document and the sminos side's: two adversarial reviews of the execution sections' buildability with nothing but the documents and the code (`doperpowers:adversarial-reviewer`), run by the composite's holder; both are done (Progress), and what they led to is checked by the milestones' task reviews. Their lens for this document: whether any path from a sealed entrance reaches a video's bytes; whether any path puts an option's HTML into a document of the app's or of the page's origin; and whether each of B7's parts is used as built or was bent.
- Each milestone: the task review of doperpowers:subagent-driven-execution at its boundary. M5 is reviewed before M6 starts (M6's hosts call M5's command and route).
- **Track H's first landing** (M1): doperpowers:review-code at **medium**. It changes no file outside the copied set, its provenance and tests; the lens is whether each test observes the reader as it stands or was bent to pass.
- **Track H's second landing** (M2 to M4), which mounts the frame: doperpowers:review-code at **high**. A fault here runs a script an agent wrote in a document that holds the app's bridge or the page's credential. The lens: every place an option's preview goes once it is marked HTML, and that each is the frame's host or a text node; that the sheet's hosts hand the part nothing the board's hosts do not; and that focus and pointing can neither mount a frame that is not shown nor leave one mounted that is not.
- **Track V's first landing** (M5): doperpowers:review-code at **medium**. It draws nothing. The lens: that neither sealed entrance can resolve a video's hash, shown by where the lookup is made and not by a test alone; that `sheet.file` is admitted for a window of this machine and for nobody else, at each place that admits a command; that the page's route answers a type only from bytes it has read; and that no validator of the wire transforms what it accepts.
- **Track V's second landing** (M6 to M8): doperpowers:review-code at **medium**. The lens: that no object URL is made of bytes whose type was not read from them; that placement matches a destination against the question's files and against nothing on disk; and that a host with no `file` asks for no body a person did not open.
- A fix made after a branch review is reviewed at the same rung, once, narrowly.
- The owner looks at the built card before each track's second landing (E15, E19). Two of the three things they are asked in Track H change a ruling of theirs.

## Constraints on every milestone

**Before the first command, in every brief made from this document.** The machine an executor works on is kept clean, and a brief says so in its first lines, above the task: nothing is installed there, nothing is built there, and no test runner, Electron app, daemon, engine or browser is started there (the owner's rule). Every gate runs on GitHub Actions, from MAWS's main checkout: `scripts/ci-gate.sh <worktree> --gates static,unit,probes` for class 1a, and `--gates e2e:<group>` for an e2e group, which the script sends to its lane (the Electron groups to a Mac, `sheet-page` and `desk-web` to the pool). A call that names no gates is refused. What only a person's browser or a real model shows (M4, M8) runs on the second Mac.

**Paid runs.** The two live runs (M4, M8) are the only ones. Each runs under the owner's cap (E16), and stops before a request that would pass what it was given.

**The tracks.** Track H is built and landed without anything of Track V's: no `videos` in the model, no `sheet.file`, no video route, no placed file, no `file` member on a host. Track V starts from master as Track H left it, pins the set that follows Track H's, and is built on the owner's ruling of the sminos side's M0 (its V1). A decision or an interface below says which track it is.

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
- Work in the worktree `.claude/worktrees/question-sheet-c9`, branch `question-sheet-c9`, which holds this document; each later landing's branch is cut from master once the one before it has merged.

**Edges.**

- *The Task Board's B7* has landed whole (#1039, #1065 and #1068), and its holder confirmed on 2026-12-05 that C9 builds on master as it is. Both edges the composite names are met.
- *The sminos side.* Each pin's rehearsal needs a doperpowers pull request's head and each pin its merge: Track H's (the sminos side's M1, M2) for M1, Track V's (its M3 to M5) for M5. The rest of a track needs nothing more of it. A MAWS that draws a video on a machine whose plugin is earlier finds none to draw.
- *The hosted store's H4, H7 and H8* take the sheet's video and frame to the hub, to Fleet Web and to the app for another Mac. Nothing here waits for them and nothing here builds what is theirs. H7 changes `SheetHost` in place (the store design's Z7); E6's two members are what it will find.
- *The wire.* Track H adds no command and moves no wire. Track V's `sheet.file` raises `WIRE_MINOR`, 78 on master today, to the next number at M5's rebase. The two-build check (`e2e:cross-build`) runs the tested tree beside a peer whose wire is a minor apart and refuses equal minors, so it is run only with a peer named, and for Track V that peer is a master commit from before M5's landing (M7).
- *The probe's rerun.* The sminos side's M4 makes the probe one command, `spikes/protocol-probe/qsheet-c9-reprobe.mjs`, with the function it shares with `fixtures.test.mjs` and one output root for both halves of the scenario. It lands here by a pull request of its own, held by `--gates probes`, and is merged before the first weekly round that runs it. No landing of this document waits for it, and Track V's own release does not rest on it: its one engine build is the first probe's.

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
- **A validator of the wire never transforms.** The charter's rule for `src/shared/`: validators never transform, default or coerce, so a frame that was accepted is the frame that was sent (`docs/charter.md`, "Validation library"). `sheet.read`'s model, a view's items and the phone's cards carry one question schema on the wire.
- **A stored call's row draws labels.** `src/shared/sheet/call.ts` reads an entry's question, header and option labels, and no preview.
- **The loaders hold a fixture to one of two files.** The components' loader (`PIN_CASES` in `src/renderer/src/sheet/test-support/pin.ts`) and the Node suites that walk the set take a case's `earlier.*.json` where it has one and its `show.*.json` otherwise. C10's cases have both and are held to `earlier.*`: their `show.after.json` holds what this reader does not read yet (a press's stale dismissal).
- **Two of the three live rigs hold a budget.** `mawsLiveConfig` (`e2e/support/sheet-live.ts`) reads `SHEET_LIVE_CAP_USD` and its model stand-in forwards under it; the page's rig reads `SHEET_LIVE_BUDGET`. `liveConfig`, the terminal session's rig in the app (`e2e/sheet-live.rig.ts`), reads none.
- **A row's focus is the row's alone.** `QuestionCard` sets `focused` when an option's row takes focus and clears it when that row loses it, wherever focus went.

## What C9 asks, and of whom

Nothing is built in a tree this child does not hold. The page server, the endpoint's table and the sheet's two directories are the sheet's own. Three things are used as built and named here so that their holders know:

| | holder | what is used | what would change it |
|---|---|---|---|
| Q1 | B7's (the Task Board's X8) | `SealedFrame` is handed a whole HTML document as `html`. `sealedDocument` writes it after its own head, and an HTML parser folds the second doctype, `html`, `head` and `body` into the document it has begun, so the mockup's own style and script apply after the part's. | M2's e2e shows it in the app's engine and in the page's. If an engine draws it wrong, the fix is in `sealedDocument` and is B7's holder's to agree before it is made; until then such a preview is drawn as its text. |
| Q2 | the holder of main's file frames | a window's 32 frame tokens are shared by its file frames, the board's frames and now the sheet's | one preview is mounted a card and only near the view (E11), so a sheet adds a handful. Nothing is asked. |
| Q3 | B7's | the 64 tickets a browser, shared | the page's host mints at every mount and keeps no address (E6); the part's second try covers a ticket dropped as the oldest. Nothing is asked. |

Not used: `AttachedStageHost` (`admit`, `stage`). The human's video in an answer is outside this round (the composite's Deferred), so the sheet stages nothing. Not taken: the board's reading of a body (`src/shared/task-board/body.ts`), which is the board's own; the sheet reads no Markdown for HTML.

## Decisions settled at authoring

A decision keeps its number. E2, E9 to E11 and E15 are Track H's; E1, E3 to E5, E7, E8, E12, E14, E18 and E19 are Track V's; E6, E13, E16 and E17 are both's.

### Track H

**E2 · Only the exact marker makes a preview HTML.** `isHtmlPreview(option)` is `option.previewFormat === 'html'` with a `preview` present. Any other value, a marker with no preview, and every option of a multi-select question are Markdown or nothing. A reader of an earlier build never tests it and draws the document as text, which is what §8 says a surface that lacks a part draws.

**E9 · A frame is `SealedFrame`, handed the preview whole.** `html` is the option's `preview` as stored; `n` is the option's place, from 1; `theme` is `useFrameTheme()`; `fallback` is the sheet's own: "Not run here." over the preview's text, in the sheet's words (E13). The same fallback is drawn by a host that gives no address and by a frame that never reports. Nothing reads the document, trims it or checks it for a doctype: the part and the frame's policy are the seal, and the sheet adds no second filter that could be the one trusted.

**E10 · In a question that has an HTML preview, the previews stand under the options at the card's full width, and pointing shows none.** *This is the form the owner is shown, and theirs to rule (E15).* Two parts.

- *The place.* The composite recommends that a preview which holds a frame is drawn under the options at every width. It is built by the question and not by the preview shown: where any option of a question has an HTML preview, every preview of that question stands under the options. A card that changed from two columns to one as the shown preview changed would move under the person's pointer.
- *Which preview.* The focused option's, else the picked one's, else the recommended one's. Pointing changes nothing in such a question. With the frame under the options, every option below the one a person wants lies between it and its frame, so pointing would start a mockup at each row the pointer crosses and take away the frame it was heading for. Focus that moves from an option's row into the preview shown for it is still that option's: a row's focus is cleared today wherever focus goes (Facts), and with no pick and another option recommended, a press inside the frame would swap the frame for the recommended one's under the person's hand. So the shown option is kept while focus is inside its preview, and for as long as it stays there; when focus leaves the preview for anything but that option's row, the rule above decides again. Nothing is picked by this: no draft is made, and Send's count does not move. A person sees another option's mockup by focusing or picking it.

A question none of whose previews is HTML keeps today's rule and today's place, pointing included.

**E11 · One preview at a time, made when it is shown.** Only the shown preview's frame is mounted, and the part unmounts it away from the view. Moving between two options makes each frame anew, with a fresh token or ticket, and nothing a mockup's script did is kept between two showings. M4 measures what that costs (E15). Showing every option's frame together was the alternative the owner's own words raise ("side by side"), and it is put to them with the pictures.

**E15 · What the owner is shown, and asked, before Track H's second landing.** Track H's pictures of §I7, of the built card, with invented text. Three questions, each with the picture that answers it:

1. *The frame's width.* "A mockup is drawn under the options, across the whole card, on a narrow card and on a wide one. Your ruling of 2026-11-24 puts a preview beside the options from 560 px, which the last picture shows for the same mockup. Keep it under the options for a mockup? (Recommended: yes. A preview written as Markdown keeps your rule.)"
2. *One at a time.* "One mockup is shown at a time: the picked option's, or the recommended one's before you pick. Switching starts the other mockup afresh, which took ‹the measured time› here, and nothing you did in the first is kept. The other way is every option's mockup stacked under the options, each running while it is on screen. Keep one at a time? (Recommended: yes.)"
3. *Pointing.* "In a question with mockups, pointing at an option does not change the preview, as it does today for a text preview; you pick an option to see its mockup. Keep it so? (Recommended: yes; with the frame under the options, pointing would swap the mockup away as you move toward it.)"

The first two are the composite's own open point; the third comes with building the first. A "no" to any is a change to E10 or E11 alone and is built before the landing.

*Answered (2026-12-06):* yes to all three, each the recommended option. E10 and E11 stand as written.

### Track V

**E1 · The wire carries a video as it was sent, and a model adapter reads it.** A question gains `videos`, beside `references`, in the stored shape, in the read model, in the view and in the cards, as the sminos side's §S1 states it. Two stages, kept apart.

  *The wire.* The question's schema, which `sheet.read`, a view's items and the phone's cards all carry (Facts), takes `videos` as a list of loose objects and states nothing more of an entry. It requires no `changed`, since a build before this track copies `videos` through as stored and sends none; and it defaults nothing, since a validator of the wire never transforms (Facts). What a peer sent is what this build holds, whatever its entries are.

  *The adapter.* One function, `filesOf(question)`, is the only reader of `videos` for a component, a host or the service. It leaves out an entry that is not a video this build knows (one with no hash, a media type outside the three), reads a missing `changed` as `null`, not known, and lays references and videos out in the entry's order by `place`. Leaving an entry out there, and not at the wire, is X1's rule turned forward: a later type must not blank a sheet at this build, as a third kind of reference would have blanked one at every earlier build.

**E3 · A video's bytes have a command of their own, in pages; `sheet.body` never answers one.** A video is up to 64 MiB and `sheet.body` carries a body as base64 in one message, so a video cannot be one more kind of `SheetBody`. `sheet.file` (§I2) reads a page of at most `ATTACHED_PAGE_BYTES` (1 MiB), as `taskBoard.file` does, and the renderer's host joins the pages into one `Blob`. The reader (`readVideo` in `files.ts`) opens `videos/<sha256>` in the record (the sminos side's V6) as `readBody` opens a body (no link, a regular file, in a directory that is one), holds one page in memory, and answers `gone` where the file's length is not the model's `bytes`, is past `VIDEO_MAX`, or its first bytes are not the model's `mediaType` by `kindOfBytes`. An image and a text go as they go today.

**E4 · The sealed entrances refuse a video by where it is stored.** A video is no entry of `references` and its bytes are not under `refs/` (V5, V6). `references` is all either entrance resolves a hash against and `refs/` the one directory it reads for one, so a request for a video's hash finds no reference and opens no file. That is true of every earlier MAWS as well. Two things make it a rule and not a property of the lookup. `bodyFrom` answers `gone` for a hash that a video of an open question carries, before it looks at `references`, so the refusal survives a later change of the lookup. And `sheet.file` is callable by a window of this machine alone: its handler answers a remote caller `gone` before it reads the model, `BY_EFFECT` holds `NO_RULE` for it, and `src/endpoint/offers.ts` has no row. The native entrance's answer is `gone` and the phone's is `class`, which are the answers each gives today for a hash it does not serve, so an earlier client reads them.

**E5 · The page serves a video on the body route, under one more name.** `GET /api/sheets/<session>/body?video=<sha256>`, held to the body route's checks in their order, answers the stored `mediaType` once the first page's bytes have been read as that type, with the stored `bytes` as its length, written a page at a time from `SheetService.file`. No range is answered: the page's script fetches the whole with the credential and plays it from memory (§8.2's fourth rule). It is a second query name and not a `ref=` that can be a video, so that `ref=` stays what `sheet.body` is and the two refusals of E4 are one rule on both paths.

**E7 · A Markdown image places a file wherever the sheet draws agent-written Markdown with the question's files: the context, and a Markdown preview.** The composite asks the plan to say which, the ruling having named the context. Both, for three reasons. One component draws both with the same files (`SheetMarkdown`), so placing in one and not the other is the case that would need code. A preview is where an agent shows what an option looks like, and a captured screenshot placed there is the plain version of what an HTML preview does with a frame. And it adds no power: the same component draws the same captured bytes. The rule of what is placed is `placedOf` (§I5).

A file placed in the context leaves the list of references, and one placed only in a preview keeps its row, because a preview is shown one at a time and a file must never be nowhere. One reading decides both: the list is drawn from what the context's Markdown pass reports it placed, not from a second parse of the text, so a file is in exactly one of the two places.

This changes how one thing in use is drawn: a Markdown image naming an image reference is a chip today. The ruling applies placement to an image ("the same act by the same component at no added risk"), so it is the design's intent, and it is said in this document's opening.

**E8 · A host with no `file` draws less.** An image placed stays today's chip, which opens the reference's viewer in the list, so that on the two sealed paths a body is still asked for only when its reference is opened (C6's rule, §8.4). A video, placed or in the list, is `AttachedFile` with a null host: its name and the sentence that it cannot be shown here.

**E12 · A card is one scope of files.** `AttachedFileScope`, keyed by the question's id and revision, wraps the card, so a picture placed in the context, the same picture in a preview and its full size share one read, and a card left, or a question revised, releases what it read.

**E14 · The sheet's body reader stays its own.** No reader is shared with the board. The reasons are in the last section (entry 20), since proposing one was the composite's writer's call. What is shared is what B7 made neutral, and C9 uses all of it: `kindOfBytes`, `VIDEO_MAX`, `ATTACHED_PAGE_BYTES`, `isVideo`, the two components and the frame host.

**E18 · The wire grows by one command.** `sheet.file` raises `WIRE_MINOR` and moves the wire's manifest; the fingerprint, which hashes the engine host's commands alone, does not move for a machine-owned command. An app of this build beside a `mawsd` of an earlier one is answered no such command: the host's `file` answers `failed` and the video says it cannot be shown here. A `mawsd` of this build beside an earlier app is asked nothing new.

**E19 · What the owner is shown before Track V's second landing.** Track V's pictures of §I7: a placed picture, a placed video before its press and playing, a video's row in the list, the same on the page, and the name that desk-web draws. Nothing in them changes a ruling, so no question is put with them beyond the look itself; what the owner says of them is built before the landing.

### Both tracks

**E6 · A host gains two optional members, one a track, and the opening it has is the frame's.** Track H: `frame`, which answers an address for a frame's document with its release. Track V: `file`, which answers one of a question's files as an object URL with its release (§I4). `SealedFrameHost.open` is the `openLink` every host has, which opens only `http` and `https`. The card makes each part's host from these, once a host object, so a host rebuilt by a render reads and mints nothing again (the board's `useFileHost` and `useFrameHost` are the pattern). `file` takes the session, since one host serves every session and the part's `file(id, kind, signal)` names none. The page's `frame` mints at every call and its `release` does nothing, as the board's.

**E13 · The sheet brings its own words to the parts, and they are the board's sentences.** The parts hold no string. The sheet's copy (`SHEET_WORDS` in `src/renderer/src/sheet/copy.ts`) gains, with Track H, `Not run here.`, which the composite already states; and with Track V: `Loading…`; `This video can’t be played here.`; `This file can’t be shown here.`; `Close`; `Play <name>`; a size as the board writes one; and, in a reference's row, `video` where a text says its lines. One person reads the same component on the board and on the sheet, on the same page, and two wordings for one thing would be a fault.

**E16 · One live run a track, each two sessions, under the owner's cap of US$0.50 for the child.** Acceptance 21 names four cells: the app and the page, each for a terminal session and for a MAWS-run one. A track's live run covers all four with two paid sessions on the second Mac, on Haiku: the terminal session's rig and the MAWS-run session's, each of which asks once, reads its question in the app, and then reads the same question on a page paired to the same scratch machine, with the page's own assertions. The page costs no turn, and the page's own live rig is not run: it could not see these asks.

  Each rig gains one scene a track, a test of its own that makes its own session and rests on no scene before it, chosen by the tag in its title (`[c9-html]`, `[c9-video]`), so a run pays for nothing of an earlier child's. Both sessions go through one guard: before every request that reaches the real model it adds what is spent, what is in flight and the most this request can cost, and sends it only where that is within what the run was given. The terminal session's rig holds no budget today (Facts) and gains the guard before its scene is run. The run's record names the doperpowers merge commit whose plugin it loaded.

  Track H's run is estimated at US$0.08 and Track V's at US$0.10; the sminos side's two live cases at US$0.08. The owner approved **US$0.50 for all of this child's live runs together** (2026-12-06), and that is the only bound. Each track's worst case:

  - **Track H, about US$0.23:** the sminos side's live case spent US$0.009. The terminal scene spent US$0.004 on 2026-12-06, every answer served by the model the price is for. That leaves the MAWS scene's cap of US$0.04, plus one reroute at +US$0.18. A reroute would happen only if the gateway moved to a dearer model after the guard's preflight confirmed the served one; the guard caps what is in flight at US$0.02 (`IN_FLIGHT_CAP_USD`). The scenes run one at a time, and each scene's charge and served model are read before the next is paid for, so a reroute is counted once: one seen in a scene stops the child's remaining paid runs. On 2026-12-06 the gateway refused rather than falling back, which is evidence against a silent reroute, but the cap does not rely on it.
  - **Track V, US$0.10:** its meter's cap is its worst case.

  Together that is about US$0.33, under the owner's US$0.50. Everything else is proven without a model, on a record the test seeds.

**E17 · Two landings a track.** Each track's first landing is its pin, with for Track V the model, the service and the wire: it draws nothing, is safe alone, and lets the pin move before other work piles onto it. Each track's second landing draws, and waits for the owner's look. Between a sminos release and the MAWS landing that draws for it, a marked preview is drawn as its text and a question with a video without it, which is what the surfaces of the build before do with that plugin.

## Interfaces and Dependencies

### §I1 · The model (M2 for the marker; M5 for a video)

*Track H.* `src/shared/sheet/model.ts`:

    isHtmlPreview(option): boolean                      E2

An option's `previewFormat` needs no schema: an option is a loose object, and `isHtmlPreview` is its one reader.

*Track V.* Two stages (E1), in `src/shared/sheet/model.ts`:

    on the wire    question.videos          optional; a list of loose objects, each taken as it was sent; nothing required of an entry and nothing defaulted
    the adapter    SheetVideo               place (int ≥ 1), path, abs, sha256 (64 hex), bytes (int ≥ 1), kind 'video',
                                            mediaType 'video/mp4' | 'video/quicktime' | 'video/webm', size, mtimeMs, changed: boolean | null
                   SheetFile = SheetReference | SheetVideo
                   filesOf(question): SheetFile[]      references and videos as one list, in the entry's order by `place`; an entry of `videos` that is
                                                       no SheetVideo is left out, and a missing `changed` is null

`modelOf` (`read.ts`) adds `changed` to a stored video by the function it hands a reference to, where this build is the reader of the record; `changesOf` (`src/services/sheet/reader.ts`) stats a video's `abs` as it stats a reference's. `boundQuestion`, `cardsReferences`, the view's cut and the stub rule do not change. The same payload passes both stages wherever it arrives: the window's read of this machine's model (`sheet.read`, whose `mawsd` may be of the build before), `modelOfView` for another Mac's view, and the phone's cards.

### §I2 · The service and the wire (M5)

    SheetService.file(session, video: string /* sha256 */, offset: number, length: number): Promise<SheetFileRead>
    SheetFileRead = { ok: true; kind: 'video/mp4' | 'video/quicktime' | 'video/webm'; bytes: number; content: string /* base64, one page */ }
                  | { ok: false; why: 'gone' | 'failed' }
    'sheet.file': { input: { session, video, offset (int ≥ 0), length (1 to ATTACHED_PAGE_BYTES) }, output: SheetFileRead, owner: 'machine' }

`file` answers only a hash that a video of an open question of the session's model carries, from `videos/` of the record that model was read from, and `gone` otherwise; every page of one read carries the same `kind` and `bytes`. The command is admitted as `sheet.body` is for a window and as nothing is for anyone else (Facts): named among the bridged commands, graded `{floor: 'view', byEffect: true}`, `NO_RULE` in `BY_EFFECT`, no row in `offers.ts`, the default time (the budgets' table names only commands whose waits pass 10 s, and `sheet.body` is not among them); and `registerSheet` answers a remote caller `gone` without reading. `bodyFrom` answers `gone` for `{ref}` naming a video's hash (E4). A stand-in for the service carries `file`.

### §I3 · The page server (M5)

    GET /api/sheets/<session>/body?video=<64 hex>       the body route's checks, in their order
        200  Content-Type: the video's stored type; Content-Length: its stored bytes; the standing headers and no-store; the bytes, a page at a time
        404  no such video on an open question, or its bytes are not that type or that length

No other route changes. `bodyOf` takes the fourth name; a query that holds more than one parameter names no body, as today. The type and the length are sent only once the first page has been read and its bytes are the stored type's; a mismatch is 404, with no header of a video sent. Each page is written and its drain waited for before the next is read, as the board's file route writes (`board-routes.ts`), and a client that closes ends the read. A read that fails after the first page destroys the response short of its length, which the page's script reads as a failure and makes no URL of. The frame host refuses the route as it refuses every route of the page.

### §I4 · The host (M2 for `frame`; M6 for `file`)

`src/renderer/src/sheet/host.ts`, both optional:

    frame?(document: string): Promise<SealedFrameLoad>                                                                      Track H
    file?(session: string, file: { sha256: string; kind: AttachedKind }, signal: AbortSignal): Promise<AttachedFileLoad>    Track V

What each surface's host supplies:

| host | `frame` (Track H) | `file` (Track V) |
|---|---|---|
| the app, this machine (`appSheetHost`) | `layout.sealedFrame`; its release is `layout.releaseFrame`, once | an image through `sheet.body`; a video through `sheet.file`, page after page until `bytes` are read, each page's `kind` and `bytes` equal to the first's |
| the app, a session on another Mac (`remoteSheetHost`) | the app's own, as above | none |
| the page (`pageSheetHost`) | `POST /api/frames`; a release that does nothing; no address kept | an image through the body route; a video through `?video=`, the answer's blob |
| desk-web | none | none |
| a stand-in (the harness, a test) | what its tests use | what its tests use |

The page's `frame` call is the one `BoardApi` has, moved to where both hosts reach it, with one implementation. Every `file` makes its object URL only after it has read the type from the bytes (`kindOfBytes` over their first 64) and found it the `kind` asked, within that kind's bound; anything else is `gone`, whatever type the answer declared. A read whose signal ends, or whose body ends short of its length, answers `failed`, makes no URL and asks for nothing more.

### §I5 · The components (M2; M6)

*Track H.* `QuestionCard`: E10's rule in `previewOf` and in the grid; an HTML preview drawn as E9 says; a Markdown preview drawn by `SheetMarkdown` as today. The label line above a preview (`data-sheet-preview`) stays for both formats.

*Track V.* `src/shared/sheet/placed.ts`:

    placedOf(destination: string, files: readonly SheetFile[]): SheetFile | null

- a destination with a scheme names nothing (a web image is not drawn, as before; a `data:image/` one is the transcript's, as before);
- it is decoded once, a malformed escape compared as written, and a leading `./` dropped;
- it names the file whose `path` or `abs` it equals;
- else, where it holds no `/`, the one file whose `path` ends in it as its last part; none where two do;
- only an image of the four raster types or a video is placed. A text reference is never placed and keeps its chip.

`SheetMarkdown` draws a Markdown image (a `maws-image:` link, Facts) that `placedOf` names as `AttachedFile` with `as="placed"`, its alternative text the image's own, where the host has `file`; otherwise as E8 says. It reports the files it placed to its caller. An image inside a link's text is drawn just after the link, the link kept, as the board draws one.

`ReferenceView`, for a video, is a row like any reference's, and opened it holds `AttachedFile` with `as="placed"`.

`QuestionCard`: `AttachedFileScope` around the card (E12); the list of references drawn from `filesOf` less what the context placed (E7).

In neither track is anything of `src/renderer/src/task-board/` imported.

### §I6 · What each mix does on this side (M1, M3; M5, M7)

The sminos side's §S8 has the record's rows, 1 to 17. These are the builds' own:

| | the mix | what happens |
|---|---|---|
| | **Track H** | |
| 18 | this app, a `mawsd` of the build before Track H | the model it is sent holds `previewFormat` as stored: the preview runs, since the frame is the app's own. The wire is the same on both sides. |
| 19 | this app for a session on another Mac whose MAWS is of the build before | the view carries `previewFormat` as that machine's reader passed it: the preview runs. |
| 20 | an app of the build before for a session on a Mac of this build | the sminos side's row 2. |
| 21 | this page server, a tab loaded before it was updated | the tab draws as the sminos side's row 1 until it reloads. |
| | **Track V** | |
| 22 | this app, a `mawsd` of the build before Track V | the model it is sent holds `videos` as stored, with no `changed`: the wire takes it unchanged and the adapter keeps each video (E1). `sheet.file` is not answered, so a video says it cannot be shown here. |
| 23 | this app for a session on another Mac whose MAWS is of the build before | the view carries `videos`, with no `changed`: the same two stages, and the video is its name. |
| 24 | an app of the build before for a session on a Mac of this build | the sminos side's row 10. |
| 25 | the phone's page, of this build or the one before | its cards carry `videos` as sent; the video is its name (an earlier page draws a placed one as the sminos side's row 9 does, its alt text in a link it refuses, and a listed one not at all). |

### §I7 · The pictures (M4; M8)

Each of the built card, from a record the scene seeds with invented text.

*Track H*, with the three mockups:

1. a wide card with two HTML previews, the first option picked: `settings-sidebar.html` under the options;
2. the same with the second picked: `settings-tabs.html`;
3. and 4. the same two on a narrow card (under 560 px);
5. picture 1 with the preview beside the options, as the standing rule would draw it. The scene makes it by setting the grid's class in the page, and nothing in the product can;
6. picture 1 in the dark theme;
7. picture 1 on the local page, in a browser;
8. the same question on desk-web at 390 by 844: each preview as its text;
9. a preview that did not run: "Not run here." over its text.

With them goes one figure: the time from picking an option to its frame's first height, for each mockup, in the app and on the page, the median of five.

*Track V*, with one small recording made for the purpose:

10. a wide card with a picture and a video placed in its context, the video before its press;
11. the same with the video playing;
12. the same question's list, a video that was not placed, its row opened;
13. picture 10 on the local page, in a browser;
14. the same question on desk-web at 390 by 844: the video as its name.

They come from the steps the gates already assert. The app's are steps of `e2e/support/sheet-look.ts`, which `e2e:lane-a` runs and which attach their pictures, so `--evidence` yields them. Track H's page pictures are `apps/sheet-page/e2e/shots.spec.ts`'s, which writes only where `SHEET_SHOTS` names a directory, and its desk-web ones are `apps/desk-web/e2e-hub/cards-sheet.shots.ts`'s; both are run on the second Mac. Track V's 13 and 14 come from `placed-files.spec.ts` and `cards-sheet.spec.ts`, which the gates run, so `--evidence` yields them (Concrete Steps).

## The acceptance, by clause

The child's acceptance is the composite's Acceptance 21 and the list beside it. These are the clauses that are this side's, each under the track that closes it; a clause both tracks bear on has a row for each. The sminos side's document holds A1 to A14.

| | the clause | track | proven in |
|---|---|---|---|
| L1 | in the app and on the page, for a terminal session and a MAWS-run one: a picture placed by a Markdown image is drawn where it was placed and a video as a player there, which loads and plays when pressed; a reference that is not placed keeps its collapsed viewer | V | M6 (a seeded record, both surfaces); M8 (live, all four cells) |
| L2 | each of two HTML previews is drawn in a frame in the surface's colors, as tall as its content, and its script has run | H | M2; M4 (live, all four cells) |
| L3 | from inside a frame on a card: the surface's own document, the page's credential and the app's bridge answer nothing; a plain `http:` request is refused on both surfaces, the page server's own host among them; in the app a request to a loopback, private, link-local, shared or tailnet address or to a local name is cancelled, and one to a public `https:` address passes | H | M2: one case a surface, the reporting document an option's preview on a card, judged at the receivers, with a public `https:` control that is reached. The part's own suites (B7's) hold the table of addresses |
| L4 | the frame host answers only a document the page minted, and refuses every page, pairing, body and live route | H | B7's `frames.test.ts` and route tests, unchanged |
| L4 | the frame host refuses the page's video route as it refuses every body route | V | M5 adds the `?video=` route to the table of routes it refuses |
| L5 | the frame moves no page and opens no window; a web link pressed in it opens in the browser and no window of the surface, one opening for one press; a link to a local address, a message from another window, a message of another shape and a post with no live press open nothing | H | the part's suite, unchanged; M2: on a card, one press makes one real opening on each surface, and a message with no press makes none |
| L6 | a frame out of view is unmounted and made again on return; one that never reports its height is drawn as its text | H | the part's suite, unchanged; M2: a sheet scrolled away and back holds a frame newly minted, and a document minted and silent is asked for twice and then drawn as its text |
| L7 | a block of HTML in a context, a question, a label, a description and a preview written as Markdown is drawn as its text | H | M2 |
| L8 | no response of the page's origin carries an option's HTML as a document | H | M2: the page's case records every response of the page's origin while the card is drawn and a preview shown; none is of an HTML or SVG type but the shell, and the shell holds none of the preview |
| L9 | no request of the page server, of main or of the endpoint without its credential is answered with a body, a video's included; no element of the app's or the page's document loads a body from a route | V | M5 (the route without the credential, with another's Origin, under the frame's Host); M6 (the player's and the picture's source is a `blob:` address the surface made, and a body that is not what it declares makes none) |
| L10 | a direct request for a video's body over a sealed path, the video small enough for one sealed message, is refused before any byte of it is read: to a native device whose member may view the session and does not own it, to one whose member owns it, and to the phone | V | M5: each of the three through the entrance its class has, after an ordinary reference it is served as the control, with every open of a file under the record counted |
| L11 | desk-web's cards, and the app for a session on another Mac over C6.2's link, draw an HTML preview as §8.4 says (its text on the phone, a running frame in the app), and such a question is answered from each | H | M3, a Send from each among it |
| L11 | the same for a video: its name on both | V | M7, a Send from each among it |
| L12 | a sheet that holds a question with an HTML preview and one with neither is read and answered by MAWS's local reader, by the app on another Mac and by the phone's page, each at the build before; no Send of an earlier phone is refused for a digest that does not meet | H | M1, on `mixed`, before the doperpowers merge: master's reader, view, cards and digest, each held to `earlier.*.json`, and an answer to each question by each of the three ways, as far as the door's client. The door's half is the sminos side's row 7 |
| L12 | the same for a sheet that also holds a question with a video | V | M5's rehearsal, on `mixed-video`, the same way; the door's half is the sminos side's row 15 |
| L13 | the set at version 5 is pinned by MAWS's tests | H | M1 |
| L13 | the set at version 6 is pinned by MAWS's tests | V | M5 |
| L14 | a sheet with no HTML reads, draws and delivers as before, on every surface, under a MAWS of the version before | H | every existing suite and e2e group, unchanged |
| L14 | the same for a sheet with no video | V | every existing suite and e2e group, unchanged but for E7's chip; `e2e:cross-build` beside its named peer |
| L15 | the owner has seen pictures of the built card with two HTML previews on a narrow and on a wide card, before the track's last landing | H | M4 |
| L15 | the owner has seen pictures of the built card with a placed video, before the track's last landing | V | M8 |
| L16 | the hosted page plays the video for an owner from the store's bytes and runs each preview in a frame of the store's frame origin | both | not this child's to observe: by the composite's words it is seen once both this child and the store's H4 have landed, and holds back no landing |

## Plan of Work

Track H is M1 to M4: M1 is its first landing, M2 to M4 its second. Track V is M5 to M8: M5 is its first landing, M6 to M8 its second. Track H is dispatched now; Track V once the sminos side's Track V has a pull request to rehearse on, and its landings after that side's release of version 6.

### M1 — Track H: the pin at version 5, read by the reader as it stands

**At its end.** MAWS's pin is the set at version 5, and the gate shows that master's code, with no line of the reader, the view, the cards, the digest, the service or a component changed, reads every record of version 5 as its `earlier.*.json` says and takes an answer to each question of the mixed record. Its first run is a rehearsal on the doperpowers pull request's head, before that merges, on a commit of its own. Its second is the pin from the merge commit, whose digest is the rehearsed one. That pin is Track H's first landing.

**Touches.** `test/fixtures/sheet/set/` (copied again whole) and `PROVENANCE.md`; the suites that walk the set (`src/shared/sheet/*.test.ts`, `src/services/sheet/reader.test.ts`, `src/renderer/src/sheet/fixtures.test.tsx`) and the two loaders (`src/renderer/src/sheet/test-support/pin.ts`, `test/support/sheet-records.ts`), where a count or a list of cases must take the two new ones; new cases beside them for the rows below.

**Interfaces.** Consumes the sminos side's §S1, §S7 and §S8 as published at version 5.

**Decisions.**

- The rehearsal is a commit in a worktree of its own, cut from this branch, never merged and removed after its run. It holds the set copied from the pull request's head and a `PROVENANCE.md` row that names that head and its digest, since `pin.test.ts` reads the row against the manifest; the gate is run on that worktree, so the tree tested is the tree changed (Concrete Steps). A set whose digest moves after it is rehearsed again before the doperpowers merge.
- The pin itself is made in the landing's worktree from the merge commit, after the sminos side's M2. Its digest must be the one last rehearsed; where it is not, the pin stops and the rehearsal is made again on the merged set.
- A test that fails because the code as it stands cannot read or answer a record of version 5 is a finding against the set, sent to the sminos side while the number 5 can still change. It is never met by changing the reader here.
- *(Superseded on master by the hosted store's H4, whose loaders read `show.*`; for version 5's cases the two are byte for byte equal, so the rule's intent holds.)* Both loaders go on taking a case's `earlier.*` where it has one. Every case new in version 5 publishes one, so the unchanged reader is held to what a reader of version 4 computes, C10's cases and Track H's alike; and they stay on it, since Track H changes no reader: `isHtmlPreview` reads a member the model already carries.
- Two things are told apart, since an earlier reader copies a member it does not know (Facts): what is in the model, and what is drawn. `earlier.*.json` holds `previewFormat` as stored; the components of master draw the preview as text.

**Does not touch.** `src/shared/sheet/model.ts`, `read.ts`, `view.ts`, `cards.ts`, `bind.ts`; the service; any component.

**Proves.** L12 and L13, each its Track H row; the sminos side's §S8 rows 1 and 2. Behaviours its tests pin, each on master's code:

- for each of the two new fixtures and both sides, the reader's model equals `earlier.<side>.json`, the stored `previewFormat` among its members;
- drawn from that model, the card of the marked question shows each preview as its text, with no frame;
- the view and the cards of those records parse, and their open questions equal the earlier model's;
- `questionDigest` gives the vectors' digest for the new vector, which is the digest of the same question without the member;
- on `mixed`, a read and then an answer to each of its two questions, by each of the three ways an answer is made: this machine's window; a native device's put, judged on the record's keeper; and the phone's put, whose bound is the digest the phone's projection of the question gives. Each reaches the door's client with its lines whole, and none is refused before it, the phone's for a digest that does not meet among the refusals that must not happen. What the door itself then does with such a put is the sminos side's row 7.

**Gate.** `scripts/ci-gate.sh <the rehearsal's worktree> --gates static,unit,probes`, and the same on the landing's worktree after the pin. Then the branch review (medium) and the pull request.

### M2 — Track H: the card draws an HTML preview in a frame, with B7's part; the app's host and the page's; the frame's proofs

**At its end.** In the app and on the page, on a record a test seeds: an option's HTML preview runs in a frame under the options, in the surface's colors, and stops when another is shown or it leaves the view. Every clause of the seal is shown from a card.

**Touches.** `src/shared/sheet/model.ts` (`isHtmlPreview`); `src/renderer/src/sheet/` (`host.ts`, `QuestionCard.tsx`, `copy.ts`, `index.ts`, its test support and suites); `src/renderer/src/tools/sheet/host.ts` (`appSheetHost`'s `frame`); `apps/sheet-page/src/api.ts` and `host.ts`; `src/renderer/src/harness/sheet/SheetHarness.tsx`; `e2e/lane-a.spec.ts` with `e2e/support/sheet-look.ts`, and `apps/sheet-page/e2e/`.

**Interfaces.** Exposes §I1's and §I5's Track H and §I4's `frame`. Consumes the pin and the frame part.

**Decisions.**

- E2, E6, E9 to E11, E13.
- The part is imported through its directory's `index.ts` and its shared files, and used with the props it has. A need it does not meet stops the milestone and goes to B7's holder (Q1); it is not met by a copy in the sheet's directory.
- The three mockups are the previews of the e2e cases and of the harness, read from `test/fixtures/sheet/html-previews/`.
- The seal's cases are built on B7's own support (`e2e/support/sealed-frame-app.ts`, `apps/sheet-page/e2e/sealed-frame.ts`), with the reporting document as an option's preview on a card. What the frame could reach is judged where a request would arrive and not by the frame's own word alone: a fetch that fails in the frame cannot tell a request that was blocked from one that arrived and could not be read. So each case has a control that must be reached, a public `https:` address served by the rig under a name it maps and a certificate the test browser accepts, as B7's witnesses are, and for each thing that must not be reached, a receiver that records whether a request arrived. An empty console proves nothing: a sealed frame's refusals are logged by design.
- A test of the card mounts the real `SealedFrame` with a stand-in host. A stand-in for the part proves nothing about the seal.

**Does not touch.** The four directories of the parts; `src/renderer/src/task-board/`; main; the page server; the service; `SheetMarkdown.tsx` and `ReferenceView.tsx`; desk-web's host and `remoteSheetHost` (M3's); anything of a video or of a placed file.

**Proves.** L2, L3, L5 to L8. Behaviours its tests pin:

- `isHtmlPreview`: the exact marker with a preview, and nothing else;
- an HTML preview: the frame is handed the preview's text byte for byte; a Markdown preview holding a block of HTML, and the question, a label, a description and the context holding one, are text nodes with no element of the block's;
- E10: in a question with an HTML preview, pointing at each option in turn mounts nothing and unmounts nothing; picking the other option unmounts the first frame, releases its address and mints one for the second;
- focus into a preview that is not the picked one's: with nothing picked and another option recommended, an option is focused and its frame shown; focus then moves into the frame, and the frame's element is the same element, no second mint was asked, no draft exists and Send's count has not moved; focus moved on to the text field shows the recommended option's preview; the grid is one column at 400 px and at 800 px; a question with Markdown previews alone is drawn and behaves as before, pointing included;
- a host with no `frame`, and one whose `frame` fails twice, draw "Not run here." over the text;
- the page's host: every mount asks `POST /api/frames` again and no address is kept;
- e2e, each surface, from a card: the mockups run and report a height; Q1 holds (the document's own style applied over the part's, its script ran);
- L3, at the receivers: the control address received the frame's request; the surface's own document, the page's credential and the app's bridge gave the frame nothing; no request of the frame's arrived at the page server's own host or at a plain `http:` receiver, and in the app none arrived at a loopback one;
- L5: one press on a web link in the frame makes one real opening, a new tab of the test browser on the page and one call of the system's opener in the app, and a second message with no press makes none;
- L6: a card scrolled away and back holds a frame with a new address, asked for again; a document that is minted and never reports is asked for twice and then drawn as "Not run here." over its text;
- L8: every response of the page's origin while the card is drawn and each preview shown, recorded by the browser: none is of an HTML or SVG type but the shell, and none holds the preview's text but the read's JSON.

**Gate.** `scripts/ci-gate.sh <worktree> --gates static,unit,probes`, and `--gates e2e:lane-a,e2e:sheet-page`.

### M3 — Track H: desk-web and another Mac draw an HTML preview as §8.4 says; the mixes

**At its end.** On the phone's cards a question with HTML previews shows each as its text, and is answered. In the app for a session on another Mac the previews run in the app's own frame. Each of §I6's rows 18 to 21 has been seen or is said not verified with its reason.

**Touches.** `src/renderer/src/tools/sheet/host.ts` (`remoteSheetHost`'s `frame`); `apps/desk-web/` where its build must resolve what the sheet's components now import, and its cards' suite and e2e; `e2e/remote.spec.ts`.

**Interfaces.** Consumes §I4's `frame` and §I5's Track H.

**Decisions.**

- desk-web's host gains nothing: it has no `frame`, and the component draws the fallback for it (E9). What may need a line is its bundle, which takes one more directory of the renderer through the sheet's components.
- Track H moves no wire, so the two-build check has nothing of this track's to compare and is not among its gates. Rows 18 and 19 are a matter of what a peer sends, and are proven on a payload: a model and a view as a build of before Track H writes them, parsed and drawn by this build.

**Does not touch.** The endpoint; the hub; Fleet Web; anything of a video.

**Proves.** L11's Track H row; §I6's rows 18 to 21. Behaviours its tests pin:

- desk-web: the card of each new fixture's question draws; a preview is its text under "Not run here."; a Send from it is taken;
- the app for another Mac: a frame is minted through `layout.sealedFrame` for a preview that arrived in the view; a Send from that card is taken by the other machine's door.

**Gate.** `scripts/ci-gate.sh <worktree> --gates static,unit,probes`, and `--gates e2e:desk-web,e2e:desk-web-hub,e2e:remote`.

### M4 — Track H: the pictures and the owner's look; the live run; the track's acceptance

**At its end.** The owner has Track H's pictures of §I7 and the figure, and has answered E15's three questions; what they changed is built. Acceptance 21's sentences on a preview have been run as written, live, in the app and on the page, for both kinds of session. Every Track H row of the acceptance names its proof. M2 to M4 are then Track H's second landing.

**Touches.** `e2e/support/sheet-look.ts`, `e2e/words-shots.rig.ts`, `apps/sheet-page/e2e/shots.spec.ts`, `apps/desk-web/e2e-hub/cards-sheet.shots.ts` (Track H's scenes of §I7); `e2e/sheet-live.rig.ts` and `e2e/sheet-maws-live.rig.ts` (one scene each, tagged `[c9-html]`), and `e2e/support/sheet-live.ts` (the guard, and the page's assertions the two scenes share); `docs/tech-debt-tracker.md` for a limit accepted; this document's Progress and Outcomes.

**Interfaces.** Consumes everything of Track H above.

**Decisions.**

- E15, E16.
- The pictures are put to the owner through the composite's holder, as one message with the three questions, each beside its picture. The second landing waits for the answers.
- The live scene's prompt gives the previews' text (a few hundred characters each, with a script that writes a word the scene reads), so the model's output is short. The mockups are the pictures', not the live run's.
- Each scene asserts, in the app and then on the page: the two frames' heights and the word each script wrote; a third option's Markdown preview and a context, each with a block of HTML drawn as text.
- The spend is read from the gateway's ledger and written into Progress.

**Does not touch.** Anything the pictures did not change. Anything of a video.

**Proves.** L15's Track H row; L2 live, in all four cells. Track H's rows of "The acceptance, by clause" are read against Progress, and each either names its proof or is said not verified with its reason.

**Gate.** `scripts/ci-gate.sh <worktree> --gates all` on the head of the second landing; the live run; the branch review (high); the pull request.

### M5 — Track V: the pin at version 6; the model, the reader, the service and the wire carry a video; the two sealed entrances refuse it; the page's route

**Not started before** the sminos side's Track V pull request has a head to rehearse on. Nothing else holds it: that side's M0 ended in outcome B, which the owner ruled, and what a video is on disk and on the wire (a question's `videos`, the record's `videos/<sha256>`) is the same under the ruling as before it.

**At its end.** MAWS's pin is the set at version 6, rehearsed and made as M1's was, with master's code first shown to read and answer `mixed-video` as its `earlier.*.json` says. The wire carries a question's videos as they were sent and the adapter reads them. A window of this machine reads a video's bytes in pages, and the page's script fetches one whole with its credential. Neither sealed entrance answers a video's bytes, to anyone. No component asks for any of it yet. It is Track V's first landing.

**Touches.** `test/fixtures/sheet/set/` and `PROVENANCE.md`, with the suites and loaders M1 names; `src/shared/sheet/model.ts`, `read.ts`; `src/services/sheet/reader.ts` (`changesOf`), `files.ts` (`readVideo`), `service.ts` (`file`, `bodyFrom`, `registerSheet`) and the service's stand-ins; `src/shared/ipc/schema/sheet.ts`, `names/sheet.ts`, `grades/sheet.ts`, `src/shared/ipc/wire.ts`, the wire's manifest and fingerprint; `src/services/command-budgets.ts`; `src/endpoint/by-effect.ts` and `test/endpoint/by-effect.test.ts`; `src/mawsd/sheet-page/checks.ts` and `sheet-routes.ts`; the suites beside each.

**Interfaces.** Exposes §I1's Track V, §I2, §I3. Consumes the sminos side's §S1, §S7 and §S8 as published at version 6.

**Decisions.**

- E1, E3 to E5, E18.
- The rehearsal and the pin are M1's, for version 6 and `mixed-video`: a worktree and a commit of their own with their own provenance row, master's code held to `earlier.*`, a read and an answer to each of the three questions by each of the three ways, and the pin from the merge commit only where its digest is the rehearsed one. At the rehearsal, on master's code, `service.body` and `cardsBody` asked for a video's hash answer `gone` and not allowed, which is the sminos side's row 11.
- *Building before the doperpowers merge* (the controller's, 2026-12-06): Track V's MAWS branch is `question-sheet-c9-v` (worktree `.claude/worktrees/question-sheet-c9-v`). M5's code is built against the set copied whole from the doperpowers pull request's head (#795), committed with a `PROVENANCE.md` row marked as a rehearsal's copy, so its tests read version 6 as published. The rehearsal of master's code is still its own worktree and commit, as M1's was. At the merge, the pin's commit copies the set again from the merge commit and rewrites the row; where the digest differs from the one built against, what moved is reconciled before the landing is offered.
- From this milestone the loaders hold each generation of fixtures to its own expectation, in the Node suites and in the components' loader alike: a case of version 6 is read as its `show.*.json` says, and a case of an earlier version is read as master's loaders read it since the hosted store's H4 (its `show.*`). The rehearsal's cases are kept as a record of what the build before computes, read from the files and no longer from the reader under test.
- `readVideo` is beside `readBody` and shares its opening; it does not call it. `readBody`, `imageTypeOf` and `BODY_MAX_BYTES` do not change, so an image and a text are read by the lines that read them today.
- The type is read with `kindOfBytes` from `src/shared/attached-files/kinds.ts`, and the bounds are `VIDEO_MAX` and `ATTACHED_PAGE_BYTES` from the same file. The sheet writes no second table for a video.
- A read of several pages is not one snapshot: each page checks the file's length against the model's `bytes`, and the renderer's host refuses a read whose pages disagree (§I4). The record's step replaces a body by a rename and removes one only once no open question names it (the sminos side's V6, V8), so a read in flight sees one file or `gone`.
- The page's route writes from the service a page at a time, waits for each to drain, and never holds a video whole; the page server's own deadlines stand (§I3).
- That `sheet.file` is this machine's windows' alone is shown at each place that admits a command, with one valid request sent three ways, and not by the table's row alone.

**Does not touch.** `view.ts`, `cards.ts`, `bind.ts`; the door's client; `sheet.body`'s shape; the frame host; any component or host; main.

**Proves.** L9 (its half), L10, and the Track V rows of L4, L12 and L13. Behaviours its tests pin:

- each fixture of version 6 reads as its `show.*.json` says, `videos` with `changed` among them, and `filesOf` gives the entry's order; each earlier case that publishes `earlier.*` reads as that says, as before;
- the two stages, on one payload a build of before this track sends (a question whose `videos` hold a video with no `changed`, an entry with a media type this build does not know, and an entry with no hash): the wire's schema accepts it, and what it parsed, written out again, is the payload byte for byte; `filesOf` then gives the one video, `changed` null. The same payload is put through each way it arrives: this window's read of the model, another Mac's view, the phone's cards;
- `file`: a hash of an open question's video answers its pages, each of the same `kind` and `bytes`, their bytes together the record's file; a hash of a closed question's video, of a reference, of no file, a session with no record, and an offset past the end each answer `gone`; a body that is a link, a directory, of another length or of another type answers `gone`;
- L10, `sheet.body` through each class of device the endpoint admits: a native device whose member may view the session and does not own it, one whose member owns it, and the phone, each asking for a video of a few kilobytes. Each first reads an ordinary reference of the same question, which is answered, so the caller is shown to be one that is served. The video's answer is `gone` to the native callers and `class` to the phone, the endpoint's own word for the service's `allowed: false`. Every open of a file under the record is counted, and none is of `videos/`;
- `sheet.file`, one valid request for a video that exists, sent three ways: from the top frame of a window of this machine, it answers the bytes; from a sender that is not that (a frame inside the window, a sealed frame among them), main refuses it; from a caller the endpoint carries, a device of the owner's among them, it is refused. In the two refusals the service's `file` is never called, which the test sees on the service and not on the answer;
- `by-effect`'s table lists `sheet.file` as `NO_RULE`, the offers hold no row for it, and its grade is `{floor: 'view', byEffect: true}`;
- the route: with the credential, the stored type and length and the file's bytes; without it, with another's Origin, and under the frame's Host, refused as the body route refuses; a hash of no video is 404; a file whose bytes are not the stored type's is 404 with no header of a video sent; a read that fails after its first page ends the response short and destroyed, and a client that closes ends the read; each page waits for its drain.

**Gate.** `scripts/ci-gate.sh <worktree> --gates static,unit,probes`, and `--gates e2e:sheet-page,e2e:remote`, and `--gates e2e:cross-build --peer <master as it stands before this landing>`. Then the branch review (medium) and the pull request.

### M6 — Track V: the card draws a placed file, with B7's part; the app's host and the page's

**At its end.** In the app and on the page, on a record a test seeds: a picture and a video placed in a context are drawn there, the video plays when pressed, and a file that was not placed has its row.

**Touches.** `src/shared/sheet/placed.ts` (new); `src/renderer/src/sheet/` (`host.ts`, `SheetMarkdown.tsx`, `ReferenceView.tsx`, `QuestionCard.tsx`, `copy.ts`, `index.ts`, its test support and suites); `src/renderer/src/tools/sheet/host.ts` (`appSheetHost`'s `file`); `apps/sheet-page/src/api.ts` and `host.ts`; `src/renderer/src/harness/sheet/SheetHarness.tsx`; `e2e/lane-a.spec.ts` with `e2e/support/sheet-look.ts`, and `apps/sheet-page/e2e/`, each with one playable recording of a few kilobytes made for the purpose.

**Interfaces.** Exposes §I4's `file` and §I5's Track V. Consumes §I1 to §I3 and the file part.

**Decisions.**

- E6 to E8, E12, E13.
- The part is used with the props it has (Track H's M2 has the rule).
- A test of the card mounts the real `AttachedFile` with a stand-in host.
- The list of references waits for the context's reading where a context exists, and is drawn at once where none does.

**Does not touch.** The four directories of the parts; `src/renderer/src/task-board/`; main; the page server; desk-web's host and `remoteSheetHost` (M7's); the transcript's Markdown; the frame.

**Proves.** L1, L9 (its half). Behaviours its tests pin:

- `placedOf`: each rule of §I5, with a path that holds `%20`, a malformed escape, two files that end in one name, a text reference named by an image, and a web address;
- the context: a placed picture is an `img` whose source is a `blob:` address and its row is not in the list; a placed video is a button until pressed and a `video` after, and no byte of it is asked for before the press; a file named twice is read once; a file placed only in a preview keeps its row; a card left releases every URL it was handed, and a revise does;
- a host with no `file`: a placed image is today's chip and opens its row; a video is its name and the sentence;
- the app's host: a video read over three pages whose third names another `bytes` is `failed` and no URL is made; an aborted read asks for no further page; bytes whose signature is not the kind asked are `gone`;
- the page's host: an answer of 200 that declares `video/mp4` over a body that is no MP4 makes no object URL, and neither does a body that ends short of its length; an authenticated fetch of a real recording makes one `blob:` address, which is the player's only source;
- e2e, each surface, from a card: the recording plays, and the picture is drawn in the text.

**Gate.** `scripts/ci-gate.sh <worktree> --gates static,unit,probes`, and `--gates e2e:lane-a,e2e:sheet-page`.

### M7 — Track V: desk-web and another Mac draw a video as §8.4 says; the mixes

**At its end.** On the phone's cards and in the app for a session on another Mac a video is its name, and the question is answered from each. Each of §I6's rows 22 to 25 has been seen or is said not verified with its reason.

**Touches.** `apps/desk-web/` where its build must resolve what the sheet's components now import, and its cards' suite and e2e; `e2e/remote.spec.ts`; `e2e/cross-build.spec.ts` for rows 22 and 23.

**Interfaces.** Consumes §I4's `file` and §I5's Track V.

**Decisions.**

- desk-web's host and `remoteSheetHost` gain nothing: neither has `file`, and the components draw less for them (E8).
- Over C6.2's link a placed image is today's chip and no body is asked until its row is opened; the test counts the calls.
- The two-build check always names its peer here: a master commit from before M5's landing, a minor behind, given with `--peer`, and the run's transcript carries the peer's sha. Without one the check would run beside a build that has `sheet.file`, or refuse an equal minor.
- The scene that shows a video cannot be shown beside an earlier daemon stays in the suite after this track, so it is guarded by what it rests on: it runs where the peer's wire manifest holds no `sheet.file`, and is skipped, saying so, where it does.

**Does not touch.** The endpoint; the sealed entrances (M5's); the hub; Fleet Web.

**Proves.** L11's and L14's Track V rows; §I6's rows 22 to 25. Behaviours its tests pin:

- desk-web: the card of each new fixture's question draws; the video's name and the sentence stand where it was placed; a Send from it is taken;
- the app for another Mac: `sheet.body` is never asked for a video's hash, and `sheet.file` is never sent to another machine; a Send from the card of the question with the video is taken by the other machine's door;
- rows 22 and 23, in `e2e:cross-build` beside the named peer: the peer's model and view hold `videos` with no `changed`, this app keeps each video and draws its name and the sentence.

**Gate.** `scripts/ci-gate.sh <worktree> --gates static,unit,probes`, and `--gates e2e:desk-web,e2e:desk-web-hub,e2e:remote`, and `--gates e2e:cross-build --peer <the master commit before M5's landing>`.

### M8 — Track V: the pictures and the owner's look; the live run; the track's acceptance

**At its end.** The owner has Track V's pictures of §I7; what they said of them is built. Acceptance 21 has been run as written, live, in the app and on the page, for both kinds of session, its one question holding a recording, a picture and two HTML previews. Every clause of the acceptance names its proof. M6 to M8 are then Track V's second landing.

**Touches.** The shots' scenes M4 names (Track V's of §I7); `e2e/sheet-live.rig.ts` and `e2e/sheet-maws-live.rig.ts` (one scene each, tagged `[c9-video]`); `docs/tech-debt-tracker.md` for a limit accepted; this document's Progress and Outcomes.

**Interfaces.** Consumes everything above.

**Decisions.**

- E16, E19.
- Both rigs are given an engine binary whose build the released plugin lists for a video (`VIDEO_ROUTE_BUILDS`; `2.1.337` is its first, from the sminos side's M0), by the knob each has for it. Before its first paid request a scene reads that binary's build and the list, and stops, having spent nothing, where the build is not in it. The run's record holds the build beside the plugin's commit.
- Each session's recording and picture lie in the folder the session was launched in. The plugin confines a video to that folder and to the directories the settings' files add (the sminos side's V3), and a folder the host adds to a MAWS-run session while it runs is not among them, nor is one given at launch unless the settings' read names it, so a recording there would be refused before anything is drawn.
- The live scene's prompt names the files and gives the two previews' text, so the model's output is short.
- Each scene asserts Acceptance 21's sentences in order, in the app and then on the page: the placed picture and player; the press and the playing; the row of a file not placed; the two frames' heights and the word each script wrote; a third option's Markdown preview and a context, each with a block of HTML drawn as text; a recording outside the session's folder and a text under a video's name refused, with nothing of either under the sheet's directory.
- The spend is read from the gateway's ledger and written into Progress.

**Does not touch.** Anything the pictures did not change.

**Proves.** L15's Track V row; L1 live, in all four cells, and with it Acceptance 21 whole on this machine. The whole of "The acceptance, by clause" is read against Progress, and each clause either names its proof or is said not verified with its reason.

**Gate.** `scripts/ci-gate.sh <worktree> --gates all` on the head of the second landing, and M7's two-build check beside its named peer; the live run; the branch review (medium); the pull request.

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

**M1, the pin.** After the sminos side's M2, with the doperpowers merge commit at `<merge>`, in the landing's worktree:

    rm -rf test/fixtures/sheet/set && T="$(mktemp -d)"
    git -C <doperpowers> archive <merge> sminos/types/sheet | tar -x -C "$T"
    cp -R "$T/sminos/types/sheet" test/fixtures/sheet/set

The copy's digest must be the one the last rehearsal read. Where it is, `PROVENANCE.md`'s row is written for the merge (the commit, the sminos version it published, version 5, the digest), the change is committed, and the gate is run on that worktree. Where it is not, nothing is committed and the rehearsal is made again on `<merge>`.

**M5's rehearsal and pin (Track V)** are the same two steps, for the sminos side's Track V pull request and its merge, version 6, and a rehearsal worktree named for it.

**A milestone's gates.** For each milestone's head:

    scripts/ci-gate.sh <worktree> --gates static,unit,probes
    scripts/ci-gate.sh <worktree> --gates e2e:<the groups its Gate names>

Expect each job's conclusion `success`. A red e2e job's report is downloaded by the script, whose last lines say where. The two-build check is never among the groups of the second line. It is run on its own, only in Track V (M5, M7, M8), and always with its peer:

    scripts/ci-gate.sh <worktree> --gates e2e:cross-build --peer <a master commit from before M5's landing>

Expect `success` and the transcript's line naming the peer it resolved. A call that names the group without a peer is a mistake: beside a peer of the same minor the script refuses it before pushing.

**The pictures (M4; M8).**

    scripts/ci-gate.sh <worktree> --gates e2e:lane-a,e2e:sheet-page,e2e:desk-web-hub --evidence

keeps a green run's reports. Track H's app pictures and Track V's 10 to 12 are attached by `e2e/support/sheet-look.ts`'s steps in `e2e:lane-a`'s report. Track V's 13 is written by `apps/sheet-page/e2e/placed-files.spec.ts`'s "the built look" (`c9-13-page-placed.png`, `c9-13-page-playing.png`) under `apps/sheet-page/test-results/`, and 14 by `apps/desk-web/e2e-hub/cards-sheet.spec.ts`'s "a question with recordings" (`c9-14-desk-web-390.png`) under `apps/desk-web/test-results/`; each group's report keeps its `test-results/`. On a Mac instead:

    pnpm --filter sheet-page exec playwright test e2e/placed-files.spec.ts -g 'the built look'                                         # 13: apps/sheet-page/test-results/
    pnpm --filter desk-web exec playwright test -c playwright.hub.config.ts e2e-hub/cards-sheet.spec.ts -g 'a question with recordings'   # 14: apps/desk-web/test-results/

Track H's page and desk-web pictures are written only where a directory is named, so they are taken on the second Mac:

    SHEET_SHOTS=<a directory> pnpm --filter sheet-page exec playwright test e2e/shots.spec.ts
    SHOTS_OUT=<a directory> pnpm --filter desk-web exec playwright test -c playwright.sheet-shots.config.ts

**The live run (M4; M8).** On the second Mac, with the model gateway's keys in the environment, a doperpowers checkout at the merge commit that released the track's plugin, and the track's share of the owner's cap. Two sessions, each a scene chosen by its tag, `[c9-html]` for Track H and `[c9-video]` for Track V:

    SHEET_LIVE_C9=html SHEET_LIVE_CAP_USD=<left> pnpm exec playwright test --config e2e/sheet-live.config.ts        # Track H, a terminal session: the app, then the page (`1` names it too)
    SHEET_LIVE_C9=video SHEET_LIVE_CLAUDE=<an engine of a listed build> SHEET_LIVE_CAP_USD=<left> pnpm exec playwright test --config e2e/sheet-live.config.ts   # Track V's `[c9-video]`
    SHEET_LIVE_CAP_USD=<left> pnpm exec playwright test --config e2e/sheet-maws-live.config.ts -g '\[c9-html\]'    # Track H, a MAWS-run session: the app, then the page
    SHEET_LIVE_ENGINE=<an engine of a listed build> SHEET_LIVE_CAP_USD=<left> pnpm exec playwright test --config e2e/sheet-maws-live.config.ts -g '\[c9-video\]'   # Track V's `[c9-video]`

Each prints the plugin's commit and the budget it was given before its first request, and for `[c9-video]` the engine's build and that the released plugin accepts it. Expect the scene's steps each passed, both surfaces among them, and the spend each prints under what it was given. A run that stops at its budget names the request it did not send; one that stops at the engine's build has sent none. As built (M4), the guard confirms the served model by a preflight before its first forward, holds the requests in flight together to US$0.02, and books what is still in flight at the end; a scene spends at most its cap, or up to about US$0.18 more only if the gateway reroutes to Haiku 4.5 after the preflight (`GUARD_BOUND` in `e2e/support/sheet-live.ts`). The afternoon of 2026-12-06, when the gateway answered every Haiku 5.5 request with 429 for half an hour rather than falling back to another model, is evidence against such a silent reroute, but the in-flight cap does not depend on it.

**To see Track H by hand** (the second Mac, the app built from the branch, a terminal session with the released plugin): ask the agent for one question whose two options each have an HTML page that draws a button as a preview. Open the session's sheet. Expect, under the options, the recommended option's mockup, as tall as its content. Pick the other option and expect its mockup in the same place. Then open `http://sheet.localhost:47590/` and expect the same card. **Track V:** ask for a question that references a short screen recording in its working directory and a screenshot and places both in the context; expect the screenshot in the text and a tile with a play mark where the recording was placed, which plays when pressed.

**The order the two repositories land in.**

1. *Side by side:* the sminos side's Track H (its M1) and its probe (its M0, whose findings and fixtures are under `spikes/protocol-probe/` here, MAWS #1086). Nothing of Track H waits for the probe.
2. The doperpowers pull request of Track H. M1's rehearsal runs on its head. Then its merge, which is the release: from it an option may be marked on any machine whose plugin updates, and every MAWS draws the preview as its text until step 4.
3. Track H's first landing here (M1's pin from the merge).
4. M2 and M3, the owner's look (M4's pictures and questions), the live run, and Track H's second landing.
5. Track V, on the owner's ruling of the probe's outcome: the sminos side's M3 to M5 with M5's rehearsal here on their head; Track V's first landing (M5); M6 and M7, the owner's look (M8), the live run, and Track V's second landing.

## Outcomes & Retrospective

**Track H (2026-12-07).** An option's preview marked as HTML runs in B7's sealed frame on the card. It is drawn under the options at the card's full width, one preview at a time, and pointing at an option shows none. The owner answered E15's three questions on 2026-12-06 with the recommended options, so E10 and E11 stand as written. The same frame serves the app and the paired page. Desk-web's cards, and an earlier build, draw the preview as text. Another Mac's preview runs in this Mac's frame, at this Mac's token.
- **Switch time:** the median from a pick to the frame's first height is 184/206/251 ms in the app on hosted CI, 92/94/106 ms on a Mac, and about 24 ms on the page.
- **Live:** the terminal scene passed on 2026-12-06 for US$0.004. The MAWS-run scene passed on 2026-12-07 for US$0.004.
- **Spend:** Track H spent about US$0.021 of the owner's US$0.50, sminos side included.

What the reviews changed:
- The task reviews: the focus hold ends with its frame; the seal is checked at the page server's ingress; the bodies of L8's responses are read.
- The branch review (high), in three rounds:
  - A preview stops while its surface is hidden or the window is minimized, and a record switch makes it anew.
  - The live guard:
    - it holds what is in flight to US$0.02, and E16 states the bound this gives;
    - it settles every forward from its admission;
    - it preflights as the engine sends, with Claude Code's identity, because a bare request drew the relay's 429;
    - it refuses a session that does not offer the sheet tool before anything is paid;
    - every paid run applies its whole verdict.
  - Each live picture waits for the frame to be drawn whole.

Left, with reasons:
- the transcript's in-place sheet row has no visibility signal, so its frame runs while hidden;
- B7's refocus guard;
- `sheet-live.ts` keeps growing;
- C5's scenes 12 and 13 have not been rerun under the sheet-tool guard.

What would be done differently:
- A live rig's first request should prove the session can do what the run pays for before the run spends anything: two lines went to a bare preflight and to an engine too old for the plugin.
- A picture that goes to the owner is taken only once its subject is drawn. One was taken the instant a word appeared, and caught a frame mid-repaint.

**Track V (2026-12-07).** A question's video, which sminos 1.95.0 copies into the record, is carried through the model, the reader, the service and the wire (M5, #1117).
- **The card:** a Markdown image in the context or a preview places a picture or a video where it is written. It is drawn through B7's part with the card's scoped reads. A video is read and plays only on its press, and a file not placed keeps its row.
- **desk-web and another Mac:** a video is drawn as its name and the sentence (E8).
- **The tile:** (2026-12-07) The owner ruled the placed video's look: a compact tile before the press, and the recording at its own size when it plays, never scaled up.
- **Live:** both `[c9-video]` scenes passed on 2026-12-07 at `81e7875bc`, on engine 2.1.337 with plugin `38c9ce630`: US$0.00455 (terminal) and US$0.0041 (MAWS-run). Track V's live spend, with the sminos side's case, is about US$0.0175.
- **Mixed builds:**
  - Rows 22 and 23 were seen beside the peer `e2fcc4202`.
  - Row 24 is not run-verified. The earlier build's source keeps `videos` on a loose question schema behind the tolerant reader, and its card reads only the context and the references.
  - Row 25's earlier page comes from reading the source (the sminos side's row 9), not from a run.

What the reviews changed:
- The task review (two rounds):
  - rows are kept across a refresh;
  - a preview-only picture is read once;
  - placement is decided from the image as written, so neither a `file:` image nor a `maws-image:` link places a file;
  - a revise resets a placed player;
  - a link to a placed file brings it into view;
  - an aborted picture read asks for nothing.
- The branch review (medium):
  - `./` spellings place;
  - a read that failed during a reconnect is retried;
  - open rows are kept by identity;
  - the live build check compares the whole version.

Left, with reasons:
- the jump to a placed file is by hash alone;
- reference-style images are not placed;
- desk-web's `@source` misses directories outside the sheet (before C9);
- the packaged gate is shipped with: master's own time limit and its asar read.

What would be done differently: a live runner should be checked under the shell it will run in, and launched by the session that holds the go. One line lost minutes to both.

## For the composite's writer

Each entry is a sentence of the composite this side's work overturns or sharpens, with the replacement proposed and a line of evidence. An entry keeps its number: 1 to 10 and 23 to 29 are the sminos side's document's, among them entry 27, which states the two tracks. Entries 11 to 14, 18 to 20, 22, 30 and 31 are Track V's; 15 to 17 are Track H's. The owner's ruling of the sminos side's entry 1 changes none of this side's entries: entry 18's refusal at the two sealed entrances rests on where a video is stored, which the ruling leaves as it was.

11. **X5:** "A surface's host gains what those parts ask of one: a file's bytes, which `body` answers today for an image and then for a video too, an address for a frame's document, and the opening of a web address that the frame part has checked." **Replacement:** "A surface's host gains two optional members: `file`, which answers one of a question's files as an object URL of the surface's making with its release, an image and a video alike, and `frame`, which answers an address for a frame's document with its release. The opening of a checked web address is the `openLink` a host has. `body` is unchanged and answers no video." **Evidence:** `AttachedFileHost.file(id, kind, signal)` in `src/shared/attached-files/host.ts` answers `{ok, url, release}`; `SheetBodySchema` carries an image as base64 in one message and `readBody` refuses past 16 MiB.
12. **§8, "A reference is placed by a Markdown image":** "or by the path's last part where one reference alone ends in it, which is how B7 names a file." **Sharpened:** the rule stands; the clause about B7 does not describe it. B7 compares the destination's last part with a file's name, names being distinct within a task (`fileOfImage` in `src/shared/task-board/body.ts`), and that reading is the board's own, so the sheet has its own function (`placedOf`, §I5). **Evidence:** `body.ts`'s head: "the question sheet's frames do not take it".
13. **§8, the same bullet, and C9's "the ruling names the context, and the plan says which":** **Settled:** a Markdown image places a file in the context and in a preview written as Markdown. A file placed in the context leaves the list of references; one placed only in a preview keeps its row (E7). **Evidence:** `SheetMarkdown` draws both with one list of references.
14. **§8.4:** "On the two sealed paths a placed image stands folded where it was placed and is fetched when the person opens it." **Sharpened:** "…a placed image is drawn as the link it is today, which opens the reference's row, where it is fetched." (E8). **Evidence:** `SheetLink`'s reference branch; a folded viewer inside a paragraph would be a second drawing of a reference.
15. **§8, "HTML runs only in an option's preview":** "One that reports no height within 10 seconds is made once more, and then drawn as its text under 'Not run here.'"; "off screen it is unmounted". **Sharpened:** the frame part draws a fallback its surface hands it, so the words are the sheet's own copy of the same sentence; and "off screen" is more than 600 px from the view of its nearest scrolling ancestor (`NEAR_MARGIN`). **Evidence:** `SealedFrame`'s `fallback` prop; `notRun` is in the board's `copy.ts`.
16. **§8.2, "Frames on the page":** the four facts of B7's. **One more, for the app:** "In the app a window holds at most 32 frame tokens, shared with its file frames; a mint past it fails and is one of the frame's two tries." **Evidence:** `FRAME_TOKENS_MAX` in `src/main/file-frames/tokens.ts`.
17. **§8, "The card":** "the options with the focused option's preview (under the options below 560 px of card width, beside them from 560 px …; with no option focused, the picked option's preview, else the recommended one's)", and C9's "focus that moves into a frame must change neither which preview is shown nor whether its frame is mounted". **As built today,** pointing at an option shows its preview and leaving its row takes it away (`previewOf` is handed `pointed ?? focused`). **Proposed, for the owner with M4's pictures (E10, E15):** "In a question that has an HTML preview, the previews stand under the options at every width, and the preview shown is the focused option's, else the picked one's, else the recommended one's; pointing changes none, and an option whose preview holds the focus stays the one shown. A question whose previews are all Markdown is drawn as before." It changes the owner's ruling of 2026-11-24, so it stands as built only once they have ruled.
18. **§8.4:** "Both entrances … refuse a video's body by its stored kind before any byte of it is read". **Sharpened:** "…refuse a video's body by where it is stored: a video is no entry of `references` and its bytes are not under `refs/`, which is all either entrance resolves a hash against and reads; and the one command that reads a video's bytes is offered to no remote caller." (E4; the directory is the sminos side's entry 24). **Evidence:** `bodyFrom` and `cardsReferences`.
19. **§8.2, the fourth rule:** "sent as plain text, as a raster image type or, from C9, as one of three video types". **Sharpened:** the video is on the body route under its own name, `?video=<hash>`, with the stored type and length, written in pages and with no range (E5).
20. **C9's "a reader shared by both is this document's holder's to propose": recommended against.** The two readers read different stores under different gates. The board's asks sminos for a file (`sminos task file`), whose lock and sweep are sminos's; the sheet's opens a file of a record, `refs/<hash>` or for a video `videos/<hash>`, only for a hash its own read model names on an open question. A shared reader would share the twenty lines that open a file and read its type, and would take both gates as parameters, which is where a mistake would hide. The refusal at the two sealed entrances is the sheet's rule alone and is easier to review in a reader with one caller. And what is worth sharing is already shared and neutral: the kinds' table and its bounds, the two components, the frame and its host. One thing is written twice on purpose, the renderer's loop that joins pages into an object URL (about thirty lines in each app host). Fleet Web's host reads the hub by fetch, so no third copy is coming; if one does, that is when to lift it into `src/renderer/src/attached-files/`, with B7's holder.
21. **Terms, "The Task Board's B7":** "as cited here for a frame's network, links and life off screen on the branch `task-board-b7-m1` at `d78814cc1` until that lands". **Replacement:** B7 landed in MAWS as #1039, #1065 and #1068, and its execution document is on doperpowers `main`.
22. **C9's acceptance, "nothing in use changes: a sheet with no video and no HTML reads, draws and delivers as before this child, on every surface".** **Sharpened:** "…, but for a Markdown image that names one of the question's image references, which is drawn where it stands in the app and on the page (§8)." (E7). **Evidence:** such an image is a link today (`SheetLink`), and §8 applies placement to an image by design.
30. **X5, the model:** "C9 adds to the card a placed reference …"; the composite does not say how a build reads what an earlier one sends. **Proposed, for X1's mixes:** "A question's `videos` crosses every wire as it was sent, and is read through one adapter, which leaves out an entry it does not know and reads a missing `changed` as not known. No validator of the wire supplies it." (E1). **Evidence:** the charter's rule that validators in `src/shared/` never transform; an earlier `modelOf` copies `videos` through with no `changed`.
31. **§8.1 and §5.4, a MAWS-run session:** the composite has an agent attach a video in "a terminal session and … a MAWS-run one on this machine" alike (Acceptance 21). **To add, as a stated limit:** "In a MAWS-run session a recording is taken only from the folder the session was launched in or a directory the settings name. A folder MAWS adds to the session while it runs is not one the plugin can establish, and one given at launch counts only where the settings' read names it; a recording under any other is refused, with the reason, and the agent copies it into the session's folder." (the sminos side's V3 and entry 25). **Evidence:** the findings' "The working directories": a directory the host adds over the wire raises no event a module hears, and `$.settings.read()` does not name it; a directory given with `--add-dir` at launch was not observed, and the sminos side's live case and the probe's rerun record whether the settings' read names it.

**For the owner, through the writer:** the cap is given (US$0.50, E16). Still theirs: with M4's pictures, E15's three questions; with M8's, their look at a placed video (E19). **For the dispatcher:** nothing open; the second Mac is named in the dispatch brief. **The notes carried from B7's holder landed here:** `AttachedFileHost.file` takes a signal (§I4, and the hosts' proofs in M6); `admit` and `stage` are not used, since the sheet stages nothing ("What C9 asks"); and the 64 tickets a browser are met by minting at every mount (E6, Q3).
