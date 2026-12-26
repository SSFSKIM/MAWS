# One intention, one result

> **Parent:** RW6 of [One workstation across machines](2026-12-20-remote-workstation-design.md), contract X5, and the identity and eligibility half of X4, which RW5's saved copies need too. **Status:** DRAFT, not approved. **Evidence:** [the operations study](../ledgers/2026-12-27-rw6-operations-study.md), from reading only.

## Purpose

When you press Send, Stop or an answer, for a session on any machine, it acts at most once, on what you saw, and the app tells you what became of it, also after a lost connection or a quit. Until your words are in the conversation, they are in exactly one place, and you can see them there.

Most of the machinery exists: every machine keeps a ledger in which an operation is claimed before it runs, so the same operation never runs twice. What breaks the promise is around it. The Mac forgets its operations when it quits. A second Send makes a new operation while the first can still act. Some words claim what nobody confirmed ("X took the message").

## What a person sees

| What happened | What stands under the conversation |
|---|---|
| You pressed Send | Your words, "Sending…", until they are in the conversation |
| The connection drops for a moment | The same, with Cancel, for up to 5 s |
| X doesn't answer | "Not sent: X doesn't answer", with **Send when X is back** and **Edit**. Nothing goes later unless you press the first |
| You chose to wait | "Waits for X until tomorrow, 14:05", with Cancel and Edit |
| X is back, and the conversation went on meanwhile | "The conversation went on since you wrote this", with Send and Edit |
| It went out, and no answer came | "Checking whether X got this…". The app goes on asking, after a quit too, and offers no second Send |
| X can't say any more | "X can't say whether this arrived", with Send again and Dismiss |

Stop and answers say the same three things in their own places: done, not done and why, or not known. They are never repeated by themselves and never wait for a machine to come back.

## Design

### One record of each intention

**[proposed as binding: contract X5]** Main keeps one record for each input a person sends: its identity, made at the press; the machine, session and conversation it was meant for; the kind; and its standing. It is on disk before the first transmission, without the words. The composer, the pending line, the queue and the notices read it, and none keeps a second idea of a send. After a quit the app takes up each unsettled record and asks its machine.

- **Trying again repeats the same operation.** The machine's claim makes that safe. A new identity is made only once the machine has said that the first was never received and never will be, or by a person who was told that nobody can say.
- **One writer decides between Cancel and going out,** and writes the decision down before anything is sent.
- **The words have an owner at each step.** They leave the box for the record. For an app session, the machine clears the stored draft in the same step in which it claims the send, so a crash before that leaves the draft, and one after it leaves the message. For a session that this Mac may keep (below), the record holds the words encrypted. For the others they are in memory, and a quit with unsent words there asks first.

This replaces the 60 s in which an unsent act waits silently (P5 Decision Log 108, A4), the pending strip's Send again under a new key, and the composer's Retry. The 5 s cover a normal reconnect, which now takes under one.

*Weighed:* a new message for each retry, found again by its text. It is what terminal sessions do today, and two equal messages can't be told apart. *Also weighed:* the hub holding messages for a machine that is away. The parent rules it out, and rightly: the hub would hold content.

### What the machine's word is worth

- **A ledger has a name of its own,** made with its file. A record notes it. "Never received" from another ledger proves nothing, and the record stands as not known. Today a machine whose ledger was lost answers for operations it has never seen.
- **A result that could not be written down is not known,** also to the asker. Today it is reported as done.
- **An acknowledgement says that the operation is claimed,** for both kinds of session. Until then a message is "Sending…". The words "took the message" go.

### What is checked last, and by whom

The Mac's view can be old by the time an act arrives, so the side that commits it checks once more, directly before.

| Act | Bound to |
|---|---|
| A message from a current view | The conversation. New turns don't matter: it joins what is there |
| A message that waited | The conversation, and that nothing was added to it since |
| Stop | The launch and the turn that were on screen, for terminal sessions and this Mac's own too |
| An answer | The request as it was shown, for terminal sessions too: its text and choices, not only its id |

For an app session the engine host checks as it hands the message to the engine. For a terminal session the bridge checks as it submits. **[proposed as binding]** A bridge does not put such a message in again by itself after a Stop or an Esc; it reports that it did not enter.

*Its limit:* once handed to the engine, a message can't be called back, and a Stop that reaches an engine whose turn has just changed can't be told apart there. Neither engine offers more. So a message that waited is held for review whenever "nothing was added" can't be shown.

### What a machine states about a session

**[proposed as binding: contract X4]** With each view's state, a machine that can states three things over the authenticated channel, and again when they change:

- **The conversation:** a token of its own making, the same for as long as the conversation only grows, a relaunch included, and new after `/clear`, a rewind, a fork or a move to another session.
- **The launch and the ledger** that act on it now.
- **Whether the session is this person's alone:** they are its only owner, by their own enrollment and not as an administrator, it has no shares, and others see it at most listed. Anything unknown makes this false.

The Mac never works these out itself. A session that is this person's alone may be kept here: its recent view (RW5) and the words of a message that waits, encrypted with a key in the Keychain. Without a usable Keychain nothing is kept. When the statement turns false, or access, account or machine identity changes, what was kept is deleted.

### Messages that wait

A person chooses it for each message, only for plain text to a session that is theirs alone, on a machine that states all of the above. Not for approvals, Stop, steering, commands, attachments or shell input. A message waits up to 24 h from the choice, in order within its conversation, and goes only while MAWS runs, the view is current and the check above passes. Its operation is made when it goes out, since a machine answers for an operation for 23 h only.

### Two devices, one draft

A save names the version it started from, and that version is never quietly replaced by a newer one. If the stored draft changed meanwhile, both are kept in the box: the other one first, then what was typed here since the common version. If it was sent or cleared elsewhere, what was typed here stays. Nobody is asked to resolve anything.

### Older machines

They keep today's path with the true words. Trying again repeats the same operation there too, since their ledgers exist. No message waits for them.

## Acceptance

1. For Send, Stop and answers, on app and terminal sessions: the connection cut, the app quit, the machine's service restarted and its engine host or bridge restarted, each before transmission, between transmission and claim, between claim and effect, and between effect and answer. Never two effects; never "sent" or "not sent" where it was otherwise; and the words in one visible place throughout.
2. Send pressed again, from another window too, while the first can still act: one message.
3. A machine whose ledger was replaced, or that failed to write a result: not known, never "not sent" or "done".
4. A message that waited, with a turn, a `/clear`, a rewind, a Stop, lost access or 24 h in between: not sent, with the right words. With none of them: sent once, in order, after a restart of the app as well.
5. Cancel against going out, raced: one winner, and the screen says which.
6. A Stop and an answer whose turn or request has changed: refused, with nothing stopped or answered.
7. The statement about a session, for each way it can turn false: nothing is kept from then on, what was kept is gone, and no file holds words of an excluded session.
8. One draft edited, sent and cleared on two devices in each order: no typed words lost.
9. Old and new clients, services, engine hosts and sminos in each mix.

## Delivery

1. **True results on today's paths:** ledger names, unwritten results, the words, Send again and Retry under the same identity, Stop and answers bound for all sessions, the draft's base.
2. **What a machine states** (X4), for app and terminal sessions.
3. **The record and its line** in place of the 60 s wait and the pending strip.
4. **Messages that wait.** RW5's saved recent view uses the same encrypted store.

The first needs no new decision and helps at once. Sminos changes come before the MAWS part that relies on them, behind a capability.

## Open questions

- Whether the bridge can show "nothing was added since" at the moment it submits. If not, a message that waited for a terminal session is always reviewed first.
- How a fork or a hand-off is seen by the bridge, for the conversation token.
- Whether starting a session on another machine should use the same record. Its path works and keeps its own intent today.
