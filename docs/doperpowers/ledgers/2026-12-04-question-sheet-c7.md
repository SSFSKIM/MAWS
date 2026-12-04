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
- [x] (2026-12-04) Decision 9, the prestart: the engine host marks a hidden launch's engine `MAWS_PRESTART=1`, on its plan and outside the spec an adoption compares (`fd1dfdb3f`; `src/engine-host/prestart.test.ts`: the hidden plan is marked, its adoption still matches, a launch that is not a prestart is unmarked). sminos 1.80.0 (doperpowers branch `question-sheet-c7`) holds such an engine's sheet start until its first prompt, so one never adopted makes no record; the reason the route crosses into sminos is in sminos's ledger. With an earlier sminos the mark is inert.
- [x] (2026-12-04) Decision 9, the keeper lookup: measured over 1,000 records seeded on disk (a tenth moved, some fallen back, some unreadable with and without a named keeper). Every caller runs on mawsd's one loop, and the endpoint's sheet count resolves every held record at each inventory and at every `session.changed`: one such pass cost a median 20.2 ms with the scan on the second Mac under load about 6, past a 16 ms frame and growing with the square of the records. Taken: a reverse map of keepers and former keepers kept by the held records' own map (`src/services/sheet/keepers.ts`), its answers held equal to the old scan's by a property test (60 seeds × 200 steps over every case the resolve comments name) and through the disk; the same pass now 0.233 ms on the second Mac and 0.629 ms on a CI shard, the measuring test asserting under 16 ms (`c0fe40a79`, `62cf31eaf`; tracker row removed). The service's 2 s poll also checked held records against the listing with an array search; it reads a set now (`27645bf64`).

## Decisions

## Gate runs

- `62cf31eaf` (the keeper lookup), static, unit, probes: GREEN, https://github.com/SSFSKIM/MAWS/actions/runs/47390225936.

## Reviews

## Live runs

## Logged instead of fixed

## For the composite's writer
