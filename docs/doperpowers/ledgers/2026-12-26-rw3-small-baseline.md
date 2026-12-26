# RW3: the small baseline

> **Child:** RW3 of [One workstation across machines](../specs/2026-12-20-remote-workstation-design.md). **Status:** complete, 400 of 400 slots taken (2026-12-26T08:06Z), 389 measured. **Setting:** one Mac (the mini), a simulated network of +40 ms, a local hub. Not a two-Mac result and not a full X1 result.

Collection `base1`, build and harness [`0b381a4de6`](../specs/2026-12-20-remote-workstation-interfaces.md#release-pair). Rerun the report from a checkout of that build: `node --experimental-strip-types test/support/rw/collect.ts small-report <evidence dir>`.

## Answer

1. **Nothing failed.** All 389 measured runs did what was asked. Large, rare failures are not ruled out at this size.
2. **Recovering from a short drop is the longest wait**, 1.3–1.9 s in the median against a target of 1 s, and most of it is the app waiting on a timer while the route already works.
3. **A cold open comes second**, against a target of about 0.35 s: 0.7 s for an app session, and somewhere from 0.35 to 0.85 s for a terminal one, whose figure the driver rounds up.
4. **Direct and relay are alike** for these small loads, as the study found. The relay's cost is in bulk, which this baseline does not carry.
5. **An app session's draft comes back late on a switch**, and typing before it does can lose it.

## Figures

Milliseconds from the action, median / 19th of 20 (close to the worst run). A round trip measured 49 ms direct and 52 ms relayed.

| Journey | Milestone (target) | Terminal, direct | Terminal, relay | App, direct | App, relay |
|---|---|---|---|---|---|
| Open cold | current view (about 350) | 912 / 930 | 906 / 931 | 671 / 693 | 680 / 702 |
| Switch back | readable (100) | 90 / 136 | 124 / 155 | 78 / 96 | 83 / 100 |
| | current | 186 / 208 | 193 / 224 | 247 / 278 | 248 / 282 |
| Send | feedback (100) | 126 / 193 | 126 / 138 | 150 / 171 | 149 / 183 |
| | receipt (about 150) | 159 / 226 | 160 / 168 | 185 / 196 | 189 / 223 |
| Stop | feedback (100) | 145 / 160 | 153 / 175 | 248 / 255 | 248 / 250 |
| | receipt (about 150) | 181 / 197 | 196 / 214 | 281 / 289 | 281 / 283 |
| Short drop | controllable again (1,000) | 1,387 / 1,898 | 1,871 / 1,891 | 1,335 / 1,853 | 1,425 / 1,923 |

17 to 20 runs per cell.

**How to read them against a target.** Two things make a mark later than what a person sees.

- *Several checks.* Each mark follows a few by the test driver. On a hosted Mac that was 140–300 ms for a cold open; on the mini it was not measured.
- *Rounding.* Where a journey waits for an element through Playwright, the driver looks 0, 20, 70, 170, 270 and 770 ms after it begins to wait, then every 500 ms. A change just after one look is seen at the next. This applies to the terminal's cold open, short drop and switch, and to Stop for both. The app session's cold open and short drop are watched frame by frame in the page and are not rounded.

So a miss of under about 200 ms is not shown to be the app's, two rounded figures one step apart may be nearly equal, and a before and after on a rounded mark can move by a whole step or not at all. A comparison should stamp the frame in the page instead.

## What explains the waits

**Short drop.** The cut lasts 2 s and the clock starts when the route is back. After a loss the app tries at once, then after about 1 s, then after about 2 s more (`BACKOFF_MS`, each ±20%). The attempt after the return is therefore due about 1 s later. The app-session times spread evenly from 0.95 to 1.94 s, as that timer predicts, while the host answers within 5 ms. This is read from the code and the spread, not from a trace. A wake probes the routes every 100 ms instead, which finds a route that refused connections at once. The baseline's cut accepts each connection and drops it, so there a probe succeeds all along and the wake's own back-off (0.1 to 2 s between attempts, `LANE_BACKOFF_MS`) would decide.

Terminal times fall in two groups exactly 0.5 s apart because the driver's own check repeats every 0.5 s. They are rounded up by as much, so the two routes' medians, 1,387 and 1,871, are not a difference between routes.

**Cold open.** For an app session the host takes 375 ms to answer, waiting for the transcript to be read; #1261 removes that wait. For a terminal session the host spends 200 ms on its first reading of a transcript, which in real use happened on about 5% of opens. Its 912 ms is the look at 770 ms: the row was drawn after the look at 270 ms and before that one.

**Drafts.** 28 of 37 switches back to an app session found the message box without its draft (`lost-draft`). The draft is kept on the host, and the box is rebuilt empty and filled one round trip later, so the text is late, not gone. But the app fills it only if nothing was typed meanwhile (`mount`, `src/renderer/src/composer/editor/controller.ts`), and the next save replaces the draft on the host. A person who types at once loses the older text, more easily on a slow link, and so does one who sends at once (the send clears the stored draft too) or who opens the session while its machine is away. A test showed each of these on the baseline's build. #1279 fixes them: nothing is saved until the box has taken the stored draft in, which then goes before what was typed.

**Stop.** The button acknowledges nothing by itself. It changes when the turn has ended, one round trip and the host's own work later, or reads "Stopping…" once 300 ms have passed (`STOPPING_AFTER_MS`, `src/renderer/src/lane-b/stop-act.ts`), so the wait grows with the link. #1281 shows the press at once for a session on another machine, whatever the link. The 100 ms between the two kinds of session is the driver's rounding: every figure sits in one of two groups 100 ms apart, 5 of the 20 app runs on the direct route are in the lower one, and the real difference may be a few milliseconds.

## Validity

11 runs are void, all because the Mac was busy: 7 never started, and 4 started, succeeded and are in no figure. No void hides a failure. Every `send` run carries `text-loss`: the composer trims a final line break before sending, a known and deliberate trim. The harness calls a collection with any void run incomplete, so its report says so. Runs were taken in calls over three days; round 10 has a pause of 33 minutes between two runs, agreed with another user of the Mac.

## What it says about the drafts

- [One remote runtime](../specs/2026-12-24-rw4-remote-runtime-design.md): its route race goes first, since it addresses the longest wait. The wake's code does most of it, but not its retry pace, which would leave this journey where it is.
- [The current view](../specs/2026-12-24-rw5-current-view-design.md): still the answer for long sessions, but this baseline does not price it. Its sessions are short, and the study's journals and logs are the evidence there.
