# Question sheet C6.2: execution report

The execution document is `2026-11-30-question-sheet-c6-2-app-remote.md`, beside this file. Its Progress, the "As built" notes of its milestones, its "As run" table and its Outcomes & Retrospective are the record. This report adds what a reader of the run needs beyond that.

## Status

All four milestones are built and each was reviewed clean. The branch review (medium) and its fix wave are closed. The landing gate's state is in the PR's Validation Evidence.

- Branch: `question-sheet-c6-2`.
- Range: from the document at `0910876d6` to the landing head (see the PR).
- Commit trailers: commits up to `ef4c412a2` end with the trailer `question-sheet-design`; later ones end with `question-sheet-composite-owner`, after the session's rename.

## How it ran

The document had four milestones, so it ran under subagent-driven execution:
- a fresh opus executor per milestone;
- a task review (the medium rung) at each frontier;
- fixes resumed on the milestone's own executor;
- the ledger kept under `.doperpowers/sde/` (gitignored).

| milestone | task review rounds | what the reviews found |
|---|---|---|
| M1 | 3 | placement ordering across rows; `holds` meaning an open lane; unplaced items met; then the ruling's persistence (re-accounting a returning question, a never-listed peer told as today, a row told once after its final list) |
| M2 | 2 | a failed put's message the reason alone; channel loss tested for every read; the offline-held put transmitted; one clock |
| M3 | 3 | reconnect grace read as a downgrade (drafts lost); a row mounted during the first lookup; a refused lookup treated as a lost reply; two missing proofs; then a refusal fencing older reads, and a listing after an omitted one relisting |
| M4 | 3 | case 6 focused before first contact; B's fixture checked before A's state and after each restart; then case 5's open tab confirmed before counting no cards |

**The branch review** found 4 issues:
- the persisted set pruned on absence, twice;
- a watched read not recovered after a same-carrier reconnect;
- a failed lookup never retried.

The fix wave is `441924fb7`. Its one narrow confirmation found a fifth: a permanent error retried forever, and an id like `q0` poisoning a lookup chunk. That is fixed in `e9523d4cc`; I checked it against its diff, since the one allowed confirmation was spent.

## Decisions taken with the coordinating session

- **The owner's ruling, "Notify once per question"**, arrived during M1's first fix round and was built there. The two readings I added were accepted:
  1. the set means "accounted for": a question met quietly at restoring or at first contact joins it;
  2. the set is pruned only from bodies in the listed shape.

  The branch review then replaced reading 2: the set prunes nothing on absence and its cap alone bounds it. The coordinator accepted this, and asked for the bound's cost to be named in Z8.
- **The landing merge's `post` rule.** It names another machine's sheet item as in-app only, made explicit rather than resting on an id mismatch. Confirmed by the coordinator.
- **Three readings of M4** were confirmed:
  - B's restart keeps its engine host;
  - the ledger holds the operation;
  - case 3 reads B's numbered channels.

## The composite

The plan was re-pinned twice, before M3 and before M4, ending at `ae6bd217a`. Those commits took every entry the plan had listed for the composite's writer, so the list reads "None at the pin".

Since then the coordinator has said it will correct composite §3's "pruned only from a body in the listed shape" to cap-only in its next docs PR.

## Facts for C6.3, as sent during the run

- Every app of this build lists `rl2.sheet`.
- A device that lists it is fed from `attention.snapshot`, not `attention.list`.
- `subs.ts` gates the `sheet` feed on `rl2.feeds` and `rl2.sheet`.
- `REMOTE_NEEDS` names the five `sheet.*` commands. `refusalReason` and `SHEET_CAPABILITY` are exported from `remote-unavailable.ts`.
- The offer-coverage case pins the offered `sheet.*` names exactly.
- `sheet-world.ts` gains opt-in `feeds`, `bus` and `capabilities`.
- A failed put's message is the reason alone; desk-web's host wants the same rule.
- `sheet-wire.test.ts` holds every body the app reads.
- C6.3's `sheet.session` `binding: 'unread'` marker touches nothing here: the app never reads `sheet.session` over a link.

## Environmental friction routed around

- **The self-hosted pool was down.**
  - Class 1a ran with `--class1a linux`.
  - Before master's #922, a run holding a guest-eligible group waited on the pool's harness build. Those runs were read by their jobs and then cancelled.
  - `--runner macos --lane no-hosted` sent `e2e:transcript` onto the pool lane: run 46410720675, cancelled. The default route ran it on hosted macOS: run 46421015341, green.
- **Two `ci-gate.sh` calls at once from one worktree** made the two-build gate misread the tree's wire. Run alone, it was green.
- **An apt mirror returned 503 on two unit shards** once; the rerun was green.
- **This MacBook shut down abnormally during the landing gate.** The run itself continued on GitHub.
- **e2e:presentations' LibreOffice cask checksum failed in setup.** This is environment: CI-opt reports that some mirrors serve a different file, and a fix is in progress.
- **The browser-cua mini copy failed at `e2e/browser-cua.spec.ts:309`**, the guest-only takeover flake already in the tracker, in code this branch does not touch.
- **Unit flakes outside the branch:** `assistant-ink.test.tsx` timeouts, `weekly.test.ts`, `cua-broker.test.ts` promotion, and `index/source.test.ts`. The last three are logged in the tracker.

## A slip

My landing merge of master dropped the two closing lines of C6.2's describe block in `notifier.test.ts`. I had resolved the block by concatenating both sides, and the shared closing lines sat outside the conflict. The landing gate caught it as a syntax error. It is fixed in `d7f410d6b` and class 1a was re-gated green (run 46556496586).
