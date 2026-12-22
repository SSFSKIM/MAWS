# U3b, landing 2: execution report

Spec: `docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md`, milestones M7, M7a and M8 to M11. Branch `ux-wave/U3b-2`, cut from master `d426106861d5a236dedfc1b708f2103f2680d9e5`, with master `ede53b5b1be93ad62564b37a200962200519f991` merged at `3f27e01fe548eb01ad5db10819f3b689f8fe0c18`. Board ticket 698.

**Status:** done, pending the architect's steps: the branch's xhigh panel (Proof 9), the Mac runs (Proof 10, 11 and 14) and the pull request.

**The range for the panel:** `ede53b5b1be93ad62564b37a200962200519f991..` the commit that adds this report, which is the branch's head at hand-back. The base is the master this branch last merged, which is also its merge base with `origin/master`. The range covers 97 files, +9,946 and −263. The last code head is `b492c8993736702477cf4f09858fa220efcb2cec`; the commits after it touch the spec and this report only.

## What was built

What each milestone landed, as built, is in the spec's Progress and in its Decision Log entries dated 2026-12-02 (UTC). In brief:

- **M7: the five keys.**
  - ⌘F, ⌘G, ⇧⌘G, ⌥⌘↑ and ⌥⌘↓ are menu rows. Main's gate sends a key only to the app page that holds the keyboard. A deliberate menu click goes to the focused window's app page, which acts on its session pane.
  - The prompt chords land 20 px under the top with a tint, and arm ↑ ↓ between messages.
- **M7a: Edit above a compaction.** Edit is shown only while the engine process that ran the prompt still runs, judged by launch equality on the event id (decision 35).
- **M8:** one reading of what a row draws, for counting and marking alike.
- **M9:** the find controller and its resumable pass. It counts, holds what a match opens, keeps the count current while the session streams, and walks earlier pages.
- **M10:**
  - the bar, at card 1's place A;
  - the two highlight tokens;
  - the reveal through every clip;
  - the room under the bar;
  - the lazy chunk.
- **M11:**
  - the scenes of acceptance 16 to 18, 22 to 24 and 28, and the five measured scenes of acceptance 26;
  - the hold scene, fixed so it draws a real session;
  - the tracker rows;
  - the merge of master.

## Milestones, commits and reviews

| milestone | built | fix waves | reviewed at | CI |
|---|---|---|---|---|
| M7 spike | `027b55784` | promoted by the architect's key check | — | class 1a run 46884305839 |
| M7a | `1643feb9c..a6fa7904a` | 1 | `aa194ebf4` | run 46894438641 |
| M8 | `a887bab09..a84d6195d` | 1 | `6f59c9381` | run 46916421356 |
| M7 rest | `a84d6195d..d4e253081` | 1, then the menu click `bbd68e32d..c7d78a1a4` | `d398e7178`, `c7d78a1a4` | run 46920781229 |
| M9 | `f4176ab97..bbd68e32d` | 1, plus one re-review finding | `b6bad5098` | run 46935012117 (`e8d1fb317`); class 1a run 46941299039 (`3ec9a631a`) |
| M10 | `aab80a395..96cc79977` | 2 | `357b9459a` | class 1a run 46948960562 (`96cc79977`); run 46953836539 (`357b9459a`) |
| M11 | `e4dfec1bf..f740f4bcb` (merge at `3f27e01fe`) | 2 | `b492c8993` | class 1a run 46980086075 (`b492c8993`) |

Reviews converged by triage. Findings that were rare, cosmetic, or that only measurements can judge were recorded as tracker rows, not fixed. The spec's Decision Log lists each.

## Validation evidence

- **Class 1a** (static, unit 4/4, probes, e2e:desk-web) is green on the last code head `b492c8993`, run 46980086075. The commits after it change only documents.
- **Focused local runs** on each milestone's paths are in the spec's Progress lines:
  - vitest, one directory at a time;
  - eslint;
  - the web, node and e2e typechecks;
  - `node --test .github/scripts/gate-plan.test.mjs` (132/132).
- **The wire.** `src/shared/ipc/wire.test.ts`, `wire-fingerprint.test.ts` and `src/shared/machine` pass at M11, and `WIRE_MINOR` is untouched by this landing.
- **Not verified:** no Electron scene has run. The Mac list below is what is owed.

## The Mac list, in Proof's order

All "transcript" scenes run under `pnpm e2e:transcript` (the harness build). **Measured** means a scene's bounds are asserted only under `MAWS_TRANSCRIPT_PERF=1`.

**Proof 10. Each scene alone first, then the groups.**

| # | file | title begins | group | run alone with | measured |
|---|---|---|---|---|---|
| 1 | e2e/transcript.spec.ts | find: ⌘F opens the bar … | e2e:transcript | `pnpm e2e:transcript -g "find: ⌘F opens the bar"` | no |
| 2 | e2e/transcript.spec.ts | find: Enter and ⌘G step on … | e2e:transcript | `-g "find: Enter and ⌘G"` | no |
| 3 | e2e/transcript.spec.ts | find: a match is brought into view through what folds it … | e2e:transcript | `-g "find: a match is brought into view through what folds it"` | no |
| 4 | e2e/transcript.spec.ts | find: a match is brought into view inside … | e2e:transcript | `-g "find: a match is brought into view inside"` | no |
| 5 | e2e/transcript.spec.ts | find: in a narrow column … | e2e:transcript | `-g "find: in a narrow column"` | no |
| 6 | e2e/transcript.spec.ts | find: stepping on closes … | e2e:transcript | `-g "find: stepping on"` | no |
| 7 | e2e/transcript.spec.ts | find: the bar is 320 by 44 … | e2e:transcript | `-g "find: the bar is 320 by 44"` | no |
| 8 | e2e/transcript.spec.ts | find: on a list at its first rows … (the room under the bar) | e2e:transcript | `-g "find: on a list at its first rows"` | no |
| 9 | e2e/transcript.spec.ts | find: both highlights survive the build … | e2e:transcript | `-g "find: both highlights"` | no |
| 10 | e2e/transcript.spec.ts | prompt keys: ⌥⌘↑ brings … | e2e:transcript | `-g "prompt keys: ⌥⌘↑ brings"` | no |
| 11 | e2e/transcript.spec.ts | prompt keys: after a chord … | e2e:transcript | `-g "prompt keys: after a chord"` | no |
| 12 | e2e/code-editor.spec.ts | find, one region (acceptance 22): … acts on no session pane, and from the sidebar … | e2e:code | `pnpm e2e:code -g "acts on no session pane, and from the sidebar"` (launches in the foreground) | no |
| 13 | e2e/code-editor.spec.ts | find, one region (acceptance 22): in a split … | e2e:code | `pnpm e2e:code -g "in a split each session pane opens its own bar"` | no |
| 14 | e2e/code-editor.spec.ts | find and the prompt keys from the composer … | e2e:code | `pnpm e2e:code -g "find and the prompt keys from the composer"` | no |
| 15 | e2e/browser.spec.ts | find, one region (acceptance 22), a page of the in-app browser … | e2e:browser | `pnpm e2e:browser -g "a page of the in-app browser: each transcript key"` | no |
| 16 | e2e/composer.spec.ts | Edit above a compaction (acceptance 28) … | e2e:c7 and e2e:composer | `pnpm e2e:c7 -g "Edit above a compaction"` | no |

Then the groups: `e2e:transcript`, `e2e:c7`, `e2e:panel`, `e2e:code`, `e2e:browser`, `e2e:settings`, `e2e:document`, `e2e:side`, `e2e:agents`, `e2e:lane-a`, `e2e:remote`, `e2e:desk-web` and the default group.

**Proof 11. The measured anchoring scene, with the bar closed.**
- Scene: "anchoring: 500 turns stream while old work is expanded", in `e2e/transcript.spec.ts`, group `e2e:transcript`.
- Run `MAWS_TRANSCRIPT_PERF=1 pnpm e2e:transcript -g "anchoring: 500 turns"` twice on master's tree and twice on this one. **Measured.**
- The harness mounts this scene as master's harness does (the keys are opt-in), so the comparison isolates the renderer, including M10's inset path.

**Proof 14. Find's measured budgets.**
- Run `MAWS_TRANSCRIPT_PERF=1 pnpm e2e:transcript -g "find, measured"`, which selects all five scenes. Run it twice, on a quiet Mac. **Measured.**
- The five scenes and their budgets:
  - the first open on 500 turns: ≤ 50 ms;
  - one very large turn: ≤ its derivation + 16 ms;
  - one very large answer: ≤ its first mount + 16 ms;
  - a keystroke's scan: ≤ 16 ms;
  - an update while open: ≤ the same batch closed + 16 ms.
- Each scene also reports its whole first pass. If a budget is not met, the landing stops for decision 29's fallback.

**Proof 12. The owner's look.**
- The hold scene: "M7 and M11: holds a long session, an editable file, a browser page and a document open for the hands-on key check", in `e2e/code-editor.spec.ts`.
- Run `MAWS_U3B2_KEYS_HOLD=1 pnpm e2e:code -g "for the hands-on key check"`. It ends when the app closes.
- Hands-on checks that no scene can make:
  - Enter while an input method composes in the find field;
  - whether ⌥⌘↓ also scrolls the list natively;
  - the cleared marks while typing (the architect's look, 2026-12-02).
- 2026-12-04 (UTC): the owner made the four hands-on checks in their own app after the merge (PR #1029) and all four behaved as expected: Enter while an input method composes, ⌥⌘↓ moving the list once, the marks clearing while typing, and a browser page's keys coming first.

## Confusions

- **Main's gate.** The Decision Log entry "M7 as built" still says main's gate sends nothing on a click as well as on a key. The newer entry above it, on the menu click, supersedes that for clicks. Both are dated, and the newer one is on top.
- **Opening the pull request.** The spec says the architect opens it ("The pull requests"), and the dispatch brief says the same. No pull request was opened here.

## Environmental friction routed around

- **The build VMs went away mid-landing.** Executors' checks ran through `scripts/ci-gate.sh` plus focused local runs, by the architect's ruling.
- **GitHub Actions was degraded.**
  - ci-gate's wrapper gave up after 5 minutes on runs that GitHub created 3 to 6 minutes later. Those runs were found on their `ci/` branches and watched by id.
  - Three earlier M9 ci-gates created no run at all.
- **`pnpm exec` refuses in a worktree with a linked `node_modules`.** Typechecks ran through `node_modules/.bin/tsc` with an 8 GB heap.
- **A stale build cache hid a name clash.** A local typecheck once passed on a stale cache, so the clash (`keys` on the #panel page) surfaced only in CI and was fixed there.

## Residue

None beyond the tracker rows this landing adds to `docs/tech-debt-tracker.md`. Those are recorded items rather than tickets. The scenes and measurements above are owed by the plan, not residue.

Sminos-Session: ux-wave#10d85d03 (MAWS on macbook)
