# From a change to a question

[Workstation redesign](2026-12-21-workstation-ux-design.md) at 3718e6bf3 · docs/charter.md C5–C8, X7, X10, parent b9a33444d. Owner 21 December: continue on ux-renewal with [#769 item 12 and surviving usability improvements](../../../research/ux-field-study/carry-forward.md).

## Progress

- [x] Scope: follow a change back into the existing conversation, not another editor for asking questions.
- [ ] Integrated replay, review and gates.

## Design and acceptance

- A completed turn with known changed paths lets me open the right file in that turn's Review, without losing the aggregate action. Keep size bounded; distinguish duplicate basenames. Counts must describe their actual scope. Retain recorded edit hunks; distinguish working-file fallback from historical data. Missing or stale data must not silently point at another change.
- Connect Review and the working file. Keep the original comparison accessible, including its scope. Never represent a deleted line or an old revision as the current file. Preserve unsaved buffers, original comments, and existing unavailable states; no implicit save or checkout.
- Add a source line or selection and a review line to the owning conversation's existing draft. Distinguish the path, line(s), before/after, comparison scope and commit or recorded turn and edit when applicable (successive edits can repeat line numbers), including after ordinary draft restoration and serialization. Let me inspect and remove the reference before sending. No automatic file reads for the prompt, no implicit send, no replacing text, selection, attachments or other drafts. Refuse command or memory drafts without changing their routing. Refuse ambiguous targets and unavailable editors visibly rather than routing to a different conversation or scheduling a surprise edit. Stay within existing text and session contracts; do not change the wire or create another persistent draft store.
- Across the same workspace: notice offscreen waiting tabs without evicting titles, see when a pending mod change applies without expanding it, and find connector problems without reading through long healthy lists. Keep all destinations reachable by keyboard.
- Verify with focused behaviour tests (including two sessions, selection, edge cases and changes in availability), an isolated macOS Electron walk from an actual turn through Review and file to an unsent draft, and static, unit, probes and affected Mac e2e gates. One architectural read and high integrated code review against 3718e6bf3. No live user state, installation or merge.

## Outcomes & Retrospective

Pending verification.
