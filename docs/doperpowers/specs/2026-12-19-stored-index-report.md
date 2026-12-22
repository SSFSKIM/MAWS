# Stored transcript index, stage 1: the executor's report (2026-12-19)

This is the executor's account of `docs/doperpowers/specs/2026-12-19-stored-index-design.md` (ticket 1176, item 1), from its approved pin `0f4f760c1` on branch `ux-wave/stored-index`. The design session (ux-wave) ruled every open question below, and the spec records each ruling where it applies.

## Status

Acceptance 1 to 6 are met. Every Acceptance 5 bar the author set holds on both `e2e:load-diag` runs at the measured head, judged on the worse run; the spec's Acceptance 5 holds the table.

- Measured head: `596fa3879addb9b8b1b310f54ad6672be3d5d3ab` (tree `cec32057`).
- Class 1a, `unit:darwin` and `e2e:desk-web`: run 50545025703, green, with the run's tree checked against the head's.
- `e2e:load-counts`: run 50561623319, green.
- `e2e:load-diag`: runs 50747378561 and 50756214182, both on the measured head's tree; `scripts/index-reading.mjs` refused none of the five readings in either.

| Bar | Run 1 | Run 2 |
|---|---|---|
| Checked load ≤ 600 ms and ≤ 1/3 of the rebuild | 283.5 ms (0.14 of 1983 ms) | 297.6 ms (0.15 of 1994 ms) |
| Fast load ≤ 250 ms and ≤ 1/3 of the cold-open median | 117.6 ms (0.12 of 1006 ms) | 118.1 ms (0.11 of 1041 ms) |
| CPU per open, on ≤ 1/3 of off | 0.18 | 0.18 |
| Encode for the 300 MiB session ≤ 60 ms | 25.2 ms | 27.1 ms |
| Checkpoint size ≤ 15% of the transcript | 9.2% | 9.2% |

## How it was built

The track ran as an orchestration. Three workers started in parallel on file-disjoint worktrees, joined by a shared byte primitive committed first. A service-wiring worker followed, then a load-diag worker. Each fix wave went back to the worker that held its context.

| Part | What landed |
|---|---|
| Shared contract | `checkpoint-bytes.ts`: the plain-data primitive whose `finish()` copies only the bytes written (SB-3a). It was later made lossless for lone UTF-16 surrogates. |
| M1a | `writeState` and `readState` for `UuidKeys`, `RowTable` and `TranscriptIndex` (the form codec, pools, arenas and columns). The lookups' notes are stored, not replayed, because a replay would file early messages differently. |
| M1b | <ul><li>the SB-16 and SB-2 decision inside `endBackfill`'s guard;</li><li>`FileStat`, widened to bigint-nanosecond stamps;</li><li>`PrefixDigest` and `fold-checkpoint.ts`;</li><li>the resume's empty report, check and cut;</li><li>the Acceptance 1 differential: 98 cases, plus a check that dropping a codec field makes it fail;</li><li>the SU-1 and SU-2 benches.</li></ul> |
| M2 | `src/engine-host/store/index-store.ts`: the format, one queue, the catalog, the cap and the floor, the sweep, a bounded stop, and one directory per build. SB-6a is held by `bundle-guard.test.ts`. |
| M3 | The service wiring:<ul><li>`stored-index.ts`, `service.ts`, `engine-host/index.ts`, `ipc.ts`, and the stop at the handover freeze;</li><li>SB-17's owner check at commit;</li><li>tombstones;</li><li>the §8 diagnostics;</li><li>the `MAWS_E2E_INDEX_STORE` seam;</li><li>a bounded cold-open realpath.</li></ul> |
| M4 | The `storeReadings` option, which only `e2e:load-diag` sets:<ul><li>cycles 6 to 8;</li><li>the two reopens;</li><li>the `openCpu` hook;</li><li>readers that check the `store` section against a strict schema before any rule runs.</li></ul> |

## Spec changes during execution

The design session ruled each of these, and the spec records it:
- The stat's time stamps are bigint nanoseconds, kept as decimal strings.
- SB-18 measures a shrink against E and against this load's own stats. One more stat is taken after a nonempty suffix (`1811e3150`).
- SB-11a gives each build its own directory. Another build's directory is swept only after a handover window (`1811e3150`).
- The handover freeze stops the old host's store. After an aborted handover, the old host loads but writes nothing (`445cd6fc4`, `5e58d0a6e`).
- A failed forget erase is tombstoned and retried (`445cd6fc4`).
- SU-1 is CRC-32, with its reading. The author lowered the earlier 64-bit bar (`81592ff12`).
- SB-17 is rewritten. The owner is checked at commit, instead of a generation moved at each detected ownership event, and a session is marked retiring once its forget is accepted (`4f895e1d2`, `5a5e1c38c`).
- These correct the spec to what was built (`7227bd125`, `8d38577fb`):
  - real paths are resolved at cold open;
  - the fence is carried through read-again, which it was not before;
  - the header carries an owner digest;
  - tombstones hold digests only;
  - `rebound` takes ids and their owners.

## Reviews

- **Milestone reviews:**
  - M2, twice;
  - M1 at high;
  - M3 at high;
  - the SB-17 rewrite at high.
- **Whole-branch review:** at high, in two lenses. One covered the fold, the load path and the readers. The other covered the store, the wiring and privacy.
- **Fix-delta rounds:** one at high, then one at medium, then one at medium on the realpath fix. Review stopped by the stopping rule.

Two patterns recurred, and each was taken back to the design session rather than patched again:
- **Fence races came back round after round.** This led to SB-17's redesign: the owner is checked at commit.
- **The store kept reading an fs error as "absent".** This led to one error classifier, and to an lstat check of every store operation's directories, so the store acts only on entries it listed itself.

## Friction routed around

- In a linked worktree, `pnpm test` fails its deps-status check, so single test files ran through `./node_modules/.bin/vitest run`.
- The local node typecheck shows errors in `apps/desk-hub`, `src/endpoint` and `test/endpoint`: 21 at first, 47 after the master merges. All of them are against the linked `org-protocol` package, which is older than the source. The CI static gate is green.
- CI's self-hosted Mac runner went offline for about 1.5 hours. The owner chose to stay queued.
- `e2e:load-counts` failed once on `c8c069cf7`, with the shadow launch's older page not read.
  - A read-only diagnosis implicated no path in this branch. It found a race in the parent's `load-shadow.ts` harness.
  - It also found one unbounded await that this branch added: the cold-open realpath.
  - The design session asked for that await to be fixed (`f5ddffb44`). `e2e:load-counts` then passed on the fixed head.

## Residue

- **The shadow launch's older-page race** (`e2e/support/load-shadow.ts:177`). The step accepts any complete first read since the run began, so it passes on the setup read without waiting for the reopen to hydrate. It then sets `scrollTop = 0` on a view already at 0, which fires no scroll event, and the renderer pages on scroll only. Fix: wait for this click's hydrating-to-live with scrollable rows, make a real offset change on each retry, and keep `sessionTrail` on failure.
- **The encode before `following`.** A first read's checkpoint encode (about 25 ms for the 300 MiB session on the measured lane; SU-2 printed 47 to 60 ms on unit:darwin) runs on the follower's queue ahead of `following`. Moving it after `following` would take it off the first read's critical path.
- **Shipped as tech debt.** These are rows in `docs/tech-debt-tracker.md`:
  - store mutations by path after their directory checks;
  - direct reads not waiting for the previous host's tombstones;
  - a displaced start's deferred tail;
  - the contested-session second realpath lookup.
- **Stage 2 and stage 3**, as the spec's §9 names them:
  - lowering `INDEX_BUDGET_BYTES` on a measured reading;
  - loading a checkpoint in the other role;
  - a fold-input version in place of the build identity.
