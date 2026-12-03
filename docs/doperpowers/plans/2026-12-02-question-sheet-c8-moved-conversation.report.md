# Question sheet C8, "the sheet follows a moved conversation": execution report

The spec is `2026-12-02-question-sheet-c8-moved-conversation.md`, in this folder. This report covers how it was carried out. The spec's Progress, Outcomes and "For the composite's writer" sections hold the decisions and the results.

## Status

The work is done. The MAWS pull request is open and ready for review, and the dispatching session merges it.

The work split across two repositories:
- **doperpowers (sminos):** three pull requests, all merged.
  - #712 (M1 and M2) at `7152963ba`.
  - #714 (M2b) at `c286d93c3`.
  - #715 (M2c) at `e6b0c1d6f`, sminos 1.76.1.
- **MAWS:** the branch `question-sheet-c8`, holding M3, M4 and M5. The rig was built on its own branch and merged into it at `0a657736e`.

## How it ran

Each milestone went to a fresh executor, then got a task review, with fixes sent back to the same executor. The controller kept a ledger and was the spec's only writer.

| Milestone | Repository | Review | Rounds |
|---|---|---|---|
| M1, M2 | doperpowers | task review each, then the branch review at high | 3 each, then 1 |
| M2b, a send to an agent counts as delivered only once it lands | doperpowers | high | 2 |
| M2c, an agent's end is read again after a short wait | doperpowers | high | 2 |
| M3, the reader, service, door, wire, app and page | MAWS | task review | 3 |
| M4, the phone endpoint | MAWS | task review | 3, plus a fix the controller read itself |
| M5, the rig | MAWS | task review | 3 |
| M5, the live test | MAWS | medium, on the file | 1 |
| The MAWS branch | MAWS | high, in three parts, then one narrow re-review of the fixes | 1 + 1 |

## What changed the plan

1. **A send to an agent is only queued, not delivered (N29, M2b).** The rig recorded an answer sent to a background agent just before ←. The engine reported it delivered, but the move then cut the agent's request and the answer was lost. The dispatcher ruled that a send counts as delivered only when the agent's own transcript holds it, and sminos got a second pull request.
2. **An agent's end needs a second look (N29's addendum, M2c).** Recording again on M2b showed an answer reaching the agent and also the main conversation. When an agent's turn ends with a message waiting, the engine lists the agent as stopped for a moment before it runs it again. A check at that moment found nothing and rerouted the answer to the main conversation. This also happened in sessions that never moved. A third pull request fixed it: an agent counts as ended only when it is seen stopped twice, a short wait apart.
3. **The rig credited clauses its setup did not test.** Three review rounds narrowed the rig's claims to what each recording actually sets up:
   - H9, and H17 after a resume, are now recorded on the rig, as is the earlier daemon's fallback.
   - §T8 row 3 is marked not verified.
4. **Older phones.** The phone's web app is deployed apart from the daemon, so a phone can run an older build. The new `withdrawn` list on a sheet page therefore goes only to a phone that lists `rl2.sheet-withdrawn`.

## Rulings from the dispatcher and the owner

All of these are written into the spec:
- exit 6 on MAWS's wire is `busy` plus `moved` (§T7);
- the successor's id is shown only where the caller may see Y's sheet, and the phone follows the same rule;
- the owner's copy: "conversation moved", "Other sheets of this conversation", and the four card sentences, as drawn;
- the phone's board and a fallen-back sheet are a stated limit (MAWS #982);
- the host's OS version in recorded transcripts stays, and goes on the residue list.

## Gates and runs

| What | Where | Result |
|---|---|---|
| The whole gate set | `scripts/ci-gate.sh --gates all --class1a pool` on `6e4f2f6eb` (run 47072625871); then the quick gates plus `e2e:document` and `e2e:presentations` on `dfd01ca00` (run 47083925192) | Green, except two causes. One flaky new test in unit 4/4: fixed in `dfd01ca00`, now green. Four jobs (`e2e:document`, `e2e:presentations`, packaged 1/2 and 2/2) fail in setup, because Homebrew's LibreOffice download doesn't match its checksum. Those jobs never reach a test, and none of them runs C8's code. |
| The rig, 16 sets on doperpowers `e6b0c1d6f` | the second Mac, `node --test spikes/protocol-probe/bg-move.test.mjs` | 65 of 65 |
| The live test with a real model, both moves | the second Mac, at `32492d5b3` | every step passed |
| doperpowers, all three pull requests | doperpowers' ten gates | green at each head |

## Spend

C8's live runs cost US$0.1228 in all, by the gateway's ledger, against a cap of US$0.25:

| Run | Cost |
|---|---|
| M2's live check | US$0.0548 |
| M2b's | US$0.0351 |
| M2c's | US$0.0114 |
| The MAWS live test, three full runs | US$0.0216 |

The rig's model is a stand-in and costs nothing.

## Friction routed around

- **The gates.** Hosted Linux timed out on package downloads, so MAWS's quick gates ran with `--class1a pool`, as the dispatcher ruled.
- **Sharing one checkout.** Several executors worked in the same MAWS checkout at once, so each committed by file path and pulled fast-forward before pushing. Nothing collided.
- **The engine version.** The engine on the second Mac moved to a newer release partway through. The rig and the live test recorded what ran, and the version is kept out of committed text.
- **A blocked edit.** One spec edit by script was blocked by the automatic permission check. The same edit went through with the editor tool.

## Not fixed

Ten review findings were recorded and left as they are, each with a reason; they are the 2026-12-03 rows in `docs/tech-debt-tracker.md`. The work left for later is listed in the pull request's Residue section.
