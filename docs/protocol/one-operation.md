# One intention, one operation, one end

Contract X5. For whoever sends something a person meant to another machine: a message, a Stop, an answer, a save, a start. Why it is so: [the operations design](../doperpowers/specs/2026-12-27-rw6-operations-design.md), [its record as built](../doperpowers/specs/2026-12-27-rw6-intent-report.md), [messages that wait](../doperpowers/specs/2026-12-28-rw6-wait-report.md), [pressed acts](../doperpowers/specs/2026-12-30-rw10-pressed-acts-report.md). The device's side: [`acts.ts`](../../src/main/machines/remote/acts.ts) and the record of a message in [`src/main/intents/`](../../src/main/intents/). The machine's side: [`actions.ts`](../../src/endpoint/actions.ts), and the ledger of whoever runs it. Exact form: [`action.ts`](../../apps/org-protocol/src/action.ts), [`schema/intent.ts`](../../src/shared/ipc/schema/intent.ts).

Abilities named here: `rl2.ledger-names`, `rl2.turn-bound-stop`, `rl2.request-bound-answer`, `rl2.pressed-wakes`, `rl2.waited-sends`, `rl2.pty-input`. How to ask for one: [the connection](machine-connection.md).

A connection can end after an act left and before its answer came. Then nobody here knows whether it ran. Sending it again could run it twice, and saying "failed" could be false. The rest of this page follows from that.

## The act and its question

```jsonc
// the press, once
{ "t": "act", "action": { "opId": "<unique>", "opCreated": "…", "nonce": "…", "action": "session.send", "session": "…", "context": { … }, "args": { … }, … } }
{ "t": "ack", "opId": "…", "state": "accepted" }          // the machine has it. Not: it is done
{ "t": "done", "opId": "…", "outcome": { "state": "done", "result": { … } } }
// the channel ended before `done`: only ever ask
{ "t": "query", "opId": "…", "opCreated": "…", "executor": "engine-host" }
{ "t": "queried", "opId": "…", "state": "not-received", "ledger": "<name>" }
```

- **Once a copy may have left, it is only asked about.** Never sent again under the same id, and no refusal of a second copy settles the first.
- **One ledger knows.** Whoever runs the act (the engine host, sminos for a terminal, the machine's services, the terminal host, the endpoint) writes it down before it runs, and answers for it for a day. The app stops asking after 23 h.
- **`not-received` is a promise**: that ledger has never seen the act, and will refuse it from now on. It proves "not sent" only when it comes from the ledger the act was sent to, by name (`rl2.ledger-names`). From another one, such as an engine host that has since been replaced with an empty ledger, the end is `unknown`. A machine that names none is taken at its word, and nothing is then sent again by itself.
- **`unknown` is an end, and is shown as one.** Say what to check; don't offer a plain "Retry" that would make it look safe.

| End | May be said | What helps |
|---|---|---|
| done, or failed there | what the machine answered | |
| refused, `not-sent` | nothing ran and nothing will | the person presses again |
| `unknown` | it may have run | the person looks, then decides |

**Again by itself, in one case only.** With proof that the first never arrived, and within 5 s of the press, the same intention goes once more as a new operation. Never a Stop, an answer, a delete, a shell, or an act signed by the person: those are pressed again (`NEVER_FOLLOWS`).

## Who decides

**Main keeps the one record of a message**, a Stop or an answer, from the press to its end. A window shows it and asks for changes; it keeps no copy that could send. Each change is one step, so of a Cancel and a copy going out exactly one wins, and the loser is told. What may have left is on the disk before it leaves, without its words, so that after a quit the app goes on asking instead of guessing. Don't build a second outbox beside it.

**The side that runs it checks last.** What the person saw travels with the act, and is compared in the same step in which the ledger takes it. A check on this side only saves a trip.

| Act | Is bound to | If that moved on |
|---|---|---|
| Stop | the launch and the turn that was shown | refused; never stops the next turn |
| Answer | the event that raised the request; a terminal's, that appearance of it | refused |
| Message, setting, command | the conversation, or the launch it was pressed in | refused, the words kept |
| Save of a file | the contents (`hash`) and the checkout that were read | both versions kept |
| Save of a draft | the revision it replaces | refused; both versions kept |

A machine without the ability to check is not sent the act in an unbound form. For a Stop or an answer it is `not-offered`, and the words say that the machine is older.

A limit: the engine's own interrupt names no turn. The engine host compares the turn right before it, and a turn that ends in that instant can't be told apart.

## Time

Something pressed now and carried out much later surprises the person, who may have done something else since.

- **A message** goes within 5 s of the press or not at all, by the clock, so also after sleep. Pressed while the connection is known to be down, it is `not-sent` at once. The words stay where they can be sent again. The message that starts a chat is held back once the machine was away for more than 5 s, also where the chat itself started.
- **A Stop, an answer, a save, an upload, a delete, a machine's restart** go on the channel they were pressed on, or not at all (`atOnce`).
- **A transfer in parts** may take as long as it moves. Its 5 s run from the loss of the channel; one longer absence ends it. Only its last part has an effect. See [result-by-reference](result-by-reference.md).
- **Keys in a terminal** typed during a drop go if the machine is back within 5 s. Keys that were sent and not confirmed are sent again only if the machine says which it has (`rl2.pty-input`); otherwise all that are uncertain are dropped, and the terminal says so.
- **Every other act a person pressed** (a model or a mode, a change to the queue, Send to, the start of a chat, a commit) goes the same way: on a connection that was there by 5 s after the press, or not at all. What it had to wait for first, such as a session that starts, doesn't give it more time. Where the window makes one press in several acts (move a message, then send it now), it names the press with each later one (`pressedAt`). A computer that slept for more than 5 s counts as a connection that was gone. A confirmation (Touch ID) is a press of its own; a signature nobody was asked for isn't. The person reads "Not changed: … doesn't answer", and what they chose or wrote is still there to press again. [`acts.ts`](../../src/main/machines/remote/acts.ts) holds every act to this by default, so a new one needs nothing.
- **An act goes later only where its maker says `late`, and why.** Nobody pressed it: a draft saved as it is typed, the organization's state and a grant brought to a machine, a terminal attached again or listed, a port opened for a page. Or late is as good as now: a cancel, the end of a shell that would else run on. Or a message's own record keeps its time. Such an act may wait the 60 s in which its machine would still take it.
- **60 s is also how long an answer is waited for** before the window says that it isn't known yet. That counts from the press and sends nothing.

**Waiting longer is the person's choice, and only for a plain message** (`rl2.waited-sends`): up to 24 h, in a session that is theirs alone, stored encrypted. When the machine is back it checks in one step that the session is still theirs, that the conversation hasn't moved and that nobody stopped it. If all hold, it goes once; if not, it comes back to the person with the reason. To a terminal it never goes by itself: the person is asked. With an older machine nothing waits.

**Starting a session to take a message** is one operation with the message (`rl2.pressed-wakes`), so neither can happen without the other being known. A machine without it is asked in two steps, the start and then the send, each under the 5 s. A session that a person stopped starts only if the person says so in that press.

## What each side must not do

- Report `accepted` as sent, or a closed channel as a failure.
- Turn a record it can't read, or an `unknown`, into a new act.
- Move a pending act to another session, launch or machine because the first is gone.
- Retry an act from a view's or a feed's own retry. That is for reads.
- Let an older peer run a weaker form of what was pressed.

## Adding an act

A name the executing side takes through its ledger, what it is bound to in its own input, `atOnce` where what the person saw may not stand on the next connection, and a capability of its own in `requires`, judged as each copy leaves. If only the act needs that ability, and not the question about it, list it in `COPY_ONLY`: after a rollback the older build must still be asked. Input that is somebody's text goes in `KEPT_WITHOUT_ACTION` ([`actions.ts`](../../src/endpoint/actions.ts)), or the ledger keeps it.

Held by: [`acts.test.ts`](../../src/main/machines/remote/acts.test.ts), [`cuts.test.ts`](../../src/main/intents/cuts.test.ts), [`waits.test.ts`](../../src/main/intents/waits.test.ts), [`starts.test.ts`](../../src/main/intents/starts.test.ts).
