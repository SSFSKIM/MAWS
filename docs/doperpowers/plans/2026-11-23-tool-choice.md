# Tool choice: which of MAWS's tools a session gets, and which tool asks the questions

> **Tickets:** board ticket 421 (the choice of MAWS's tool groups and of the question tool) and board ticket 420 (the ask loaded up front, every artifact and document tool deferred; the UX wave's landing U1d, `docs/doperpowers/specs/2026-11-12-ux-wave/U1-requests.md`, "O-19, and the first half of #420" and "The second half of #420"). Planned and built together, on one branch.
>
> **Root:** `docs/charter.md`. This document amends X9 (the `maws` tool server), X6 (the launch spec) and X1 (the session record), each additively and each by a dated line (M6). D-1 binds: the engine is driven, never patched.
>
> **Parent pin:** master `86c79d0a3`, the commit every statement about the code below was checked against, **plus board ticket 848** (branch `ux-wave/retire-send-file`, read at `ede21f271`), which retires `send_file`. This plan is written as if 848 has landed: the `maws` server has 18 tools, and Auxiliary is `show_pane` alone. The build starts from a master that holds 848 ("Shared with ticket 848" names the files both touch).
>
> **Revision 2 (2026-11-23).** The adversarial review of the first writing (`a84fa859b`) returned thirteen findings, seven of the first rank. Each was checked in the cited code; one more probe was run because of them (Decision Log 6). What moved: a session's promise about its ask is the session's for good, like its set, because the engine holds a resumed conversation to the tool descriptions it was first sent (P4); a session this build starts always records its set, and a record without one is a session from before; the set a launch gets is resolved once, before the record, the supplement and the launch line; a `/clear` keeps the set on both transcripts; a chat that will start on another machine offers no choice; the engine's own question reaches the project channel; the wire's new shapes are all declared in M1.
>
> **Revision 3 (2026-11-23).** The coordinator ruled on the five open items (Decision Log 7). What moved: `blocking` is a required argument of the ask, steered to `false`, in place of a default; with it went the second description of the ask, the default carried per session, the journal's marker and the downgrade limit, and with those the need to tell a session of this plan from one before it, so a stored set is again written only when it is not the full set. The other four rulings confirm the plan as written.
>
> **Branch:** `ux-wave/tool-choice`, rebased on master `4598840e4`, which holds ticket 848 (PR 853). **Not in this plan:** the sminos question tool in a session MAWS runs (board ticket 600; "What ticket 600 changes" says where it slots in); `session.spawn` carrying a set of its own; an environment variable that overrides the choice.
>
> **The owner's answers this plan stands on.** 2026-11-12 (ticket 420): the ask loads up front and does not block unless the call says so; the four edit tools go back behind tool search ("Seven seconds are fine. Cost of the context token is more important."). 2026-11-23 (ticket 421): work both tickets now; Question "Default" means the engine's built-in AskUserQuestion for now, and sminos's question where its mod runs once ticket 600 lands; MAWS's ask is non-blocking by default; Auxiliary holds only `show_pane`.

## Purpose

A session MAWS launches is given all 18 of MAWS's own tools whatever the work is, and MAWS's own ask in place of the engine's. A coding session that will never make a deliverable still carries the artifact tools' names and instructions, and a person who prefers the engine's question tool cannot have it. After this plan a person chooses, per session, which of MAWS's tool groups the session gets (Artifacts, Documents, Dashboards, Auxiliary) and which tool asks them questions (the engine's, or MAWS's), starting from a default they set once per machine.

Ticket 420 rides with it because it changes the same list: the ask is the session's line to its human and today sits behind tool search, while four artifact tools that serve one kind of work are loaded into every request. After this plan the ask is the one `maws` tool loaded up front, a question it puts says whether it holds the turn and is steered not to, and every artifact and document tool is found through tool search.

## Words used in this document

- **Set** (`MawsToolSet`): one session's choice: four switches and the question tool.
- **Full set**: every switch on and the question tool MAWS's.
- **Group**: the tools one switch governs ("The groups").
- **Question tool**: `maws` for `mcp__maws__ask`; `engine` for whatever the engine itself offers, today the built-in `AskUserQuestion`. The composer and Settings call the second "Default", the owner's word.
- **Spine**: the session service in `mawsd`. **Host**: the engine host. Either may be an older build than the window that talks to it.
- **Spawn row**: the journal's `spawn` meta row a host writes for each launch (`spawnMeta`, `src/engine-host/launch.ts`).

## Probes

Run before this was written, against the scripted Messages API stand-in, so nothing was spent. Scenario `spikes/protocol-probe/scenarios/pass3/uxwave-421-tool-choice.mjs`, fixtures `spikes/protocol-probe/fixtures/uxwave/uxwave-421-*.jsonl`, findings `spikes/protocol-probe/findings-uxwave-421-tool-choice.txt`, five tests in `spikes/protocol-probe/fixtures.test.mjs` ("tickets 421/420"). Engine 2.1.330 (the one installed where it ran; the code was read at 2.1.312, MAWS's tested version, and 2.1.325).

| | Question | Answer | What it decides |
|---|---|---|---|
| P1 | Is an SDK server's tool listed with `_meta["anthropic/alwaysLoad"]` in the request whole under tool search? | Yes. `mcp__maws__ask` is the one `maws` tool in the request's tools; the others are names in the engine's "deferred tools" message. The same with `ENABLE_TOOL_SEARCH` absent: the engine's default is tool search on, for any base URL. | Ticket 420 works as written, on the gateway route and on a direct launch alike (its acceptance 4 is answered). |
| P2 | Does the engine honour `tools/list_changed` from MAWS's server mid-session? | In part. It lists again at once and its own registry follows; an added tool arrives and a deferred tool is withdrawn in words. But a tool that was in the request whole stays there after it left the list (the engine answers a call of it "No such tool available" and never sends it to the server), and the server's instructions are never read again. A resumed session shows the same residue, and keeps the paragraph it was first given. | A session's set is fixed when it starts (D1). |
| P3 | With the built-in ask not disallowed and no `maws` ask listed, does MAWS's question path raise and answer it? | Yes. `AskUserQuestion` is in the request up front, a call raises `can_use_tool` with `requires_user_interaction: true`, and the host's allow with `updatedInput.answers` becomes the tool's result. It is the request `e2e/requests.spec.ts` already draws and answers (the `c7-question` recording). | Question "Default" needs no new card or broker work. |
| P4 | A session started under the old list (the ask deferred, "waits by default"; `artifact_read` always loaded) and resumed under the new one: which description does it read? | The old one. Every request of the resumed session carries the ask as it was first sent, old description and all, and `artifact_read` whole; the new description reaches the model nowhere. | A description is the session's for good: one more reason for D1, and the reason the ask has no default to change (D7). A session started before this plan still reads "blocking true (the default)"; its call without `blocking` is refused with a sentence that names the argument. |

## The groups

From `MAWS_TOOL_NAMES` after ticket 848 (18 names):

| Group | Tools | Needs |
|---|---|---|
| Artifacts (11) | `artifact_create`, `artifact_list`, `artifact_screenshot`, `artifact_describe_type`, `artifact_read`, `artifact_publish`, `artifact_upload_asset`, `artifact_list_assets`, `artifact_export`, `artifact_search`, `artifact_delete` | |
| Documents (4) | `artifact_edit`, `artifact_comments`, `artifact_reply`, `artifact_resolve` | Artifacts |
| Dashboards (1) | `artifact_dataset` | Artifacts |
| Auxiliary (1) | `show_pane` | |
| Question (1) | `ask` | listed when the question tool is `maws` |

`artifact_delete` joined the server after ticket 421 was written (U10b); it removes what the core creates, so it is the core's.

**The check the ticket asked for.** The Documents group reaches further than documents, in two ways. (1) `artifact_edit` is the one way to change the blocks of a document and of a dashboard: `artifact_publish` refuses both kinds (`src/engine-host/tool-server/artifact-publish.ts`), and the document tools serve `'document' | 'dashboard'` (`DocumentLikeKind`, `src/engine-host/tool-server/documents.ts`). (2) The three comment tools answer every kind's threads: `dashboardThreadTools(designThreadTools(presentationThreadTools(documentTools(…))))` in `src/engine-host/tool-server/tools.ts`. So:

| | create and read | change | answer comments | bind data |
|---|---|---|---|---|
| html page, file kinds, deck, design | Artifacts | Artifacts (`artifact_publish`) | Documents | |
| document | Artifacts | Documents | Documents | |
| dashboard | Artifacts | Documents | Documents | Dashboards |

With Dashboards on and Documents off a session can bind a dashboard's data and cannot edit its blocks; the reverse edits its blocks and cannot bind. The groups stay the ticket's, named by their tools, and the Documents note says all of it ("Edit documents and dashboard blocks. Answer comments on any artifact."; ruled, Decision Log 7). Moving the three comment tools into Artifacts was weighed and lost: a comment on a document asks for an edit the session could not make.

## Design

Each call with its reason and the strongest alternative it beat.

**D1 · A set is fixed when its session starts.** The composer offers the choice only for a session not yet started; a resume keeps the session's set, and a fork keeps its source's. *Why:* P2 and P4. The engine holds a conversation to the tools it was sent: a set changed in a running session, or at an ordinary resume, leaves the ask offered and failing, leaves the artifact paragraph in a session that lost the tools or missing from one that gained them, and never updates a description. A fork resumes its source's transcript, so it inherits all of it. *Beaten:* the ticket's "changing it after the start applies at a relaunch". A relaunch that renders the prompt anew was not tried; it is a design of its own if the owner wants the change, not a line of this one.

**D2 · A group is removed at the source.** The host builds each session's list and instructions from its set; `tools/list` and the paragraph both leave out what is off. *Why:* the ticket's point 6, and P2 shows the engine tells the model about tools by name. *Beaten:* `--disallowedTools` per tool, which leaves the instructions naming tools the session cannot call and puts 18 names on the launch line.

**D3 · Absent means the full set, everywhere it is stored or sent.** The set is an optional field on the setup intent, the session record and the launch spec, and it is written only when it differs from the full set. *Why:* acceptance 3 becomes structural: a default session's intent, record, launch spec and launch line are what they are today, so an older spine or host reads them as before. A session started before this plan has no set and is, rightly, at the full set. It is the rule `launchFolder` and `launchedBy` already follow on the record. *Beaten:* always writing the set, revision 2's rule, which was needed only to tell which sessions had this plan's ask default; there is no such default now (D7).

**D4 · The default is per machine, in a file of its own.** `<profile>/machine-session-defaults.json`, beside `machine-settings.json`, read and written by the spine, served on `machineSettings.*` as the route's default is. *Why:* a session started with no composer (`session.spawn` from another machine) runs on the machine's spine with no window, so the default has to be the machine's. And `machine-settings.json` "stays at version 1 with no new property (an older build strict-parses it, and a changed `version` literal is a wire major)" (`src/shared/ipc/schema/settings.ts`, P5 O7 M9). *Beaten:* a new key under `engine` beside `launchProfile`, the ticket's own suggestion: one line of schema, and it breaks every older build that shares the profile. The file is read loosely (unknown keys kept on a rewrite), so the next per-machine default a later build adds needs no third file; M9's strict one-purpose file lost to that.

**D5 · The default is copied into the intent when the intent is made.** `SessionService.create` seeds a new intent's set from the machine's default, as it seeds the route; an intent with no set means the full set. The composer then reads and patches the intent alone. *Why:* one path for the composer and for `session.spawn`, and the same rule the route chip follows. *Beaten:* resolving the default at the start, which follows a later change of the default but needs the window to read the machine's default beside every unstarted intent. A fork's intent carries no set at all: its setup reads its source's record.

**D6 · The question tool is one field of the set, with two values.** `maws`: today's launch (`--disallowedTools AskUserQuestion --allowedTools mcp__maws__ask`, `ask` listed). `engine`: neither flag, no `ask` listed; MAWS does nothing to the engine's question tools. *Why:* "Default" then means "whatever the engine offers", which is the built-in today and sminos's tool where ticket 600 makes its mod run, with no change to what is stored. *Beaten:* three values naming each tool, which would have to be migrated when 600 lands. The factory default stays `maws`: acceptance 3.

**D7 · `blocking` is required, and the description steers it to `false`.** The ask's listed schema requires the argument; its description says to pass `false` unless the answer is needed before the next step. A call without it is refused with one sentence that names the argument and its two values. *Why:* the owner's intent is an agent that keeps working by default, and an agent that follows its tools gets exactly that. P4 shows what a changed default would cost: a session resumed across the change still reads "blocking true (the default)", so the host would have to carry a default per session, list two descriptions, and mark every launch's journal. With the argument required, an absent value never has to mean two things: in a record written before, it means the call waited, as it always did; in a live call, it is refused. A session started before this plan omits it once, reads the sentence, and passes it. *Beaten:* a default of `false` (revision 2's design, built on that machinery; ruled out, Decision Log 7); flipping the constant the three readers share (`src/engine-host/tool-server/ask.ts`, `src/engine-host/normalizer-controls.ts`, `src/renderer/src/transcript/model/derive.ts`), which would re-read every recorded blocking ask (`pass3/p1-maws-ask-blocking` holds them with no `blocking` key) as one that never waited.

**D8 · One answer per attempt to "what does this launch get", and the record says it.** Before a launch's record, supplement or line is made, the spine resolves the set this attempt serves, once. A new session on a host that lists the capability `engine.mawsTools`: the intent's set. A new session on an older host: the full set, since that is what the host serves, and the record says so by holding none. A resume or a fork of a session whose set is not full, on a host that does not list the capability: refused, with a sentence; a session never runs under another list than its own (D1). *Why:* the first writing took the set off the spec after the supplement had been chosen from it, so an older host could be told "use the native AskUserQuestion" with that tool disallowed. A host older than the spine exists only across an update or after a downgrade, so the refusal is rare and the new session's fallback is short-lived. *Beaten:* refusing the new session too, M9's rule for a route, which is right there because the wrong route spends on the wrong account.

**D9 · Descriptions do not vary by set.** A tool's description is the same in every session of this plan that lists it. `artifact_create` still says "then bind its data with artifact_dataset" with Dashboards off, and a document's guide still names `artifact_edit` with Documents off. *Why:* X9 holds each description exact; 18 descriptions by 2⁴ sets is not a text anyone can review. *Beaten:* cutting sentences by set. If a session is seen stumbling on a named tool it lacks, the answer is a refusal sentence on that call, not a second description.

**D10 · A linked artifact is still read with Artifacts off.** The read MAWS attaches to a human message that links an artifact (P4-A3, `SessionMaws.withLinkedReads`) uses the host's own `artifact_read` whether or not the session lists it. *Why:* the link is the person's own act, and without the tools the attached read is the only way the agent can see what they pointed at. Acceptance 1's "no artifact text" is about what MAWS gives every session unasked.

**D11 · The composer's control is a Tools submenu of "+".** After Connectors and Plugins, which are the other things a chat is given. The owner chose it over a chip (Decision Log 8). It is drawn only where the choice will be honoured: an intent of kind `create`, on a spine that knows the choice, for a chat that will start on this intent's own machine. A chat whose Send goes to another machine (`session.spawn`, whose fields are an allowlist) takes that machine's default, and shows no choice it could not send. *Why:* it adds no chip to a toolbar whose words the cut just counted, a menu item takes keyboard focus, and its note can carry the fact. *Beaten:* a Tools chip beside the mode chip, which shows the choice at rest; it wins if the owner wants a non-default set visible without opening anything.

**D12 · The supplement's ask line has one text per question tool.** Supplement 3 for `maws`, unchanged; supplement 4 for `engine`. Both are chosen from the set the attempt serves (D8). A session's question tool never changes, so what its prompt recorded always equals what the decision wants, and the decision table needs no new row. *Beaten:* one supplement naming both tools, which tells every session about a tool it lacks.

**D13 · The engine's question reaches the project channel.** The channel's fold (`src/services/channel/lane-b.ts`) records a MAWS ask's questions and answers and knows nothing of `question.requested` and `question.answered`, because no session MAWS runs has raised them until now. A session with Question Default would answer its questions in MAWS and leave none in the project's conversation. The fold takes the pair as it takes the ask's.

## What is stored and sent, and what each older build does with it

| stored or sent | this plan | an older build meeting it |
|---|---|---|
| `SetupIntent.mawsTools` (file per intent) | on a `create` intent, when the machine's default or the person's choice is not the full set; a patch that brings it back to the full set removes the key | parses the intent strictly, skips the file (logged, not deleted); the draft reappears under this build. An intent at the full set carries no key. |
| `SessionRecord.mawsTools`; index column `maws_tools` | written once, at `createForLaunch`, when the set served is not the full set; carried to the old transcript's record at a `/clear`; the column through `ADDED_COLUMNS`, no `user_version` change | opens the index and ignores the column; a window reads a record's unknown key away (`readCommandOutput`). Default records carry no key. |
| `LaunchSpec.mawsTools` (`session.launch`) | sent when not the full set, and only to a host listing `engine.mawsTools` | never receives it (D8) |
| the host's stored spec (`saveLaunchSpec`) | the key left out, as `route` is; an adopter takes the set from the spawn row | nothing new |
| spawn row `mawsTools` | written for every launch | reads the row loosely and ignores it ("Known limits", 1) |
| `machine-session-defaults.json` | written at the first change of the default; absent until then | never reads it; its launches are the full set |
| `machineSettings.get` / `.set` / `.changed`: `mawsTools` | on every answer and change; `set`'s own `mawsTools` writes the default | an older spine answers without it, which the window reads as "this machine predates the choice" and draws no control; an older spine drops `set`'s key and its answer says so by carrying none |
| a recorded `ask` call with no `blocking` | read as a call that waited, by the schema records are read with (§B) | wrote such calls itself, and reads them the same |
| `WIRE_MINOR` | one bump, in M1, for every shape above | |

## Acceptance

Ticket 421's four points and ticket 420's five, as the owner's answers leave them.

- **A1 (421·1).** Each switch, off, removes exactly its group from `tools/list`. Artifacts off also removes the artifact sentences from the server's instructions, and Documents and Dashboards with it. A session with Artifacts off is offered no `artifact_*` tool and is given no sentence about artifacts at launch.
- **A2 (421·2).** Question set to Default: the launch line has neither `--disallowedTools AskUserQuestion` nor `--allowedTools mcp__maws__ask`, `tools/list` has no `ask`, and the built-in raises MAWS's question in the call's row, whose answer reaches the agent and whose question and answer reach the project channel. The built-in waits for its answer; a Default question that does not wait is ticket 600's.
- **A3 (421·3).** With the full set, a session's launch line, `tools/list` names and instructions are what they are on the parent pin, but for ticket 420's two changes (A6, A10); its intent, record and launch spec carry nothing new.
- **A4 (421·4).** The composer of a session not yet started offers the four switches and the Question choice, starting from the machine's default; Documents and Dashboards cannot be on while Artifacts is off. A resumed or forked session keeps its own set whatever the default is now. Session info shows the set of a session MAWS is running.
- **A5 (421, shape 4).** A session started by `session.spawn` takes the default of the machine it runs on.
- **A6 (420·1).** `tools/list` lists `ask` with `_meta["anthropic/alwaysLoad"]: true` and no other tool with it.
- **A7 (420·2, U1d).** Against the stand-in API under MAWS's gateway launch, with MAWS's own list, `mcp__maws__ask` is in the first request whole and no `artifact_*` tool is.
- **A8 (420·3).** With Artifacts on, the instructions name `mcp__maws__artifact_search` and `mcp__maws__artifact_read`.
- **A9 (420·4).** A direct launch defers as a gateway launch does. Met by P1; the finding is the record.
- **A10 (U1d, as ruled).** The ask's listed schema requires `blocking`, and its description says to pass `false` unless the answer is needed before the next step. With `false` the call returns at once, the turn goes on and the question shows as waiting; its answer arrives as a user message naming the askId. With `true` it waits. A subagent's ask always waits. A call without `blocking` is refused with the sentence, in a session of any age. A journal written before draws as it did, and a question that was waiting when the host was replaced keeps waiting.
- **A11 (420·5, 421 shape 7).** The to-human supplement's ask line names the tool the session has, for both question tools.
- **A12 (U1d).** A first edit of an artifact and of a document still succeeds through tool search, on a real engine. The pull request restates the trade: about 7 s on a session's first edit for about 2,900 tokens of every session's first request (P4-A3, results (a)).

## Interfaces

### §A · The set (`src/shared/maws/tool-set.ts`, new)

    export const MAWS_QUESTION_TOOLS = ['engine', 'maws'] as const;
    export const MawsToolSetSchema = z.strictObject({
      artifacts: z.boolean(), documents: z.boolean(), dashboards: z.boolean(), auxiliary: z.boolean(),
      question: z.enum(MAWS_QUESTION_TOOLS),
    }).refine((set) => set.artifacts || (!set.documents && !set.dashboards), { message: 'documents and dashboards need artifacts' });
    export type MawsToolSet = z.infer<typeof MawsToolSetSchema>;
    export const FULL_MAWS_TOOL_SET: MawsToolSet;                       // every switch on, question 'maws'
    export const isFullSet = (set: MawsToolSet): boolean;
    export type MawsToolGroup = 'artifacts' | 'documents' | 'dashboards' | 'auxiliary' | 'question';
    export const MAWS_TOOL_GROUP = { … } as const satisfies Record<MawsToolName, MawsToolGroup>; // a tool added later does not compile until it has a group
    export const listedTools = (set: MawsToolSet): MawsToolName[];     // MAWS_TOOL_NAMES order
    export const withArtifacts = (set: MawsToolSet, on: boolean): MawsToolSet; // off turns documents and dashboards off; on turns both on

The canonical form has no "documents on, artifacts off": the schema refuses it, and the two controls use `withArtifacts`.

### §B · X9, as amended

- `MAWS_TOOLS.ask` gains `meta: ALWAYS_LOAD`. `artifact_describe_type`, `artifact_read`, `artifact_publish` (`src/shared/maws/tools.ts`) and `artifact_edit` (`src/shared/maws/document-tools.ts`) lose it. A session started before this plan is listed the same `_meta` at its next launch (P4: what it already holds does not move; an ask it never loaded arrives whole).
- `ask`'s description, from "With blocking true (the default)" to its end, becomes: `blocking is required. With blocking false the call returns {status: "asked", askId} at once and the answers arrive later as a user message that names the askId, so you can keep working meanwhile; with blocking true it waits for the answers and returns them. Pass false unless you need the answers before your next step. In a subagent the call always waits and returns the answers, as with blocking true.`
- `AskInputSchema.blocking` is `z.boolean()`: what `tools/list` lists (`blocking` among `required`) and what the host admits. `AskRecordedInputSchema` is the schema as it stands on the parent pin (`blocking` optional), and `parseRecordedToolArguments('ask', …)` reads with it, as `show_pane`'s records are read with `ShowPaneRecordedInputSchema`.
- `TOOL_ERRORS.askBlockingRequired = 'ask: pass blocking: false to keep working while the user answers, or blocking: true to wait for the answers.'` `parseToolArguments('ask', …)` answers it alone for a call whose only fault is the missing argument, as it answers `publishPathOrFiles` alone.
- `mawsServerInstructions(session: { inAppBrowser: boolean; artifacts: boolean })`. The first paragraph is two constants: `MAWS_ARTIFACT_INSTRUCTIONS` (its first four sentences, through "… call mcp__maws__artifact_search.") and `MAWS_FILE_INSTRUCTIONS` (everything after, which ticket 848 leaves as two sentences on linking a file and where to write one). `MAWS_SERVER_INSTRUCTIONS` stays their join with one space, byte for byte. With `artifacts` false the first paragraph is the file sentences alone. The browser paragraph is as before.
- `TOOL_ERRORS.unknownTool(name, listed)` names the session's tools, not `MAWS_TOOL_NAMES`: `unknown tool "<name>"; the maws server has <listed, joined by ", ">`, and with nothing listed (every switch off and Question Default) `…; the maws server has no tools in this session`. The server passes its own tool map's keys, which are exactly the listed tools (as built in M1; both forms pinned in `tools.test.ts`, and both go into M6's dated X9 line).
- A session's `tools/list` is `listedTools(set)`, in that order.

### §C · X6, as amended (`src/shared/engine/launch-spec.ts`, `src/engine-host/launch.ts`)

    LaunchSpecSchema: mawsTools: MawsToolSetSchema.optional()   // absent: the full set
    LaunchPlan:       mawsTools: MawsToolSet   // what this launch serves
    spawnMeta(...):   { …, mawsTools: MawsToolSet }
    export const ENGINE_MAWS_TOOLS_CAPABILITY = 'engine.mawsTools';  // src/shared/host/socket-protocol.ts, in PEER_CAPABILITIES.engineHost

`buildLaunch` pushes `--disallowedTools AskUserQuestion --allowedTools mcp__maws__ask` when the launch declares `maws` and `(spec.mawsTools ?? FULL_MAWS_TOOL_SET).question === 'maws'`. The stored spec leaves `mawsTools` out (`saveLaunchSpec`, beside `route`); `SpawnRow` gains `mawsTools?: MawsToolSet`, read by `spawnRowOf`.

### §D · The host (`src/engine-host/`)

    SessionMawsHost: toolSet: MawsToolSet
    mawsTools(deps): McpToolDefinition[]            // unchanged: every tool
    // SessionMaws lists `mawsTools(deps).filter((tool) => listed.has(tool.name))` and keeps `artifact_read` from the unfiltered list (D10)
    pendingAskOf(args, ctx: { toolUseId; requestId; fromSubagent; admitted?: true }, openedAt)

- A launch: `toolSet = spec.mawsTools ?? FULL_MAWS_TOOL_SET`. An adoption (`createAdopter`): the spawn row's set, else the full set.
- `pendingAskOf` reads a live call with `parseToolArguments` (`blocking` required). With `admitted` it reads with the recorded schema, absent meaning wait: for an ask an earlier host had already admitted, which is re-raised at a handover or restored from its acknowledgement (`restoreAsyncAsk`). A question that was waiting when the host was replaced keeps waiting.
- The normaliser and `derive.ts` keep `blocking ?? true`: they read records, and a record with no `blocking` is a call that waited. A live call without it is admitted by the normaliser, as every recorded call is, and then answered `askBlockingRequired`: its row reads as the call's error, as an ask refused for quoting a grant does today. `mapMawsAnswer` takes an ask out of the open set at an error answer, so nothing later is matched to it.
- The provisional emitter (`tool-server/provisional.ts`) previews a streamed call only for a tool the session lists.
- The engine never sends the host a call of a tool the launch did not list (P2: it answers "No such tool available" itself), so the normaliser's admission by name needs no set.

### §E · The spine (`src/services/sessions/`, `src/services/index/`, `src/services/channel/`)

    SetupIntentSchema / SetupIntentPatchSchema: mawsTools: MawsToolSetSchema.optional()   // a create intent's; absent: the full set
    SessionRecordSchema:                         mawsTools: MawsToolSetSchema.optional()   // absent: the full set
    C10Settings:                                 mawsTools: MawsToolSet                    // the machine's default; C10_SETTING_DEFAULTS holds the full set
    LaunchInput:                                 mawsTools?: MawsToolSet
    LaunchInit:                                  mawsTools?: MawsToolSet                   // index column maws_tools TEXT (JSON), ADDED_COLUMNS; written once
    servedSet(s, wanted: { kind: 'new' | 'kept'; set: MawsToolSet }): Promise<{ set: MawsToolSet } | { refused: string }>

- `create`: the machine's default when it is not the full set, else no key.
- `patch`: a `mawsTools` on an intent of kind `fork` is refused and nothing changes. On a `create` intent a set that is not full is kept; the full set removes the key (D5: an intent with no set is already the full set, and a draft with no key stays readable to an older build).
- `forkIntentOf`: no set. A fork's setup reads its source's record.
- `servedSet`, the one answer per attempt (D8), asked once in `runIntentSetup` and once in `runResume`, before anything is built from it. The full set is itself on any host. Otherwise, on a host that lists `ENGINE_MAWS_TOOLS_CAPABILITY`, the set; on one that does not, `new` (an intent's set) is the full set, and `kept` (a resume's record's, a fork's source record's, each `?? FULL`) is refused: "This session's tools need a newer MAWS on this machine."
- What is built from that one answer: `createForLaunch` and the spec (`toLaunchSpec`), each given the set only when it is not full (D3), the owner channel's decision (§F) and, through the spec, the launch line. The automatic retry reuses the spec. `specForHost` no longer needs to take anything off; it asserts a spec with a set is going to a host that lists the capability.
- `bootstrapSpec`: none. It serves no turn.
- `toSessionRecordPatch` does not carry the set; nothing updates it after `createForLaunch`, with one exception: at a `/clear` (`bindRow`, `src/services/index/sessions.ts`) the record made for the old transcript takes the row's `maws_tools`, so the old conversation resumes and forks under the set it was held under.
- The channel's fold: `question.requested` adds one `question` entry per question (its text, its options' labels as choices), `question.answered` one `answered` entry per answer, keyed by the request and the question as the ask's are by the askId and the question's id.

### §F · The supplement (`src/shared/owner/contract.ts`, `src/services/owner/launch.ts`; X18)

    SUPPLEMENT_4.text = `${SUPPLEMENT_HEADER(4)}\n\nThis session runs in MAWS. ${ASK_ENGINE}`
    ASK_ENGINE = 'Ask the human with the native AskUserQuestion; it waits for their answer. Neither `mcp__sminos__AskUserQuestion` nor `mcp__doperpowers__AskUserQuestion` is available here.'
    AppendedText = 'supplement' | 'supplement-engine'

`ownerChannelLaunch` reads `spec.mawsTools?.question`, which is the set the attempt serves: for `engine` the desired state appends `supplement-engine` and records `supplement:4`; otherwise supplement 3, as today. `ASK_HERE` is not edited: it names `blocking: false` and `blocking: true` outright, so it reads true with the argument required (A11).

### §G · The machine's default (`src/shared/settings/`, `src/services/settings/machine.ts`, `src/shared/ipc/schema/machine-settings.ts`, `src/main/client/machine-settings-mirror.ts`)

    SETTINGS_FILES.sessionDefaults = 'machine-session-defaults.json'
    MachineSessionDefaultsSchema = z.looseObject({ version: z.literal(1), mawsTools: MawsToolSetSchema.optional() })
    resolveMawsTools(file: MachineSessionDefaults | null): MawsToolSet        // the file's, else the full set
    MachineSettingsService: mawsTools(): MawsToolSet; setMawsTools(set: MawsToolSet): Promise<MawsToolSet>
    'machineSettings.get'.output / '.set'.input / '.set'.output / 'machineSettings.changed': mawsTools: MawsToolSetSchema.optional()
    sessionSettingsOf(machine, route?, mawsTools?): C10Settings

Every piece has M9's route as its template, file for file: the rules (`machineRouteRules`), the store opened beside the machine file under the same writer and the same refusal, the key on each answer and change, `set`'s own key, the mirror's "an answer without the key means the daemon predates it". The differences: the file is loose, the write touches no legacy field, and a set equal to the full set is still written (the file then says the person chose it).

### §H · The window (`src/renderer/src/`)

    settings-tab/maws-tools-default.ts: readMawsTools(client, machine), useMachineMawsTools(machine): MawsToolSet | null | undefined, chooseMawsTools(set)
    settings-tab/MawsToolsSettings.tsx: rows 'sessions.tools' and 'sessions.question', after the launch profile's two
    composer/setup-intent.ts (the composer's own view of an intent): SetupIntent gains `kind: 'create' | 'fork'` and `mawsTools?: MawsToolSet`; SetupIntentPatch gains `mawsTools`
    composer/frame/bindings.ts: FrameBindings.tools: ChipBinding<MawsToolSet> | null; intentBindings(hook, state, defaults, tools: { honoured: boolean; elsewhere: boolean })
    composer/plus-menu/PlusMenu.tsx: props gain `tools?: ChipBinding<MawsToolSet> | null`
    tools/session-info/model.ts: two rows in engineSection

`FrameBindings.tools` is set by `intentBindings` alone, when all three hold: the intent's kind is `create`; the intent's machine's spine honours the choice (`useMachineMawsTools(machineOf(appSessionId))` is a set; the component reads it and passes `honoured`); and the chat will not start elsewhere (`spawnTargetOf(appSessionId, projectKey)` is null; passed as `elsewhere`). Its value is `intent.mawsTools ?? FULL`, its `set` goes `through` `hook.patch({ mawsTools })`, and it shares the frame's one disabled reason. Otherwise it is null and the submenu is not drawn: a fork, a started or ended session, an older spine, a chat that will start on another machine. Choosing another machine after making a choice keeps the intent's set for when the person comes back, and sends none.

Session info draws its two rows only for a session MAWS is running (an engine status is held), from `record.mawsTools ?? FULL`. A session MAWS never launched has no `maws` tools, and the pane does not guess for one that is not running.

**The text, under the word cut's rules** (`docs/doperpowers/specs/2026-11-16-word-cut-design.md`, "What the cut builds": few words; a fact is a note in its row, shown on pointing and at once on keyboard focus, and the row's accessible description at all times; never a system `title`). All of it in `copy.ts` files.

| where | at rest | note (on pointing or focus) |
|---|---|---|
| "+" › **Tools** › checkbox items | Artifacts · Documents · Dashboards · Auxiliary | "Create, read and publish artifacts" · "Edit documents and dashboard blocks. Answer comments on any artifact." · "Bind a dashboard's data" · "Open panes for you" |
| the same, Documents and Dashboards while Artifacts is off | greyed (`RefusedMenuItem`) | "Needs Artifacts" |
| "+" › Tools › **Question** (a label, then a radio group) | Default · MAWS | "Claude Code's own question" · "MAWS's question" |
| Settings › Sessions › **MAWS tools** | four switches, each beside its word | row: "What a new session starts with. A session keeps its own." Each word carries its fact as above (`TipWord`). |
| Settings › Sessions › **Question tool** | a `Segment`: Default · MAWS | "Default is Claude Code's own and waits for your answer. With MAWS's the session can go on working while you answer. A session keeps its own." |
| Session info › Engine | "MAWS tools" · the groups that are on, or "None" | |
| | "Question tool" · "Default" or "MAWS" | |

Components: `DropdownMenu.Sub`, `DropdownMenu.CheckboxItem` with the `data-menu-check` indicator (as `panel/PanelHeader.tsx`), `DropdownMenu.RadioGroup` and `RadioItem`, `RefusedMenuItem`, `useRowNote` and `RowNote` for an item's note; `Setting`, `Switch`, `Segment` and `TipWord` from `settings-tab/parts.tsx`; rows declared in `settings-tab/rows.ts`. A checkbox item's select keeps the menu open. Tokens only; no new colour, size or component.

## The settings migration

There is none to run, and that is the design (D3, D4).

- `settings.json` (version 21) and `machine-settings.json` (version 1) keep their schemas and versions. `migrateClientSettings`, `migrateMachineSettings` and the unified chain in `src/shared/settings/defaults.ts` are not touched.
- The default lives in `machine-session-defaults.json`. Absent, unreadable or of a version this build does not know, it resolves to the full set, in memory, with nothing written; an unreadable or unknown file also refuses its own writes, as `machine-route.json` does. `migrateMachineSessionDefaults(input)` validates version 1 and keeps unknown keys.
- The index gains the nullable column `maws_tools` through `ADDED_COLUMNS` (`src/services/index/migrations.ts`), with no `user_version` change, so an older build still opens the file.
- A session started before this plan has no stored set: it resumes and forks at the full set. What changes for it is ticket 420's: the list's `_meta` (an ask it never loaded arrives whole; the edit tools it already holds stay whole, P4) and the required `blocking`. If it loaded the ask before, it still reads the old description (P4), omits the argument, and is told to pass it.

## Known limits

1. **A downgrade in the middle of a launch.** A host older than this plan that adopts a launch this build made reads no set from the spawn row and answers every tool of the server. The engine still calls only what it was listed, so the set holds in effect. An ask with `blocking: false` or `true` means the same to it; nothing else differs.
2. **A refused ask can leave a question in the project channel.** The channel's fold adds a question when an ask opens, and an ask refused by the host opens before it is refused. For the refusal this plan adds, a call without `blocking`, the fix wave narrowed it (Decision Log 10): when the fold has seen the call's `tool.use` without `blocking`, it holds the ask's questions until its fate and records none when its result is the refusal. It still records at once, as before the fix, when the fold cannot match the opening to its preceding `tool.use` (a stream it reads from after the call, such as a reconnect's tail, or a note let go past the 256 it keeps of such calls) and when more than 256 such asks wait for their fate (the oldest is recorded). An ask that states `blocking` and is refused after it opened (today, for quoting a grant) leaves its question with no answer, as before this plan.
3. **A streamed call of a tool the model was never offered** is refused by the engine; the provisional preview no longer draws it (§D).
4. **A call held at a handover.** A host that adopts a session re-raises every ask still outstanding as one an earlier host admitted (`SessionMaws.reraiseAsk`), and the outstanding set also holds a fresh call the successor journaled while it was catching up. Such a call without `blocking` waits for its answer instead of being refused. It takes a handover in the middle of a call and an omitted argument, and what follows is what every ask did before this plan, but for the project channel, which records its question once it is answered or cancelled (limit 2's hold) (found by M2's review; not fixed; a tracker row).
5. **A `/clear` before the old transcript has a summary.** `bindRow` copies `maws_tools` onto the record it makes for the old transcript; when that transcript has no summary yet it makes none, and the record discovery files later has no set, so that conversation resumes at the full set. A launched session is normally summarised before a `/clear`; closing it would need the set kept against the old engine session id at the rebind, until discovery files the transcript (found while building M3; not fixed; a tracker row).
6. **A downgrade of the spine widens a session's tools.** An older spine opening this index ignores `maws_tools`, so a session started with a partial set resumes or forks there with the full set. A downgrade is the owner's rollback and rare, and it widens the tools rather than losing work; a fence an older spine would observe is a schema change UC-14 forbids (the branch's high review; a tracker row).
7. **A host replaced between the capability read and the launch.** `servedSet` and `specForHost` read the host's `engine.mawsTools` before the spec is sent; an older host swapped in after that read serves the full set while the record says the partial one. It takes a host swap inside one launch's setup (the branch's high review; a tracker row).
8. **The composer's Tools submenu follows one read of the spine.** `useMachineMawsTools` reads a machine's answer once per composer mount: a read that failed hides the submenu until the composer remounts, and an older spine swapped in under a mounted composer leaves it shown, where a choice is then refused by that spine's strict intent patch. Rare (the branch's high review; a tracker row).

## What ticket 600 changes

As built by ticket 600's child C5, M3 (`docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md`, §R; the charter's Decision Log, 2026-11-28). Nothing stored changes, and no value of `question` is added: `engine` is the one fact a sheet launch is told by (F1). On an engine host that lists `engine.questionSheet`, a launch whose set's question tool is `engine` and whose spec names the sminos home (`SMINOS_HOME` in the settings' env, which the spec builders write for that tool alone, the same at a prestart and at its Send) carries `MAWS_QUESTION_SHEET=2:<the session id buildLaunch resolved>`, under which a sminos that knows form 2 takes the session's sheet; one that does not, or none, leaves the built-in, as before. A resume of a session whose record holds a sheet is served `question: 'engine'` for that launch whatever its stored tool (`sheetOverride`, `src/services/sessions/served-set.ts`); D1's stored `maws` is not rewritten. Supplement 5 (`TO_HUMAN_SUPPLEMENT_SHEET`, `src/shared/owner/contract.ts`) replaces 4 on such a host and names sminos's tool where it is listed and the built-in where it is not; supplement 4 and `ASK_ENGINE` stay for a host without the capability. The two notes that said "Claude Code's own" now read "The question sheet, or Claude Code's own" (the Tools submenu) and "Default is the question sheet where sminos is installed: the session goes on working while you answer. Without it, Claude Code's own, which waits. A session keeps its own." (Settings › Sessions). A2's last sentence, "a Default question that does not wait is ticket 600's", is answered by it; the factory default of `question` is unchanged, as the owner left it.

## What the flip changes

**Held, not in force** (the owner, 2026-12-23: "Don't do it yet. Don't swap the default question tool yet."; the charter's Decision Log). `servedSet` serves the stored set as D1 and D6 say, and D11's question choice and §G's Settings row stand. What follows is what the flip does once the owner asks for it.

As built by the question sheet's child C7, phase 2 (`docs/doperpowers/specs/2026-11-23-question-sheet-design.md`, C7 and §9; the charter's Decision Log, 2026-12-04; C7's ledger, `docs/doperpowers/ledgers/2026-12-04-question-sheet-c7.md`). No launch the spine builds is served `ask`: `servedSet` (`src/services/sessions/served-set.ts`) serves a set whose question tool is `maws` with `engine`, on a host that lists `engine.mawsTools`, for a new session, a fork, a side thread and a resume alike, a resume of a session served `ask` before the flip included (the owner's ruling of 2026-12-04). The value `maws` stays valid wherever it is stored and reads as Default; nothing is migrated, and a new session's record holds the set its launch served. On a host without the capability D8 holds as written, its check made before the rewrite. The engine host is unchanged (absent is the full set), so a launch that started with `ask` keeps it until it ends, an adopted one included. D1 no longer holds for the question tool: a resumed session that was served `ask` runs without it. Its prompt recorded under 3 renders anew under 5 (D12), and on engine 2.1.337, whose recorded prompt holds the tools first offered, that takes `ask` out of the request; where the prompt is reused (the to-human lane off, or an engine without `--system-prompt-snapshot`) `ask` stays offered and failing, P2's residue (`spikes/protocol-probe/findings-qsheet-c7.txt`, "Phase 2, the flip"; a tracker row). D11's question choice and §G's Settings row are gone; Session info's line stays, read from the launch's status where the host reports the set it serves. An e2e run alone (`MAWS_E2E=1` with `MAWS_E2E_SERVE_ASK=1`) serves a stored `maws` as before, so what serves `ask` to old launches stays tested.

## Shared with ticket 848

Both branches edit: `src/shared/maws/tools.ts` and `tools.test.ts`; `src/shared/maws/instructions.ts` and `instructions.test.ts`; `src/shared/maws/search-tools.test.ts`; `src/engine-host/tool-server/tools.ts`; `src/engine-host/tool-server/server.ts` and `server.test.ts` (848 answers a call of `send_file` in the unknown-tool branch this plan re-words); `src/engine-host/session-maws.test.ts`; `src/engine-host/normalizer-controls.ts`; `e2e/maws-tools.spec.ts` and `e2e/maws-tools-live.spec.ts`; `test/live/maws-tools.live.test.ts`; and the dated X9 lines in `docs/charter.md` and `docs/doperpowers/plans/2026-10-05-p1-extension.md`. 848 alone edits `classify.ts`, `derive.ts`, `Delivery.tsx`, `src/shared/graph/events.ts`, the File kind's guides, `artifact-publish.ts`, `e2e/deliverables.spec.ts`, `e2e/library-live.spec.ts` and `docs/tech-debt-tracker.md`. This branch is rebased on the master that holds 848 before M1 starts; nothing here is built on a tree that still lists `send_file`. At the rebase, the split of the paragraph (§B) is checked against 848's text as it landed.

## Constraints that bind every milestone

- D-1. Nothing is asked of the engine but its launch line, its control protocol and what `tools/list` answers.
- X9's texts are exact. Every changed description, paragraph and refusal is pinned by a test that holds it word for word, and gets its dated line in M6.
- A full-set session's launch line, list and paragraph are the parent pin's (A3). Each milestone keeps the tests that say so: the line in `src/engine-host/launch.test.ts`, the list in `src/shared/maws/tools.test.ts`, the paragraph in `search-tools.test.ts`.
- No test is deleted to pass. A test whose live ask call relied on the old default states `blocking: true`.
- Copy lives in `copy.ts`; tests find elements by role and accessible name.
- Gates: class 1a through `scripts/ci-gate.sh <worktree> --gates static,unit,probes`; each e2e group named below through `scripts/ci-gate.sh <worktree> --gates e2e:<group>`; the live runs on a Mac under the load rule (`docs/doperpowers/plans/2026-10-14-gate-offload.md` §3.5). This plan adds cases to existing specs and no spec file, so `default`'s pin does not move.
- The repository is public: no path under a home directory, no address and no machine fact in a fixture, a test or a document.

## Progress

A milestone is ticked once its review is clean.

- [x] M0 · The probes (before the build).
- [x] M1 · The wire's shapes, and the set at the host. (2026-11-23 04:10, reviewed; e2e with M2's request.)
  As built (`2ddcce6c4`): the host takes its set from `spec.mawsTools ?? FULL`; `LaunchPlan.mawsTools` is required; an adopter puts the spawn row's set on its spec only when it is not full, and `spawnRowOf` safe-parses the row's set (absent or invalid: the full set). The provisional emitter takes an optional `lists` predicate (absent: every tool). `WIRE_MINOR` is 61. `src/engine-host/detached.test.ts` pins the engine host's welcome capabilities word for word, so a capability added there moves it too. The node project's typecheck needs `NODE_OPTIONS=--max-old-space-size=8192` on a laptop with the default heap.
  Left to M3 (from M1's review): `SetupIntentPatchSchema` already admits `mawsTools`, and the generic patch merge stores it as sent; M3's `patch` rules (refused on a fork, the full set removes the key) are what close that.
- [x] M2 · Ticket 420: the ask up front, `blocking` required, the edit tools deferred. (2026-11-23 05:20, reviewed; e2e queued at `3ad2a2290`.)
  As built (`6d68626fc`..`b8f08ed41`): the handover's re-raise goes through `SessionMaws.reraiseAsk` and `server.accept(req, { admitted })` (`session.ts`, from `EngineSession.dispose`), so an ask an older host admitted with no `blocking` keeps waiting. `derive.ts` reads an ask's input with `AskRecordedInputSchema`, so recorded asks draw as before (snapshots byte for byte). P1 re-recorded on 2.1.330 with MAWS's own list, dumped to `spikes/protocol-probe/fixtures/uxwave/uxwave-421-maws-tools.json` and pinned in `tools.test.ts` (`MAWS_WRITE_421_TOOLS=1` regenerates it); `p4-maws-tools.json` stays as recorded, and `search-tools.test.ts` names the ask and the four edit tools as where it is older than the source. A new recording, `uxwave-421-ask-refused` (an ask without `blocking` refused, then asked with `false`), backs the new `e2e:tools` case. The `e2e:supervisor-daemon` handover case holds an ask with `blocking: true`; the re-raise without `blocking` is proved at unit level.
- [x] M3 · The set kept with the session. (2026-11-23 06:30, reviewed after one fix.)
  As built (`ed0a0c4c4`..`8253fc530`): `servedSet` lives in `src/services/sessions/served-set.ts` and is asked right after the launch gate, so a refused resume or fork leaves nothing to roll back; `specForHost` refuses with the same sentence rather than throwing. The two spec builders take an optional `ctx.mawsTools` (absent: full), and `toLaunchSpec` drops the key at the full set. `decideFlags` takes the question tool as a fourth parameter (default `'maws'`). `sessionSettingsOf(machine, route?, mawsTools = FULL)` already has §G's third parameter, and `C10Settings.mawsTools` is required, `C10_SETTING_DEFAULTS` holding the full set; M4 supplies the machine's value. A `mawsTools` patch on a fork is refused with `field: 'mawsTools'`, at the full set too. The channel keys the engine's questions by request id and question text. An unreadable `maws_tools` reads as the full set. The spawn test pins the full set only; M4 extends it with a machine default.
  From M3's review: the `e2e:cross-build` check of an older host (`(maws tools, older engine host)`, its own scene) reaches the fallback only against a peer from before `host.holder`; with the default peer it skips with that reason. Its proof is a cross-build run with `--peer 95050efd1`, as the machine-route check's. The channel keys the engine's questions by request and text, so two questions of the same text in one request make one entry (rare; left for the branch review).
- [x] M4 · The machine's default, and Settings › Sessions. (2026-11-23 07:40, reviewed after one fix.)
  As built (`b62aa2ad6`..`324150a50`): the file's schema sits beside `MachineRouteSchema`, its migrate and resolve in `defaults.ts`. The mirror reads a daemon without the key as predating the choice (the full set), refuses a write to it, and tells its listeners when only the set changed. `machineSettings.set` applies the patch, then the route, then the set; a set alone writes no patch. Settings draws neither row until the spine answers a set. The group words, their facts and "Needs Artifacts" are `MAWS_TOOLS` in `settings-tab/copy.ts`, for M5 to reuse. `useMachineMawsTools(machine, client?)`, as §H; Settings reads the spine's set itself and numbers each read, so a read older than the newest pending choice never replaces it (M4's review). The mirror counts a change of whether the daemon knows the key as a change. Documents and Dashboards greyed with native `disabled`, the word still focusable and its note "Needs Artifacts". `e2e:settings` checks the value after a relaunch (the file's pattern); `e2e/sessions.spec.ts` extends M3's case (the default set after the fork; a new chat from `pass2/auto-routed.jsonl` takes it; the resume keeps its own).
- [x] M5 · The composer's Tools submenu, and Session info. (2026-11-23 09:05, reviewed after one fix.)
  As built (`2399a4d22`..`b88996a70`): `useMachineMawsTools` takes `MachineRef | null` (null reads nothing, so only an unstarted `create` intent asks its spine). `intentBindings`' fourth parameter defaults to not honoured. While the frame is gated, the Tools row is a `RefusedMenuItem` with the frame's reason; `RefusedMenuItem` gains an optional `lead` so a refused row keeps the check's room. Choosing Default or MAWS keeps the menu open. The words and facts come from M4's `MAWS_TOOLS`; only "Tools", "Question" and the two question notes are new, in `composer/copy.ts`. Session info's two rows follow Binary in the Engine section, groups joined with ", ", "None" when all are off. The composer's `SetupIntent.kind` is required (the harness stub fills `create`); lane A's bindings give `tools: null`.
  From M5's review: the submenu edits over the newest choice still being written (`useToolEdits` in `PlusMenu`, M4's rule), so quick successive choices all stand. Left as is: a first Send made before the newest choice's write is answered can start with the set before it, since Send does not wait for an intent write in flight; every chip of the frame (model, mode, route) shares that path, so a fix belongs to all of them.
- [x] M6 · Records, and the real engine (live runs wait for the owner). (2026-11-23 11:10, reviewed after one fix; the live groups not run.)
  As built (`60d9c6977`..`58ff5d5de`): the charter's dated lines (X9 at the end of §13's paragraph, X6, X1, §19), the P1 spec's A-58, P4-A3's lever 1 marked reversed with the measured trade, and header lines in the twenty files whose described behaviour changed. Supplement 4 is recorded in X6's line, which holds the append rule (X18 names no supplement version). X9 and A-58 say the missing-`blocking` refusal is answered alone only when it is the call's only fault, and carry Known limit 4. The live cases: `e2e:tools-live` steps 5 (Question Default) and 6 (an ask that keeps working), launched through `session.launch` with the set on the spec so the group's cost cap holds, on Haiku in `auto`, each asserting the mode in effect; step 6 ties the answer to a reply after the answer's message and the work to a Bash result that ran. `e2e:document-live` and `e2e:presentations-live`'s publish case prove a first edit through tool search from the journal (a ToolSearch answer naming the tool before its first call, and the edit landing), read by `e2e/support/tool-search.ts` (unit-tested on recorded wire traffic).

**How checks run while building.** Dependencies are installed in the worktree, so typecheck and focused vitest runs go there first. The wave's build VM, reached through the coordinator's helper outside the repository (one call at a time, each bounded), serves what only it or a newer Node shows. The whole unit suite runs once, at the end of M6. Electron e2e runs on the Mac under the load rule, through the coordinator's queue.

**Pre-flight (2026-11-23).** §B's split checked against 848's paragraph as it landed on `4598840e4`: six sentences, the first four through "… call mcp__maws__artifact_search." are the artifact sentences, the last two (the path link, and where to write a file meant for the user) are the file sentences. The split holds as written.

## Plan of Work

### M0 · The probes (done, on this branch)

The scenario, nine fixtures, the findings and five tests. **Proves:** P1 to P4. `pnpm test:probes`.

### M1 · The wire's shapes, and the set at the host

**At its end.** Every shape this plan adds to the wire is declared, with the one `WIRE_MINOR` bump (the manifest's gate wants the shape and the increment together, capabilities included: `src/shared/ipc/wire.test.ts`). A launch spec may carry a set, and the host serves exactly it: the list, the instructions, the launch line, the spawn row's `mawsTools`. Nothing sends one yet.

**Touches.** New `src/shared/maws/tool-set.ts`. `src/shared/maws/instructions.ts`, `tools.ts` (`unknownTool`). `src/shared/engine/launch-spec.ts`, `src/shared/sessions/intent.ts`, `src/shared/graph/session.ts`, `src/shared/ipc/schema/machine-settings.ts` (the optional keys alone), `src/shared/host/socket-protocol.ts`, `src/shared/ipc/wire.ts`, `wire-manifest.json` and the fingerprint (`pnpm wire:manifest`), `src/shared/machine/address-paths.json`. `src/engine-host/launch.ts`, `launcher.ts` (the adopter), `holder/restore.ts` (`SpawnRow`), `session.ts` (the host's options), `session-maws.ts`, `tool-server/server.ts`, `tool-server/provisional.ts`, `store/file-session-state-store.ts`.

**Proves, unit first.** `tool-set.test.ts`: each group's names; every tool has a group; the refusal of documents without artifacts; `listedTools` for the full set equals `MAWS_TOOL_NAMES`. `instructions.test.ts`: the join equals the parent pin's paragraph; Artifacts off is the file sentences alone, with and without the browser paragraph. `launch.test.ts`: the full set's line unchanged; `engine` has neither flag; the spawn row's set. `session-maws.test.ts`: `tools/list` for each switch off alone, for Dashboards on with Documents off, and for all off; a call of a tool that is off answers `unknownTool` naming what the session has; a linked read attaches with Artifacts off (D10); no provisional preview for a tool that is off. `file-session-state-store.test.ts`: the stored spec has no `mawsTools`. `holder/adopter.test.ts`: an adoption from a row with the set, and from one without. `graph.test.ts`, `intents.test.ts`: a record and an intent without the key parse. `wire.test.ts`. A1 and A2's launch half, at the host.

**Gate.** Class 1a; `e2e:tools` and `e2e:supervisor-daemon` (the adoption path), unchanged and green.

### M2 · Ticket 420: the ask up front with `blocking` required, the edit tools deferred

**At its end.** A6, A7, A8, A10.

**Touches.** `src/shared/maws/tools.ts` (the `_meta`, the description, the two ask schemas, `askBlockingRequired`, `parseToolArguments` and `parseRecordedToolArguments`), `document-tools.ts`. `src/engine-host/tool-server/ask.ts`, `session-maws.ts` (an ask an earlier host admitted is read as recorded), `normalizer-controls.ts` (an error answer closes an open ask). `spikes/protocol-probe/`: P1 re-recorded with MAWS's own list (`mawsToolList()` dumped beside the scenario and pinned to `tools.ts` by a unit test, as `p4-maws-tools.json` is by `search-tools.test.ts`), by `node run-pass3.mjs uxwave-421-tool-choice` in `spikes/protocol-probe/` (through `vm-run.sh` on a probe VM, or on a Mac), the fixture naming the engine it ran on; the gate's probe job only runs the tests over the fixtures checked in.

**Proves, unit first.** `tools.test.ts`: `_meta` on `ask` alone; the description's new sentences, word for word; `blocking` among the listed schema's `required`; a call without it answers `askBlockingRequired` and nothing else; a recorded call without it parses. `ask.test.ts`: `false` returns `asked`, `true` waits, a subagent's waits either way, none is refused; an ask already admitted, with no `blocking`, re-raised at a handover keeps waiting. The normaliser's tests: a refused ask is out of the open set; the recorded journals keep their snapshots under `test/snapshots/transcript/` byte for byte. Probes: A7 from the re-recorded fixture.

**E2E.** `e2e:tools` (`e2e/maws-tools.spec.ts`): one new case, "an ask without blocking is refused with the sentence, and asked again with `blocking: false` it leaves the turn running and reads as waiting"; the cases that replay `pass3/p1-maws-ask-blocking` through the real host give its calls `blocking: true` (through `askFixture`, as the async cases already rewrite arguments), since that recording's calls carry none. `e2e:design-systems` (`e2e/design-systems.spec.ts`): the ask it builds for the design-system question states `blocking: true`, which it asserts. `e2e:supervisor-daemon`: a blocking ask waiting across a handover is still answered. `e2e:requests` and `e2e:transcript` run unchanged.

**Gate.** Class 1a; `e2e:tools`, `e2e:design-systems`, `e2e:supervisor-daemon`, `e2e:requests`, `e2e:transcript`.

### M3 · The set kept with the session

**At its end.** A set travels from an intent to its record and launch, a resume and a fork keep it, `session.spawn` takes the machine's default (still the full set until M4), the supplement follows the question tool, and the engine's question reaches the channel. A2 whole, A3's last clause, A4's keeping, A5's path, A11.

**Touches.** `src/services/sessions/service.ts`, `record-actions.ts`, `setup.ts`, `resume.ts`, `launch-mapping.ts` (`C10_SETTING_DEFAULTS` gains the full set here), `machine-route.ts`. `src/services/index/sessions.ts`, `migrations.ts`. `src/shared/owner/contract.ts`, `src/services/owner/launch.ts`. `src/services/channel/lane-b.ts`.

**Proves, unit first.** `launch-mapping.test.ts`: a new session's spec carries its set, and none at the full set; a resume's carries its record's; the bootstrap none. `service.test.ts`: `create` seeds from the settings; a patch to the full set removes the key; a patch on a fork is refused. `setup` and `resume` tests for `servedSet`: a new session whose intent is not the full set, on a host without the capability, gets the full set: no set on its spec or record, and supplement 3, not 4, with the owner's style on; a resume and a fork of a session whose set is not full are refused on such a host with the sentence; at the full set both go through; the retry sends the same spec. `side-thread.test.ts` and the fork cases: the source record's set, and the full set for a source with none. `spawn.test.ts`: the machine's default. `sessions.test.ts`: the column written once; the `/clear` case extended, the old transcript's record carries the set and resumes under it. `migrations.test.ts`. `owner/launch.test.ts` and the contract's tests: supplement 4 word for word; `engine` appends it and records `supplement:4`; `maws` is unchanged. The channel's tests: a request of two questions adds two entries, their answers two more, and a replay adds none twice.

**E2E.** `e2e/sessions.spec.ts` (group `default`, replay; beside "unstarted first send" and "fork in place"): a new chat whose intent was patched to Artifacts off and Question Default writes a spawn row whose `args` hold no `--disallowedTools` and whose `mawsTools` is that set; resumed, and forked, each later launch's own spawn row (told apart by its launch id, not the first row found) says the same. The list itself is M1's unit proof: these recordings hold no `tools/list` request. `e2e:available` (`e2e/sessions-available.spec.ts`): a discovered session, which has no stored set, resumes with the full set's line, unchanged. `e2e:to-human` (`e2e/to-human.spec.ts`): beside the case that asserts the two ask flags, one for `engine`: neither flag, and supplement 4 appended. `e2e:requests` runs unchanged: its `c7-question` cases are the card half of A2, P3's fixture test is the wire half, and the two meet on a real engine in M6. `e2e:cross-build`: a host of the older build is sent no set, and the session it starts has none on its record.

**Gate.** Class 1a; `e2e:default`, `e2e:available`, `e2e:to-human`, `e2e:requests`, `e2e:side`, `e2e:cross-build`.

### M4 · The machine's default, and Settings › Sessions

**At its end.** A person sets the default once; a new intent starts from it. A4's "starting from", A5.

**Touches.** §G's files (the wire keys are M1's); `src/services/settings/session-settings.ts`, `src/services/spine-root.ts`; `src/renderer/src/settings-tab/` (`maws-tools-default.ts`, `MawsToolsSettings.tsx`, `SessionsSection.tsx`, `rows.ts`, `copy.ts`).

**Proves, unit first.** `defaults.test.ts`: `resolveMawsTools`; the two settings files' schemas and versions unchanged (the partition test holds). `machine.test.ts`: the file absent, present, unreadable, of an unknown version, with an unknown key kept across a write; a refused run writes nothing. The mirror's tests: an answer without the key reads as "predates". `session-settings.test.ts`. `reveals.test.tsx`: each new row's note is out of the resting text, open on focus and in the description; each switch's word carries its fact. A DOM test of `MawsToolsSettings`: Artifacts off turns the two off and greys them with "Needs Artifacts"; on turns them on.

**E2E.** `e2e:settings` (`e2e/settings.spec.ts`): the two rows are drawn and found by search ("tools", "question"); a switch and the segment write, and the value stands after a reload. `e2e/sessions.spec.ts`: with the default set to Artifacts off, a new chat's first launch writes that set in its spawn row, and the session M3's case started keeps its own.

**Gate.** Class 1a; `e2e:settings`, `e2e:default`.

### M5 · The composer's Tools submenu, and Session info

**At its end.** A4 whole.

**Touches.** `src/renderer/src/composer/setup-intent.ts`, `src/renderer/src/sessions/useSetupIntent.ts`, `composer/frame/bindings.ts`, `Composer.tsx`, `frame/Toolbar.tsx`, `plus-menu/PlusMenu.tsx`, `composer/copy.ts`; `src/renderer/src/tools/session-info/model.ts`, `copy.ts`; `src/renderer/src/harness/composer/intent-stub.ts`.

**Proves, unit first.** `bindings.test.ts`: the binding for a `create` intent; null for a fork, a started and an ended session, an older spine, and a chat that will start on another machine, including when the machine is chosen after a set was; a set goes through the patch. `PlusMenu.test.tsx`: the submenu by role and name; a checkbox item toggles and the menu stays open; Documents and Dashboards refused with their reason while Artifacts is off; the radio group; every note reached by keyboard focus and present as the item's description; no submenu when the binding is null. The session-info model's test: the two rows for a running session at the full set, at a partial one and at none; no rows for a session with no engine status.

**E2E.** `e2e:composer` (`e2e/composer.spec.ts`, beside "an unstarted session binds the frame to the intent"): the submenu patches the intent, by keyboard alone, and is absent on a started tab. `e2e/sessions.spec.ts`: Session info reads the set of the session M3's case started.

**Gate.** Class 1a; `e2e:composer`, `e2e:default`.

### M6 · Records, and the real engine

**At its end.** A12; the contracts say what the code does.

**Touches.** `docs/charter.md`: a dated line in §19 and at the end of §13's X9 paragraph (the set; the ask's `_meta`, its description and the required `blocking` with its refusal; the instructions by set), X6 (`mawsTools`, the capability, the spawn row's key) and X1 (`mawsTools`). The P1 spec's Decision Log (A-1). `docs/doperpowers/plans/2026-10-21-p4-a3-edit-protocol.md`: a dated line where lever 1 stands, saying the owner reversed it and why. The headers of the files M1 to M5 changed.

**Live, on a Mac under the load rule.** `e2e:tools-live` (`e2e/maws-tools-live.spec.ts`), two cases added, each in the permission mode a new intent has (`auto`; P3 ran in `default`): a session with Question Default asks through the built-in and takes the answer given in MAWS; a session with MAWS's ask, told only to ask a question it can keep working past, passes `blocking: false`, goes on working, and takes the answer as a message. `e2e:document-live`: a first edit of a document succeeds with `artifact_edit` deferred. `e2e:presentations-live`, its publish case: a first edit of a file kind succeeds with `artifact_read` and `artifact_publish` deferred. Spend is bounded by each group's own cap.

**Gate.** Class 1a on the head's tree, and the whole class-1b set, as a landing needs.

## Rulings on what was open

The five items revision 2 left open were ruled on 2026-11-23 (Decision Log 7), and the owner settled the last one the same day (Decision Log 8): the composer's control is the Tools submenu of "+" (D11).

## Decision Log

1. **2026-11-23 · Verification.** This plan gets one independent adversarial review before it is built (`doperpowers:adversarial-reviewer`; focus: the stored and sent shapes against older builds, the ask's default against old journals and adopted sessions, and whether D1 follows from P2). Findings are checked in the cited code, and those accepted are fixed here in one revision; there is no second round unless the first overturns a design call. The branch gets `doperpowers:review-code` at the **high** rung at its end: it changes the launch line, three binding contracts and what is stored about every session, across the host, the spine and the window, which is more than the default rung is for and less than a panel's. The live runs of M6 are the acceptance no review replaces.
2. **2026-11-23 · The probes ran on 2.1.330, not on the tested 2.1.312.** No 2.1.312 binary is installed where they ran; the engine's code for both answers that matter (the `mcp_message` hand-off, the tool-search default) was read at 2.1.312 and 2.1.325. M2 re-records P1 with MAWS's own list, and the fixture names its engine.
3. **2026-11-23 · Settings › Sessions, not Engine.** The ticket places the default "in Settings › Engine, beside the launch profile". The launch profile moved to Sessions in U11a; the default goes where the profile is.
4. **2026-11-23 · Two launches the ticket lists do not exist as MAWS launches.** An agent's `sminos.spawn` is handed to sminos over lane A and never reaches MAWS's session service, launch spec or host; MAWS starts no session on a schedule (a cron fires inside a running engine). `session.spawn` is the one launch without a composer (A5).
5. **2026-11-23 · No environment override.** The ticket calls it optional. A scripted launch that needs a set sets the machine's default or patches its intent.
6. **2026-11-23 · The review, and what became of each finding.** Thirteen findings on `a84fa859b`; each checked in the code it cited. The review overturned one design call (the ask's default per launch), and the probe it asked for confirmed it (P4), so D3, D7 and D8 were rewritten. Decision 1 allows a second round for that; none is run, because what moved now stands on a fixture and a test, and what is left is found while building.
   - *Accepted and fixed here:* (2) a `/clear` lost the old transcript's set (§E, M3); (3) a chat sent to another machine offered a choice it could not send (D11, §H, M5); (4) the supplement was chosen from a set later taken off the spec, and the capability was read twice (D8, §E `servedSet`, M3); (5) the normaliser's default has to live in its checkpointed state, and the provisional preview drew a call of a tool that is off (§D); (6) the milestones could not pass the wire's gate in order, and M1 wrote a marker for a behaviour M2 brings (M1, M2); (7) the engine's question never reached the project channel (D13, §E, M3); (8) the upgrade was unprobed (P4, run; D1's wording; M6's live cases in `auto`); (9) Session info guessed a set for sessions MAWS never launched, and the table mis-stated what an older window does with an unknown key (§H, the table); (10) Documents governs a dashboard's blocks, and 848's paragraph had gained a sentence (The groups, §B); (11) a patch back to the full set made a draft unreadable to an older build for nothing (§E); (12) four proofs named the wrong path (M2's `e2e:design-systems`, M3's spawn rows by launch id, M6's `e2e:presentations-live`, M2's recording command); (13) the composer's own intent type lacked the fields (§H, M5).
   - *Accepted as a limit:* (1) a downgrade in the middle of a launch ("Known limits", 1 and 2). The part of it that bit every session, an ask's default changing under a model that still reads the old description, is what revision 2's D7 prevented; Decision Log 7 then removed the default itself, and with it this limit's ask half.
   - *Not taken:* (5)'s filter on the normaliser's admission of a call, because the engine never sends the host a call of a tool the launch did not list (P2's ad hoc run: the server saw none); (2)'s change to which record yields at a rebinding (`bare`), because the record that takes an engine id carries the set its own launch was served.
7. **2026-11-23 · The coordinator's rulings on the five open items.** (1) `blocking` is required, its description steering the agent to `false` unless it needs the answer before its next step; a call that omits it gets a short refusal naming the argument. This supersedes revision 2's D7 and the U1d sentence "a question put with no `blocking` argument leaves the turn running": the owner's intent, an agent that keeps working by default, is met by the steer. Dropped with it: the ask's second description, the default carried per session, the spawn row's marker, the normaliser's flag and the downgrade limit; and D3 returns to "absent means the full set", since nothing now needs a new full-set session told from an old one. (2) The set is fixed at start; a resume keeps it and a fork takes its source's (D1). (3) Documents keeps the ticket's cut, and its note says it also covers dashboard block edits and comments on every kind. (4) The owner is deciding between the "+" submenu and a chip; the submenu stays in the plan, and the chip would change M5 alone. (5) The default is per machine until `session.spawn` carries a set. The build waits for ticket 848 to land.
8. **2026-11-23 · The owner's last answer, and 848 landed.** The composer's control is the Tools submenu of "+" (D11); the chip is dropped. The global default lives in Settings › Sessions, per machine (M4). Ticket 848 landed as `4598840e4`, and this branch is rebased on it; before M1, check §B's split of the instructions paragraph against 848's text as it landed ("Shared with ticket 848").
9. **2026-11-23 · The build.** Each milestone was built by one executor and reviewed at its frontier; the interfaces as built are under Progress. What the reviews moved: a stale read in Settings and a quick second choice in the composer each could undo a newer choice (both fixed, M4 and M5); the cross-build check of an older host could pass without running (its own scene, M3); the live keep-working case could pass on a guessed answer (M6). What they left, each with its reason in Known limits or under M5's note: a call held at a handover waits (4), a `/clear` before a summary loses the set (5), and a Send made before a pending Tools write is answered (shared by every frame chip). The plan's text was otherwise right about the code; one statement was added where it was silent (the empty form of `unknownTool`, §B).
10. **2026-11-23 · The fix wave after the branch's high review.** Of the review's nine findings, three were fixed, each test first, and six logged in `docs/tech-debt-tracker.md` (Known limits 4 to 8 say the five that are the design's). (1) A pick made just before the first Send could lose to the start, which the spine marks at once and which refuses a write still queued: the window's start now waits for every intent write it made before the press, answered or refused, with the frame greyed meanwhile (`src/renderer/src/sessions/setup-actions.ts`, the writes held in `intent-writes.ts`), and a chat sent to another machine waits for the same writes and reads the intent they left before its `session.spawn` (`remote-spawn.ts`). Every chip, the draft and the project row write through that one path, so it closes board ticket 854 for every chip, on this machine and another, without a new wire shape; proved in `src/renderer/src/sessions/send-after-pick.test.ts` (a stand-in spine that refuses as the service does, and the spawn's model and mode) and by `e2e:default`'s case in `e2e/sessions.spec.ts`, where the spine holds a Tools choice's write across a real Send (`MAWS_E2E_INTENT_PATCH_HOLD`, `src/services/sessions/e2e-patch-hold.ts`) and the launch's own spawn row holds it. (2) A refused ask without `blocking` left its question in the project channel: lane B holds the questions of an ask it can match to a preceding `tool.use` that left `blocking` out until its fate, and records none for an error result; an opening it cannot match (a stream read from after the call, or a note let go past its bound) and the 256-ask overflow still record at once, as before (Known limit 2); proved in `src/services/channel/journal.test.ts`, on events and on the recorded pass-3 ask probe and ticket 421's refused-ask recording through the normaliser. (3) The engine's question was keyed in the channel by its whole text: question and answer are now keyed by the request id and the text's SHA-256, proved there by a question of 300 KB.

## Outcomes & Retrospective

**2026-11-23 · Built; the live runs wait for the owner.** M1 to M6 landed on `ux-wave/tool-choice` (`2ddcce6c4`..`58ff5d5de` and the plan's commits), each milestone reviewed clean at its frontier, four of them after one fix round. Ticket 421: a person picks, per new chat, which of MAWS's tool groups the session gets and which tool asks the questions, from a default set once per machine in Settings › Sessions; the host serves exactly that set, a resume and a fork keep it, and an older host is never handed a set it cannot serve. Ticket 420: the ask is the one `maws` tool loaded up front, with `blocking` required and steered to `false`, and every artifact and document tool is found through tool search (P1 re-recorded with MAWS's own list).

What is proved where: A1, A2's launch half, A3, A6, A8, A10 and A11 by unit tests and the probe fixtures; A2's card half, A4, A5 and A7 by unit tests and the replay e2e groups (M1 and M2's green on the Mac; M3 to M5's queued, cross-build's older-host scene only with `--peer 95050efd1`); A9 by P1. What waits: A12, the model's own `blocking: false`, and Question Default on a real engine in `auto` are the three live groups, written and not run because they spend the owner's money.

Retrospective. The plan held: no milestone found the code contradicting a statement it rested on, and the as-built notes are refinements. The recurring defect class was ordering in the window: two of the four fix rounds were the same race (an edit made over a value that a write in flight had not yet replaced), found once in Settings and again in the composer, and the third finding of that family (Send before the write lands) predates this plan. A later plan that adds a stay-open control over an intent should name that rule up front. The reviews' value concentrated where a test could pass without proving its claim (cross-build's skipped path, the live case's early reply); for the live groups, that was worth more than any review of production code, since their runs cost money.
