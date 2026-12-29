# One intention, one result

> **Parent:** RW6 of [One workstation across machines](2026-12-20-remote-workstation-design.md), contract X5, and the identity and eligibility half of X4, which RW5's saved copies need too. **Status:** approved by the owner on 2026-12-27, all four deliveries ("Build it"), and the short grace ("Yes, up to 5 seconds"); one architectural review folded in before. **Evidence:** [the operations study](../ledgers/2026-12-27-rw6-operations-study.md), from reading only.

## Purpose

When you press Send, Stop or an answer, for a session on any machine, it acts at most once, on what you saw, and the app tells you what became of it, also after a lost connection or a quit. Until your words are in the conversation, they are in one place, and you can see them there.

Much of the machinery exists: every machine keeps a ledger in which an operation is claimed before it runs. What breaks the promise is around it. The Mac forgets its operations when it quits. It offers a second Send while the first can still act. Some words claim what nobody confirmed ("X took the message").

## What a person sees

| What happened | What stands under the conversation |
|---|---|
| You pressed Send | Your words, "Sending…", until they are in the conversation |
| X doesn't answer | "Not sent: X doesn't answer", with **Send when X is back** and **Edit**. Nothing goes later unless you press the first |
| You chose to wait | "Waits for X until tomorrow, 14:05", with Cancel and Edit |
| X is back, and something happened there meanwhile, or the app can't show that nothing did | "The conversation may have moved on since you wrote this", with Send and Edit |
| It went out, and no answer came | "Checking whether X got this…". The app goes on asking, after a quit too, and offers no second Send |
| X can't say any more | "X can't say whether this arrived", with Send again and Dismiss |

Stop and answers say the same three things in their own places: done, not done and why, or not known. They are never repeated by themselves and never wait for a machine to come back.

**[binding: the owner, 2026-12-27]** *A short grace*, the one exception to the parent's rule that a Send without a connection stays a draft. Reconnecting now takes under a second. So a Send pressed on a view that was current until that moment may wait up to 5 s from the press, "Sending…" with Cancel, and then goes back as "Not sent". It never outlives the app, and it covers no Stop and no answer.

## Design

### An intention, and its attempts

**[binding: contract X5]** Main keeps one record of each thing a person sends. The record is the *intention*: one for each version of what was typed, whichever window it was pressed in; the machine, session and point in the conversation it was meant for; and its standing. An *attempt* is one operation sent for it. The record is on disk before an attempt goes out, without the words. The composer, the pending line and the notices read it, and none keeps a second idea of a send. After a quit the app takes up each unsettled record and asks its machine.

- **Once an attempt may have left this Mac, it is only asked about, never sent again.** Today an unanswered copy is sealed and sent anew; that is safe only while the machine's ledger is the same one.
- **A further attempt needs a proof or a person:** the machine's word, from the ledger that would have claimed the first, that it never came and never will; or someone who was told that nobody can say.
- **One writer decides between Cancel and going out,** and writes the decision down before anything is sent.
- **The words outlive the attempt.** The stored draft is not cleared at the press. It is marked with the intention, can't be sent a second time, and goes when the message is in the conversation or safely in the machine's own queue, and only if it is still that version. For a session that this Mac may keep (below), the record holds the words too, encrypted. Where neither exists, they are in memory, and a quit asks first while anything there is unsettled.

This replaces the 60 s in which an unsent act waits silently (P5 Decision Log 108, A4), the pending strip's Send again and the composer's Retry.

*Weighed:* sending the same operation again and trusting the claim. It saves a round trip in a rare case, and doubles a message when a ledger was lost. *Also weighed:* the hub holding messages for a machine that is away. The parent rules it out, and rightly: the hub would hold content.

### What the machine's word is worth

- **A ledger has a name of its own,** made with its file, and an attempt notes it. "Never came" from another ledger proves nothing.
- **A result that could not be written down is not known,** also to the asker. Today it is reported as done.
- **Four things are told apart:** the endpoint has it (which proves nothing about the session), it is claimed, it is handed to the engine, it is in the conversation. Only the last clears words. That a message is missing, or was taken back out by Esc, never proves that it didn't enter.
- **Partial effects are said.** A Stop that was refused may already have held back the queue.

### What is checked last, and by whom

What was on screen at the press is what counts, not what main knows when its turn comes. The side that commits an act checks it again, directly before.

| Act | Bound to |
|---|---|
| A message from a current view | The conversation shown. New turns don't matter: it joins what is there |
| A message that waited | The conversation, and nothing added to it since, by anyone, waiting messages included |
| Stop | The launch and the turn on screen, for terminal sessions and this Mac's own too. Pressed on a message on its way whose turn has not opened: the turn that opens for that message, below |
| An answer | That appearance of the request and its content; the same question asked again is another one |

**[binding: the coordinator, 2026-12-29, RW8]** *Stop right after Send.* The button reads Stop as soon as a message is with the other machine, a moment before its turn opens. Such a Stop names the message. Main waits for the turn that opens for it, up to 2 s, stops that one and never another (a turn the message only joined is another), and the button says "Stopping…" meanwhile. If none opens, or the message didn't go or waits in the machine's queue again, it says that no turn had started. It ends with the channel it was pressed on: it is not the short grace of a Send. A terminal session shows Stop only once its turn runs, so it has no such moment.

*Its limit:* once an app session's engine has a message, it can't be called back, and a Stop that reaches it just as the turn changes can't be told apart there. The app must not promise more.

### What a machine states about a session

**[binding: contract X4]** With each view's state, a machine that can states these over the authenticated channel, and again when they change:

- **The conversation and how far it is:** a name for this branch of it, new after `/clear`, a rewind, a fork or a move to another session, and a mark that advances with everything added. A relaunch keeps the name only if the machine can show that nothing was lost.
- **The launch and the ledger** that act on it now.
- **Its standing for this person:** true only if they are the only owner, by their own enrollment and not as an administrator, it has no shares, and it is listed, not private. With it comes a mark that changes with every change of owners, shares, visibility or enrollment. So a session shared and unshared while this Mac was away is seen to have changed.

Anything a machine can't show counts as false. The Mac never works these out itself. While the standing is true and its mark unchanged, this Mac may keep the session's recent conversation (RW5) and the words of a message that waits, encrypted with a key in the Keychain; file contents, diffs, terminal and browser output are left out of what is kept. Without a usable Keychain nothing is. When the standing or its mark changes, or the account, this Mac's enrollment or the machine's identity, what was kept is deleted and nothing under way writes it back.

### Messages that wait

Only a person's choice makes a message wait, one at a time, only plain text, only for a session of theirs alone on a machine that states all of the above. Not approvals, Stop, steering, commands, attachments or shell input. It waits up to 24 h from the choice and goes only while MAWS runs.

- **App sessions.** The engine host takes it as one operation that says all it needs: rights, standing, the point in the conversation, the end of its 24 h. In one step it checks them, finds the session idle with nothing waiting, and hands it over, waking the process first if it was only resting. A session that someone stopped is not woken. If anything doesn't hold, it does nothing and says which.
- **Terminal sessions.** Their bridge can't show that nothing was added at the moment it submits. So the message waits, and when the machine is back the app asks: "X is back. Send this now?"
- **Several messages** for one conversation: once the first has gone, the conversation has moved on, so the others ask.

### Two devices, one draft

A save names the version it started from, and that is never quietly replaced by a newer one. If the stored draft changed meanwhile, both versions are kept, each whole. The box keeps what was typed here, and a line says "This draft was also changed on another Mac", with a way to see that one and take it instead. The two are never merged: joined halves can say the opposite of what either person meant. Where the stored draft was sent or cleared elsewhere, there is only one version left: the words typed here are saved as a new draft, and a line says so (delivery 1). Text typed before the stored draft had arrived is another matter; it stays below it, as now.

### Older machines

They keep today's path, with the true words. A machine whose ledger has no name can say "not sent", and the person decides what to do; the app makes no further attempt by itself. No message waits for them.

## Acceptance

1. For Send, Stop and answers, on app and terminal sessions: the connection cut, the app quit, the machine's service restarted and its engine host or bridge restarted, each before transmission, between transmission and claim, between claim and effect, and between effect and answer. Never two effects; never "sent" or "not sent" where it was otherwise; and the words in one visible place throughout, or, for words only in memory, a warning before the quit.
2. Send pressed again, from another window too, while the first can still act: one message. Two equal messages sent on purpose: two.
3. A machine whose ledger was replaced, or that failed to write a result: not known, never "not sent" or "done", and nothing sent again.
4. A message that waited, with a turn, another waiting message, a `/clear`, a rewind, a Stop, a share taken back, a new enrollment or 24 h in between: nothing sent and no process started, with the right words. With none of them: sent once, after a restart of the app as well, and after a crash between waking and sending.
5. Cancel against going out, raced: one winner, and the screen says which.
6. A Stop and an answer whose turn or request has changed or come back again: refused, with nothing stopped or answered.
7. The standing, for each way it can change, also there and back while this Mac was away: what was kept is gone, nothing new is kept, and no file holds words of an excluded session or excluded output of an included one.
8. One draft edited, sent and cleared on two devices in each order: each version whole.
9. Old and new clients, services, engine hosts and sminos in each mix.

## Delivery

1. **True results on today's paths:** ledger names, unwritten results, no second copy of an attempt that may have left, the words, and Send again only after the machine was asked. Stop and answers bound for all sessions. A draft save that keeps the version it started from. No new Retry.
2. **What a machine states** (X4), for app and terminal sessions.
3. **The intention and its line,** in place of the 60 s wait and the pending strip.
4. **Messages that wait.** RW5's saved recent conversation uses the same encrypted store.

Sminos changes come before the MAWS part that relies on them, behind a capability. Each delivery gets `doperpowers:review-code` at `high`; the third gets the panel (`xhigh`), since every message passes through it.

## Progress

- 2026-12-27: delivery 1 built, in sminos 1.146.0 and in MAWS ([report](2026-12-27-rw6-true-report.md)). Two of its suspected faults turned out not to exist: a second answer to a request, and two windows of one Mac on one draft.
- 2026-12-28: delivery 2 built, in sminos 1.150.0 and in MAWS ([report](2026-12-27-rw6-states-report.md)). Nothing reads it yet.
- 2026-12-28: delivery 3 built, in sminos 1.149.0 and in MAWS ([report](2026-12-27-rw6-intent-report.md)): one record for each message, for this Mac's sessions too, and one line on screen. The short grace covers a press while the link still reads up, about 2 s after a loss; under "Reconnecting to X…" a Send comes back at once.
- 2026-12-29: delivery 4 built, in MAWS alone ([report](2026-12-28-rw6-wait-report.md)): "Send when X is back", for app sessions as one operation of X's engine host, for terminals as a question; and the encrypted store that RW5's saved conversation uses next.

## Open questions

- Answered (2026-12-28, [delivery 2](2026-12-27-rw6-states-report.md)): the bridge sees a hand-off to another session within about a second, not at the instant of a submit. So a conversation that may have moved counts as moved, and a terminal's waiting message asks.
- Whether starting a session on another machine should use the same record. Its path works and keeps its own intent today.

## Outcomes

**Delivery 4** (2026-12-29). Built as designed. What came out differently, or was decided on the way:

- "Someone stopped it" and "it was only resting" have to be told apart after X was away, so the engine host's point file now says how a session was left. A machine that shut down normally, or lost its power while nothing ran, left it at rest; a crash that was seen, or a turn cut short, asks.
- The Send button stays open for a plain message once X is out of reach, because the line above the box is where the choice is offered.
- A message that came back marks its session's row, tab and hover card with the mark for "needs you", and nothing else: no count, no notification, no word to other devices.
- Cancel and Edit answer only after the disk has them. Where neither the record nor the words can be changed on the disk, the message waits on and the person is told so.
- The panel found 32 things, most of them in two places: what has to be on the disk before something is said, and whose a kept thing is while keys and accounts change. Both were settled by one rule each: nothing is said before it is written or its words are gone, and what a machine says counts for the person and key there were as it said it.
