# True results on today's paths: report

Delivery 1 of [One intention, one result](2026-12-27-rw6-operations-design.md), in two pull requests: sminos 1.146.0 (doperpowers 1021, merged) and this one in MAWS. No new screen and no new button. The 60 s wait and the pending strip are as they were; delivery 3 replaces them.

## What a person sees now

X is the machine's name.

| | On its way, or being asked | Done | Not done | Not known |
|---|---|---|---|---|
| A message to an app session elsewhere | "Sending to X…", after a minute "Checking whether X got this…". Send is closed for the same words and says so; other words can go | The words leave the box | "Not sent: X never got it" or "Not sent: X is offline", with Send again | "X can’t say whether this arrived. Check the conversation before sending it again.", with Send again |
| Stop, app session elsewhere | "Stopping…", after a minute "Checking whether X got your Stop…" | The turn ends | "Not stopped: X never got it", or why | "X can’t say whether your Stop arrived" |
| An answer, app session elsewhere | The card says it is unconfirmed, no Retry (unchanged) | The card settles | The reason | "It’s unclear whether X received your answer. Check the session before acting again." |
| A message to a terminal session | "Sending…", then "Checking whether X got this…"; on this Mac "Queued" while the terminal holds it | The row goes. When the terminal has it and nothing more will be heard: "The terminal has it" or "The terminal on X has it", with Dismiss alone | "Not sent: " and why, with Send again | "The terminal (or X) can’t say whether this arrived", with Send again |
| Stop, terminal session | "Sent to X, waiting for its answer", or "Checking whether X got this…" | The turn ends | "Not stopped: " and why | "The terminal (or X) can’t say whether it stopped" |
| An answer, terminal session or this Mac | The card's controls wait | The card settles | "Couldn't deliver the answer", the reason on hover, with Retry | "Couldn’t confirm the answer · it may have been applied", with Retry: a request takes one answer, so a second does nothing |
| Stop on this Mac | "Stopping…" | The turn ends | "Not stopped: " and why | "Can’t say whether it stopped: " and why |

Refusals for what was on screen:

- Stop: "Not stopped: the turn you stopped had already ended" (elsewhere: "… on X"), "Not stopped: no turn was running when you pressed Stop", and on this Mac "Not stopped: that turn started just as you pressed Stop; press it again". Where waiting messages were already held back, it ends with "; the messages that were waiting are held in the queue".
- Answer: "Not answered: the request changed. Review the current request." (elsewhere: "… changed on X.").

Drafts of one session, open on two devices:

- "This draft was also changed on another device. What you typed here is kept in this window only. To see the other version, send or clear this one, then open the session again."
- "This draft was sent or cleared on another device. What you typed here is saved as a new draft."

### On a machine with an older sminos (before 1.146.0)

This is what the owner meets first, on terminal sessions of a Mac whose sminos has not been updated. That sminos has one word for "refused" and for "ran out of time and may have run", so MAWS no longer reads it as "not sent".

| What happened | Before | Now |
|---|---|---|
| sminos says a message failed | "Not sent: refused by X (failed)", Send again | "X can’t say whether this arrived", Send again |
| sminos says the session refused the message | "Not sent: the session refused the message", Send again | "X can’t say whether this arrived", Send again. Most of these were real refusals: this is the price of not being wrong about the rest |
| sminos says a Stop failed | "Not stopped: …" | "X can’t say whether it stopped" |
| sminos says an answer failed | "Couldn't deliver the answer" | "Couldn’t confirm the answer · it may have been applied", with Retry |
| The terminal has the message and has not said that it went in | "May not have arrived", Send again | "The terminal on X has it", Dismiss alone (with a new sminos too) |
| The machine says it never got it | Said as before, taken at its word | "Not sent: X never got it", Send again. MAWS sends nothing more by itself |

Stop and answers are held to the turn and request on screen there too, by MAWS's own check. Two things only a new sminos can catch: a turn that changes in the last moment before the Stop lands, and the same question asked again in the same words.

A session on this Mac that still runs an older sminos mod is as before: its refusal reads "Not sent". The mod is renewed when the session reloads it.

## Which faults were real

Each was seen failing in a test before its fix, except where it says so.

| Fault | Real |
|---|---|
| A second copy of an act goes out after a short drop, and may meet a ledger that never saw the first | Yes |
| "Never came" from a ledger that was lost and begun again reads as "not sent" | Yes |
| "Done" is told for a result no ledger could write down, on all four ledgers | Yes |
| sminos says "failed" for what may have run | Yes |
| "X took the message" on an endpoint's word alone, or on none | Yes |
| A late outcome is only logged, and the wrong words stay | Yes |
| Send again while the first can still act | Yes: at the one-minute bound for app sessions, and for a terminal that had the message. The last (which rows offer it) was not seen red |
| A second answer to one request | No. It already waited for its outcome, and the bridge decides a request once |
| A Stop or an answer in a terminal session hits whatever runs or waits as it lands, here and elsewhere | Yes |
| This Mac's app sessions send Stop and answers unbound | Yes |
| A Stop on an idle terminal session | No, its control is closed |
| A draft from another device is overwritten after a refusal, or cleared by a send from here | Yes, and on this Mac's own sessions too, whose draft another Mac can write |
| Two windows of one Mac on one draft | No, the app has one window |

## What was decided on the way

- **The proof.** An act notes the name of the ledger it goes to. "Never came" from that ledger is "not sent"; from any other, or where only one of the two has a name, "not known". A machine that names none is taken at its word, as today.
- **The second attempt.** Today a copy goes out again whenever the connection drops after the first left and before its receipt: on every such short drop, not a rare path. Now the machine is asked first, which costs one more round trip, and the message goes once more by itself only with the proof and within 5 s of the press. Where: `FOLLOW_MS` in `src/main/machines/remote/timing.ts`; 0 turns it off everywhere. The clock starts when MAWS's main process is given the message, so one that waited behind another counts that wait; one whose files went up just before it never goes by itself. No Stop and no answer ever does, answers on MAWS's own cards and question sheets included.
- **Names are told up front**, in a message of their own (`ledgers`), and with each "never came". The terminal host's name is learnt with its first answer, since asking would wake it.
- **An unwritten result** is final: "not known", and nobody is asked again.
- **A draft cleared or sent elsewhere** leaves one version, so the words typed here are saved. The spec says so now.
- **This Mac's own Stop is held less strictly than one over a link.** The press is milliseconds old, so it may stop a message whose turn has not started, one that streams faster than MAWS reads, and a turn after lost output. Over a link each of these is still refused.
- **A Stop without a turn on screen** in a terminal session is refused by MAWS; before, it was sent.
- **Notifications.** Their buttons answer only the request the banner showed. One from before MAWS last started, or older than the last hundred, says to open the session.
- **A Stop is not sent again by itself after the engine host crashed.** It was before, at whatever turn ran by then.

## For deliveries 2 and 3

- **The short grace (delivery 3) and `FOLLOW_MS` are two windows of one length**: the grace is for a message that never left, `FOLLOW_MS` for one that left and is proved never to have arrived. Both run from the press (`ActRequest.pressedAt`), so a message that waited out part of the grace has only the rest for a second copy. Hand the press on from the renderer then: today it is the moment main got the message, or 0 (never) right after an upload.
- **A page reload forgets what is being asked** (delivery 3's record closes this). The words stand in the box, and Send is open. `remote.outcome` gives an act's end by the name its pending answer carried, however late; the names are this run's.
- **`ActHandle.opId` changes** when a message goes a second time. A record must take the id at the end, or keep both.
- **A terminal that has a message says no more.** sminos could say later whether it went in: its mod already reports it, and about 15 lines would keep it for `query`. Two cases would stay open: words a hook rewrote, and a report lost as the mod reloads. Then "The terminal has it" could end by itself.
- **`moved`** is read as proof that a message did not enter, and MAWS carries it to the successor. For a prompt submitted and not started this rests on the engine never running that queue after the move, which nobody has tested.
- **Drafts.** `draftStandsApart(id)` in `src/renderer/src/lane-b/remote-drafts.ts` is the condition for the spec's line, and `readRemoteDraft`, `dropRemoteDraftSaves` and `tookRemoteDraft` are what taking the other version needs. Any write of the draft from outside this queue, a mark of delivery 3's included, reads as another device's change.
- **Words that stand apart are lost at a quit**, without a warning, as long as another draft is stored on the machine.
- **The two halves are independent.** A new MAWS works with an old sminos as above, and an old MAWS passes the new fields by.
- **For what a machine states (delivery 2):** a presence with a `turn` and `controls['interrupt.turn']` marks an sminos that compares turns; `ledger-name` in its hello, one whose word can be believed.

## Reviews

The sminos half had one review at `high` and one of its fixes; MAWS the same. What was left is in the pull requests and once in each repository's list of debt.
