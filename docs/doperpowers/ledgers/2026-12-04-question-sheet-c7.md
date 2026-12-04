# C7: The flip, phase 1 (MAWS) — ledger

> **Parent:** composite spec `docs/doperpowers/specs/2026-11-23-question-sheet-design.md`, child **C7** ("The flip"). **Parent pin:** branch `question-sheet` at `87f65d2dd47ad18c8c4a395bd13ee3d8ebe45c7b` (the composite's sha256 there `a29cbfac905989c685f629995b161aeaf1d27cdfa01f3266aa09b3a16ac9676c`; master `da1f9e54a` plus the writer's rewrite of the C7 section). The child's section is its spec. sminos's half keeps its own ledger, `docs/doperpowers/ledgers/2026-12-04-question-sheet-c7.md` in the doperpowers repository.

## Scope

Phase 1 only: the parts that change no default. Phase 2 (new launches served no `ask`, the Tools submenu's and the Settings row's choice, the e2e seam) waits for the dispatcher's word that C6's recomposition closed. This branch is phase 1's MAWS pull request (pull request 2 of the dispatch); it does not need sminos's.

## Rulings started from (the dispatcher's, 2026-12-04)

- Decision 5, one wording in the channel: made in MAWS at the channel journal's boundary (`src/services/channel/register.ts`), whichever lane tells it, in MAWS's words: the labels or the person's text, `Dismissed`, `Withdrawn`.
- Decision 6, a pair's visibility: one rule per pair, the same in both orders of arrival, never showing a pair to a reader either lane's rule would not. The executor writes the exact rule here and waits for the dispatcher's yes before building it; those commits are reviewed at high.
- Decision 9, the costs of many records: an unadopted prestart makes no record; the keeper lookup in the sheet service is measured over about a thousand records in a unit test and given the reverse map if it reads slowly.
- Decision 4's floor: one recording of a sheet launch whose sminos chose `none`, in which the engine's built-in question tool is listed, called and answered.
- Spend: no paid live run until the dispatcher relays the owner's yes and its cap.

## Progress

- [x] (2026-12-04) Worktree `.claude/worktrees/qs-c7`, branch `question-sheet-c7` from `origin/master` `da1f9e54a`. The composite at the pin was read there (C7, §7, §9, §11, X6, Acceptance 12 and 13); it has not changed since the pin.

## Decisions

## Gate runs

## Reviews

## Live runs

## Logged instead of fixed

## For the composite's writer
