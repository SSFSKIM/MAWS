# The working session · desktop redesign

Parent: docs/charter.md at b9a33444d (C5–C8, C10–C11, X7). This is the first production cut of research/ux-field-study/README.md and its evidence, not a second mockup. Owner direction 2026-12-21: implement on a branch, compare the earlier observations, use real session replay, take mature Claude Desktop patterns broadly, preserve useful MAWS affordances and remove the logo.

## Purpose

Start a session knowing which project and machine it targets. Read an answer and inspect the work beside it without losing session identity. Inspect a queue of interruptions and return without accidentally answering or losing one's draft. These three scenes must work together in the actual app, including when busy and in dark mode.

## Progress

- [x] Owner accepted the direction with the constraints above.
- [x] Baseline 69846e9e8, architectural read folded: request identity across replacement and reading vs mounting.
- [x] Integrated renderer, replay pictures, branch review and gates.

## Design

Use Claude Desktop Code 19.39161.4 as the primary starting point throughout: distinct neutral rail, restrained selected fills, deliberate whitespace between turns, crisp stateful controls, generous start field, quieter compact reply, task-first secondary panels. Use MAWS tokens and our own implementation. No in-window logo, mascot or replacement wordmark. This does not remove the macOS app icon. Keep the light default, dark parity, focus visibility, reduced motion and current keyboard routes. Treat the study's pictures as a hypothesis; keep more utility than the picture shows.

### Reconciling the older observations by action

| When I… | Earlier observation and today's tension | Direction for this branch |
|---|---|---|
| start and choose | November 27: pre-session model confusion; December notes: compact reply, gateway models under more. Study: blank pill and effort-first. | Visible task prompt, natural project heading with no branding, room to write initially, compact integrated reply. Make the model list directly reachable first. Preserve pending/unknown model truth, permission, route, effort, isolation, location, voice, add and context. No change to providers or default privileges. |
| find or switch | Older notes: keep multi-tab and project grouping, hide irrelevant noise; study: unreadable titles, search displaced by waits. | Tinted rail, quiet project hierarchy, named Overview and legible reasons. Prioritize the current tab under pressure; keep useful actions, pins, splits, quick replies and keyboard names. No forced accordion or timed hold. |
| read and inspect | November 12/22: compact folded activity, order, spacing and smooth disclosure. December: files, preview, tree toggle, compact environment, context, connectors. | Keep exact history, report mode, existing grouping/exceptions. Distinct reading rhythm, unobtrusive summaries, discoverable per-turn review when available, less framing around tools. Keep preview/source/copy, tree, tool tabs and ownership. Don't substitute a mock diff. |
| supervise | December 17: triage across projects, see what's working even apart from requests. Study: grid wastes space, interruptions displace work. | A named, navigable list and selected detail for Overview, retaining live/unread/held work, direct request forms, sheet receipts and tasks. Make inspection distinct from resolution, selection by identity not array position. Keep return to work cheap. Do not infer a request from prose. |
| scan at a glance | #769, #720 and #770: word economy, warm paper, system face, rounded named tabs, quiet marks, glass. | Adopt restraint, warmth, geometry and selective lift, not a second glass renderer, persistent animation or hidden essential text. Use an optical hierarchy, not just recoloring. |

Earlier notes are evidence, not blanket approval for unrelated features. Defer snooze persistence, multi-device search/index changes, delivery/permission policy changes and global shortcut remapping to separate work. Preserve the existing engine, data, session, tab, accessibility and native browser contracts. No copying reference assets. No owner data in fixtures, captures or commits.

### Shared seams

Existing stores remain authoritative; no duplicate app, production demo route, invented state or new persistence. Keep one active action target for a given request; inspecting a row cannot trigger an engine action. Bind the detail to the request, not just its session. If a peer resolves one of two waits, no press intended for it may reach its successor without deliberate re-selection. List navigation and exit do not own answer keys. While Overview covers the main conversations, they are not read or viewed; keep their render lifetime distinct from their read state so returning is cheap. Preserve partially written answers, gestures, narrow access and escape from the layer. Mounted inputs retain drafts across temporary overlays. Tools continue to run when hidden, and opening changes targets the originating turn. Existing panel and keyboard mechanisms survive; this cut does not redefine the scope of a grant or the meaning of a queued message.

Use existing semantic colors plus rail, selection, focus and surface roles as needed. Starting sizes, not fixed contracts: 14/20 controls, 13 secondary and code, 15/23 prose, 32–34 rail rows, 16–20 icons, 14–17 writing corners. Preserve virtualization geometry and user size preferences. Separate ownership of foundations, navigator, composer, conversation and Overview; use existing token names across these areas. Tune against the same replays rather than global pixel inflation.

## Acceptance & Verification

- Photograph the production renderer in isolation using recorded repository session data and scratch state. The three pictures must actually reach a targeted draft, readable populated conversation beside an inspection tool, and a populated Overview. Document what is recording vs staged and how to reproduce. Compare baseline and branch with the same input. Check both themes and narrower layout. Never use a live approval or owner's history for proof.
- New chat focuses the editor with a visible cue. Inspect model and permission, compose a mixed-language draft, and revisit it. Check suggestions, direct model access, toolbar actions, and that the target stays legible under compression.
- Read a real answer, expand activity and inspect changes or a file in context. Verify the selected session remains identifiable and restoring the pane works. Keep existing disabled, failure, no-edit and focus semantics.
- Inspect several distinct waits without resolving them, including a question and a task where fixtures allow. Check keyboard and pointer navigation, work beyond waits, replacement in the same session immediately before a keypress, an unread arrival in a covered conversation, and return without losing the underlying draft or split. Validate native coverage where the affected layer crosses a browser.
- One architectural read and doperpowers:review-code high on the integrated branch; focused behavior tests during iteration, then scripts/ci-gate.sh <worktree> --gates static,unit,probes on committed code. Use a Mac under the load rule for actual renderer checks. No merge as part of this branch request.

## Outcomes & Retrospective

The [action comparison and pictures](../../../research/ux-field-study/README.md) distinguish the work on this branch from the original proposal. No engine changes, live approvals or migration.

- **Replay.** The [isolated walk](../../../e2e/ux-shots.rig.ts) passed on macOS with the same inputs against `b9a33444d` and `b81ef46be`: three scenes × two widths × two themes per build, plus the model menu. After inspecting both waits the editor retained its text, focus and caret offset; neither wait settled. The reading path folded and reopened recorded activity, then checked that the viewer was beside the answer and the tree beyond it.
- **What changed on contact.** Prioritizing the title alone still cut it to four letters at 960px beside Files. Sharing the header when space runs out preserves the reading panes and remembered widths. A worktree row lost 12px of title space until we adjusted insets and the age slot. The shell's palette check caught old-theme ink during a switch; press and disclosure motion no longer animates theme colours.
- **Review.** The architectural read separated mounted from read and bound the inspection to a specific request. The high code review exposed lost focus and restored free text claiming decision keys, draft loss, sheet record ambiguity and two transient read paths. All six findings were fixed, with tests using the real dispatcher and both local and remote sheet addresses.
- **Coverage.** Focused Mac checks exercised model selection, narrow composer controls and plugin labels, transcript disclosure and receipts, and search over 785 matches. The [native browser job](https://github.com/SSFSKIM/MAWS/actions/runs/50695546862/job/156432501529) passed at `5b765af02` before the remaining queued jobs in that run were cancelled. The [workflow timer duplicate](../../tech-debt-tracker.md) seen in a later unit run is outside this change; the next [static, unit and protocol run](https://github.com/SSFSKIM/MAWS/actions/runs/50697140053) passed.
- **Initial redesign gate.** [Run 50698426888](https://github.com/SSFSKIM/MAWS/actions/runs/50698426888) at `b81ef46be` passed static checks, all four unit shards, protocol probes and 27 macOS layout scenarios.

### Icon revision · 21 December

The owner asked for a new in-app icon set. In the [same replay before and after](../../../research/ux-field-study/icons-compare.png), Overview and Artifacts no longer share a grid, and a pending permission and a question have different silhouettes even in the same colour. All tabs carries the session state without changing the name a user types to reach it. The [assessment of earlier proposals](../../../research/ux-field-study/carry-forward.md) distinguishes this change from recommendations, including the [subsequent file-to-draft work](2026-12-21-file-to-draft-design.md).

[Run 50711003797](https://github.com/SSFSKIM/MAWS/actions/runs/50711003797) passed static, unit, protocol and macOS layout checks at `e7a558857`. Independent review caught a hidden status character interfering with menu typeahead. A regression test reproduced it before the fix. The isolated Mac walk passed again at `417b8366f`; the pictures above now use that build.

[Run 50712381337](https://github.com/SSFSKIM/MAWS/actions/runs/50712381337) at `417b8366f` passed static checks, all four unit shards (including the typeahead fix) and macOS layout. Only research images and documentation changed afterwards. This is a branch review, not a full release gate or an installation.

### Replacement readiness · 21 December

The owner accepted the design at `95484830e` and asked to prepare it to replace MAWS. Integrate current master without changing the engine, wire, stored draft or layout formats. An installation is a separate decision: an ordinary launch of a packaged copy against the default profile can change the machine daemon, even from outside Applications. Keep the existing bundle and the live profile out of the rehearsal.

- [Upgrade and back](../../../e2e/ux-upgrade.rig.ts) exercises the installed generation, the candidate, then the installed generation on one disposable profile. Keep two tabs, the selected session, multilingual draft and its new quotation; the older composer must still be able to remove the quotation by itself. Exercise Files while Overview covers the composer as well as after returning. Record the two bundle revisions externally: both report the same app version.
- [The three scenes and the file-to-draft walk](../../../e2e/ux-shots.rig.ts) take a packaged candidate, not just the unpacked renderer. Check focus, actual requests waiting through inspection, file identity, themes and narrow widths. Do not use a live session or a real prompt.
- [Readable secondary text](../../../src/renderer/src/styles/contrast.test.ts) checks the contrast on the selected rail, active source line and tinted diff rows; testing foregrounds against the page alone missed the difference. This is not an accessibility certification.
- Keep release evidence on the candidate PR: revisions, ordinary checks, cross-build against the installed revision, packaged tests, and any failures or unavailable checks. Use the gated tree for integration; do not promote a preview bundle or infer approval to replace an installation from a passing run.
