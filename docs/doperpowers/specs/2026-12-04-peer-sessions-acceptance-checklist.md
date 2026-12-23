# Peers: the acceptance, as steps in the window

For M5 of [the Peers spec](2026-12-04-peer-sessions-design.md). The spec's Acceptance section is the authority. This page
turns each item into steps a person does in MAWS on the MacBook, with what they should see. Use an app whose swap
carries M3 and M4. Do part A in one sitting. Parts B and C need the mini and a VM. Part D is run by an agent. Part E is
proven by tests and is listed for completeness.

**To open Peers:** in the session's title bar, open the **…** button (More surfaces) and choose **Peers**; once a tool
tab is open in the side panel, its **+** menu offers Peers too.
The steps put the commands a session runs in quotes, typed to that session as a message, for example: *Run:
`sminos spawn helper - <<< "say hello, then wait for me"`*.

Write the result of each item next to its number (pass, or what you saw instead), with the time.

## A. The MacBook alone (about 30 minutes)

Use any session MAWS runs on the MacBook, called S below. Keep Peers open in its side panel.

1. **A local spawn shows.** Have S run `sminos spawn helper - <<< "say hello, then wait for me"`.
   *See:* within 30 s, **Started · 1** lists `helper`, reading **Working**, then no word once it idles. Open `helper` as
   a tab (from its sidebar row): its Peers shows S under **Started by**.
2. **A deeper level.** Have `helper` run `sminos spawn sub - <<< "wait"` (type it to `helper` in its tab).
   *See:* in S's Peers, `helper`'s row gains **(+1)**. Click it: `sub` appears indented beneath `helper`.
3. **Reading and typing in the panel.** Close `helper`'s tab. In S's Peers, click `helper`.
   *See:* its conversation, streaming. Type "what are you doing?" and press Send: the words appear in `helper`'s
   conversation as your prompt, with no `[sminos …]` frame around them, and its answer streams in the panel.
6. **Commands and the consent sentence** (in `helper`'s drill-in):
   - `/compact`, Send: `helper` compacts.
   - A command `helper` runs itself (one of its skills, for example), Send: it runs, as when typed in its tab.
   - `/model`, Send: nothing is sent. The panel says so in the port's words ("Use the model control"), with **Open in
     tab**.
   - The sentence a permission card writes when you approve (for example "Yes, allow this"), Send: `helper` receives it
     as plain words, and nothing is approved.
7. **Open in tab.** Press **Open in tab**: `helper`'s tab opens. Go back to S's panel. *See:* the drill-in reads
   **Open in its tab** with **Go to tab**, and shows no conversation. Close `helper`'s tab again.
8. **Stopped, from the panel.** Stop `helper` with `claude stop <its short id>` (a seat is a Claude Code background
   session, and killing its process is not enough: Claude Code's daemon resumes it within seconds). Check that it
   stayed stopped, then wait until `sminos list` reads `helper` as `stopped`.
   *See:* its row reads **Stopped**. Its conversation opens with no Edit on any bubble and no Restore files on any
   receipt. The input reads **Message helper to wake it**.
   - `/compact`, Send: nothing is sent, the draft stays, and the panel reads **Stopped. Send a message to wake it, then
     run the command**.
   - Type a message and Send: **Recorded: sminos delivers it** shows above the input until the message is in the
     conversation. `helper` wakes and answers in the panel. `sminos list --json` still shows it with `kind` `seat` and
     the same `thread`.
9. **The wake never stops work.**
   - With `helper` stopped and its drill-in reading **Stopped**, have S run `sminos send helper "count slowly to 200,
     running sleep 1 between numbers"`, which wakes it into a long turn. At once, before the row changes, type a
     message in the drill-in and Send. *See:* the counting is not stopped and runs to its end. Your message reaches
     `helper` at its next tool round, which it reads and answers before going on, as with a message typed into a
     working session.
   - With the row reading running (no word, or **Working**), stop `helper` (as in 8) and Send at once, before Peers
     reads again. *See:* MAWS starts no engine for `helper` (no new MAWS tab, and `helper`'s sidebar row does not turn
     into a MAWS session). The message goes by the wake (**Recorded: …**).
10. **Stopped, from the tab.** With `helper` stopped again: the drill-in reads, beside **Open in tab**, **Typing in its
    tab restarts it in MAWS, which runs it from then on**. Open the tab: the same sentence is above its composer. Type
    there. *See:* MAWS runs it, and in `sminos list` its row is no longer a thread.
11. **Ended** (the MacBook's part). Spawn a second helper (`sminos spawn helper2 - <<< "wait"`). Have S run `sminos retire
    helper2`. *See:* at the next read it is under **Ended · N** (fold it open), not under Started. It opens read only in
    the panel. **Open in tab**: the tab reads **Ended**, has no input, and no engine starts. Then:
    - Spawn `helper3`, open its tab, and retire it while the tab is open. *See:* the same.
    - Spawn `helper4` and open its tab. Close Peers. Retire `helper4` and type in its tab right away. *See:* the send is
      refused. Try a route switch from that tab's Session Info: it is refused, and no engine starts.
16. **A message whose fate is late.** In a stopped `helper`'s drill-in, Send, and before the answer shows, have another
    session send it a message (`sminos say "@helper hello"`). *See:* your message stays shown as **Recorded: sminos
    delivers it** until your own message is in the conversation, not when the other one arrives.
17. **A wake reaches only its own session.** Have S run `sminos spawn seat5 - <<< "wait"`, stop it (as in 8), and open
    its drill-in once it reads **Stopped**. Keep the drill-in open. Have S run `sminos retire seat5`, then `sminos spawn
    seat5 - <<< "wait"` again, which fills the seat with a new session. Send from the still-open drill-in. *See:* the
    new `seat5` receives nothing, and the panel shows sminos's refusal in its words.
18. **Find.** In `helper`'s drill-in, click into the conversation and press ⌘F. *See:* find opens over that
    conversation. Click elsewhere in the side panel (Peers' list header) and press ⌘F. *See:* what ⌘F did before
    (no find over the drill-in).
19. **A session MAWS runs, released** (only once tickets 711 and 974 are on master). A released session shown as a peer
    reads **Stopped**. A message typed to it in the panel restarts it and is answered, and one engine process of it
    runs.

When done, retire the scratch seats: `sminos retire helper sub seat5` (and any others made here).

## B. With the mini (item 5)

Booked through the landing session. Never open Peers in the mini's own MAWS. Every view is from the MacBook.

5. **Another Mac's session.** On the mini, (a) a terminal `claude` session spawns a seat (`sminos spawn far5 - <<<
   "wait"`), and (b) a session MAWS runs there spawns `far6` the same way. In the MacBook's MAWS, open each spawner (it
   is in the sidebar under the mini) and open Peers. *See:* the seat is listed under **Started**. It opens, and a
   typed message is answered.

## C. With a VM (items 4, 11's cloud part)

Needs a VM whose sminos is 1.84.0 or later.

4. **A cloud peer.** Have S run `sminos spawn far - --on <vm> <<< "say hello, then wait"`. *See:* within 3 minutes of
   the command's line, `far` is under **Started** with the VM's name on its row. It opens in the panel, and a typed
   message is answered. An agent checks `sminos list --org --json`: `far`'s `origin.spawnerSession` is S's session id
   and `by_machine` the MacBook's name.
11. (cloud) Retire `far` on its own machine: through its drill-in, ask it to run `sminos retire far` (sminos retires
    only sessions of the machine it runs on, so the same command from the MacBook is refused). *See:* the row leaves
    the list once the VM has withdrawn its listing, within a few reads.

## D. Run by an agent on the MacBook (no clicks)

15. **What it costs.** With no Peers open in any window for five minutes, `pgrep -fl "sminos.* list --org"` sampled
    once a second finds no process. The same after the app quits with Peers in view. With Peers in view and nothing
    changing for five minutes, it counts at most three. The watch half (a drill-in opened, then the panel collapsed) is
    pinned by `src/main/peers/peers.test.ts`.
- The live wake cases (9's first half and 17's first half against a real sminos on a scratch home):
  `test/live/peers-wake.live.test.ts`, run on a Mac by CI-opt on 2026-12-06 (deleted since; git history has it).

## E. Proven by tests, not by hand

These need conditions the owner's app cannot be put into without changing its environment: a second signed-in member,
a crafted listing, or a failing sminos named in `MAWS_SMINOS_CLI`. The landing session ruled them proven by the tests that pin them (the spec's Decision Log 52, which names the cases).

- 12 (who sees what): `src/main/peers/peers.test.ts`, `src/shared/peers/derive.test.ts` (the projection, the member
  switch, a withdrawn share, R8's line).
- 13 (two machines, one session id): `src/shared/peers/derive.test.ts`.
- 14 (the listing cannot be read; an older sminos): `src/services/peers/command.test.ts`, the tool's
  `src/renderer/src/tools/peers/peers.test.tsx`.
- 16, a wake past its bound: `src/services/peers/send.test.ts`, `src/renderer/src/tools/peers/drill-in.test.tsx`.
- 16's first sentence (a send the port leaves unconfirmed, then a late refusal): `drill-in.test.tsx`, "shows a late
  refusal of an unconfirmed send with its words; its Send again goes by the route as it is then, and starts no engine".
- 17's second half (a seatless thread gone before the Send): `src/services/peers/send.real.test.ts`.
