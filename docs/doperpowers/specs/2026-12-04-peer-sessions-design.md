# Peer sessions: a session's spawner and the sessions it spawned, beside its conversation (2026-12-04)

> **Status:** written for the owner's request of 2026-12-04. The rulings under "What the owner ruled" are the owner's: R1 to R4 came with the request, and R5 to R11 are the owner's answers to this document's forks. Three independent reviews have run, of eleven, twelve and nine findings; each is built into the design or, for four, bounded and recorded as a limit by the landing session (Decision Log 12 to 22, 26 to 37 and 38 to 46). There is no fourth spec review: what remains is checked by M0's spike, each milestone's review and the branch's review. No ticket is registered yet; the session that lands master registers it.
>
> **Root:** `docs/charter.md`. **Child:** none of C1 to C12; an owner's feature of its own, as the Task Board's and the question sheet's are. **Parent pin:** the charter's blob `bb80d05b532be16227920d9bcc4fdad3162c327a`, read at master `6b9e3b66a62975af3b1b118bb0f67b53db1410eb`. D-1 binds: the engine is driven, never patched. X2 gains one namespace, `peers.*`, additively; no other contract of X1 to X8 changes.
>
> **Written against:** MAWS `origin/master` at `6b9e3b66a`, and doperpowers at `2a55ec637` (sminos 1.78.0). Every statement below about what the code does was read there and names its file. Line numbers are those commits'.
>
> **Beside:** Fleet View (doperpowers `docs/doperpowers/specs/2026-11-28-fleet-view-design.md`, approved 2026-12-03; amended at `ef5516478` for what §11 here agrees) is the whole-window view of the fleet by channel. This is the per-session view by spawn edge.

## Purpose

Sessions the owner runs do not work alone. One session spawns others through sminos to carry parts of its work, on the same Mac or on a cloud machine, and they message each other while the owner looks at one of them. Today MAWS shows a session's subagents in the Agents tool, and shows nothing of the sessions it spawned: to see what a spawned session is doing, the owner finds it in the sidebar by its name, if it is listed there at all, or goes to a terminal.

After this work, a session's side panel has a **Peers** tool beside Agents. It lists the session that spawned this one and the sessions this one spawned, with each one's name, what it works on and whether it is working, waiting or stopped. A spawned session that spawned others of its own opens to show them, one level at a time. Choosing a row opens that session's conversation inside the panel, where the owner reads it as it streams and types to it; what they type arrives in that session as if typed into it, a command included. **Open in tab** makes it a full tab.

To see it working: in a session open in MAWS, ask it to run `sminos spawn helper - <<< "say hello and wait"`. Shortly after, the Peers tool lists `helper` under Started. Choose it: its conversation opens in the panel. Type "what are you doing?" and watch it answer there.

## Progress

- [x] (2026-12-04) The owner asked for the feature and chose who is listed, where, how a peer opens and how input reaches it (R1 to R4).
- [x] (2026-12-04) The code of both repositories read for the questions the design had to answer ("What exists"), with one listing of the owner's fleet read for counts.
- [x] (2026-12-04) The first writing, reread by its writer (`e6221c208`).
- [x] (2026-12-04) The owner's answers to the first seven forks (R5 to R8).
- [x] (2026-12-04) The first independent review: eleven findings, five of them blocking, all taken (Decision Log 12 to 22). The agreements with Fleet View's holder and with the UX wave's session written in (Decision Log 23, 24). Reread by its writer (`641a3dd06`).
- [x] (2026-12-04) The owner's answers to the second forks (R9 to R11): commands typed in the panel run.
- [x] (2026-12-04) The second independent review, of that revision: twelve findings, six of them blocking. Eleven are built in; the third, a retired cloud peer in the Ended fold, is scoped out by the landing session (Decision Log 26 to 37). Reread by its writer.
- [x] (2026-12-04) The third review, narrow, of that revision's fixes: nine findings. Six are built in; three are bounded with a rule that fails closed and recorded as limits, by the landing session's triage (Decision Log 38 to 46). Reread by its writer. The last spec round.
- [x] (2026-12-04) The buildability review of the execution section: the first review read it as its second focus, and the second and third checked each acceptance item against a milestone that proves it (Decision Log 46).
- [x] (2026-12-04) The owner approved the design and its execution section for building (Decision Log 47).
- [x] (2026-12-04) S1: sminos publishes the edge where it is missing, safely and in order, and takes a guarded send (doperpowers). Its first pull request, parts (a) to (c), merged as doperpowers `2e9bc4130` (sminos 1.83.0); its second, part (d), as `7f65ec72e` (sminos 1.84.0). Both were reviewed at the high rung until a last check was clean (Decision Log 50); their known limits are in the tech-debt tracker.
- [x] (2026-12-04 19:39Z) M0: the facts not yet observed. Questions 1 to 8 answered under M0 ("Answers so far"); question 3, and question 1's tab, are left for M5 to observe in the owner's app. The fixtures were recorded by M1's executor.
- [x] (2026-12-04 19:53Z) M1: the read: the machine's listing in the daemon, and the reader's projection in main. Reviewed at medium in three rounds (findings fixed or logged as tech debt; last check clean at `abe41c4fc`). Landed on master as `58879d340` (branch head `9aac4878f`), 2026-12-04.
- [x] (2026-12-04 21:37Z) M2: the Peers tool: the list, its disclosure and its states. Reviewed at medium (five findings fixed; the fix check clean at `858379a78` but one P3, a refresh at an engine's start, which M3 folds in). Landed on master as `b884eb0ab` (branch head `62fc455d5`), 2026-12-04.
- [x] (2026-12-04 23:20Z) M3: the drill-in, the peer input and Open in tab. Reviewed at medium (eight findings and one spec divergence fixed, then two follow-ups; the last check clean at `fee0e5b36`). The find case is built (acceptance 18 checkable). Landed on master as `1eb1499b3` (branch head `fe13d3ba3`), 2026-12-05 08:09Z; on the MacBook by swap 10.
- [x] (2026-12-05 02:53Z) M4: waking a stopped thread of this Mac. Reviewed at medium (seven findings fixed, then three from the fix check; the last check clean at `78011d092`; a pasted frame settling a receipt is in the tech-debt tracker). The live cases (a long turn kept, a refilled seat receiving nothing) run in M5's acceptance, `test/live/peers-wake.live.test.ts`. Its Mac lane is green at `3daaa2af1` on the mini: unit:darwin, with `send.real.test.ts` run and not skipped, and e2e:panel. `WIRE_MINOR` moved to 78 over master's 77 (the perf-under-load wave's) at the merge `cf3df9769`. Landed on master as `e2c77e993` (branch head `72d1001fa`), 2026-12-05.
- [x] (2026-12-06 18:57Z; landed 2026-12-06) M5: acceptance on the owner's machines, and the branch's closing review at the xhigh rung (Outcomes). Landed on master as `248818f8b` (branch head `793f0404a`, `WIRE_MINOR` 80), with the review's fixes. Every item passed: 1 and 2 by the owner, 3 to 11, 18 and 19 and 15's case in view by an agent driving the owner's app and by the live wake file, and 12, 13, 14, 16 and the rest of 15 and 17 by their tests (Decision Log 52, 54, 55). Two findings were fixed on this branch (Open in tab, a released row), one before it (Decision Log 53); the rest are tickets or tracker rows (Outcomes). *The record:* *Swap 11* put master `e2c77e993` (M3 and M4) on the MacBook at 2026-12-05 18:45Z, and the owner's sitting is on their board. Item 19 waited for ticket 974, which is on master from `c0e298919`; it runs on a new session MAWS launches and then releases, once swap 14 carries that build. The mini has run swap 11 since 19:23Z. Its seats, for item 5 and for a third live run, wait for the owner to sign in again there. Swap 12 (master `49a27144c`, the same M3 and M4) has been on both Macs since 2026-12-06 00:42Z, so the sitting's build is `49a27144c`. The owner approved a third live run at `e622af878` about 01:20Z; it starts once the mini's gateway answers again. The owner began the sitting about 2026-12-06 03:00Z. Part C's VM, a leased devcloud VM with sminos 1.90.0 and an enrolled `mawsd`, was up at 03:23Z, its lease ending at 09:14Z. Items 4 and 11 were not reached on it, and it was removed at 09:10Z (0.65 USD); Part C gets a new one when the owner does it. A second one, with sminos 1.93.0, was up at 09:44Z, its lease ending at 15:36Z. It too went unused, the agent's run having paused before Part C, and was removed at 15:30Z (0.65 USD). The next is made only once the run reaches Part C. A third, `dc-peers-m5-5614` with sminos 1.94.1, was up at 16:40Z for an agent to run Part C. Part C ran on it, and it was removed at 18:35Z. The third live run at `e622af878`, 03:19Z with the gateway answering, passed the refilled-seat case. The long case passed every wait (under way, the send pending, the turn closed and idle) and then failed its count: ten tool results for eight steps, because the seat made calls besides its steps. The case now counts its own steps, in order and once each, and a failed case keeps its transcripts (`8f9c699e4`).
  - *Acceptance 9, first half, and 17, first half: proven live* (2026-12-06, the mini, `test/live/peers-wake.live.test.ts` at `2d3951730`, the fourth run, 03:49 to 03:55Z, both cases passed). A seat that started a long turn of eight steps before the wake's send kept it: every step ran once, in order, with no interruption, and the message's receipt was in its conversation. A seat retired and filled again received nothing: the send was refused in sminos's words, and the canary was in neither session's transcript.
  - *The build:* from 2026-12-06 05:44Z both Macs run master `c0847593f`, with the first-show fix of Decision Log 53. Items checked before then were checked on `49a27144c`.
  - *Acceptance 1 and 2: passed* (the owner, 2026-12-06 09:33Z, build `c0847593f`, with screenshots): `helper` under Started · 1, Working, with (+1), and `sub` indented beneath it once opened. The owner asked for the remaining items to be checked by an agent driving the app, and to be given back only what an agent cannot check.
  - *Acceptance 5 (a), in part* (the owner, 2026-12-06 07:33Z, build `c0847593f`): a seat spawned on the mini by a session MAWS does not run is listed under Started (Stopped) in that session's Peers on the MacBook, opens in the panel and as a tab, and the tab shows the thin session card ("Runs outside MAWS on mini"). "A typed message is answered" was not shown, because the seat was stopped. The panel read "Stopped on mini" and the tab refused with "The session is not running", which is the designed route (§8, §12: no waking of a stopped thread on another machine). The owner called it a gap; it is ticket 1092, under the remote epic 1080, and not M5's. The seat was woken through sminos, and the typed half is being checked again.
  - *By an agent driving the MacBook's app* (the owner's request; 2026-12-06 10:39 to 11:08Z, build `c0847593f`, S a session MAWS runs on the MacBook):
    - *3: passed.* The typed words are a plain prompt in `helper`'s transcript, with no frame, and its answer streamed in the panel.
    - *6: passed.* `/compact` compacted it, a skill command ran as in its tab, `/model` sent nothing and the panel said so in the port's words ("Use the model control") with Open in tab, and the consent sentence arrived as plain words with no approval.
    - *7: passed, with a finding fixed.* The drill-in read "Open in its tab" with Go to tab and no conversation. But Open in tab took the place of the tab in front, which is the shown session's own, so its panel went with it. The fix opens the peer in a tab of its own (`openPeerTab`, with a test). Landed on master as `26ae5ae53`; it reaches the Macs with swap 15, so runs on swap 14 (`c0e298919`) still show the old behaviour.
    - *8: passed.* No Edit on any bubble (no Restore files to show: `helper` had no file receipts), `/compact` refused with the draft kept, and the wake's message read "Recorded: sminos delivers it" until it was in the conversation, after which `helper` answered and stayed a seat with the same thread. After the wake, the drill-in kept "Typing in its tab restarts it…" and the wake's placeholder until the next read (tech-debt tracker).
    - *9: passed both halves.* The first: the send went about 2 seconds after the turn began, the loop of 200 ran to its end, and the message arrived at its next tool round; the live test proves this half with the order exact. The second: sent about 68 seconds after the process ended with no read in between, the send went by the wake and MAWS started no engine.
    - *10: passed in behaviour* (Decision Log 54). The stopped thread's drill-in and tab both said that typing restarts it in MAWS, and MAWS ran it after a message typed in its tab. `sminos list --json` still showed it as a seat with the same thread, which is sminos's design: the record's lane says MAWS runs it, and sminos never starts a lane B session itself.
    - *Then on build `c0e298919`* (swap 14; S2 a new session MAWS runs on the MacBook; 15:59 to 16:36Z):
      - *11: passed, all three.* A retired seat went under Ended within 21 seconds, read only, and its tab read Ended with no input; the same with its tab open at the retire; a Send 1.1 seconds after the retire was refused, and so was a route switch from Session Info, with no engine started.
      - *18: passed.* ⌘F in the drill-in's conversation opened find inside it; ⌘F on the panel's tab opened nothing.
      - *5 (a): passed.* `far5`, woken, answered a message typed in its drill-in on the MacBook; the drill-in read "Stopped on mini" for one read after it woke (tracker, with item 8's).
      - *5 (b): passed.* A seat spawned on the mini by a session MAWS runs there was listed, opened, and answered.
      - *19: passed in behaviour, with a finding fixed.* MAWS released S2 after 15 idle minutes; a message typed to it from a peer's drill-in restarted it, it answered, and one engine process ran. But its row read no word: a released session's digest reads idle with a released mark, which Peers, built before ticket 974, did not read. The row now reads Stopped for it (`row-state.ts`, with a test). Landed on master as `3e92ad0a2`.
      - *16: proven by its tests* (Decision Log 52). By hand, once the wake delivered in 6 seconds, before the other message, so the case did not arise; once the send was not recorded within its bound and the drill-in showed "It may already be on its way" with Send again and Discard, which is 16's third sentence as designed.
      - *17: proven* (Decision Log 55). With a stopped seat's drill-in open, retiring and refilling the seat closed the drill-in by itself, so nothing could be sent to the earlier session; sminos's refusal on that race is proven live.
    - *Part C, on a leased VM* (`dc-peers-m5-5614`, sminos 1.94.1; from S2; 16:51 to 18:25Z):
      - *4: passed, on `far2`* (it supersedes the earlier "blocked" ruling). `far2` was under Started with the VM's name about a minute after the spawn's launch line, and `sminos list --org --json` on the MacBook gave it `origin.spawnerSession` S2's id and `by_machine` the MacBook's name. Its drill-in loaded about 14 minutes later (subscribed 18:07:24, first snapshot 18:21:27), and a message typed there was answered in 4 seconds, as a plain prompt with no frame. The 14 minutes are sminos's plane on the VM, whose first snapshot of a seat waits that long while the seat's bridge is ready (doperpowers 801; a limit under "For the owner to know"). `far`, the first seat, met the same wait, and a message sent from its drill-in before it ended was never delivered; it showed as unconfirmed, as §8 designs. `far`, retired by Claude Code's daemon after 60 idle minutes, was woken by a message about 23 minutes later (doperpowers 802), which looks like the same stall rather than a missing relaunch. The VM's logs are kept for 801's owner.
      - *11, the cloud half: passed.* `far` and `far2` left the list in one read once retired, and `far2`'s open drill-in closed. The checklist's route does not work: `sminos retire far2` from the MacBook is refused ("far2 is on dc-peers-m5-5614"), since sminos retires only sessions of its own machine; each was retired on its own machine, through itself. The checklist says so now.
    - *15: passed* (the landing session's ruling; sampled on the MacBook, counting each `sminos … list --org` process whose parent is `mawsd`, once a second, build `c0e298919`). With no Peers tool on screen, 18:36:50 to 18:41:55Z: none. With S2's Peers in view and untouched, 18:46:00 to 18:51:00Z: five, four of them at 18:47:01 to 18:47:13 after a new session's record reached `session-records` at 18:47:04Z (a real change, which the stamp and the mirror's arrival both signalled), then one at 18:49:15, the time signal 120 seconds after the last read ended. The case after the app quits is proven by its tests (Decision Log 52): quitting the owner's app was not the run's to do. One change drawing four reads where §5 gives three is in the tech-debt tracker.
    - *Setting up 8:* killing a seat's process does not stop it on this Mac; Claude Code's daemon resumes it within seconds. `claude stop <short>` stops it (once, a second use left it running). The checklist says so now.
  - *Findings of the sitting:* Decision Log 53; ticket 1092 (a stopped thread on another machine cannot be woken from Peers or its tab); Open in tab taking the shown session's tab (fixed on this branch); the drill-in's stale line after a wake (tracker). *So far:* the owner's steps are written as [the checklist](2026-12-04-peer-sessions-acceptance-checklist.md). Part A is the MacBook's app once a swap carries M3 and M4, done by the owner, because the landing session ruled out driving it and out a second instance beside it, which would share `mawsd`'s launchd unit. Part B is the mini, viewed from the MacBook. Part C is a VM. The owner answered the landing session's question (asked about 2026-12-05 03:00Z, answered by about 05:30Z) on both: they do Part A themselves in their own app, from the checklist, once swap 11 carries M3 and M4, with Part B in the same sitting; and they approved one leased devcloud VM of the earlier shape (e2-custom-4-8192, 6 h TTL), created close to that sitting and removed once its items are done. The owner approved one run of the live wake file on the mini, answering CI-opt's question (session a45b97a3, asked 2026-12-05 03:11Z, answered 05:23Z). The approval covers this one run only. It is queued there at `3daaa2af1` with M4's Mac lane. That run failed at its first spawn: `claude --bg` will not launch in an untrusted directory, so the test now trusts its scratch repository in the person's `.claude.json` and removes that key at the teardown. A second run on the owner's second yes, at `72d1001fa`, passed the refilled-seat case and timed out on the long turn. Its wait needed sminos's `busy` and a tool call in the transcript at the same poll, and with the transcripts gone the cause can't be split further. Read later: the mini's gateway had held every Claude request since 15:17Z that day, while its sign-in needed renewing, so the long seat most likely never had a model answer, and the case that passed needed none. The test now reads the turn from the transcript alone, gives its seats, through the scratch repository's own project settings, permission for exactly the commands they run (`sleep`, `echo`, and the `sminos chat` their brief starts with) in sminos's default mode, and names what it saw on any timeout. Its teardown waits up to a minute for the seats' engines to exit before it removes the key, because an engine exiting later writes the key back, untrusted, for a directory already removed; that run left one such key on the mini. *Since the branch's closing review* (scalpel-5#1) the test writes nothing of the person's config: it runs its seats under an engine config of its own inside the scratch directory, trust key included, signed in through the person's keychain entry (`CLAUDE_SECURESTORAGE_CONFIG_DIR`), which its engines share as the person's own engines do (a token refresh during a run is written back to that entry, as any of theirs would be), and its next run on the mini goes to the model by the owner's claude.ai sign-in rather than the mini's gateway. That harness has not run live yet; the results above are the earlier harness's. Items 12, 13 and 14, 16's first sentence and its bound, and 17's second half are proven by their tests (Decision Log 52).

## Terms

- **sminos**: the plugin through which Claude Code sessions find, message and spawn each other. Its code is in the doperpowers repository (`sminos/skills/sminos/scripts/sminos.py` and the modules beside it); its command is `sminos`. MAWS already runs that command from its spine for the Task Board (`src/services/task-board/`).
- **Lane B, lane A.** A session MAWS itself launched and runs is lane B. Every other session is lane A: one a person opened in a terminal, or one sminos spawned in the background. MAWS reads a lane A session's transcript and drives it through the bridge sminos runs beside it (`docs/doperpowers/specs/2026-10-26-remote-layer-design.md` §3).
- **Member, thread, seat.** Every session that loads sminos is a *member* of the sminos project it works in, a lane B session included: MAWS's launch sets `SMNS_MEMBER` and `MAWS_LANE=B` (`src/engine-host/launch.ts:182-194`). A *thread* is a lane A session as sminos keeps it across its stops: sminos wakes it when a message arrives. A *seat* is a thread sminos spawned; a seat has an id of its own, which is its first session's, and may later be filled by another session. A lane B session is a member and no thread: sminos never wakes it (`sminos.py:17706`).
- **Spawner, spawned.** `sminos spawn <alias> …` starts a seat. The session that ran it is the seat's spawner. sminos calls the two siblings (`sminos.py:16543-16548`): the spawner is recorded as provenance and has no authority over the seat.
- **Peer**: in this document, and in the tool, a session's spawner and the sessions it spawned (R1). Not its channel-mates, and not everyone it has messaged.
- **The shown session**: the session of the tab the side panel belongs to, `PanelToolContext.appSessionId` (`src/renderer/src/panel/tool.ts:24-26`).
- **Row**: one session as `sminos list --json` prints it (`member_json`, `sminos.py:4670-4699`).
- **The machine's listing**: every row this machine's sminos can read. It is the machine's, not a person's: it can hold rows the member signed in to the app may not see (What exists).
- **The reader**: the member signed in to this app. **Projection**: what of the machine's listing this reader may see, worked out in main before anything reaches a window (§3).
- **Listed row**: another machine's session as that machine's endpoint signed it for this reader (`RemoteRowSchema`, `src/shared/ipc/schema/org.ts:576-593`). Its key is the machine's ref and the listing's session id together (`listingKey`, `src/main/org/rows.ts:98`); that id is the engine's for a lane A session and MAWS's `appSessionId` for a lane B one (`org.ts:578`).
- **Port**: the one object through which MAWS sends words to a session and stops its turn, chosen from the session's record and state, never by a component (`src/renderer/src/session/controls/controls-for.ts:1-13`).
- **Acquiring a session**: starting an engine process for a record that has none.
- **`mawsd`, the spine, main.** `mawsd` is the daemon each machine runs. The spine, the machine's services, runs inside it; Electron's main process holds only a mirror of the spine's records and reaches its services by commands (`src/main/sessions/daemon-spine.ts:1-5`; `SpineView`, `src/shared/spine/view.ts:21-44`). `mawsd`'s endpoint (`src/endpoint/`) is what other machines' apps reach. The roster is the set of machines this app holds a link to (`src/main/machines/remote/source.ts:1-8`).

## What the owner ruled

The request, 2026-12-04, in the owner's words:

> "let's also make one sminos connections to MAWS -- When a session spawns another peer sessions, coordinates with other sessions, whether that session is on Cloud Machine or other Mac, let's show "peer sessions" on the sidebar, like we show subagents, allow user to open it and interact with that sessions. ... so this is like "agents" panel on side but for peer sessions"

The owner then chose among options the landing session offered:

- **R1. Who is listed.** The sessions this session spawned, and the session that spawned it. Not its channel-mates, and not everyone it messaged.
- **R2. Where.** A separate "Peers" tool beside the Agents tool in the side panel. Not a section inside Agents, and not under the session's row in the left sidebar.
- **R3. Opening.** The peer's conversation opens inside the panel, as a subagent's drill-in does, where the owner can read it and type to it directly. An "Open in tab" button opens it as a full tab.
- **R4. Input.** What the owner types reaches the peer as if typed into it directly (the lane A send path), not as a sminos message.

And, the same day, on the forks this document put (each relayed by the landing session):

- **R5. A spawned session's own spawned sessions.** A row whose session spawned sessions of its own gets a disclosure, opening one level at a time, deeper on demand, as an Agents row does. (This document had recommended one level only.)
- **R6. Ended peers.** An Ended fold, closed at first; a row opens its conversation read only. The second review narrowed what the fold can hold; §6 and "For the owner to know" say how.
- **R7. Typing to a stopped peer.** The first message wakes it through sminos and it stays a seat.
- **R8. Standing as proposed, the owner not objecting:** a row is the alias and what the session works on; a spawner the owner may not see is one quiet line; no Peers card and no count on the icon for now; the words under Interfaces.
- **R9. An ended thread's tab is read only**, for sessions Peers has shown.
- **R10. A command typed in the panel runs.** Text beginning with `/` typed in the panel runs as a command, "like a real session", exactly as if typed in the tab. (This document had recommended refusing it.)
- **R11. Standing, the owner not objecting:** a peer MAWS cannot verify for the signed-in member is not shown at all; an edge sminos withholds is withheld from its owner too; the sentence on a stopped thread.

## What exists

### In sminos: where the spawn edge is written

- **Only the spawned session records it.** A spawn writes two things, both about the new seat. Its `joined` event in the project's log carries `by`, the spawner's alias at that moment (`joined_fields`, `sminos.py:4780-4791`; set at `sminos.py:16207`). Its machine-held record (`$SMINOS_HOME/session-records/<session>.json`, `sminos_records.py:6-10`) carries `origin: {kind: "sminos-spawn", spawnerSession: <the spawner's session id>}` (`spawn_provenance`, `sminos.py:16488-16523`), and the `joined` publishes that origin once the record is final (`published_provenance`, `sminos.py:4896-4925`). Nothing is written about the spawner (`sminos.py:4596-4602`).
- **A row carries both.** `member_json` gives each row `by`, `origin`, `former`, `thread`, `opened` (`spawned` or `human`), `kind`, `seat`, `machine`, `local`, `state`, `charge` (what it works on) and `status` (`sminos.py:4679-4687`).
- **A row of this machine reads its origin from the record, unredacted.** A row of another machine takes its origin from the `joined` that machine published; a row of this machine takes it straight from the record (`sminos.py:7439-7444`). `--org` leaves `controller` and three other private fields out of a local row and leaves `origin` in (`sminos.py:4679-4693`).
- **`by` is a name, not an identity.** On the owner's fleet, 2 of 20 spawners have been renamed since they spawned, and `by` also holds other words (a moved session's reads `move`).
- **The audience rule.** A published `origin.spawnerSession` is written `null` when the spawner's audience does not contain the spawned session's own (`sminos.py:4916-4924`; `redact`, `sminos_audience.py:512-532`; MAWS's P5 O18 D4). MAWS's endpoint applies the same rule to what it relays and attests (`src/endpoint/rl10/log-relay.ts:448-459`, `src/endpoint/rl10/attest.ts:35-38`). `by` is published whatever the audience.
- **The rule's helper cannot say "unknown" for another machine's session.** `audience_of` answers `None` for a session of another machine whose policy this machine's endpoint has not given, the same `None` it answers for a session it knows to be listed (`sminos_audience.py:333-361`), and `contains(None, …)` is true: the whole org (`sminos_audience.py:401-405`). Today that is harmless, because a spawner is always a session of the same machine. It stops being harmless the moment a row names a spawner on another machine.
- **A spawn on another machine loses the id, and the machine.** `sminos spawn … --on <vm>` runs only from a Mac and only onto a devcloud VM (`sminos_on.py:636-642`). The Mac sends the VM a request whose `by` holds the spawner's whole session id and its machine (`route_back`, `sminos_on.py:713-732`). The VM keeps the id only to check that the new seat can reach its spawner (`read_request`, `sminos_on.py:228-233`), then records the seat as a terminal's spawn: `origin: {kind: "sminos-spawn"}` with no `spawnerSession` (`sminos.py:16508`, `16522-16523`), and nothing of the machine.
- **What the endpoint is told, and what it signs.** sminos's daemon sends its endpoint each member's origin as the record holds it, unredacted (`sminos_uplink.py:700-713`). The endpoint works the audience rule out itself, takes a spawner whose audience it does not know as the whole org's once its cache is rebuilt (`src/endpoint/rl10/log-relay.ts:448-459`), and signs the origin, spawner included, into the event's attestation (`src/endpoint/rl10/attest.ts:35-38`); the hub passes a provenance reference to a session it has no row for (`apps/desk-hub/src/objects/project.ts:2055-2061`). So a `joined` whose own origin sminos nulled can still carry the spawner's id in what the endpoint signed. Today a spawner is a session of the same machine, whose audience the endpoint knows.
- **Ids are bare where audiences are kept.** sminos keeps what its endpoint said of a session's audience by the session id alone (`sminos_audience.py:296-310`), the endpoint tells it without the session's machine (`src/endpoint/rl10/link.ts:293-296`, `446-453`), and within one project sminos folds the events of two machines that hold the same session id into one entry (`sminos.py:7050-7066`, `7604-7613`). Two machines hold one id when a conversation was moved from one to the other.
- **`former` is a hand-off, not a `/clear`.** `former` follows the `continues` edges a hand-off writes (`lineage`, `sminos.py:7234-7241`). At a `/clear`, sminos releases the old session's alias, and "nothing of the session left (its project, its reach) moves to the new one" (`release_alias`, `sminos.py:20925-20944`).
- **A session can be joined more than once.** sminos appends another `joined` for the same session when its provenance is published again (`sminos.py:5200-5221`), so the latest `joined` of a session is not when it was spawned.
- **Lists.** `sminos list --org --json` prints every row this machine can read: its own sessions, and every other machine's in each project the org's hub carries, from the copy of that project's log this machine follows (`cmd_list`, `sminos.py:20287-20318`). A seat this machine retired stays a row, state `retired`. An ended thread no seat here stands for, which is every ended thread of another machine and every ended session a person opened here, is a row only with `--all` or `--state retired` (`sminos.py:20291-20296`, `20310`). `seat.created` exists for local rows only (`sminos.py:4619`). A row carries no time of its spawn.
- **What a machine tells its endpoint when a thread ends.** sminos's daemon sends the endpoint its members as the view holds them, which leaves ended ones out (`sminos_plane.py:2728-2731`), and sends `gone` for a session no longer among them (`sminos_uplink.py:2047`). The endpoint then withdraws the session's listing. So an ended thread of another machine has no listing here.
- **Sending and waking.** A plain `sminos send <member> <msg>` to a stopped thread records the message and then wakes the thread or holds the message for it; to a live member it delivers without touching its turn (`send_to_seat`, `sminos.py:18097-18126`, and the comment at `18140-18143`). `sminos resume` is not that: it passes `stop_turn=True` (`cmd_resume`, `sminos.py:17808-17819`) and stops a live background turn before it wakes (`sminos.py:17584-17596`).
- **What a send does not guard.** A seat's id is its first session's id. When that session ended and the seat was filled again, a `send` to that id is taken as a send to the seat and goes to whoever fills it now, with nothing binding it to the session the sender meant (`find_target`, `sminos.py:13653-13686`). `send_to_seat` can refuse a seat that no longer holds a named session, under the seat's lifecycle lock (`sminos.py:18107-18108`), but the command gives a caller no way to name one. And a full id that matches no seat is looked for in every project known here, another machine's members among them (`sminos.py:13716-13731`); a match that is another machine's member is recorded for that machine to deliver, outside any lock of this one (`send_to_member`, `sminos.py:18749-18757`).
- **What a send reports.** It records the message under an id sminos makes, which opens the frame the receiving session reads (`compose_frame`, `sminos.py:18085-18090`), and takes no id from its caller. Where the delivery is left to sminos's daemon, as a person's send is on a machine with an endpoint, the command prints that it recorded the event and for whom, and exits (`recorded_owed`, `sminos.py:18634-18639`). A later refusal of that message is not said to the sender.
- **In flight, not on doperpowers' main** (told by the UX wave's session, 2026-12-04; doperpowers ticket 711, MAWS ticket 974): when MAWS frees a session it runs, it will tell sminos; the session's row will read `state: "stopped"` with `released: true`; a sminos message to it is held until MAWS restarts it, then delivered once: a plain `send` exits 0 and prints a held line carrying the token `held:lane` beside its `owed:` line, as a plain send to a held member already does; only `say --exit-held` exits 3 and `send --wait` exits 4 (corrected by the UX wave's session, 2026-12-04; Decision Log 48); `sminos retire` will refuse such a session.

### Whose the machine's listing is

- **A machine reads more than its signed-in member may.** The hub gives a machine a private stream when any of the machine's owners is in the stream's audience (`mayRead`, `apps/desk-hub/src/objects/project.ts:799-813`). So this Mac's sminos can list a private session that the member signed in to this app has no right to see.
- **MAWS already keeps that line for listings.** Main holds the signed listings it verified for the signed-in member, and when another member signs in it drops the private ones read for the last (`sessionChanged`, `src/main/org/rows.ts:425-449`); a window is given only the current reader's rows (`rows`, `rows.ts:603-625`). When the held listings change, for the same member too, main works the rows out again and says so (`schedule`, `rows.ts:647-659`).
- **A listing is keyed by machine and session together** (`rows.ts:98`). One engine session id can be held on two machines, and MAWS already has a regression test for exactly that (`src/renderer/src/stores/sheet.test.ts`, "keeps each machine’s partition…").

### On the owner's fleet (read 2026-12-04 with `sminos list --org --all --json`; counts only)

- 1,394 rows, 390 of them other machines', across 15 machines.
- 20 of this Mac's seats carry `origin.spawnerSession`. All 20 resolve to a row in the same listing, and all 20 `joined` events in the logs carry it. 7 of the 20 were spawned into a project other than their spawner's.
- No row of another machine carries `origin.spawnerSession`: the cloud seats for the reason the code above gives, the rest spawned from a terminal or by an older sminos.
- Two live sessions MAWS runs are members, and one of them has spawned a seat that is live.
- `sminos list --org --json` (145 rows, about 240 KB) and `sminos list --org --all --json` (1,394 rows, about 1.4 MB) each take 3 to 8 seconds of wall time on a loaded development Mac, and about 1.5 and 1.6 seconds of CPU.

### In MAWS: opening and driving a session MAWS does not run

- **On another machine.** A lane A session of a roster machine arrives as a listed row whose address is `<machine ref>/<engine session id>` (`src/renderer/src/lane-a/remote-session.ts:1-15`). It opens as a tab through the lane's registered opener (`openListed`, `src/renderer/src/sessions/remote-openers.ts:29-35`). Its transcript is drawn from that machine's plane, held while a view is mounted (`src/renderer/src/lane-a/remote-source.ts:103-136`). Typed words go out as the act `sminos.send`, which the far endpoint checks at the grade `converse` and hands to sminos, whose bridge puts them into the running process (`src/main/lane-a/remote.ts:507-559`; `src/endpoint/offers.ts:370-372`). A send is refused `no-bridge` unless this device has the session's transcript watched and its bridge is live (`liveFor`, `remote.ts:229-238`).
- **Another machine's session that MAWS runs there** is a listed row of lane B, keyed by its `appSessionId`. Once opened it has a record in main, with its `engineSessionId`, kept by main's remote lane B adapter (`src/main/lane-b/remote-session.ts`). The adapter lets the session go when its last tab closes and no send is out (`forget`, `src/main/lane-b/remote.ts:674-691`), and the record goes with it.
- **On this Mac.** This Mac is not on its own roster (`src/main/machines/remote/source.ts:63`) and the app has no channel to its own endpoint (`src/endpoint/local-door.ts:3-6`). A terminal's or a background job's session here is an ordinary index record whose holder is `terminal` or `background_job`; MAWS drives it straight through its bridge's socket (`src/services/lane-a/discovery.ts:1-7`), and its port is lane A's while that bridge is live (`portFor`, `controls-for.ts:75-83`). So MAWS opens and drives a running lane A session of this Mac today.
- **A session of this Mac that nobody holds** gets lane B's port, and a send to a record with no ready process acquires it, which resumes it under MAWS (`controls-for.ts:80-82`; `sendAcquiring`, `src/renderer/src/composer/submit/send-human-prompt.ts:75-80`, `120-131`). The port is chosen when the send is made, from the record as it is then. For a sminos thread that changes what it is: once MAWS runs it, sminos no longer wakes it. The UX wave's session confirms this hand-off in a tab is deliberate and stays. The same path gives a retired seat whose transcript is indexed a writable tab.
- **Where a session is started from.** Most paths in the renderer go through `acquireSession`, which sends `session.acquire` (`src/renderer/src/sessions/acquire.ts:25-27`). Not all: a route switch from Session Info starts the session itself with `session.start` (`src/renderer/src/gateway/switch-route.ts:239`; `src/renderer/src/gateway/session-start.ts:65`), and it is offered for any record that is not archived and that no terminal or background job holds (`switchRefusal`, `src/renderer/src/gateway/routing-facts.ts:28-32`), an ended thread's among them, whether or not its composer is drawn. The renderer already names the commands of its own that start or resume an engine (`LAUNCHES`, `src/renderer/src/app/supervisor-notices.ts:27`), and every command it sends goes through one client (`src/renderer/src/ipc/client.ts:60`). Outside the renderer, a reply typed into a notification acquires through the spine's own call and sends from main (`src/main/attention/actions.ts:53-58`).
- **What a send does besides choosing a port.** The lane A port sends text that begins with `/` as a command of the session (`slashSend`, `src/renderer/src/session/controls/lane-a.ts:300-310`, `399-401`). It does not send every command: one the app has a control for is classed a widget, a bare `/compact` among them (`commandRoute`, `src/renderer/src/lane-a/conversation/catalog.ts:33-40`), and for those the port sends nothing and answers "Use the compact control" (`lane-a.ts:305-309`). The control itself is on the port (`compact`, `src/renderer/src/session/controls/types.ts:38`). The widgets lane A backs are the model selector, compact, the MCP list and the side question (`lane-a.ts:139`); lane B's port sends it as a message, which the engine reads as a command (`src/renderer/src/session/controls/lane-b.ts:67`). The lane A port can answer `unconfirmed` with a delivery key whose fate arrives later, and the composer draws those apart from the transcript (`lane-a.ts:404-414`; `PendingSends`, `src/renderer/src/composer/Composer.tsx:653`); that component's Send again calls the session's port itself, as the composer (`sendAgain`, `src/renderer/src/composer/PendingSends.tsx:39-48`). `sendToSession` applies no rule to the text: the callers that take a person's words outside the composer each pass them through `neutraliseGrant` first, so typed text can never read as the consent sentence (`src/renderer/src/sidebar/QuickReply.tsx:30-33`; `src/renderer/src/side/card/CardThread.tsx:255-259`).
- **What a mounted transcript can do.** `TranscriptSlot` draws any session by its id (`src/renderer/src/transcript/view/TranscriptSlot.tsx:91-113`). For a local session it installs the file-rewind interface whether or not anything drives the session (`TranscriptSlot.tsx:138-146`). An editable bubble's default action edits the focused main pane's session (`src/renderer/src/composer/resubmit-seam.ts:98-108`; `CardThread.tsx:230-234`), and an edit's resend acquires its session (`resubmit-seam.ts:303-315`).
- **A cloud VM.** `mawsd` also runs on Linux (charter D-11), a devcloud VM enrolls as a certified machine (`src/main/org/edits.ts:15-17`), and nothing on the lane A path is guarded to macOS. Read as code, a seat on a VM that runs an enrolled `mawsd` is a listed lane A row like any other machine's. The writer has not watched one open end to end; M0 does.
- **A machine that runs sminos and no `mawsd`** signs no listings, so none of its sessions is a listed row.
- **Stopped, on another machine.** `resume`, `retire` and `stop` are not offered to another machine's app (`src/endpoint/offers.ts:358-359`). A stopped thread stays listed; one with no transcript left reads `gone` and its listing is withdrawn (`src/endpoint/rl10/members.ts:149-156`).
- **A session the reader may not see.** A private session the reader does not own or share is in no listing (`src/endpoint/listings.ts:6-7`). One the reader may list and not view opens to "Your agents can message this session. You can't read it." (`src/renderer/src/sessions/share/copy.ts:172`), and its port is closed with whom to ask (`gated`, `controls-for.ts:61-73`).
- **Ids.** sminos keys a row by the engine's session id. A local record holds `engineSessionId` and, since board ticket 940, `continuedFrom`; main's mirror holds every local record (`SpineView.records`, `view.ts:24`) and has no lookup by engine id.
- **Machine names and refs.** sminos names a machine by its enrolled name; MAWS addresses it by its ref. The org state binds each name, current and former, to one ref, and never gives a name to another ref (`machines` and `machineNames`, `apps/org-protocol/src/types.ts:50-52`, `80-85`; `machineNameKey`, `apps/org-protocol/src/names.ts:29`).

### In MAWS: the Agents tool, running sminos, and what only main may send or hear

- **A side tool** is a `PanelTool` registered with `registerPanelTool` (`src/renderer/src/panel/tool.ts:39-56`). The Agents tool is one single-instance, pinnable tool whose body is either its lists or one agent's drill-in (`SubagentsHandle`, `src/renderer/src/tools/agents/subagents/SubagentsTool.tsx:50-148`). An Agents row has a disclosure of its own beside the row's button, and the rows a person opened are kept per session (`src/renderer/src/tools/agents/subagents/AgentRow.tsx`; `src/renderer/src/tools/agents/open-agents.ts`). The "+" menu lists tools in `MENU_ORDER` (`src/renderer/src/panel/TabStrip.tsx:440`), and each has a `surface.<id>` action (`src/renderer/src/panel/SurfaceRow.tsx:175-179`).
- **One place draws a session with an input.** The comment card closes when a main tab of its thread opens (`CardThread.tsx:73-78`), and publishes its thread as shown while it is on screen (`showCardThread`, `src/renderer/src/side/card/store.ts:496-500`).
- **The spine runs sminos for the board.** `createTaskBoardService` (`src/services/task-board/service.ts:150`) runs the command with no shell and a bound on its output and time (`runBoard`, `src/services/task-board/cli.ts:39-68`), from an environment with the parent session's variables removed (`boardEnvironment`, `cli.ts:22-26`). A run past its bound answers with empty output, whatever the command had already done (`cli.ts:58-63`). The command is found by `locateCommand`, never from the `PATH` (`src/services/sheet/locate.ts:65-75`). Under a test runner a sminos home under the real `~/.claude` is refused (`src/services/lane-a/discovery.ts:25-40`).
- **Only main.** A namespace names the commands only main may send and the events only main hears (`mainOnlyCommands`, `mainOnlyEvents`: `src/shared/ipc/names.ts:170-175`); the router refuses such a command from a window, `forbidden_sender` (`src/main/ipc/router.ts:198-211`). A command a window sends reaches `mawsd` with the asking client's ref, and `mawsd` is told when that client goes (`clientGone`, `src/mawsd/front.ts`). Main gives its pages' watches back to `mawsd` each time `mawsd` streams again (`src/main/sessions/watch-replay.ts`).

### Fleet View and the hosted store

Fleet View's FV2 (MAWS ticket 1017) makes threads and channels a kind of the hosted store: each machine uploads its sessions as sminos lists them, and the app reads that copy through the store's H8. Of the store, only the contracts are built (`apps/org-protocol/src/store*.ts`). FV2 waits for the store's engine (H2), and H8 is deliberately late.

## Design

### 1. What a peer is

A row is named here by its machine and its session id together. For the shown session S, with `ids(S)` the session ids of S's conversation (§4):

- A row C is **spawned by S** when C's spawner resolves to S's row.
- **S's spawner** is the row that the spawner of S's own row resolves to.

**Resolving a spawner.** A row names its spawner by `origin.spawnerSession`, and, when the spawner is on another machine, by `by_machine` beside it (S1 adds it, §13). The spawner is looked for on one machine only:

- with `by_machine`: among the rows of that machine;
- without it: among the rows of the spawned row's own machine, because a spawn that named no machine was made on the machine the seat runs on.

There it is the row whose session id, or one of whose `former` ids, equals the id. No such row there is no edge, whatever other machine holds a row with that id. *Why one machine and never a search:* a cloud machine can hold a session with the same engine id as the Mac session that spawned onto it (a session moved there keeps its id), and a rule that looked on the seat's own machine first, or took a unique match elsewhere, would then name the wrong parent with both rows visible. An edge whose source machine cannot be established is withheld.

**An id two machines hold gives no edge.** Where the listing shows the spawner's id, or the spawned session's own, on more than one machine, as a session id or a `former` one, the edge is withheld: the seat is under neither machine's session, and its own Started by is the one line. *Why:* sminos and its endpoint keep a session's audience by its bare id (What exists), so for an id two machines hold, the rule that decided whether this edge may be published can have been answered from the other machine's session. Peers cannot check that, so it does not draw the edge. What it cannot even see is in §12.

The edge is matched by session id and never by `by`. *Why:* `by` is the alias the spawner held at the time, and sessions are renamed and aliases repeat. `by` is drawn nowhere.

**Deeper levels (R5).** The same rule, applied to a peer in S's place, gives that peer's own spawned sessions. The tool shows them under the peer's row when its disclosure is opened, one level at a time (§6).

### 2. Where the edge is read, and what makes it safe to read

**The app's own Mac reads the edge from its own sminos**, with `sminos list --org --json`, run by `mawsd`'s spine as the Task Board's commands are. That listing holds the rows of this Mac and the rows of every other machine in each project the hub carries, from the logs this Mac already follows.

This answers the three cases the owner named with one path and no new transport:

| the shown session | its peer | where the peer's row comes from |
|---|---|---|
| on this Mac | on this Mac | this Mac's record of it |
| on this Mac | on a cloud VM | the VM's `joined`, in this Mac's copy of the project's log (needs S1, §13) |
| on another Mac | on that Mac, or a VM it spawned on | that machine's `joined`, in this Mac's copy of the log |

**The listing is the machine's, so two things stand between it and a window.**

1. *The edge is the published one.* S1 (§13) makes `sminos list --org` give every row's spawner as its `joined` would publish it now: withheld wherever the spawner's audience is not positively known to contain the session's. That holds for a row of this machine too, which today carries the record's own value. An edge sminos withholds from the log is then withheld from Peers on every machine (R11). MAWS reads edges only from a sminos that has S1 (§5).
2. *The rows are projected for the reader in main* (§3), before a name, a state, a line of work or a count reaches a window.

*Why this and not the hosted store.* Fleet View's holder advised the store's threads kind for other machines, after FV2. The code gives a reason to start without it: the edge is already on this Mac for every project the hub carries, because a seat's `joined` publishes it (20 of 20 here), and a cross-machine spawn is refused unless the hub carries the spawner's project (`route_back`, `sminos_on.py:723-727`). What the store adds later is in §11.

*Why not the live link to each machine.* The link carries the peer's conversation and the owner's words; it does not carry the edge. A listed row has no origin, and adding one changes a signed record every machine, the hub and every device read.

*Why not the endpoint's own member frames.* This Mac's `mawsd` holds each local member's spawner, live. But the frames cover this Mac's sessions only, and a second path beside the listing would have to agree with it.

**What it does not cover:**
- a session of another Mac in a project the hub does not carry: no row reaches this Mac (§11, after FV2);
- a cloud seat spawned before S1: no id and no machine in its row;
- a cloud seat its VM filed in a project the VM's enrollment does not carry: sminos itself says of it "it will not be listed here" (`sminos_on.py:1099-1104`);
- a session on a machine that runs no `mawsd`, or one this reader holds no listing of: §3 shows nothing of it (R11);
- a peer of another machine that has ended: its machine withdraws its listing (§6).

### 3. What the reader may see: the projection

Main turns the machine's listing into one reader's answer. Nothing of the listing reaches a window by any other way: the commands that hand main the listing are ones only main may send, and a window names a session only by the id MAWS already gave it for that session.

**The shown session is found by MAWS's own id for it, never by ids a window supplies.** A window asks with the session's `appSessionId`. Main works out the machine and the conversation's ids itself (§4) from what it already holds for the reader: this Mac's mirrored record; a held listing of another machine's lane A session; or, for another machine's session that MAWS runs there, the held listing under its `appSessionId` together with main's remote record, which binds that id to the engine id sminos knows. A session main cannot establish that way has no peers shown.

**A row is shown to the reader only when MAWS already shows them that session:**

- *A row of this Mac:* when main's mirror holds a record whose engine id, or one of whose continued ids, is the row's session. The target is that record's `appSessionId`.
- *A row of another machine, lane A:* when main holds, for the signed-in member, a verified listing whose key is that machine's ref and that session id. The machine's ref is found from the row's machine name through the org state main holds (its current and former names, and a live certificate's name): exactly one ref, or the row is dropped. The target is `<ref>/<session>`.
- *A row of another machine that MAWS runs there:* when main holds a remote record on that machine whose engine id is the row's session, and a verified listing under that record's `appSessionId`. The target is that listing's address. Main has such a record only while a tab of that session is open in this app: closing its last tab lets the record go, and the row is dropped again from then on, with its drill-in if one was open. Otherwise the row is dropped.
- *Anything else is dropped:* no row, no name, no count, and no line saying that something was dropped. A missing listing is not a reason to show a name without a way to open it; it is the absence of the only proof that the reader may know the session exists.

**An edge is drawn only between two rows that both pass.** A spawned row that does not pass is absent from Started and from every count. A spawner that does not pass, a spawner sminos withheld, and a spawner whose machine holds no such row give the same one line (R8): the session's own row says a session spawned it, and nothing else is said.

**The target is never widened.** A peer on one machine is never opened through another machine's listing of the same session id. Where the intended machine is offline, its held listing still gives the target and the conversation says the machine is offline, as its tab would. Where no listing of it is held, there is no row.

**Every answer carries a revision.** Main keeps one counter for its projections and raises it whenever an answer could differ: the machine's listing changed; a record entered or left the mirror; the reader's held listings changed, a share withdrawn or granted among them, for the same member as much as for another; a row the listing keeps no longer publishes the spawner it did; another member signed in; main's remote records changed. Each raise is said to the windows with the new number, and with whether what the reader may see could have shrunk (the reader changed, their held listings changed, a row stopped publishing its spawner, or a remote record did). A window holds the highest number it has heard, drops any answer stamped lower, and asks again. Where the raise says the reader's view could have shrunk, the window stops drawing every peer it holds at that moment, before the new answers arrive; for any other raise it keeps drawing what it has until they do, so the list does not blink at each read. When the new answers no longer hold a peer, its row goes, and if its conversation was open in the panel it is closed and its transcript unmounted; a draft typed to it is discarded with it. Signed out, only this Mac's rows are shown.

*Why a revision and not the member's id:* the same member can lose a share while the panel is open, and an answer worked out before the loss names what they may no longer see. The same raise is what makes a newly shared peer appear without waiting for the next read.

*What this costs:* a session on a machine with no `mawsd` never shows as a peer; a spawner made private after it spawned no longer shows its seats, even to its owner on its own Mac; and another machine's session that MAWS runs there is a peer only while this app has a tab of it open. The first two are R11; the third is closed by FV2's record (§11).

*Why in main:* main is where the reader's listings already live and where the last reader's are already dropped at a sign-in change.

### 4. The ids of a conversation

`ids(S)`, formed in main from what it holds and completed by the derivation:

- a session of this Mac: its record's `engineSessionId` and every id in `continuedFrom`;
- a listed lane A session of another machine: the id in its address;
- another machine's session that MAWS runs there: the `engineSessionId` of main's remote record for it;
- and, added by the derivation, the `former` ids of the row those name: the sessions it took over by a hand-off.

**A `/clear` starts another conversation.** sminos moves nothing across it, and MAWS treats what follows as new. So the sessions spawned before a `/clear` stay the peers of the conversation before it: they show on that earlier record's Peers, their own Started by leads to that earlier record, and the session after the `/clear` starts with none. For a session MAWS runs, the app session keeps its id across a `/clear` while its engine id changes; `ids` holds the engine id it has now and the ones a continuation joined, so the same rule holds there.

### 5. The machine's listing: one reader, read when something says to

`mawsd`'s spine has one service that runs `sminos list` for this machine, keeps what it read, and serves two consumers: main's projection for Peers, across the process boundary, and, when FV2 is built, the endpoint's sync for the store, in process (§11). Nothing else on the machine runs that command for rows.

**What it reads.**

- *The live listing:* `sminos list --org --json`. Every row that has not ended, and this Mac's retired seats.
- *One row of history, when asked for:* `sminos list --org --state retired --json`, read only when a shown session's spawner is on this Mac and is in no row of the live listing, which is the case of a seat whose spawner was a person's session that has since ended. It is read at most once in ten minutes, and only rows of this machine are taken from it. *M0, question 8:* on this MacBook the live listing and this read together held every row of this machine that `--all` lists (1,004 of 1,004), so `--state retired` stands.

*Edges from history are withheld* (M1's review): a history row's own spawner always reads as withheld, so a kept history read cannot carry an edge past a later privacy change. A local seat seen only in history therefore shows R8's one line; it is logged in the tech-debt tracker. *Why so little history:* an ended thread of another machine has no listing and so cannot pass §3; the only ended rows the live listing lacks that Peers can show are this Mac's ended sessions that a person opened.

**A sminos without S1 is not read.** The service reads the installed plugin's version where the locator found the command, and below S1's it answers `too-old`: the tool says sminos needs an update. An older sminos gives unredacted local edges, and showing them is the leak §2 closes. *As built:* the version alone is not trusted, since an unreleased branch build can carry S1's number without its rule; a listing is also taken only when every row carries S1's `by_machine` key, and answers `too-old` otherwise.

**Holding it.** The service runs nothing while nobody holds it. Main holds it, by a command, for as long as some window has a Peers tool in view; FV2's sync asks it at each of its reads and holds nothing. `mawsd` keeps main's hold against main's client ref and drops it when it is told that client has gone, so a main that quits or loses its link leaves nothing running; main gives the hold back when `mawsd` streams again, as it gives back its pages' other watches. When the listing changes, `mawsd` says so in an event only main hears, and main works its projections out again.

**When a read runs.** While held:

| what happens | what the service does |
|---|---|
| a consumer asks, nothing is marked dirty, and the kept listing is under 10 seconds old | answers from the kept listing |
| a consumer asks otherwise | reads |
| a **dirty** signal (below) | reads, whatever the kept listing's age |
| a dirty signal arrives while a read runs | one more read starts when that one finishes, however many signals arrived |
| a read started by the stamp or by an arrival finishes | one more read is due 5 seconds later, unless one is already queued: the signal can come a moment before the row is written |
| an arrival's session is still in no row after that | one more read is due 15 seconds later, once for that arrival |
| the kept listing has a seat of another machine whose spawner is published as null, first seen less than three minutes ago | one read is due every 20 seconds until the spawner is published or the three minutes end |
| a **fresh read** is asked for | a read that starts after the ask, at once or behind the one running, and answers with its own result; it needs no hold |
| a read ends, and its rows or its outcome differ from the kept one's (a change, a failure, a recovery) | says so to its consumers |

**The dirty signals.**

- *An arrival:* a session appears that the kept listing has no row for. Main sees it and tells the service: a record new to its mirror, for a session of this Mac; a listing new to the reader's held listings, for a session of another machine. This is the signal that brings a spawned seat into the list, on this Mac and on a cloud machine alike, without waiting for a timer.
- *The stamp:* the `stat` of `$SMINOS_HOME/session-records` moved, checked every 2 seconds. It usually comes before the arrival for a local spawn. *M0, question 6:* a local spawn moved it by the time `sminos spawn` returned (4 seconds after the command started), and the seat's record reached MAWS's index about 20 seconds after the command started, on a MacBook at a load average near 175.
- *A turn ended* in a session a window watches.
- *Time:* 120 seconds since the last read finished. *M0, question 7:* at an ordinary load the live listing costs 1.6 to 1.8 seconds of CPU on this MacBook and 1.85 on the mini, under the 2-second line, so the time signal stays at 120 seconds. (During a passing load spike near 175 it cost 2.2 to 2.6 seconds; the line is read at an ordinary load.)

*Why a withheld edge is watched for three minutes:* S1 lets a cloud seat's row arrive before its edge: the VM publishes the spawner only once its endpoint knows the spawner's audience, by a restatement that makes no new listing and no new record here, so nothing signals it. Without this the seat would be listed with no parent until the time signal, which acceptance 4 does not allow. Three minutes is that item's bound, and at most nine reads.

*Why a fresh read is its own operation:* a kept listing under ten seconds old answers an ordinary ask, and marking it dirty returns nothing to wait for. The tab's guard (§9) needs the state of a thread as it is after the owner pressed Send, with the panel closed and nothing held.

*Why the freshness window is for asks only:* a spawn two seconds after the first read is signalled, and if signals were answered from a ten-second-old listing the next read would be two minutes away.

*Why not a short timer:* the command costs about 1.5 seconds of CPU. At one read a minute that is 2.5% of a core for as long as the tool is in view, above the floor the performance work holds every feature to (`docs/doperpowers/specs/2026-12-02-perf-under-load-design.md`, "the floor").

**The mirror can lag the listing, and the other way round.** A seat spawned seconds ago can have a row before it has a record, and §3 drops it until it has one. The record's arrival raises main's revision (§3), and the projection runs again from the kept listing with no command.

**A peer's state is not the listing's alone.** For a peer the tool shows, the row draws what MAWS knows live: a local session's digest phase and pending requests, a listed row's state. The listing gives the name, the work and the edge.

### 6. The Peers tool

A `PanelTool`, id `peers`, title "Peers", single-instance and pinnable, registered beside the agent tools, after Agents in the "+" menu's order and with a `surface.peers` action, so it is reached exactly as Agents is (R2). Like Agents it is one tab whose body is the list or one peer's conversation; Back is a change of state, not of tab.

The list, top to bottom:

- **Started by**: one row, S's spawner; or R8's one line where §3 gives no row for it. Absent when no session spawned S.
- **Started · N**: the sessions S spawned that have not ended, in the order they were spawned, oldest first. Rows do not reorder as states change.
- **Ended · N**: the ones that ended and that this Mac can still verify, folded at first, newest first, ten and then Show more (R6).

**What Ended can hold.** A peer of this Mac that ended stays: its record is here. A peer of another machine leaves the list when it ends, because its machine withdraws its listing and §3 then has no proof for it; it is in the fold only for as long as that machine still lists it. *Weighed and lost:* keeping a withdrawn listing so the row could stay, which keeps showing a session after the proof that the reader may see it has been taken back; and listings of ended sessions that a reader is authorized for, which is a new feature of the hub.

**The order** is by the row's `first_joined`, which S1 adds for every row of every machine: the time the session's thread first joined, which a later restatement does not move. A row without one (an older sminos's) falls back to its `seat.created`, and a row with neither sorts after the rest by alias.

**A row** is two lines (R8): the peer's alias, and sminos's works-on line for it; its state as a word only where the word says something (Working, a waiting word, Stopped; nothing for idle); and its machine's name where that is not the shown session's machine. A peer with a request waiting on the person carries the waiting disc the Agents rows carry, from the same source (`selectPendingOf`).

**The disclosure (R5).** A row whose peer has spawned sessions of its own that have not ended, and that the reader may see, has a second control, as an Agents row has: `(+N)` while closed, N being those sessions, then an arrow. Opening it asks for that peer's own spawned sessions and draws them as rows beneath it, indented, each a full row with its own disclosure. One level opens at a time; nothing deeper is read until it is asked for. The rows a person opened are kept per shown session, as the Agents tool keeps its own. A peer whose only spawned sessions have ended has no disclosure: they are found on that peer's own Peers. Every level is answered from the kept listing through the same projection, so §3 holds at every depth.

Empty, the tool says so in words. Where the listing cannot be read, it says which of the failures it is, with a way to try again; it never shows an empty list for a list it could not read.

The Layers design (ticket 770) could move the side panel's tools. Nothing has moved; it is a risk, not a dependency. This design depends on nothing but `registerPanelTool`.

### 7. The drill-in: reading

Choosing a row shows that session in the panel: Back, its name, its machine and state, Open in tab, its conversation, and an input (§8).

**The conversation is the session's own transcript view**, `TranscriptSlot` with the peer's target. It streams as the tab does and draws another machine's session from that machine's plane with no code of Peers' own. *Why the same view:* there is no second reading of a session to keep in step. The Agents drill-in's child source reads a subagent's file on this Mac and is not used here: a peer is a session, not a child.

**What the mounted transcript may do** is said by the drill-in, not left to the view's defaults:

| the mount | actions that change the session | everything else |
|---|---|---|
| read only: an ended peer, a peer the reader may not converse with, a stopped peer | none is drawn: no Edit on a bubble, no Restore files on a receipt, no rewind interface installed, a waiting request drawn without its answer controls | opening a file, a link, a subagent, a log: bound to the peer's session, never to the focused main pane's |
| live: a running peer whose port takes words | one: answering a waiting request in its card. No Edit and no Restore files; those are the tab's | the same |

`TranscriptSlot` gains one additive option for this, as it gained three for the comment card. *Why no edit even on a live mount:* an edit forks the peer's history and its resend can acquire a session; that is a decision for the peer's own tab.

**Find.** ⌘F does not reach the side panel today: the UX wave's key handler answers no transcript for focus inside the panel, so that the browser's own find keeps working there. M3 adds one case to it: focus inside the panel and inside a registered transcript's root answers that transcript; any other focus in the panel still answers none.

**While a tab of the peer is open in this window, the drill-in draws one line, "Open in its tab", with Go to tab, and no conversation.** One place draws a session with an input (the comment card's rule), and two mounted views of one session would share one scroll target.

**What it holds, and for how long.** The drill-in mounts the peer's transcript only while the tool's tab is in view and showing that peer. While it does, it publishes the peer as shown through the seam the comment card uses for its thread. That one act gives three things with no code of Peers' own: a message read there is not left unread, attention navigation knows where the session is drawn, and the performance work's rules for a shown session (ticket 951) count and release it as they do a tab.

### 8. The drill-in: typing

**One boundary takes everything sent to a peer from the panel**, whatever happens to it next: the input's Send, a Send again on a message that did not arrive, and anything else Peers adds later. Nothing in the panel calls a port or the wake except through it.

1. The text is passed through `neutraliseGrant`, as every other place that takes a person's words outside the composer does, so nothing typed in the panel can read as a consent sentence. This holds for a command too.
2. The route is chosen (the table below).
3. The answer is followed to its end (the states below).

**The route**, in this order, the first that applies:

| the peer | the route |
|---|---|
| ended | none: no input (R6) |
| the reader may not read it, or may read and not converse | none: the words its tab shows, with whom to ask |
| a thread that its bridge does not drive now, on this Mac | the wake (§9), never a port. A command is not sent: see below |
| a thread that its bridge does not drive now, on another machine | none: "Stopped on ‹machine›". Waking it from here is not offered by that machine's endpoint today; a follow-up |
| a thread its bridge drives | its port, and the send may not acquire (below) |
| a session MAWS runs | its port: `sendToSession` with the peer's target, the path its tab's composer uses |

For a running lane A session the port is the bridge's delivery, on this Mac through the local driver and on another machine through `sminos.send`: the words arrive as a prompt typed into that session, with no sminos frame (R4). While the peer's turn runs, a Stop beside the input is the port's interrupt. A session MAWS runs and has released is restarted by its own port, the one path that starts it, so Peers cannot start a second process for a session.

**A command typed in the panel does what it does in the tab (R10).** After step 1, and after the stopped-thread case below:

- *A command the session runs itself* goes to the port exactly as the tab's composer sends it: lane A's port runs it as a command of the session, and lane B's sends it for the engine to read as one.
- *A command the app has a control for* is carried out through that control on the peer's own port. Lane A's port sends nothing for such a command and names the control instead, which in a tab is beside the composer and in the panel is not there. So the boundary asks the same classification the port uses, and for `/compact` calls the port's `compact`, which compacts the peer.
- *A command whose control is a chooser* (the model selector, the MCP list, the side question) cannot be carried out from a line of text, in the tab or here: the tab opens the chooser. The panel has none, so it says so, in the port's words with Open in tab, and sends nothing.

What a port refuses, the panel shows in the port's own words.

**A command typed to a stopped thread is not sent, and nothing is woken.** The draft stays, and the panel says: "Stopped. Send a message to wake it, then run the command." *Why:* the wake is a sminos message, which the thread reads as words in sminos's frame; a command inside it would be delivered as text and not run, and the owner would see a session that woke and did nothing they asked. Waking it first with a message of Peers' own would put words in the conversation the owner did not write. So the nearest thing to "like a real session" that R7 allows is the two steps a person would take at a terminal that had been closed: start it, then type the command.

**A send to a thread never acquires it.** The port is chosen at the moment of the send from the record as it is then, so a seat whose process ended a moment ago would be given lane B's port and resumed under MAWS, whatever the panel last read. For a peer that is a thread, the boundary's send carries a no-acquire rule the send seam honours: where the seam would start an engine for the record, it refuses instead, saying the session is not running. The boundary then takes the wake's route (this Mac) or the stopped line (elsewhere). So the panel cannot take a seat over, however stale what it shows.

The input is plain text. Attachments, the model and the mode are the tab's.

**What happens to a message after Send** is one of five things, and the panel shows each:

| state | when | what the panel shows |
|---|---|---|
| sent | the port says it entered; or the receipt of a wake's message is seen (§9) | the message in the conversation; the input cleared |
| pending | the port answers `unconfirmed` with a delivery key; or a wake's message was recorded by sminos | the message in a line above the input, followed by its key or its receipt until its fate arrives |
| held | sminos keeps it for a session it does not wake now | the line, with "Held: delivered when it next runs" and sminos's reason |
| refused | the port or sminos refuses it, at once or late | the line, with the refusal's words, and the text put back in the input if the input is empty |
| unknown | the wake's command ran past its bound, or ended with nothing readable | the line, with "It may already be on its way" and Send again / Discard. Nothing is sent again by itself |

The lines are drawn with the composer's pending-sends presentation. Its Send again is not used as it is: that one calls the session's port directly, as the composer, and after a stop it would acquire the seat. The panel gives the presentation its own Send again, which goes back through the boundary and so through the route as it is then.

*Why unknown is never replayed:* sminos records a message before it delivers it, under an id of its own making, and takes none from its caller; a second run would be a second message.

### 9. A stopped thread: the wake, and the tab

A stopped thread has no process to type into, so R4 cannot hold for the first message. R7 rules that the first message wakes it through sminos and it stays a seat.

**The wake is a guarded `sminos send`**, run by `mawsd`'s spine as the person at this Mac, with no `--wait`: `sminos send --session <session id> <session id> <text>`. It records the message, and then wakes a stopped thread or delivers to a live one, and it never stops a turn. *Why not `sminos resume`*, which the first writing named: `resume` stops a live background turn before it wakes, and a seat can be woken by its spawner's message between the panel's last read and the owner's Send.

**The guard.** `--session` is S1's (§13): the send is delivered only if the session named is, now, a thread of this machine that fills the target, checked under that thread's lifecycle lock, and refused otherwise. It takes no other way: not a member found in another project, and never a session of another machine with the same id, which an unguarded send would record for that machine to deliver. *Why:* a seat is addressed by its first session's id, and when that session ended and the seat was filled again, an unguarded send to the id goes to the new occupant. A drill-in opened on the old session would deliver the owner's words to another conversation.

**Who names the session.** A window asks for a wake by the peer's target, the id MAWS gave it, the text, and the engine session it drew the peer with. Main looks the target up in its own mirror, takes the engine id from the record, refuses when that is no longer the session the window drew ("This session moved to another conversation since it was shown; nothing was sent."), checks that the kept listing has that session as a thread of this Mac that passes this reader's projection, and only then sends the act to `mawsd`, by a command only main may send. A window supplies no session id that reaches sminos: the one it sends is only compared.

**The receipt.** A wake's message is *pending* once sminos has recorded it, and becomes *sent* only when the message itself is seen: the peer's conversation holds a prompt whose frame carries the id sminos gave this message, which S1 has `send` print. The thread starting to run is not that: another message can wake it while this one is still queued, or is later refused where the owner cannot see. Until its receipt is seen the line stays, reading that sminos recorded it and delivers it, with Dismiss. Where M0 finds that a delivered message does not carry its id into the conversation, no wake's message is ever drawn as sent by inference: the line stays as recorded, and the owner reads the conversation. *M0, question 4:* the id does reach the conversation, every time: the message's first line is `[sminos message from human id=<id>]`, in each of the rows it can arrive as: a user row of origin `human` (a woken thread), a user row sminos delivers as the person's (a live idle thread), a `plugin_note` attachment beside a system row `sminos: delivered: …` (a thread mid-turn, at its next tool round), and, on a machine with no endpoint, the body of the cross-session envelope. The receipt matches the id in any of those rows, in the frame a row opens with; a later frame of one push that joins several owed messages settles nothing, since nothing in the push tells it from a quote (sminos's own `frame_landed` claims none either; tech-debt tracker); MAWS's present reader of deliveries (`deliveredPrompts`, `src/shared/engine/sminos-delivery.ts`) recognises neither the first nor the third, so M4's matcher covers them.

What follows the wake is the port's: once the thread runs, its bridge drives it, and the next message goes as typed (§8).

**The tab is different, on purpose.** A stopped thread opened as a tab keeps the hand-off it has today: typing in its composer resumes it under MAWS, which runs it from then on. The UX wave's session holds that rule and keeps it. So the two ways in differ, and each says so before the owner acts: beside Open in tab, on a stopped thread, the drill-in says that typing in the tab restarts it in MAWS, which runs it from then on; and the tab shows the same sentence above its composer.

**An ended peer is closed in its tab too (R9).** Peers marks every peer it shows that is a thread, in a small store the tab's start reads (`thread-standing`). A session MAWS runs is never marked: its restarts stay as fast as they are. For a marked session that has no running engine process, every command the renderer sends that would start one first asks main where the thread stands, and main answers from a fresh read (§5) made for that ask, never from a kept listing however new. The check stands in the renderer's one command client, in front of the commands the renderer already names as starting or resuming an engine, so it holds for whatever sends them; for a send or a steer, which main resumes itself when the act's turn comes and finds no launch, the client attaches the rule (`resume: 'standing'`, and the panel's `resume: 'never'`) and main judges it at that resume, from a fresh standing, so a queued act cannot pass on a stale running state: the composer's send, an edit's resend, a setup card, and the route switch in Session Info, which starts a session without the composer and is offered for an ended thread's record. A fork is left out: it makes a new session and restarts none.

- *Ended:* the command is refused, whoever sent it and for whatever reason, and the tab draws "Ended" where its composer was.
- *Stopped or live:* it goes on, which is the tab's deliberate hand-off.
- *Not answered* (the listing could not be read): it refuses and says so, because a session known to be a thread is not restarted on a guess.

*Why a read for the ask:* a seat can be retired a second before the owner types in its tab, and a ten-second-old listing would let the tab start it. The read costs a few seconds at a moment that already costs a few, and only for a thread Peers has shown. What remains is the moment between that read and the launch.

A session Peers has never shown in this window is not marked, and is started as it is today, with no added wait; and a marked one whose process is running is sent to with none. One way in is outside this: a reply typed into a notification starts a session from main, not from the renderer. It restarts a stopped or retired thread under MAWS today, before any of this work, and still will; it is logged in `docs/tech-debt-tracker.md` with what would close it.

### 10. States at a glance

| the peer | the row | opening it in the panel | typing in the panel | Open in tab, then typing |
|---|---|---|---|---|
| running | its state | its conversation, live | its port; a command runs | its tab's composer, as today |
| a thread of this Mac, stopped | Stopped | its conversation, read only | the wake (§9); a command waits for the wake | the hand-off: MAWS runs it from then on, and both places say so |
| a thread of another machine, stopped | Stopped | its conversation, as that machine serves it (M0 confirms) | none: "Stopped on ‹machine›" | none: its machine refuses, in its tab's words |
| a session MAWS runs, released (after tickets 711 and 974) | Stopped | its conversation | its own port, which restarts it | the same |
| ended, on this Mac | under Ended | its conversation where one remains, read only | none | none: "Ended" (§9) |
| ended, on another machine | no row once its machine withdraws its listing | | | |
| one the reader may list and not read | its name and state | the refusal's words, with whom to ask | none | the same words |
| one §3 drops | no row | | | |

Peers offers no retire, no stop of a process and no purge. Ending a thread is Fleet View's act (its D12), with its own standing checks; sminos refuses it for a session MAWS runs.

**The held message.** After ticket 711, a plain sminos send to a session MAWS has released is held: it exits 0, delivers nothing, and prints a held line with the token `held:lane` beside its `owed:` line. Peers knows the case by that line, read beside S1's message-id line, and never by an exit code. The wake is asked only for a thread. A seat MAWS has run stays a thread whose record is lane B (Decision Log 54), so a wake to it once MAWS has released it gets that line routinely, and ticket 974's held reader then brings the session back under MAWS, which delivers it once. It is the held state of §8, not a failure.

### 11. Peers and Fleet View

Fleet View is the whole window, by channel, for every thread of the fleet, with the owner's acts on membership. Peers is one session's panel, by who spawned whom, with that session's conversation beside it. A thread shows in both. Agreed with Fleet View's holder on 2026-12-04, and written into Fleet View's D12:

1. **One reader on a machine.** The service of §5 owns the one run of `sminos list --org --json`. FV2's sync, which loads the spine for its readers, takes the rows marked `local` from it through the service's own interface, in process (Interfaces). FV2's record lapses when a session ends, so it takes no history.
2. **One row.** FV2's record carries a session under sminos's own field names, with every field below, and, for a session MAWS runs, its `appSessionId` from the endpoint's join. Peers' model takes the row's names unchanged, so a row from the store's copy and a row from this Mac's command are one type.
3. **One rule for the edge.** FV2 uploads the spawner nulled wherever its audience is not known to contain the session's. With S1 the rows it takes from the service already say that, an unknown audience included; FV2 may check it and need not work it out.
4. **One derivation.** `deriveEdges` is pure and lives in `src/shared/peers/`, so Fleet View's package can show a thread's spawner and its spawned sessions from the store's copy.
5. **The machine's listing stays the machine's.** The service hands FV2 the rows; who may read an uploaded record is the store's rule. The projection of §3 is for this app's reader and is not FV2's.

**Before FV2, and after.** Before: this Mac's listing, which covers this Mac, cloud seats and other Macs' sessions in hub projects. The other-Mac part is not held back for FV2, because the log copy already has it. After FV2 and H8: the store's thread records become a second source of rows for the same derivation and the same projection, which adds the sessions of projects this Mac does not carry and gives another machine's lane B session a target this app has not opened.

**Fields Peers needs from the thread record:**

| field | as `sminos list --json` names it | what Peers does with it |
|---|---|---|
| the session's id | `session` | half of the key every edge is matched on |
| the ids it continues | `former` | finds a spawner whose id changed by a hand-off |
| the spawn edge | `origin.kind`, `origin.spawnerSession`, `by_machine` (S1 adds it) | §1, as published (§2) |
| how it began | `kind`, `opened`, `thread` | a seat or a person's session; whether sminos wakes it (§8, §9) |
| when it first joined | `first_joined` (S1 adds it), `seat.created` as the fallback | the order of Started and Ended |
| its name and its work | `alias`, `charge`, `charge_age`, `status` | the row |
| its state | `state`, `state_age`, `released` (ticket 711) | the row, §10 |
| its machine | the uploading machine's ref | the other half of the key, and the target |
| its MAWS id, for a session MAWS runs | not in sminos: the endpoint's join of a lane B member to its `appSessionId` (`src/endpoint/rl10/members.ts:6-9`) | the target of another machine's lane B session |

`by` is not needed: Peers draws it nowhere. Since sminos 1.89.0 (doperpowers 767) every row also carries `summary_session`, `charge_session` and `status_session`: the whole id of the session that wrote that field (the row's own, one of its `former`, or an earlier occupant of the thread), null when the field is empty, and `status_session` null too when the status came from a seat record's `now`. FV2 uses them; Peers does not read them.

### 12. What is not built here

- No act on a peer but words, a command, an answer to its waiting request, and Stop of its turn.
- No count of peers on the session's row in the sidebar, and no Peers card in the card column (R8).
- No peers of a subagent, and no peers in desk-web or on Fleet Web.
- No change to what a listed row carries, and none to the engine's wire.
- No waking of a stopped thread on another machine.
- **No ended peer of another machine once its listing is withdrawn.** Showing one needs listings of ended sessions that a reader is authorized for, kept and served by the hub. A follow-up, with Fleet View's history if that is ever wanted.
- The guard on an ended thread's start does not cover a reply typed into a notification (§9; the tech-debt tracker).
- **No machine in sminos's own keeping of audiences and rows.** sminos keeps a session's audience by its bare id, and folds two machines' sessions of one id in one project into one entry. Peers withholds every edge that touches an id it can see on two machines (§1). Where sminos has already folded the two into one row, Peers sees one machine and cannot tell: an edge can then be drawn for that row on evidence that belongs to the other copy. It takes a conversation moved between two machines and kept on both, in one project; the two copies are one conversation with one owner. Making sminos's listing and its audience evidence machine-qualified is its own work, logged in the tech-debt tracker.
- A command whose control is a chooser does not run from the panel (§8).

### 13. The sminos change (S1)

Four parts, in doperpowers, in one release whose version MAWS reads (§5).

**(a) A spawn another machine asked for records its spawner: the session and the machine.** Where the request names the spawner's whole session id, which every current Mac sends, the seat's record takes `origin: {kind: "sminos-spawn", spawnerSession: <that id>}`, and the spawner's machine as the request names it, beside the origin and not inside it. Everything else of the record stays a terminal spawn's: its owners, its proofs and its inference are the VM's, and the spawner gains no standing over it. The seat's `joined` publishes both under one rule: wherever the session id is withheld, so is the machine. A row carries the machine as `by_machine`; a row whose spawner is on its own machine carries none. *Why the machine:* without it a reader cannot tell the Mac's session from one of the same id the VM itself holds (§1). *Why the session in this field and not a new one:* `origin.spawnerSession` is what a local spawn writes, what the audience rule already redacts, and what MAWS's wire already declares as a provenance reference (`apps/org-protocol/src/audience.ts:80`). *Why the machine outside `origin`:* MAWS's attestation takes no other key in an origin (`apps/org-protocol/src/attest.ts:45`).

**(b) `list --org` gives the published edge, and an unknown audience is not the whole org.** Under `--org`, a row's spawner, session and machine both, is what its `joined` would publish now. For a row of the listing's own machine that means the record's value where the spawner's audience is known to contain the session's own, and null otherwise. For this part and for (a)'s publication, a spawner on another machine has an audience only when this machine's endpoint has said it: that the session is listed, or who it reaches. Until it has, the edge is withheld everywhere it could leave the machine: on the `joined`, in the listing, and in the member's origin that sminos sends its endpoint, which is what the endpoint signs into the event's attestation. An edge withheld for that reason is published once the endpoint has said, by the restatement sminos already runs for a `joined` it had to withhold. *Why at the source:* two consumers read this listing, one of which uploads it. *Why unknown is not org-wide here:* today's helper cannot tell the two apart for another machine's session (What exists), and a VM that has not yet heard of a private spawner would publish its id to the whole org and hand it to FV2 for upload. *Why the endpoint's copy too:* the endpoint takes a spawner whose audience it does not know as the whole org's and signs it, so nulling the event's own origin while sending the endpoint the raw one would put the id back, in the signed half.

**(c) A row says when its thread first joined.** `first_joined`: the time of the first `joined` of the row's thread, or, for a row that is no thread, of the first session of its lineage. A `joined` appended later for the same session, when its provenance is published again, does not move it.

**(d) A send can be bound to a session of this machine, and says its message's id.** `sminos send --session <id> <target> <msg>` delivers only if `<id>` is, now, a thread of this machine that fills the target, checked under that thread's lifecycle lock. Everything else is refused with nothing recorded and nothing delivered to anyone: a target another session fills, a session that has ended or is no longer here, and every route an unguarded send would fall back to, a member of another project and a session of another machine with the same id among them. And `send` prints the id it gave the message, on a line a program can read, as `resume` prints its `owed:` line.

Nothing in MAWS reads a spawner as a grant: the endpoint uses it for the audience rule and the attestation alone.

## For the owner to know

No fork is open. Three things follow from the second review and the owner's last answers, each decided here or by the landing session:

- **The Ended fold holds less than R6 asked for.** A peer of another machine leaves the list when it ends, because its machine takes back the listing that proves the reader may see it (§6). The landing session scoped it so; what would bring it back is under §12.
- **A command typed to a stopped peer waits.** R10 holds for every peer with a running process. For a stopped thread the panel keeps the command and asks for a message first (§8), because the wake cannot carry a command and Peers will not send words the owner did not write.
- **A message that wakes a peer is shown as recorded, not as sent, until it is seen in the conversation** (§9). Usually that is a moment.

And from the third review:

- **`/compact` in the panel compacts the peer; a command that opens a chooser does not run there.** In a tab, `/model` and the like open a chooser beside the composer. The panel has no chooser, so it says so and offers Open in tab (§8).
- **A conversation kept on two machines shows no spawn edge.** Where one session id is on two machines, Peers draws no edge that touches it, because the rule that keeps private sessions private cannot be checked for it (§1, §12).
- **Another Mac's session that MAWS runs there is a peer only while a tab of it is open here** (§3), until Fleet View's record carries what is needed.
- **A route switch on an ended peer's tab is refused**, as typing there is (§9).

And from M5's sitting:

- **A cloud seat's conversation opens about 14 minutes after it is listed.** It is listed within a minute, and a message typed once it opens is answered at once; the wait is sminos's plane on the VM (doperpowers 801), and a message sent before it opens is not delivered and stays shown as unconfirmed.

One thing that would become the owner's if it happens: M0's first question is whether a cloud seat opens today. Acceptance 4 stands whatever it finds; if work is missing it becomes a milestone, and its size goes to the owner. The same holds for every time bound in the acceptance section: M0 measures, and a bound it cannot meet comes back to the landing session.

## Acceptance

Each is a thing a person does and sees. 4, 5 and the cross-machine parts of 11 and 13 need the owner's machines and are M5's; the rest run on one Mac.

1. **A local spawn shows.** In a session open in MAWS with the Peers tool in view, have the session run `sminos spawn helper - <<< "say hello, then wait for me"`. Within 30 seconds on a loaded development Mac, `helper` is under Started, reading Working and then nothing once it idles. Open `helper` as a tab: its Peers tool shows the first session under Started by.
2. **A deeper level.** Have `helper` run `sminos spawn sub - <<< "wait"`. In the first session's Peers, `helper`'s row gains a disclosure reading `(+1)`. Open it: `sub` is a row beneath `helper`. Nothing of `sub`'s own level is read until its disclosure is opened.
3. **Reading and typing in the panel.** Choose `helper` in the list. Its conversation is in the panel and streams. Type "what are you doing?" and send: the words appear in `helper`'s conversation as a prompt of the person's, with no sminos frame around them, and its answer streams in the panel.
4. **A cloud peer.** From a session on a Mac, `sminos spawn far - --on <vm> <<< "say hello, then wait"`, on a VM whose sminos has S1. Within 3 minutes of the command's own line, `far` is under Started with the VM's name. It opens in the panel, and a typed message is answered there. On the Mac, `sminos list --org --json` shows `far`'s row with `origin.spawnerSession` equal to the Mac session's id and `by_machine` the Mac's name.
5. **Another Mac's session.** In MAWS on one Mac, open a session of the other Mac that has spawned a seat there, once with a terminal session as the spawner and once with a session MAWS runs there. In both, its Peers tool lists the seat; it opens, and a typed message is answered.
6. **What the panel's input does with a command and with a consent sentence.** In `helper`'s drill-in, `helper` being a terminal's session, type `/compact` and send: `helper` compacts. Type a command `helper` runs itself, and send: it runs, as when typed in its tab. Type `/model` and send: nothing is sent, and the panel says where the model is chosen, with Open in tab. Type the consent sentence a permission card would write, and send: `helper` receives it as plain words and no approval is made.
7. **Open in tab.** Press Open in tab: a tab of `helper` opens. With that tab open, the panel's drill-in shows "Open in its tab" with Go to tab, and no conversation.
8. **Stopped, from the panel.** Stop `helper`'s process and wait until `sminos list` reads it `stopped`. Its row reads Stopped; it opens to its conversation with no Edit on any bubble and no Restore files on any receipt. Type `/compact` and send: nothing is sent, the draft stays, and the panel says to send a message to wake it first. A typed message wakes it; it answers in the panel, and `sminos list --json` still shows it with `kind` `seat` and the same `thread`.
9. **The wake never stops work, and never takes a seat over.** Give `helper` a long task, and send to it from the panel through the wake while its turn runs (the panel made to believe it stopped, by a listing read before it started). The turn is not stopped and runs to its end; the message reaches it at its next tool round, as a message typed into a working session does, without interrupting it. And the other way: with the panel showing `helper` as running, stop its process and send at once, before any new read: no engine is started for it by MAWS; the message goes by the wake.
10. **Stopped, from the tab.** With `helper` stopped, its drill-in says beside Open in tab that typing there restarts it in MAWS. Open the tab: the same sentence is above its composer. Type there: MAWS runs it, and its row in `sminos list` is no longer a thread.
11. **Ended.** `sminos retire helper`. At the next read it is under Ended and no longer under Started. It opens read only in the panel. Open in tab: the tab shows "Ended" and has no input, and nothing starts an engine for it. The same holds when `helper` is retired while its tab is already open, and when it is retired a moment before the owner types there, with no read in between and with the Peers tool closed: the send is refused. So is a route switch from that tab's Session Info: no engine is started. A retired cloud peer leaves the list once its machine has withdrawn its listing (M5).
12. **Who sees what.** On one Mac with two members able to sign in: a private session of another machine that member A holds a listing of and member B does not is a peer in A's Peers, and in B's it has no row and is in no count. Switching from A to B with the tool open clears it at once. With A signed in and the peer's conversation open in the panel, withdrawing A's share closes the conversation and removes the row without A doing anything. With a real sminos in which a spawner was made private after it spawned, the seat's Peers shows R8's one line and the spawner's alias appears nowhere in the window.
13. **Two machines, one session id.** With a listing in which a seat on a cloud machine names its spawner on the Mac, and the cloud machine itself holds a session with the same id as that spawner: the seat is under neither session's Started, and its own Started by is R8's one line. The same with a seat whose own id a second machine holds. A seat that names a spawner's id and a machine, where that machine has no such row and another machine has one, shows the one line and is under nothing; so does a seat that names an id and no machine, whose own machine holds no such session. A peer is opened only on its own machine: with that machine's listing absent there is no row, and no other machine's session is ever opened in its place.
14. **The listing cannot be read.** With `MAWS_SMINOS_CLI` naming a command that exits non-zero, the tool says the peers could not be read, with a way to try again; when the command works again the list returns by itself. With a sminos older than S1, the tool says sminos needs an update.
15. **What it costs.** With no Peers tool in view in any window for five minutes, MAWS starts no `sminos list`, and the same after the app quits with the tool in view. With the tool in view and nothing changing for five minutes, it starts at most three. With a drill-in open and then the panel collapsed, this window holds no watch of the peer unless a tab of it is open.
16. **A message whose fate is late or unknown.** A send the port leaves unconfirmed shows above the input until its fate arrives; a late refusal shows there with its words, and its Send again goes by the route as it is then: with the peer stopped meanwhile, by the wake, and no engine is started. A wake's message whose peer is woken by something else stays shown as recorded until the message itself is in the conversation. A wake whose command runs past its bound shows "It may already be on its way", and no second command is started until the person chooses Send again.
17. **A wake reaches only the session it was typed to.** With `helper`'s drill-in open and stopped, retire `helper` and fill its seat with a new session, then send from the still-open drill-in: nothing is delivered to the new session, and the panel shows sminos's refusal. With a stopped thread that has no seat and is gone from this Mac before the Send, while another machine holds a session of the same id: nothing is recorded for that machine either.
18. **Find** (when the UX wave's transcript keys are on master; otherwise recorded as not yet checkable). With focus in the drill-in's conversation, ⌘F opens find over that conversation. With focus elsewhere in the side panel, ⌘F does what it does today.
19. **A session MAWS runs, released** (when tickets 711 and 974 are on master; otherwise recorded as not yet checkable). A released peer reads Stopped; a message typed to it in the panel restarts it and is answered; one engine process of it runs.

## Execution

**Verification.** This document has had three independent spec reviews, whose findings are built in or bounded. There is no fourth. The execution section having more than one milestone, it gets the `doperpowers:adversarial-reviewer` agent's buildability review, run by the landing session; M0's spike and each milestone's review check what the spec reviews left. The MAWS branch is reviewed at its end by doperpowers:review-code at the xhigh rung, the multi-lens panel with one binding verifier: the work shows one member what a machine can read, and sends a person's words into sessions other than the one on screen. S1's pull request is reviewed at the high rung in doperpowers, because it changes what a session's provenance says, what a listing discloses and whom a send can reach.

**Constraints that bind every milestone.**

- **D-1.** The engine is not patched. Nothing here changes the engine's wire.
- **X2.** `peers.*` is the only addition. Its commands move `WIRE_MINOR` once, in M1, with the regenerated manifest and fingerprint (`pnpm wire:manifest`); a later milestone that needs another shape says so under Interfaces and moves it again. No other machine's app calls them: the window commands are graded `client` and the main-only ones `internal`, so none is by-effect and `src/endpoint/by-effect.ts` gains no row (its test refuses a row for a command that is not by-effect). *As built in M1:* `WIRE_MINOR` 75. *In M4:* `peers.send` and `peers.seen` moved it again, to 78 on master (`e2c77e993`); `peers.wake` and `peers.receipt` are main's and outside the machine wire.
- **Nothing of the machine's listing reaches a window unprojected, and no window names a session to sminos.** Every `peers.*` command that `mawsd` answers is one of the namespace's `mainOnlyCommands`, and its change event one of its `mainOnlyEvents`. Every command a window may send takes an `appSessionId` and nothing else that names a session. A test in M1 fails if a window can invoke a main-only one.
- **MAWS writes nothing of sminos's itself.** It runs `sminos list` and, in M4, `sminos send`. It parses no log and edits no file under `$SMINOS_HOME`; the one file fact it uses is a `stat` of the `session-records` directory, and a missing directory only means the stamp never moves.
- **The command is run as the board's is:** located by `locateCommand`, with no shell, with the parent session's variables removed, with a bound on its output (32 MiB) and its time (60 seconds for `sminos list`, 30 for `sminos send`), and never from the `PATH`. *Why 60 for the listing:* M0 measured the live listing at 11 to 32 seconds of wall time on a MacBook at a load average near 175 (question 7); at 30 seconds a heavily loaded Mac would read as a failure.
- **No test reaches the owner's sminos.** Tests name a scripted command through `MAWS_SMINOS_CLI` and a scratch `SMINOS_HOME`; `sminosHome`'s guard stays.
- **Fixtures of rows are recorded from a real sminos that has S1**, on a scratch home, and then scrubbed: no alias, machine name, path, owner or text of a real session. A hand-written row may stand in only for a shape sminos cannot be made to produce on one machine, and the test that reads it says so. No address, host name or email is committed.
- **No milestone edits the acceptance section.** A bound or an item a milestone finds out of reach stops that milestone and goes to the landing session, with the measurement.
- **Copy** follows `docs/doperpowers/specs/2026-11-16-word-cut-design.md`, "The pattern"; the strings are under Interfaces. **Light theme, tokens only.** A bare ticket number after `#` in a renderer source file reads to the tokens guard as a colour: comments say "ticket 711".
- **Gates.** Each MAWS milestone ends green on `scripts/ci-gate.sh <worktree> --gates static,unit,probes`. A milestone that touches the renderer adds `e2e:desk-web`. Electron e2e groups run on the Mac lane through the dispatching session, never on the development MacBook, and so does a typecheck there. A failing check the base already shows is logged and not chased.
- **Order.** S1 starts at once and M0 runs with S1's sminos, from its branch if it is not released. M1 needs S1's version to exist. M1, M2, M3 and M4 follow in order.

## Plan of Work

### S1 — sminos publishes the edge where it is missing, safely and in order, and takes a guarded send (doperpowers)

- **What exists at its end.** Design §13's four parts, in one plugin release: a seat spawned with `--on` lists its spawner's session id and machine on every machine that carries its project, once the VM's endpoint knows the spawner's audience, and until then names it nowhere that leaves the VM, the endpoint's signed attestation included; `sminos list --org --json` gives the edge its `joined` would publish now, an unknown audience withheld; every row carries `first_joined`; `send --session` refuses a target another session fills, and `send` prints its message's id.
- **What it touches.** `sminos/skills/sminos/scripts/sminos.py` (`spawn_provenance`, `spawn_fresh`'s `asked` branch, `joined_fields`, `published_provenance`, `member_json`, `_member`, `_send`, `find_target`'s caller, the parser), `sminos_uplink.py` (the origin in the member frame), `sminos_audience.py` (a way to tell a known audience from none, and the machine nulled with the session), sminos's tests, its SKILL.md and help where they describe what a spawned session records, what `list --org` shows and what `send` takes, and the plugin's version.
- **Interfaces.** Produces the row fields M1 reads (`origin.spawnerSession` as published, `by_machine`, `first_joined`), the version M1's floor names, and the command M4 runs. *As built* (doperpowers pull request 750, first at `6d3851297`, released as sminos 1.82.0 since ticket 711's pull request took 1.81.0; the second pull request on branch `sminos-send-session`, 1.83.0):
  - `by_machine` is on every row, a string or null, null whenever `origin.spawnerSession` is; in the `joined` it is a top-level key beside `origin`, and in the record `spawnerMachine`. A spawner id is recorded only together with its machine.
  - `first_joined` is an ISO time with milliseconds, or null.
  - `find --json` also gives the published edge.
  - The audience helper is `sminos_audience.known_audience_of(sid, held, elsewhere)`.
  - `send --session <id> <target> <msg>`: exit 0 when accepted, a held message included (as a plain send); exit 4 refused, with nothing recorded; exit 2 for usage (a malformed id, `--wait`, a `codex:` target). `--session` also accepts a session that is not a thread when it names the target itself, so a released session's held path is unchanged.
  - Every `send` that records a message prints `id: <8 hex>` as its last line of standard output, whatever its exit; it is the id the message's frame carries. It is last because the board reads the first line.
- **Decisions.** Design §13. A request without a whole session id records what it records today. Part (b) changes `--org` alone: `list` without it, and `--here`, keep the record's value for the person at the machine. The helper that says whether an audience is known is new; `audience_of`'s answer for its present callers does not change. `first_joined` is a string in the form sminos's other times take. `--session` without a match exits as `send`'s other refusals do and writes no event. The place of `by_machine` in the `joined` is S1's to choose outside `origin`; MAWS's relay carries a `joined`'s other fields as it finds them.
  - *Two pull requests* (the landing session's answer to open question 4, 2026-12-04): parts (a) to (c) in one, which M0's fixtures and M1's version floor wait for; part (d) in a second, which only M0's fourth question and M4 need. Each bumps sminos's minor when it lands. Splitting also keeps (d) apart from doperpowers ticket 711's branch (`sminos/lane-hold`), which edits `_send` and `member_json`/`_member` too.
  - *Beside ticket 711.* (d) does not fold the released hold into `_send`'s refusal paths: a plain send to a released member stays held, exiting 0 with its `held:lane` line, as 711 pins with a test (Decision Log 48). S1's edits to `_send`, `member_json` and `_member` stay narrow, and are written after reading that branch; whichever of the two lands second merges the other and takes the next minor.
  - *The real-`mawsd` checks* (the third and last tests below) are runs, not doperpowers tests: doperpowers' CI has no `mawsd`. They run once, from a detached MAWS worktree with S1's sminos on a scratch home, and are recorded in the pull request. The doperpowers tests pin the half sminos owns: the origin in the member frame sminos sends its endpoint is null while the audience is unknown.
- **What it does not touch.** The record's owners, proofs, principal and inference; the request's shape; `by`; `resume`; the wake and the hold.
- **What it proves.** Acceptance 4's last sentence, the sminos half of 12's last, and 17's sminos half. Tests pin:
  - a seat asked for with a session id publishes the id and the machine, and one asked for without publishes neither;
  - a VM seat whose spawner is private on the Mac, at a moment when the VM's endpoint has given no audience for that spawner, publishes null and lists null; once the endpoint gives an audience that contains the seat's, both are published; once it gives one that does not, both stay null;
  - the same case read at the far side of a real `mawsd`, after its policy cache has been rebuilt: the signed event as it leaves the machine carries the spawner's id nowhere, its attestation's origin included, while the audience is unknown. The test reads the signed event; that relay and attestation succeeded is not the assertion;
  - a local row under `--org` whose spawner was made private after the spawn reads null, and reads the id again once the audiences agree; the same row without `--org` keeps the id;
  - of two seats, one joined before and one after the first's ownership was restated, the first has the earlier `first_joined`;
  - `send --session` to a seat retired and filled again since delivers nothing and exits refused; to the session that still fills it, delivers; `send` prints the message's id;
  - `send --session` for a seatless thread of this machine that is gone, while a member of another machine holds the same session id in a project known here, records nothing in any log and exits refused.
  - A seat whose spawner is on another machine still relays and attests through MAWS's endpoint (run once against a real `mawsd`, recorded in the pull request).

### M0 — The facts not yet observed (a spike; its deliverable is knowledge)

Each question is answered on real machines before the code that rests on it, with the verdict written into the section named. No answer changes an acceptance item or a bound in one: where a question finds work missing or a bound out of reach, M0 writes what it found and reports to the landing session.

1. *Does a cloud seat open and take typed words today?* On a devcloud VM running an enrolled `mawsd`, spawn a seat and open it from a Mac's MAWS as a tab. **If it lists, streams and answers:** acceptance 4 needs nothing more of the lane A path. **If not:** write what is missing under "What exists", add a milestone before M5 that builds it, and report its size.
2. *Does another Mac's seat reach this Mac with its spawner's id?* Spawn a seat from a session on the other Mac and read `sminos list --org --json` here. **If not:** find why its record was not final at its `joined` and add the repair to S1.
3. *Does a stopped thread of another machine read?* Open one from the sidebar. Write what its pane shows into §10's third row.
4. *What does a guarded `sminos send` do, as the person at this Mac?* On scratch threads of this Mac, with and without an endpoint: to a stopped thread (does it wake; the command's exit and output; where the message's id is printed); to a thread in the middle of a long turn (the turn must run to its end); to a thread the machine does not wake (the exit, the reason); what it prints when its delivery is the endpoint's; and whether the delivered message carries its id into the conversation MAWS draws. Written into §9 and into M4's Decisions as the table M4 classifies by. **If a live turn is ever stopped:** M4 does not start, and it is reported.
5. *How soon does a cloud seat become showable?* From the spawn's own line: when the VM's endpoint lists the seat to the Mac, when the VM's endpoint knows the spawner's audience so that the edge is published, and when the Mac's copy of the log has it. **If the three together pass two minutes:** it is reported with the measurements; acceptance 4's bound is not M0's to move.
6. *Do the signals arrive?* Confirm that a spawn on this Mac moves the `stat` of `$SMINOS_HOME/session-records`, that the new session's record reaches main's mirror, and that a cloud seat's listing reaches main, each with its delay from the spawn. **If the stamp does not move:** it is dropped; the arrival signal carries the same case, and no bound changes.
7. *What do the reads cost?* On both of the owner's Macs: wall time, CPU and size of the live listing and of the history read, three runs each. **If the live listing costs over 2 seconds of CPU:** the time signal alone is lengthened, to at most 300 seconds, since no acceptance item rests on it once arrivals are signalled; anything else is reported.
8. *Does `--state retired` give this Mac's ended sessions that a person opened?* **If it leaves any out:** the history read uses `--all`, filtered to this machine.

**Answers so far** (2026-12-04):

- *Question 2: yes.* A seat spawned on the mini by a seat there reached this MacBook's `sminos list --org --json` with `origin.spawnerSession` equal to its spawner's id, under a minute after the spawn; nothing is added to S1.
- *Question 3:* not yet observed (it needs a stopped thread of another machine opened in the owner's app); read as code, the listing stays and its transcript is served by that machine's plane (`src/endpoint/rl10/members.ts:149-156`). Observed in M5.
- *Question 6:* the stamp moves; the record reaches MAWS's index about 20 seconds after the spawn under heavy load (§5, the stamp).
- *Question 7:* this MacBook, at a load average near 175: the live listing 2.2 to 2.6 s of CPU, 11 to 32 s of wall time, 240 KB; the history read 2.1 to 2.2 s of CPU, 6 to 8 s, 1.3 MB. The mini, lightly loaded: the live listing 1.85 s of CPU, 1.9 s of wall time, 476 KB; the history read 1.9 s, 2 s, 1.46 MB. Again on this MacBook at a 1-minute load near 20: the live listing 1.6 to 1.8 s of CPU, 1.8 to 2.3 s of wall time. At ordinary load both Macs are under the 2-second line, so the time signal stays at 120 s; the listing's bound moves to 60 s, because a loaded Mac is a real case (§5, Constraints; the landing session's ruling). Acceptance 1's 30 seconds is not moved; on a Mac as loaded as this one a read alone can take most of it, and M5 measures it.
- *Question 8:* `--state retired` stands (§5).
- *Question 1, without the app's window* (the landing session's ruling: the owner's running app is not driven). On a fresh leased devcloud VM running an enrolled `mawsd`, a seat spawned from a session on this MacBook with `--on` was a `seat` thread on the VM; it was in this MacBook's `sminos list --org --json` within seconds of the spawn's line; and the VM's endpoint held a signed listing of it about 30 seconds after, with this Mac's app already subscribed to that endpoint. Nothing on the path was found missing, so no milestone is added. That it opens as a tab, streams and answers is M5's to observe. A machine enrolled moments before makes `--on` wait (here about four minutes) until it has read the spawner from the project's log; sminos says so and waits by itself.
- *Question 5:* with S1's first pull request (`6d3851297`) on the VM, from the spawn's own line: the VM's endpoint listed the seat within 8 seconds, the VM published the edge within 22 seconds (`origin.spawnerSession` the Mac session's id, `by_machine` this Mac's name, `first_joined` set), and this Mac's copy of the log had it within 27 seconds. Well inside acceptance 4's three minutes; the spawner here was a session whose audience the VM's endpoint already knew. The VM is down.
- *Question 4* (S1's second pull request at `6c67575f9`, scratch seats of this MacBook, as the person at it; the full table is in M4's Decisions):
  - To a stopped thread, with this Mac's endpoint: exit 0; stdout `recorded <machine>/human:<n> for <alias>; the endpoint decides its delivery`, then `id: <8 hex>`; the thread woke and the message entered about 17 seconds later.
  - To a thread in the middle of a long turn: exit 0, the same two lines. The turn was not stopped and ran to its end; the message arrived during it, at its next tool round, as a note the model read and answered before going on. (Acceptance 9 is amended to match, Decision Log 49.)
  - To a live idle thread: exit 0, the same lines; delivered within a second.
  - To a seat retired and filled again, by the old session's id: exit 4, stdout empty, stderr `sminos: no send: session <id> does not fill seat <seat>, which holds <id>; nothing was recorded`; nothing reached the new occupant or any log.
  - With no endpoint (a scratch home): exit 0, stdout `sent to <seat> (woken)`, then the id line; the command woke the thread itself.
  - On an enrolled Mac the command never says woken, delivered or held for a thread: every accepted send is *pending* until its receipt. No live turn was stopped, so M4 may start.

It also records the fixture rows M1's tests read (`src/shared/peers/fixtures/`), from S1's sminos on a scratch home. It ships no product code. *As run:* M1's executor records those fixtures and commits the scrub script beside them, from S1's branch once its first pull request is pushed, so M1 starts while the machine questions wait for their machines.

### M1 — The read: the machine's listing in the daemon, and the reader's projection in main

- **What exists at its end.** Main answers `peers.list` for an `appSessionId` with that reader's spawner, spawned sessions and each one's count of its own, projected by §3, resolved to targets and stamped with a revision. `mawsd` keeps one listing for the machine, read by §5's table while main or another reader holds it, and offers it in process to another reader. Nothing draws it yet.
- **What it touches.** `src/shared/peers/` (new: `model.ts`, `derive.ts`, the fixtures); `src/shared/ipc/schema/peers.ts` and `src/shared/ipc/names/peers.ts` (new) with the registry; `src/services/peers/` (new: the listing service, its reads, its stamp, its holds by client, its registration) and `src/services/spine-root.ts`; `src/mawsd/` where a client's end reaches the services; `src/main/peers/` (new: the projection, the revision, the hold it keeps in `mawsd`, the arrival signal) and main's replay of its watches; `src/endpoint/by-effect.ts`; the wire manifest; `docs/charter.md` ("The charter's entry").
- **Interfaces.** Produces everything under Interfaces but the renderer's part, `thread-standing`, the send seam's and `TranscriptSlot`'s options, `peers.standing`, `peers.wake` and `peers.send`. Consumes `locateCommand`, the board's runner and environment helper (shared rather than copied where the move is small), main's mirror of the spine's records, main's `rows()` and its change, main's remote lane B records, and its org session.
- **Decisions.** §1 to §5.
  - *Across the process boundary.* Main reaches the service by five commands only main may send (`peers.listing`, `peers.fresh`, `peers.history`, `peers.hold`, `peers.dirty`) and hears one event only main hears (`peers.listingChanged`). `mawsd` keeps a hold against the asking client's ref and releases it at that client's end. Main asks for its hold again each time `mawsd` streams again. Main keeps the hold while at least one window watches and lets it go with the last, and at a window's close.
  - *The local join* is made in main from the mirrored records, by a map from each record's engine id and continued ids to the record, rebuilt as records change. Nothing asks the daemon for one record by engine id.
  - *The service's* states and transitions are §5's table and nothing else; a read is identified by a counter so a late one never replaces a newer. A row is validated as it is read and one that does not parse is skipped; unknown fields are kept for the in-process reader. A listing that is not a JSON array, a non-zero exit, a run past its bound, a missing command and a sminos below S1 are the five failures.
  - *The projection* runs on every `peers.list`; nothing of it is kept across revisions. A row with no `session` (a vacant seat) is no peer. A machine name that maps to no ref, or to more than one, drops its rows.
  - *The version floor* is the sminos version S1's first pull request releases, one constant beside the service. S1's number is settled when it lands (other branches take minors in between), so M1 writes the number S1's pull request carries at M1's start and the landing session's rebase of S1 moves the constant with it.
- *As built* (M1's report, `.doperpowers/sde/…/task-3-report.md`, has all nineteen decisions; these are the ones later milestones meet):
  - *A target is a full address, `<ref>/<id>`, for every peer, this Mac's included.* One answer carries peers of several machines, and the client's addressing would otherwise put the one machine a command went to before every id. `Peer.target` is opaque to the addressing walk. The router answers `peers.list`, `peers.watch` and `peers.touch` in main for a session of any machine (`PEERS_HERE_FOR_ANY_MACHINE`, as the browser tool and Save As do).
  - *The version* is read from the `plugin.json` beside the located command (sminos has no `--version`); one that cannot be read is `too-old`.
  - *A spawner absent from a row's origin* is a terminal's spawn (no spawner); *present and null* is `withheld`.
  - *The history read* is also made when the shown session is this Mac's and has no live row, so the seats spawned before a `/clear` stay on the earlier record's Peers (§4).
  - *`peers.changed` sets `reader`* only when what the reader may see could have shrunk.
  - *The endpoint* nulls a `joined`'s top-level `by_machine` wherever it nulls `origin.spawnerSession`, in the relay and in what it attests (S1's review; `src/endpoint/rl10/log-relay.ts`).
  - Main asks for its hold again itself each time `mawsd` streams; `mawsd` already ends a client's hold at its connection's end.
- **What it does not touch.** The renderer; the endpoint's listings; `rows.ts` beyond reading it and hearing its change.
- **What it proves.** Acceptance 12's projection half, 13, 14's failures and 15's first two sentences. Tests pin:
  - *the derivation, over recorded rows:* an edge only through `origin.spawnerSession`; with `by_machine`, the spawner is looked for on that machine alone, and without it on the seat's own alone; a spawner's id, or a seat's own, that the listing shows on two machines gives no edge and puts the seat under neither; a row of the id on a machine the edge does not name gives no edge; a hand-off's `former` finds the spawner and a `/clear` does not; a peer in another project is found; the order by `first_joined`, then `seat.created`, then alias.
  - *the projection:* a row of another machine with no held listing gives no row and no count; the same listing gives member A the row and member B nothing; an answer worked out before a member change, or before a share was withdrawn from the same member, is stamped lower than the raise and is dropped; a share granted raises the revision and the next answer has the peer; a published null, a spawner that fails the projection and a spawner with no row on its machine give the same `withheld`; a recorded row from a real sminos whose spawner was made private reads `withheld`; another machine's session that MAWS runs there, found by its `appSessionId` through main's remote record, has its spawned seats in its answer.
  - *the target:* two machines with one session id each open their own; with the intended machine's listing absent there is no row; with it held and the machine offline the target is still the intended machine's.
  - *the service, with a fake clock:* a read finishes at t; a stamp signal at t+2 s starts a read though the kept listing is under 10 seconds old; a turn end during that read queues exactly one more; the trailing read 5 seconds after a signalled read; an arrival whose session is in no row reads again 15 seconds later, once; with the time signal off, a seat of another machine whose spawner is null in the first two reads and published in a later one is found within three minutes, and the 20-second reads stop at three minutes for one that never is; a fresh read asked while a read runs answers from a read started after the ask, and one asked with no hold reads and leaves nothing running; a failed read and the next good one each say they changed; no command while nobody holds the service; the history read only for a local spawner in no live row, and not twice in ten minutes.
  - *across the real boundary, with a real `mawsd`, a real main-side client and a scripted sminos:* a held service reads and main's projection has the peer; a record that reaches the mirror after the listing raises the revision and the peer appears with no new command; after the client's connection ends, no command starts; after `mawsd` restarts, main's hold is back and a read runs.
  - *the wall:* a window that invokes any main-only `peers.*` command is refused `forbidden_sender`, and no window command's schema has a field that names a session other than `appSessionId`.

### M2 — The Peers tool: the list, its disclosure and its states

- **What exists at its end.** The Peers tool is in the "+" menu and the surfaces menu after Agents. It lists the shown session's peers with their states, live for the ones MAWS knows, opens a row's own level on demand, and keeps the Ended fold. Rows do not open a conversation yet.
- **What it touches.** `src/renderer/src/tools/peers/` (new: the tool and its handle, the list, the row, the store, the opened-rows store, the copy); the app's registration block where the agent tools register; `src/renderer/src/panel/TabStrip.tsx` (`MENU_ORDER`), `src/renderer/src/panel/SurfaceRow.tsx`, `src/shared/keymap/actions.ts`, `src/main/menu.ts` and `src/renderer/src/app/shell-actions.ts` for `surface.peers`.
- **Interfaces.** Consumes M1's. Produces `peersTool`, `PeersParams`.
- **Decisions.** §5's holds, §6, §10's rows. The handle is modelled on `SubagentsHandle`: its view state belongs to one session and resets when a pinned tab's session changes. The store keeps one answer per shown session and per opened row; it holds the highest revision it has heard, drops an answer stamped lower, and re-asks on a raise only while the tool is in view. A raise that says the reader's view could have shrunk empties the store at once; any other leaves it drawn until the new answers replace it. The row and its disclosure are two controls, as `AgentRow`'s are. A level is asked for when its disclosure opens and forgotten when it closes.
- *As built* (M2's report, `task-4-report.md`, has all eighteen decisions): the body holds `peers.watch` while the tab is in view and asks only once the watch has landed (a `not-watching` answer watches again once); Try again sends `peers.touch` before it asks, since the service keeps a failed read ten seconds; a turn end of the shown session is sent as `peers.touch`; a disclosure draws only spawned sessions that have not ended, and the spawner's row has none; a peer that reads waiting with no request held here says "Needs you" with no disc; `surface.peers` takes no rebinding while build F may run. For M3: `PeerRow`'s `onOpen?: (peer) => void` is the row's open hook, which `PeerList` passes to every row; `PeersHandle` holds view state only; `PeersParams.peer` is declared and not yet handled; the store's entry points are `usePeers`, `showPeers`, `showLevel`, `keepLevel`, `retryPeers`, `touchPeers`. After its review: a raise from `reader` above the last processed drops every answer stamped below it, tracked apart from the highest heard; "in view" is `ctx.visible && useShown()`; the turn-end refresh follows the session's digest phase from busy to settled (a terminal session with no bridge gets none, and its spawns still arrive by the arrival and stamp signals); a row's machine is compared with the shown session's at every depth.
- **What it does not touch.** The Agents tool; the session card column; the sidebar.
- **What it proves.** Discovery: acceptance 1's first sentence, 2, 11's first two sentences, 12's switch, 14 and 15's first two sentences, with a scripted command; and, with rows recorded from a real two-machine listing and a held listing, that another machine's peer is listed. Tests pin: the order of Started; the fold; `(+N)` and a level opened and closed; no level read before it is opened; the row's state from MAWS's own state; an answer stamped below the heard revision is never drawn; a raise with `reader` set empties the list before the next answer, and one without leaves it drawn.

### M3 — The drill-in, the peer input and Open in tab

- **What exists at its end.** A row opens the peer's conversation in the panel under the action policy of §7; the owner types to a running peer, a command included, through the boundary of §8, and stops its turn; no send from the panel can acquire a thread; Open in tab opens its tab, where an ended peer has no input and a stopped thread's hand-off is announced; find reaches the drill-in.
- **What it touches.** `src/renderer/src/tools/peers/` (the drill-in, the boundary, the message lines); `src/renderer/src/transcript/view/` (the option of `TranscriptSlot`, and what it withholds); `src/renderer/src/composer/submit/send-human-prompt.ts` and the ports, for the no-acquire rule; `src/renderer/src/composer/PendingSends.tsx`, for a Send again its mount can replace; `src/renderer/src/sessions/` (new: `thread-standing.ts`) and `src/renderer/src/ipc/client.ts`, which asks it; the session pane's composer area for the two notices; `src/main/peers/` and the schema for `peers.standing`; `src/renderer/src/side/card/store.ts`'s shown-thread seam, widened to take a peer if it does not already; `src/renderer/src/transcript/keys.ts`, when it is on master.
- **Interfaces.** Consumes `TranscriptSlot`, `sendToSession`, `sessionControls`, the lane A store's state, `neutraliseGrant`, `useCantRead`, `PendingSends`, `openListed`, the layout's `openSession`, the port's `compact`, lane A's `commandRoute`. Produces `sendToPeer`, `markThread`, `standingBeforeStart`, `peers.standing`, `HumanPromptOptions.acquire`, `PendingSends`'s `sendAgain`.
- **Decisions.** §7 to §10.
  - *The boundary* is the only function in the tool's folder that calls `sendToSession` or `peers.wake`, and the Send again the panel hands to `PendingSends` calls the boundary. A test fails on a second caller in the folder, and another on a pending line in the panel whose Send again reaches a port by any other way.
  - *The no-acquire rule* is an option of the human send, honoured at the two places `sendHumanPrompt` would acquire: with it, the answer is a refusal that says the session is not running, and nothing is started. The boundary sets it for every peer that is a thread, on this Mac and on another machine.
  - *Whether a thread's bridge drives it now* is read from the lane A state's `bridge`, for a session of this Mac and of another machine alike; a listed row is not taken as driven because it is listed.
  - *A command* is handled in this order after step 1: for a thread no bridge drives, on this Mac, it is not sent and nothing is woken; otherwise it is classed by the function the port itself uses (`commandRoute` for lane A), and a command with a control goes to that control on the peer's port (`compact`), a chooser's is answered in the port's words with Open in tab, and everything else goes to the port's `send` unchanged (§8).
  - Until M4, the wake's route answers "Stopped" with no input.
  - *The standing* is asked in the renderer's command client, before it sends any of the launching commands the renderer lists (`LAUNCHES`), for a marked session with no running engine process only; a fork is exempt, and the dev-only launcher is guarded like the rest. `peers.standing` is answered from a fresh read (`peers.fresh`) made for that ask: `ended` for a row that reads retired or gone, and for a marked session the read has no row of; `stopped` or `live` by its state; `unknown` when the read failed. For an unmarked session it adds no call. Marks last for the window's life.
  - The draft belongs to the peer it was typed to and survives Back. A send in flight is not sent twice (the quick reply's guard is the model). A peer that leaves the window's answers closes its drill-in (§3).
  - The find case is built here if `src/renderer/src/transcript/keys.ts` is on master when M3 starts; otherwise it is recorded under Progress as waiting for it, with acceptance 18.
- *As built* (M3's report, `task-5-report.md`): `peers.standing` is owned by main and so outside the machine wire; `WIRE_MINOR` does not move. `acquire: 'never'` answers STARTING while a launch is in flight and NOT_RUNNING otherwise, and the boundary re-routes on NOT_RUNNING only. The wake's stub is `wake()` in `tools/peers/boundary.ts`, answering Stopped (or the stopped-command line). `PeerSend`'s pending key is `DeliveryKey | null`; M4 widens it for a message's id. A chooser's command is refused only on a bridge-driven port; on lane B every command goes as typed, as the tab's composer sends it. `sendToPeer` takes an optional `client`; `stopPeer` is in the boundary. The read-only mount draws a waiting request as a line with no answer controls and withholds Fork, rewind, Edit and Reply/Message on subagents. Drafts live on the tool's handle.
- **What it does not touch.** The composer's own send path beyond the option; `acquireSession` and the route switch themselves, which the client's guard covers without a change to either; the notification reply's path in main; the transcript's rows.
- **What it proves.** Acceptance 1's last sentence (the inverse edge, from the spawned session's tab), 3, 6, 7, 8 without its last sentence, 9's second half, 10, 11, 12's third sentence, 15's last sentence, 16's first sentence and 18. Tests pin:
  - *the boundary:* a consent sentence reaches the port neutralised and creates no approval; on a real lane A port, `/compact` typed to a running peer calls the port's `compact` and the peer compacts, a command the session runs itself goes by the port's command path, and `/model` sends nothing and says where it is chosen; on a lane B port, `/compact` goes as the composer's would; `/compact` typed to a stopped thread of this Mac reaches nothing and wakes nothing, the stopped case being decided before any dispatch.
  - *no take-over from the panel, with no listing read in between:* the panel shows a thread as running and its record's holder becomes none; a send starts no engine and is answered as not running. The same for the Send again of a message refused late, after the peer stopped.
  - *the action policy, on a real editable bubble and a real file receipt:* no Edit and no Restore on a read-only mount; none on a live mount; an edit started elsewhere never targets the peer from the panel; opening a file from the peer's conversation names the peer's session.
  - *the tab's guard:* a send after Open in tab on an ended peer starts no engine and the tab has no input; on a stopped thread the notice is shown and the send acquires; a peer retired a moment before the send, with the kept listing still saying stopped and under 10 seconds old, is refused; a route switch from an ended peer's tab starts no engine; a peer that stops while its tab is open shows the notice; an unmarked session, and a marked one whose process runs, are sent to with no `peers.standing` call; a listing that cannot be read refuses a marked session's start; every name in the renderer's list of launching commands is either guarded or named as exempt with its reason, and the test fails on a name that is neither.
  - *the guard, on each side of the boundary (its case across a real `mawsd` was deleted as a repeat of these):* a thread retired after the last listing was read and before the send is refused, from a read made for the ask, with nothing held (`src/main/peers/peers.test.ts`, "answers from a read made for the ask, never the kept listing, and holds nothing…"); `mawsd` answers a fresh read asked while another runs from one started after the ask (`src/services/peers/service.test.ts`).
  - *the rest:* a late refusal of an unconfirmed send shows with its words; the drill-in draws no conversation while a tab of the peer is open; the transcript is unmounted when the tool leaves view; a withdrawn share closes an open drill-in and unmounts its transcript; focus in the drill-in's transcript answers it to find, and focus elsewhere in the panel answers none.

### M4 — Waking a stopped thread of this Mac

- **What exists at its end.** Typing to a stopped thread of this Mac wakes it through sminos; it stays a seat; its answer streams in the panel, and what is typed next goes through its port. A wake reaches only the session it was typed to.
- **What it touches.** `src/services/peers/` (the send), `src/main/peers/` (the wake's check), `src/shared/ipc/schema/peers.ts` (`peers.wake` and `peers.send`, with their own `WIRE_MINOR` move), `src/endpoint/by-effect.ts`, `src/renderer/src/tools/peers/` (the boundary's wake route, its states and the receipt).
- **Interfaces.** Produces `peers.wake`, `peers.send`.
- **Decisions.** §9. A window sends `peers.wake` with the target and the text. Main finds the record by the target in its mirror, takes its engine id, and refuses unless the kept listing has that session as a row of this Mac with `thread` set that passes this reader's projection; then it sends `peers.send`, which only main may send. The spine runs `sminos send --session <id> <id> <text>` with no `--wait`, which S1 confines to a thread of this machine, the text an argument of a process started with no shell, at most 64 KiB. Never `resume`, `fill` or `steer`. Its outcomes are §8's, classified by M0's fourth answer. *The floor* for the guarded send is sminos 1.84.0 (S1's second pull request, doperpowers `7f65ec72e`); below it the wake answers that sminos needs an update and runs nothing. *The table* (M0, question 4; matched by token, not by the whole sentence, against sminos 1.84.0 on doperpowers main): exit 0 with an `id:` line and either `the endpoint decides its delivery` or `sent to … (woken)` or `sent to …` or `owed behind an earlier message` is *pending* with that id; exit 0 with `held:lane` (or sminos's other held line) is *held*; exit 4 with `sminos: no send:` on stderr is *refused*, in those words; exit 2 is *refused* as a usage error and is logged as a defect of MAWS's own call; anything else is *unknown*. The receipt matcher reads the rows M0 found (§9, the receipt). *pending*, with the message's id, where sminos recorded it, whoever delivers it; *held*, with sminos's reason, where the machine does not wake it or the session is one MAWS runs, known by the `held:lane` line (or sminos's other held line) on an exit 0, never by an exit code, and never taken as sent; the parser matches the token `held:lane`, not the prose of the line ticket 711's pull request (doperpowers 755) prints, which today reads `recorded and held (held:lane): MAWS stopped the session to save memory; it gets this once MAWS runs it again`, and shows the prose as sminos's reason; *refused*, in sminos's words, the guard's refusal among them; *unknown* for a run past its bound or an answer M0's table does not name. *Sent* is never an outcome of the command: the panel reaches it only by the receipt, a prompt in the peer's conversation whose frame carries that id. Nothing is retried by MAWS. One wake per peer at a time.
- **What it does not touch.** Another machine's threads; any other sminos verb.
- **What it proves.** Acceptance 8's last sentence, 9's first half, 16's second and third sentences, and 17. Tests pin each outcome's words; no `peers.send` for a target whose row has no `thread`, is not this Mac's, or fails the projection; a window that invokes `peers.send` is refused; a scripted command that records and then sleeps past the bound gives *unknown* and is not run again; a thread woken by another message while this one is still recorded stays *pending*, and stays so when a refusal follows that the command never reports; a receipt for another message's id settles nothing. Against a real sminos on a scratch home, run on the Mac lane: a thread that starts a long turn between the panel's read and the send keeps its turn, which runs to its end, and receives the message without being stopped (sminos delivers into a live turn at its next tool round, M0 question 4); a seat retired and filled again between the projection and the Send receives nothing; a seatless thread gone before the Send, with a session of the same id on another machine, has nothing recorded for that machine.

### M5 — Acceptance on the owner's machines

Executes the acceptance section as written, 1 to 19, on a Mac build from the branch, with the other Mac and a VM for 4, 5 and the cross-machine parts of 11 and 13 once S1 is released. Each item's result is recorded under Progress with the build's commit; an item that cannot be checked yet (18, 19) is recorded as such with what it waits for. The Electron groups a touched surface belongs to run on the Mac lane.

## Concrete Steps

Run from the worktree's root unless a step says otherwise.

- The gate, at each milestone's end: `scripts/ci-gate.sh . --gates static,unit,probes` (add `,e2e:desk-web` from M2 on). Expect `GREEN <run-url>`.
- One test file while iterating: `pnpm exec vitest run src/shared/peers/derive.test.ts`. Expect every case named under M1's derivation to pass.
- After M1, `pnpm wire:manifest`, then commit the manifest and the fingerprint with the schema.
- A scripted sminos for a local run or a test: an executable that prints a recorded listing for `list --org --json`, a recorded history for `list --org --state retired --json`, and exits 0, named by `MAWS_SMINOS_CLI` as an absolute path, with `SMINOS_HOME` a scratch directory.
- Recording fixtures: with S1's sminos on a scratch `SMINOS_HOME`, spawn the cases M1 names, run the two commands, and scrub the output with the script M0 commits beside the fixtures.
- The real listing, to compare a row against the tool by hand: `sminos list --org --json | python3 -c "import json,sys; [print(r['alias'], r['state'], (r.get('origin') or {}).get('spawnerSession'), r.get('by_machine')) for r in json.load(sys.stdin) if r.get('kind') == 'seat']"`.
- Acceptance 1, by hand: in a session open in MAWS, send `Run: sminos spawn helper - <<< "say hello, then wait for me"`, with the Peers tool in view.
- Acceptance 15, counted: with the app running, `pgrep -fl "sminos.* list --org"` sampled once a second for five minutes shows no process while no Peers tool is in view.
- S1, in the doperpowers checkout: its test suite as that repository's contributing notes say, then, with a VM that has the new sminos, `sminos spawn far - --on <vm> <<< "wait"` from a session on a Mac and the listing line above.

## Interfaces and Dependencies

**`src/shared/peers/model.ts`**

```ts
/** The fields Peers reads of a `sminos list --json` row, under sminos's own names. */
export interface SminosRow {
  session: string;                 // the engine's session id; a row without one is skipped
  alias: string;
  former: string[];                // the ids it took over by a hand-off, newest first
  kind: string | null;             // 'seat' | 'interactive' | 'bg'
  opened: string | null;           // 'spawned' | 'human'
  thread: string | null;           // set: a thread sminos wakes
  origin: { kind: string; spawnerSession?: string | null } | null;
  by_machine?: string | null;      // S1: the spawner's machine, when it is not this row's; withheld with the session
  state: string;                   // busy | idle | waiting | stopped | gone | vacant | retired
  released?: boolean;              // ticket 711
  machine: string;                 // sminos's name for it
  local: boolean;
  charge: string;                  // what it works on
  first_joined?: string;           // S1
  seat: { created?: string } | null;
}

export type PeerState = 'working' | 'idle' | 'waiting' | 'stopped' | 'ended';

/** A peer as one reader may see it. Every Peer has a target. */
export interface Peer {
  target: AppSessionId;            // a local record's id, or the address of a listing held for the reader; its identity in a window
  machine: MachineRef;
  alias: string;
  worksOn: string;
  state: PeerState;                // busy, idle, waiting, stopped; retired and gone are ended
  released: boolean;
  thread: boolean;
  local: boolean;                  // it runs on this Mac
  sameMachine: boolean;            // it runs on the shown session's machine
  firstJoined: string | null;      // `first_joined`, else `seat.created`
  spawned: number;                 // its own spawned sessions that have not ended and that this reader may see
}

export type Spawner = { kind: 'peer'; peer: Peer } | { kind: 'withheld' } | null;

export type PeersRead =
  | { ok: true; revision: number; readAt: string; spawner: Spawner; spawned: Peer[] }
  | { ok: false; revision: number; why: 'not-installed' | 'too-old' | 'failed' | 'timeout' | 'unreadable' | 'not-watching'; detail: string };
```

`not-watching` (M1): `peers.list` asked while no window holds a watch; the panel watches before it lists. `revision` is main's projection counter when the answer's inputs were read (§3). `spawned` holds the ended ones too, marked by their state, in §6's order. A `Peer` carries no engine session id: a window has no use for one.

**`src/shared/peers/derive.ts`**

```ts
/** Who spawned whom among `rows`, for the session `self` names. Pure; knows nothing of readers or refs. */
export function deriveEdges(
  rows: readonly SminosRow[],
  self: { machine: MachineSelector; sessions: readonly string[] },   // MachineSelector = { local: true } | { name: string } (M1)
): { self: SminosRow | null; spawner: SminosRow | 'withheld' | null; spawned: SminosRow[] };
```

`withheld` here is a published null, or a spawner id with no row on the one machine §1 looks on. Main adds the projection's own.

**`src/services/peers/service.ts`** (the one reader, in `mawsd`; in process)

```ts
export type ListingRead =
  | { ok: true; readAt: string; sminos: string; rows: readonly RawRow[] }
  | { ok: false; why: 'not-installed' | 'too-old' | 'failed' | 'timeout' | 'unreadable'; detail: string };
/** A row as sminos printed it, every field kept. */
export type RawRow = Readonly<Record<string, unknown>> & { session: string; local: boolean };

export interface PeersListingService {
  /** The kept listing; read first when none is kept, when it is marked dirty, or when it is over 10 seconds old. */
  listing(): Promise<ListingRead>;
  /** A read that starts after this call, at once or behind the one running; needs no hold and leaves none. */
  fresh(): Promise<ListingRead>;
  /** This machine's ended sessions the live listing leaves out; at most one read in ten minutes. */
  history(): Promise<ListingRead>;
  /** Marks the listing dirty: the next read starts now, or when the running one ends. `arrival`: §5's two follow-up reads. */
  dirty(why: 'turn-ended' | 'arrival' | 'asked', session?: string): void;
  /** Keeps the stamp check and its reads running until the returned release. `interval`: also the time signal. */
  hold(holder: string, options?: { interval?: boolean }): () => void;
  onChanged(listener: () => void): () => void;
}
```

FV2's sync holds nothing: it calls `listing()` at each of its reads (at most once in five minutes, and once per change of the session set), which runs a read of its own while nothing holds the service (Decision Log 51), and takes the rows whose `local` is true. Under `--org` a local row carries no `controller`; FV2 takes the lane and the `appSessionId` from the endpoint's member.

**`src/shared/ipc/schema/peers.ts`** (X2)

Only main may send, answered by `mawsd` (owner `machine`):

- `peers.listing`: input none; output `ListingRead` with rows cut to `SminosRow`.
- `peers.fresh`: input none; output the same, from a read started after the request. It needs no hold.
- `peers.history`: input none; output the same.
- `peers.hold`: input `{ on: boolean }`; output void. The hold is the asking client's, released at its end.
- `peers.dirty`: input `{ why: 'turn-ended' | 'arrival'; session?: string }`; output void.
- `peers.send` (M4): input `{ session: string; text: string }`; output `{ outcome: 'pending' | 'held' | 'refused' | 'unknown'; words: string; id: string | null }`.
- `peers.seen` (M4, as built): whether the transcript of a session of this machine holds a message whose sminos frame carries a given id, in any of the rows M0 found. The receipt is read in `mawsd` because a window's transcript events drop the frame for two of those rows and the mid-turn note makes no event.

Only main hears: `peers.listingChanged`, no body.

A window may send, answered by main (owner `main`). Each takes the session by `appSessionId` alone:

- `peers.list`: input `{ appSessionId }`; output `PeersRead`. The shown session's, or a peer's target for its own level.
- `peers.watch`: input `{ on: boolean; appSessionId }`; output void. A window has a Peers tool in view for that session, or no longer has.
- `peers.touch`: input `{ appSessionId }`; output void. That session's turn ended.
- `peers.standing` (M3): input `{ appSessionId }`; output `{ standing: 'live' | 'stopped' | 'ended' | 'unknown' }`, from a read made for the ask.
- `peers.wake` (M4): input `{ appSessionId; text: string }`, the peer's target; output as `peers.send`'s, or refused by main's own check.
- `peers.receipt` (M4, as built): input `{ appSessionId; id }`, the peer's target and the id a wake returned; output whether that message is in the peer's conversation. Main checks the target as `peers.wake` does and asks `peers.seen`; `id` is a message's 8-hex id and never a session's. The panel asks it when the peer's digest or record changes, one at a time, only while the drill-in's input is shown.

To every window: `peers.changed`, `{ revision: number; reader: boolean }` (§3); `reader`, what the reader may see could have shrunk.

**`src/renderer/src/tools/peers/`**

- `peersTool: PanelTool<PeersHandle, PeersParams>`, id `'peers'`; `PeersParams = { peer?: AppSessionId; appSessionId?: AppSessionId }`, a peer's target to open and the session it belongs to.
- `sendToPeer(peer, text, retryOf?): Promise<PeerSend>`: §8's boundary, the only caller of `sendToSession` and `peers.wake` in the folder, the Send again of a pending line included. `PeerSend` is one of §8's five states with its words and, for pending, its key or its message's id.

**`src/renderer/src/sessions/thread-standing.ts`**

- `markThread(appSessionId): void`: Peers marks each peer it shows whose `thread` is true.
- `standingBeforeStart(appSessionId): Promise<'not-marked' | 'live' | 'stopped' | 'ended' | 'unknown'>`: asked by the renderer's command client before a launching command, for a marked session with no running process.

**Options added to what exists**

- `TranscriptSlot` gains `mount?: 'peer-live' | 'peer-read-only'`: §7's table. Absent, the slot draws as before.
- `HumanPromptOptions` gains `acquire?: 'never'`: where `sendHumanPrompt` would acquire, it refuses instead, with a reason that says the session is not running. Absent, it sends as before.
- `PendingSends` gains `sendAgain?: (send) => Promise<void>`: its mount's own Send again. Absent, the composer's.

**Used as they are:** `sendToSession` and `sessionControls` (`src/renderer/src/session/controls/controls-for.ts`), `commandRoute` (`src/renderer/src/lane-a/conversation/catalog.ts`), `laneAStateOf` (`src/renderer/src/stores/lane-a.ts`), `neutraliseGrant` (`src/shared/engine/grant.ts`), `useCantRead` (`src/renderer/src/sessions/share/reader.ts`), `openListed` (`src/renderer/src/sessions/remote-openers.ts`), the layout store's `openSession`, `showCardThread` (`src/renderer/src/side/card/store.ts`), `locateCommand` (`src/services/sheet/locate.ts`), `runBoard` and `boardEnvironment` (`src/services/task-board/cli.ts`), `SpineView.records` (`src/shared/spine/view.ts`), main's `rows()` (`src/main/org/rows.ts`).

**Copy** (R8, R11):

| where | text |
|---|---|
| the tool, its tab and its menu rows | Peers |
| back, in the drill-in | ‹ Peers |
| headings | Started by · Started · N · Ended · N |
| a row's state | Working · Stopped · the waiting word its request has, as an Agents row's (nothing for idle) |
| a row's disclosure, closed | (+N) |
| the empty tool | No peer sessions |
| the list before its first answer (M5's fix) | Reading peers… |
| a spawner not shown | Started by a session not shared with you |
| the listing could not be read | Peers could not be read · Try again (the reason under it) |
| sminos is older than S1 | Peers needs a newer sminos |
| the drill-in's button | Open in tab |
| beside it, a stopped thread | Typing in its tab restarts it in MAWS, which runs it from then on |
| above the tab's composer, a stopped thread Peers has shown | Stopped. Sending restarts it in MAWS, which runs it from then on |
| the tab, an ended peer | Ended |
| the input | Message ‹alias› |
| the input, a stopped thread of this Mac | Message ‹alias› to wake it |
| a command typed to a stopped thread of this Mac | Stopped. Send a message to wake it, then run the command |
| a command whose control is a chooser | the port's words for it · Open in tab |
| the input's place, a stopped thread elsewhere | Stopped on ‹machine› |
| the drill-in, a tab of it is open | Open in its tab · Go to tab |
| a message the port has not confirmed | Sending… |
| a wake's message sminos recorded | Recorded: sminos delivers it · Dismiss |
| a held message | Held: delivered when it next runs |
| an unknown message | It may already be on its way · Send again · Discard |
| a marked session whose standing could not be read | Could not check it with sminos · Try again |

## The charter's entry

M1 appends to `docs/charter.md` §19:

> - 2026-12-04 (owner; `docs/doperpowers/specs/2026-12-04-peer-sessions-design.md`): a session's side panel gains a Peers tool beside Agents, listing the session that spawned it through sminos and the sessions it spawned, each opening in the panel to be read and typed to, with Open in tab. The edge is read from this machine's own `sminos list` and projected in main for the member signed in; X2 gains `peers.*`, additively. Fleet View stays the fleet's view by channel; Peers is one session's.

## Open questions

Not the owner's; each is for the session named.

1. **For the UX wave's session, before M3:** the name and shape of `sessionPaneForKeys()`'s registration of a transcript's root on master, so M3's one case is written against it.
2. **For the UX wave's session, before M2:** the released mark is taken as `released: true` beside `state: "stopped"`, pending ticket 711's pull request. If that lands otherwise, `SminosRow` follows it.
3. **For Fleet View's holder, before FV2's plan:** the service's interface under Interfaces; that the live listing is read without `--all`; and that a row's spawner now has a machine beside it (`by_machine`), nulled with the session.
4. **For the landing session:** whether S1's four parts go as one doperpowers ticket or more. They share a release and a version floor; part (d) is needed only by M4. *Answered 2026-12-04:* two pull requests, (a) to (c) and then (d) (S1's Decisions).

## Decision Log

1. **2026-12-04, the owner.** R1 to R4, as quoted.
2. **2026-12-04, the edge is matched by session id, never by alias** (§1). On the owner's fleet 2 of 20 spawners had been renamed.
3. **2026-12-04, the listing is read on the app's own Mac from its own sminos** (§2), against the advice to read other machines from the hosted store after FV2. The log copy already holds every edge a hub project has. The store becomes a second source of rows later (§11).
4. **2026-12-04, a sminos change is needed** (§13). First one part; three since entries 12 and 19; four since entries 26, 27, 29 and 37.
5. **2026-12-04, the drill-in is the session's own transcript view and its own port** (§7, §8), not a view or a send path of Peers' own.
6. **2026-12-04, Peers never resumes a stopped thread under MAWS from the panel** (§9).
7. **2026-12-04, the read is asked for, never timed alone** (§5).
8. **2026-12-04, the verification.** First the high rung for both branches; the MAWS branch is xhigh since entry 12.
9. **2026-12-04, advice from the UX wave's session, first round:** the released state and its exit, the release of a drill-in's transcript, the transcript view as the drill-in's seam, and the note on the Layers design.
10. **2026-12-04, advice from Fleet View's holder, first round:** the board's way of running sminos from the spine, and the field list for FV2's record.
11. **2026-12-04, the owner's answers to the first forks** (R5 to R8). R5 reverses this document's recommendation: a row whose session spawned others gets a disclosure, one level at a time (§1, §6; `Peer.spawned`; acceptance 2).
12. **2026-12-04, first review, finding 1, the machine's listing is not the reader's audience.** Added: §3's projection in main, commands only main may send, S1's second part so the edge itself is the published one, the sminos version floor. Removed: every row drawn without a target, the "Started by ‹alias›" text from `by`, and the "can't open here" row. The branch's review rung raised to xhigh.
13. **2026-12-04, first review, finding 2, a bare engine id can open the wrong machine.** A row and a peer are named by machine and session together; a target is never taken from another machine's listing (§1, §3; acceptance 13). Its rule for resolving a spawner was replaced by entry 26.
14. **2026-12-04, first review, finding 3, `sminos resume` stops a live turn.** The wake is `sminos send` (§9). M4 proves the race against a real sminos (acceptance 9).
15. **2026-12-04, first review, finding 4, Open in tab brought back the takeover.** `acquireSession` asks where a marked thread stands: an ended peer's tab is read only, and a stopped thread's hand-off in a tab stays, by the UX wave's ruling, and is announced in both places (§9, §10; acceptance 10, 11). Tightened by entry 30; the check's place moved by entry 41.
16. **2026-12-04, first review, finding 5, the panel's send skipped the consent safeguard.** One boundary, `sendToPeer`, with `neutraliseGrant` first (§8). Its refusal of command text was reversed by the owner (entry 25).
17. **2026-12-04, first review, finding 6, the mounted transcript was neither read only nor the peer's.** §7's action policy and `TranscriptSlot`'s `mount` option.
18. **2026-12-04, first review, finding 7, delivery could be recorded without a success.** Five states after Send (§8; acceptance 16). What settles a wake was replaced by entry 35.
19. **2026-12-04, first review, finding 8, ended peers of other machines were lost and rows could not be ordered across machines.** A second read for history, and a time on every row from S1. The history's purpose was cut down by entry 28, and the time redefined by entry 37.
20. **2026-12-04, first review, finding 9, a `/clear` is not a continuation.** The sessions spawned before a `/clear` stay with the conversation before it (§4).
21. **2026-12-04, first review, finding 10, the cache could swallow the only signal of a local spawn.** §5's table: a dirty signal always reads; the freshness window is for asks alone.
22. **2026-12-04, first review, finding 11, M0 could weaken the cloud requirement.** No M0 answer edits an acceptance item. Extended to every bound by entry 36.
23. **2026-12-04, agreed with Fleet View's holder.** One reader on a machine, owned by Peers' service in `mawsd` and callable in process from the endpoint's sync; FV2's record carries §11's fields and the `appSessionId`; the edge nulled before upload, which S1's second part does at the source (§11, Interfaces).
24. **2026-12-04, agreed with the UX wave's session.** Find does not reach the side panel, and M3 adds the one case (§7). With the peer's tab open the drill-in draws one line and no conversation. A released row is `stopped` with `released: true`. The tab's hand-off of a stopped thread is deliberate. The drill-in counts as shown through the comment card's seam. Layers is a risk, not a dependency.
25. **2026-12-04, the owner's answers to the second forks** (R9 to R11). R10 reverses this document: a command typed in the panel runs, through the port as the tab's composer sends it, with `neutraliseGrant` kept (§8; acceptance 6). The text had refused it with "Commands run in its tab". *Decided here, the owner's rule not reaching it:* a command typed to a stopped thread is kept and not sent, and nothing is woken, because the wake is a sminos message that cannot carry a command and Peers sends no words the owner did not write (§8; acceptance 8). *Lost:* waking it with a message of Peers' own and then running the command. What "runs" means for a command the app has a control for is entry 42.
26. **2026-12-04, second review, finding 1, a cloud spawn could resolve to an unrelated parent.** S1's first part also records the spawner's machine, published and withheld with the session (`by_machine`). A spawner is looked for on one machine only, the one named or else the seat's own, and an edge whose source cannot be established is withheld. The text had looked on the seat's own machine first and then for a unique match elsewhere (§1, §13). Entry 39 then withheld the collision itself.
27. **2026-12-04, second review, finding 2, S1's audience rule failed open for a spawner on another machine.** An audience this machine's endpoint has not given is unknown, not the whole org: the edge is withheld on the `joined` and in the listing until it is known, and published then by sminos's own restatement (§13; S1's tests). Extended to the endpoint's copy by entry 38.
28. **2026-12-04, second review, finding 3, a retired cloud peer has no listing, and the landing session's ruling on it.** Not built: the Ended fold holds the ended peers this Mac can still verify, its own, and another machine's only while that machine lists it. *Lost:* keeping a withdrawn listing, which is not safe, and listings of ended sessions a reader is authorized for, a new feature of the hub (§6, §12; acceptance 11). The history read, added for other machines' ended rows, is cut to the one case left: this Mac's ended session that spawned a seat (§5). The landing session tells the owner, since it narrows R6.
29. **2026-12-04, second review, finding 4, a wake by id could reach the session that replaced the one meant.** S1's fourth part: `send --session` delivers only to the session named, under the lifecycle lock. A window asks for a wake by the peer's target; main takes the session from its own record and checks the projection before the act, which only main may send (§9, §13; `peers.wake`, `peers.send`; acceptance 17). Confined to this machine by entry 40.
30. **2026-12-04, second review, finding 5, the panel could still take a stopped seat over.** A send to a thread from the panel carries a no-acquire rule the send seam honours, so a port chosen from a record that just lost its holder starts nothing (§8; `HumanPromptOptions.acquire`). The tab's guard is answered from a read made for the ask, never from a kept listing (§9). The notification reply's start, in main, predates this work and is logged in `docs/tech-debt-tracker.md` (acceptance 9, 11). This entry took `acquireSession` to cover every start made from the renderer; it does not, and entry 41 moved the check. Entry 43 gave its read an operation.
31. **2026-12-04, second review, finding 6, a withdrawn share did not clear the panel.** Every answer carries main's projection revision, raised when the reader's held listings change as much as when the reader does; a window drops what is stamped lower and closes a conversation whose peer left its answers. The text had fenced by member id (§3; `PeersRead.revision`, `peers.changed`; acceptance 12).
32. **2026-12-04, second review, finding 7, the watch stopped at the process boundary.** The service is in `mawsd`; main reaches it by commands only main may send and an event only main hears, with a hold kept against the client and released at its end, and given back when `mawsd` streams again. The local join is made from main's mirrored records, not by a lookup the mirror does not have. M1 proves discovery and idle cost with a real `mawsd` (§5; Interfaces).
33. **2026-12-04, second review, finding 8, another machine's session that MAWS runs there failed its own projection.** A window asks by `appSessionId`; main binds it to the engine id through its remote record, for the shown session and for a peer alike. The text had matched both ends on the engine id (§3, §4; acceptance 5, now with both kinds of spawner).
34. **2026-12-04, second review, finding 9, Send again went round the boundary.** The panel uses the pending-sends presentation with a Send again of its own that calls `sendToPeer` (§8; `PendingSends.sendAgain`; acceptance 16).
35. **2026-12-04, second review, finding 10, a running process is not a receipt.** A wake's message is sent only when a prompt carrying its id is in the conversation; until then it is shown as recorded. The text had settled it when the row stopped reading Stopped (§9; S1's fourth part prints the id; acceptance 16).
36. **2026-12-04, second review, finding 11, M0 could still move the timing.** An arrival signal: a record new to main's mirror, or a listing new to the reader's, marks the listing dirty, with two follow-up reads. No acceptance bound rests on the stamp or on the time signal any more, and no milestone edits a bound (§5; M0; Constraints).
37. **2026-12-04, second review, finding 12, the latest `joined` is not when a session was spawned.** S1's third part is `first_joined`, the thread's first, which a restatement does not move (§6, §13).
38. **2026-12-04, third review, finding 1, a redacted `joined` could still name the spawner in its attestation.** S1's rule covers the member's origin that sminos sends its endpoint, which is what the endpoint signs; the text had withheld the edge on the `joined` and in the listing only. S1's test reads the signed event (§13; What exists).
39. **2026-12-04, third review, findings 2 and 3, audiences and rows are kept by bare id; the landing session's triage: bound it, do not rebuild sminos.** Peers withholds every edge that touches an id the listing shows on two machines, the seat under neither (§1; acceptance 13, which now asserts that and no more). The text had placed such a seat under the machine `by_machine` named. What Peers cannot see, two machines' sessions sminos has folded into one row, is a recorded limit (§12; `docs/tech-debt-tracker.md`). *Lost:* making sminos's listing and audience evidence machine-qualified in this work.
40. **2026-12-04, third review, finding 4, the guarded send could still reach another machine.** S1's `send --session` delivers only to a thread of this machine that fills the target, under its lock, and refuses every other route with nothing recorded; the text had bound the session and not the machine (§9, §13; acceptance 17).
41. **2026-12-04, third review, finding 5, a route switch went round the ended guard.** The check moves from `acquireSession` to the renderer's command client, in front of every launching command the renderer lists, for a marked session with no running process; a fork is exempt (§9; M3; acceptance 11).
42. **2026-12-04, third review, finding 6, the port refused `/compact`.** A command the app has a control for is carried out through that control on the peer's port, so `/compact` compacts a lane A peer; the stopped-thread case is decided first. A chooser's command does not run from the panel and says so; the text had passed every command to the port's send and shown its refusal (§8; acceptance 6, on a real lane A port).
43. **2026-12-04, third review, finding 7, the tab's guard had no operation to read with.** `peers.fresh` and the service's `fresh`: a read started after the request, behind one in flight, with no hold. M3 proves a retire before a send across a real main and daemon, with the panel closed too (§5; Interfaces).
44. **2026-12-04, third review, finding 8, a cloud edge published late had no signal.** A seat of another machine whose spawner is published as null keeps a read due every 20 seconds for three minutes from when it was first seen (§5; M1's test with the time signal off).
45. **2026-12-04, third review, finding 9, another machine's session that MAWS runs there loses its binding when its tab closes; the landing session's triage: say it, do not build retention.** §3 says so plainly: such a peer is dropped again once its last tab here closes, until FV2's record carries its `appSessionId`.
46. **2026-12-04, the spec's reviews end here**, by the landing session: no fourth spec review. What remains is checked by M0, each milestone's review and the branch's review at the xhigh rung.

47. **2026-12-04, the owner approved this document for building**, with the consequences under "For the owner to know" put to them in the same message. The build runs from S1 and M0 in order, through a plan executor, with the landing session reviewing each milestone and landing it.
48. **2026-12-04, the released hold is read from its line, not its exit** (the UX wave's correction, relayed by the landing session). A plain `send` to a held or released member exits 0, prints a held line with `held:lane` beside its `owed:` line, and delivers nothing; only `say --exit-held` exits 3 and `send --wait` exits 4, and ticket 711 keeps that, because an exit 3 on a plain send makes agents retry and each retry records another held copy. Peers' wake classifies *held* by that line, never by exit 3, and shows it as held, not sent. The text had said such a send exits 3 (What exists; §10, the held message; S1 and M4 Decisions).
49. **2026-12-04, acceptance 9 amended (approved by master-landing-architect, the landing session).** M0's fourth question showed that sminos delivers a message into a live turn at its next tool round, without stopping it, so acceptance 9 now reads that the turn runs to its end and the message reaches it at its next tool round, as a message typed into a working session does. The owner's ruling, that the wake never stops work, holds; "after it" was the spec's own wording. *Lost:* holding the message until the turn ends, which would be new sminos scope and would make the panel unlike a real session (R10).
50. **2026-12-04, S1's review closes (the landing session's ruling).** A finding fixed is one that shows an audience something it never had, or delivers to the wrong session, machine or project; one that fails closed, or costs only while two sminos versions run, is logged in the tech-debt tracker unless its fix is simple. Under that rule S1's first pull request drops its upload-time redaction of a queued `joined` (round 2), whose edges kept opening new cases in sminos's upload path, and keeps every rule that withholds at read and publish time; the window it left, a `joined` queued while its spawner was listed and uploaded seconds after a withdrawal, shows the edge the same audience saw seconds before, and is a recorded limit. Each pull request then has one check of its last fixes, and a new edge that needs two or more rare events goes to the tracker.
51. **2026-12-04, FV2 holds nothing (approved by the landing session, from Fleet View's plan, MAWS ticket 1017).** FV2's sync asks the service's `listing()` at each of its reads, at most once in five minutes and once per change of the session set, and never holds it, so the store's sync never keeps the two-second stamp check running in the spine. An unheld `listing()` already runs its own read; no code changes. FV2 takes `PEERS_SMINOS_FLOOR` as its own floor. *Lost:* a hold while the store is on.
52. **2026-12-05, how M5 verifies the items it cannot stage by hand (master-landing-architect's ruling, the landing session).** Acceptance 12, 13 and 14, 15's case after the app quits, all three sentences of 16, and the second half of 17 count as proven by the tests that pin them, not by a live run. The acceptance text is unchanged. *Why:* staging any of them live means changing the owner's accounts (a second signed-in member, for 12), building a listing by hand (13), or restarting the `mawsd` that every running session on the MacBook goes through (14, with `MAWS_SMINOS_CLI` set to a failing sminos and then to an old one), or breaking the port so that it leaves a send unconfirmed (16's first sentence; added the same day, on the same reasoning). A live run would add little over the named cases. The cases:
    - 12: `src/main/peers/peers.test.ts`: "shows another machine's row only through a listing held for this reader: member A sees it, member B has no row and no count", "stamps an answer worked out before a member change below the raise…", "raises with `reader` when a share is withdrawn…", "reads withheld for a recorded row whose spawner a real sminos made private after the spawn, and names it nowhere". `src/renderer/src/tools/peers/peers.test.tsx`: "a raise that says the view could have shrunk empties the list before the next answer…", "says a spawner the reader may not see in one line, and nothing else of it". `src/renderer/src/tools/peers/drill-in.test.tsx`: "closes, its transcript unmounted, once a withdrawn share leaves the peer out of the window's answers".
    - 13: `src/shared/peers/derive.test.ts`: "gives no edge where the spawner's id is on two machines: the seat is under neither", "gives no edge where the seat's own id is on two machines", "with `by_machine`, looks for the spawner on that machine alone", "without `by_machine`, looks on the seat's own machine alone…". `src/main/peers/peers.test.ts`, "the target": "opens each of two machines' sessions of one id on its own machine", "has no row with the intended machine's listing absent, whatever another machine holds".
    - 14: `src/services/peers/command.test.ts`: "answers failed with a fixed reason for a non-zero exit…", "answers too-old for a sminos below S1's version…", "answers too-old for a sminos of S1's version whose rows lack `by_machine`…". `src/renderer/src/tools/peers/peers.test.tsx`: "a listing that could not be read says so, with its reason and Try again, and never an empty list", "a sminos older than S1 says it needs an update, and the list returns by itself once it reads".
    - 16's first sentence: `src/renderer/src/tools/peers/drill-in.test.tsx`, "shows a late refusal of an unconfirmed send with its words; its Send again goes by the route as it is then, and starts no engine".
    - 15, "the same after the app quits with the tool in view" (added 2026-12-06, the landing session's ruling: quitting the owner's app is not the run's to do): `src/mawsd/process-peers.test.ts`, "starts no command after main's connection ends, its hold let go with it"; `src/main/peers/peers.test.ts`, "holds while some window watches, lets go with the last, and at a window's end; asks again when mawsd streams"; `src/services/peers/service.test.ts`, "runs no command while nobody holds it, signals and the stamp included, and none after the last release".
    - 16's second sentence (added 2026-12-06, the landing session's ruling, after M5's sitting could not order the two arrivals by hand): `src/renderer/src/tools/peers/drill-in.test.tsx`, "wakes it with what is typed, and shows the message as recorded until the message itself is in its conversation, whatever else wakes it".
    - 16, a wake past its bound: `src/services/peers/send.test.ts`, "gives a command that records and then runs past its bound as unknown, and never runs it again". `src/renderer/src/tools/peers/drill-in.test.tsx`, "shows sminos's refusal in its words and puts the text back, and a wake whose fate is unknown sends nothing again until Send again".
    - 17's second half: `src/services/peers/send.real.test.ts` (on the Mac lane, against a real sminos), "records nothing for a seatless thread gone from here while another machine holds a session of its id, and says so in sminos's words".
53. **2026-12-06, the first Peers shown after a launch drew nothing (found in M5's sitting; fixed by the landing session, master `8cc53e0a4`).** The app never called `connectPeers`, so the store connected on first use, inside `showPeers` → `watch()` → `clientOf()` → `connectPeers()`, and `connectPeers` began with `reset()`. That reset dropped the session the first show had just registered, so main's `peers.list` answer was dropped as one for no shown session (`place()`), and nothing asked again. The first Peers shown after each launch stayed empty and busy; later shows worked. It shipped from M2 (`e56017c7e`) in master `e2c77e993` and `49a27144c`, and the owner met it in the sitting with closing and reopening as the workaround. Every store test called `connectPeers(fake)` first, so none went through the store's first use as the app does. *Fixed:* the store's first use attaches the window's client without a reset. *Changed with it:* the list says "Reading peers…" before its first answer, where M2 drew nothing, so a list that has not been answered is no longer shown the same as an empty one. *Not Peers:* in the same sitting a remote session MAWS keeps no record of (a bare `--bg` session on the mini) showed an empty card column. That is the summary's own limit, which draws its cards only from a record (UX wave U8b M4), and its remedy is the owner's to choose.
54. **2026-12-06, acceptance 10's listing clause does not hold, and one owner per session holds without it (master-landing-architect's ruling, the landing session, from a reading of the code).** M5's sitting saw MAWS run a stopped seat after a message typed in its tab, while `sminos list --json` still showed it as a seat with the same thread. That is sminos's design, not a defect: a spawned seat stays a thread whatever runs it (it keeps its `opened` key, doperpowers `sminos_threads.py`), and what marks a session as MAWS's is its record's lane. Every MAWS launch, the tab's hand-off among them, sets `MAWS_LANE=B` (MAWS `src/engine-host/launch.ts`), and sminos's bridge then writes `controller: {lane: "B"}` on the record. sminos's wake refuses every session that is not lane A (`_wake_thread`, its row 6) before it reaches its one `claude --bg --resume`, for `send` and `say` alike. So once MAWS has run a seat, sminos never starts it again: a message to it while MAWS has released it is held for MAWS (`held:lane`, ticket 974's mark), and a lane B seat whose process ended unmarked is retired by sminos (`end_lane_b_seat`), as happened to the sitting's `helper` at 11:26Z, before ticket 974 was on master. The clause "its row in `sminos list` is no longer a thread" is read as "MAWS runs it, and sminos does not": item 10 passes in behaviour. *A window left:* if MAWS releases a session whose record is still lane A (the bridge's verdict not yet settled), `sminos release` refuses with exit 4, which MAWS's release gate reads as "no record" and stops the engine unmarked; sminos would then wake it as an ordinary stopped thread through Claude Code's daemon, a second owner. It needs a release within the seconds the verdict takes, against idle times of minutes. It is ticket 974's code, not Peers', and goes to its owner with the smallest fix: keep the engine when `release` refuses for lane A, or give that refusal its own exit code. Ticketed as MAWS 1099, with the UX wave as its owner; it does not block M5.
55. **2026-12-06, acceptance 17's first half holds by a closed drill-in (the landing session's ruling, after M5's sitting).** The item expects the still-open drill-in of a stopped seat, retired and filled again, to show sminos's refusal on Send. In the sitting the drill-in closed by itself at the refill: a seat's row carries its current session, so the earlier session leaves the live listing, and the history is read only for a spawner in no live row, so it is in no answer and the drill-in has no peer to show (the rule that closes it when a share is withdrawn). The observable changes from "shows sminos's refusal" to "the drill-in closes, and nothing can be sent". *Why it stands:* the item exists so that a wake never reaches the new occupant, and a closed drill-in sends nothing at all; sminos's refusal on that exact race is proven live (`test/live/peers-wake.live.test.ts`, the refilled seat, 2026-12-06). *Left:* the earlier session of a refilled seat is missing from Ended, so the person loses its read-only view (tech-debt tracker). The owner is told of this ruling in M5's report and may overrule it.

## Outcomes & Retrospective

**What shipped.** The Peers side-panel tool, on master from M1 (`58879d340`) to M4 (`e2c77e993`) with M5's two fixes (`26ae5ae53`, `3e92ad0a2`): every session MAWS shows lists the sessions it spawned, on this Mac, another Mac or a cloud machine, read from one `sminos list` per machine in `mawsd` and projected per reader in main; a peer opens in the panel live or read only, or as a tab; what is typed there goes as a plain prompt, a command as the port takes it, or, to a stopped thread of this Mac, by sminos's guarded wake with its receipt. S1 gave sminos the published edge and the guarded send (doperpowers `2e9bc4130`, `7f65ec72e`). The purpose holds as the owner set it (R1 to R11): the supervisor sees and steers its children from the session it is in, and no wake takes a seat over or stops work.

**Against the acceptance.** All nineteen items pass, with no item's text changed. Three rulings read an observable differently from its words, each for a reason the item's own purpose gives: 10's listing clause (Decision Log 54: sminos keeps a seat a thread; the lane decides who runs it), 17's first half (Decision Log 55: the drill-in closes at the refill, so nothing can be sent), and the items proven by test rather than staged on the owner's accounts (Decision Log 52). 15 measured none with no tool in view and five reads in five minutes in view, four of them one change's (a tracker row: §5 gives three).

**Found by M5 and not Peers' to fix.** MAWS 1092, waking another machine's stopped thread (P1, needs design, under the remote epic 1080). MAWS 1099, idle release on a lane A record (Decision Log 54; closed by its owner). doperpowers 801 (the plane's first snapshot of a cloud seat takes about 14 minutes, the limit "For the owner to know" now names), 802 (a cloud seat retired by Claude Code's daemon wakes late) and 803 (no retire of another machine's seat). Tracker rows: the drill-in's lines lag one read after a wake or a remote wake, the refilled seat's earlier session is missing from Ended, one change costs four reads, a pasted frame settling a receipt.

**What went well.** The fixtures recorded in M0 and M1 from real sminos output kept the derivation honest across sminos 1.83 to 1.94; the edge rules (one id on two machines, a private spawner, `by_machine`) were settled in the spec's three reviews and met no surprise in the build. The live wake file proved what no fake could: that sminos delivers into a running turn at its next tool round and refuses a refilled seat.

**What cost the most, and the lesson.** Acceptance on the owner's machines took longer than M1 to M4 together. Three VMs were leased and two went unused (1.30 USD) because the sitting paused before Part C; a VM is made when the run reaches it, as the third was. The live file needed four runs: an untrusted scratch directory, a gateway holding every model call, then a count that assumed a seat makes only its own calls. Each was the environment, not Peers, and each run now leaves its transcripts and names what it saw. The sitting's two real defects (the first show drew nothing, Open in tab replaced the shown tab) both passed every store test because the tests set up what the app never did; a test that starts from the app's own first call would have caught the first. Ticket 974 landing mid-acceptance added a state (released) Peers had not read, found only by item 19: a feature that reads another area's state needs a test pinned to that state's producer, not to its own fixture.

**The branch's review.** The xhigh panel ran over the Peers commits' code against today's master (a synthetic pair, `87bbd2112`..`afe19e903`, whose head is the tree of `320aeda71`, since every Peers commit was already on master among merges) and returned 29 confirmed findings, 6 of them P1. Under Decision Log 50 a wave of six workers fixed the P1s (the wake bound to the conversation drawn; a remote transcript drawn only for the reader and policy it was served for; no-acquire and standing judged where main resumes a remote session; the live test under its own engine config) and fifteen P2s; scalpel-2#1 works by the longer route (held, then ticket 974's reader). The medium check of that wave found twelve more; six were fixed in a second round (lane B drill-ins gated too, the gate's stall on a loaded transcript, the waits for `mawsd` and for a standing bounded, the batch-receipt rule reverted, no Send again on an ended peer), and a narrow check of that round two more (a lane B gate on the member alone; the standing read's reserve). The rest are in the tech-debt tracker with a reason each, sixteen rows dated 2026-12-06. `WIRE_MINOR` moved to 80 for `peers.wake`'s `session` and the send's and steer's `resume`, and the cross-build against the Macs' build (`c0e298919`, wire 79) is green. *The lesson:* the panel's P1s were each a guard placed where the window decided rather than where main acted (the wake's binding, the resume rule) or a cache trusted past the fact that made it (a transcript's rows across readers); a guard belongs at the act it guards.
