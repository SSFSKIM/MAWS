# Fleet View FV2: execution report (2026-12-04)

Executed `docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md` (MAWS #1017) through subagent-driven execution: one `doperpowers:task-executor` per milestone, a `doperpowers:task-reviewer` at each frontier, and the branch reviews at medium (`doperpowers:reviewer-medium`). The plan is the record of every decision: its Progress, the "As built" paragraph under each milestone, the Limits, "For the composite's writer" (items 1 to 12) and Outcomes & Retrospective. This report is the account around it.

## Status

DONE. Both parts are gated green on their exact heads; the landing is the landing architect's.

- **First part (M1 to M3)** landed as MAWS #1042 (master `f9af7970f`). Gated on head `b94aae706`: run 47457942000 (static, unit, probes, unit:darwin, e2e:lane-a, e2e:remote, e2e:machines, e2e:supervisor-daemon) and run 47458272621 (e2e:desk-web-hub).
- **Second part (M4)** is open as MAWS #1051 from `fleet-view-fv2`, head `988786407`, holding master `95bd94736`. Gated on that tree: run 47471593957 for everything but desk-web-hub, whose job there was cancelled while queued behind a busy mini, and run 47481488076 for e2e:desk-web-hub on hosted Macs. The architect has both runs.
- Everything is behind `MAWS_FLEET_STORE`, which is off by default. There is no `WIRE_MINOR` change.

## What moved during the run, folded into the plan

- **F11.** Settled at dispatch: M1 to M3 land as the first part where H1 is late.
- **The door's set.** The floor for an act on a thread became set 3, after the gap in set 2's carry (doperpowers #763/#764). The pinned copy is set 3 as published at doperpowers `87ed8c43b`, sminos 1.88.0.
- **Fields drawn from a thread's other sessions** (summary, status, an aged charge). These were found to carry a previous occupant's text. They were withheld outright after an age-based rule proved unsound, and are now sent by writer from sminos 1.89.0 (doperpowers #765, merge `4f74c5f8b`).
- **The store's upload after the list's answer.** H2's engine, fixed by #1041. FV2's stamps move on a private turn or an owner change from the endpoint's own records, and a test holds them steady across unchanged reads.
- **F7's bound.** Near its edge at eight channels. Its lever before `churnMs` is doperpowers #759, a single `channel show` over several channels.
- **Clause 1.** Reduced, with acceptance: the `appSessionId` join is proved on H2's double, not on the built daemon.

## Reviews and fix waves

Each milestone was reviewed. The four wrong-effect classes the brief names were fixed; stale displays and visible refusals became Limits. Each review had one re-review, then stopped; where that re-review found more wrong-effect cases, they were fixed with no further round.

- **M1.** Cut timestamps were held to sminos's form, and `doorSet` now requires `v: 1`. Two Limits.
- **M2.** Four races, each binding a read to its stamp's generation. Then two more: a superseded stamp call binds nothing, and the standing reads only the current listing. Follow-ups survive a restart.
- **M3.** An act runs only at the door whose token its admission proved, with the launcher resolved once. The link-down acceptance test was made real. One duplication was dismissed by the spec's rule.
- **Branch review, first part.** P1-a: drawn fields. P1-b: H2's engine, routed to its holder. P2: a Limit.
- **Branch review, second part.** A projection revision in both stamps. Five acceptance checks that could pass while proving nothing were made to fail when their guard is removed. One flaky wait was fixed.

## Friction routed around

- The MacBook runs no typecheck. A TS2367 narrowing error in M2 was caught by the hosted static gate and fixed.
- The mini was busy all night. The second part's e2e:desk-web-hub was re-run on hosted Macs (coordinated by the dispatching session).
- A background `ci-gate` started with `&` gives no completion notice. Its log was watched with a polling wait instead.

## Not done here

- **The plan's last Progress line** ("The second part's pull request…") is unticked. Ticking it would move the gated PR head, so it belongs in a later commit or to the composite's writer once #1051 lands.
- **This report** is not committed, for the same reason.

## Residue

- **The once-more flow is duplicated** between `channel-standing.ts` and `sheet-standing.ts`. The plan forbade editing the sheet's files, so a shared helper needs the store holder's agreement.
- **`FLEET_STORE_DEFAULT_ON` is false.** Fleet View syncs on no Mac until FV4's sitting or the store's switch-over turns it on.
- **The channel kind's door set can be stale on a quiet machine.** It is in the tracker. It closes when the installed sminos's token moves the channel stamp.
