# Making MAWS a complete client for Claude Code mods

2026-12-22. Branch `mods-client-repair`, from `ux-renewal`; it returns to `ux-renewal`, not to master.
Evidence and the item-by-item comparison: `docs/doperpowers/evidence/mods-client-review-2026-12/` on branch `mods-client-review` (`git show origin/mods-client-review:<path>`): `README.md` (what fails and why), `claude-desktop.md` (what Claude Desktop does; its section 0 was seen running, the rest carries file and line), `probe-mods/` (the mods that show each fault), `wire.mjs` (asks the engine with no app).

## Purpose

The owner runs about ten mods and expects each to work in MAWS as in Claude Desktop. Today colours and spacing are mostly lost, about ten features of the interface are missing, a resting session shows no mod, and a field that a mod rewrites loses letters. MAWS and Desktop are display clients of the same engine protocol, `ui_surface_v1`, and a bare test client received everything MAWS lacks by asking for it. So nothing about the architecture changes: MAWS asks for more, keeps more, and draws more.

Desktop's behaviour is the baseline, and where the comparison showed Desktop itself failing, MAWS does better.

## The owner's rulings (2026-12-22)

1. All repairs, in this order of value: lost letters, look, staying at rest, status line, missing features, live drawings, themes.
2. Mods that set a look work as in Desktop (colours, backdrop, sound). MAWS says which mod did it, and one click undoes it.
3. While a session rests, the last band and pane stay, and pressing something in them wakes the session.
4. The status line goes under the message box: one quiet line, the others behind a count when several mods have one.

## What binds

- **The engine is unmodified** (charter D-1). A wire claim is checked against the engine's source or a probe, not against this document.
- **Light default, tokens only.** A mod's own colour is the one exception, and only inside what the mod draws or through the theme path.
- **A mod never reaches the person's decisions.** Permission requests and plan cards are not a place a mod draws, and they, MAWS's question card and the undo of a mod's look keep MAWS's own colours whatever a mod sets. A drawing never paints outside its own place, so it cannot cover them. A mod may draw a question (charter, R3, 2026-10-02); where MAWS's own card stands inside that drawing, nothing around it can move, blur, dim, clip or hide it.
- **A mod's code never runs in the renderer's own realm.** Trees are data, validated node by node; `Client` code runs in a sandboxed frame with no network, no storage and no MAWS bridge.
- **What a person types into a mod's field, or into the message box before sending, is not kept in a log.** The journal records that a frame passed and how long its text was, never the text, in both directions. What a mod itself repeats in its drawing or its log is the mod's.
- **An older peer keeps working.** Additive wire changes only (`src/shared/ipc/wire.ts`); an engine host or a daemon of an earlier build answers `unknown_command`, or `invalid_input` for a place its `session.ui.renderSite` does not know, and the place draws MAWS's own. All of this work shares **one** minor bump, so whoever merges second renumbers in one place.
- **An unhooked place costs nothing**: one question per place and engine process, no drawing, no layout shift.
- **Pane tabs and placement belong to the session tabs work** (`ux-session-tabs`): do not edit `PaneTool.tsx` or `panes.ts` beyond what a unit below names.

  As built: the session tabs keep a pane's tab while its session rests, and once they were in `ux-renewal` this work drew the pane's last drawing in it (`SurfaceSite` with `asking` false) and the reason a pane is empty (`PaneNothingDrawn`).

## Design, by unit

### U1. Drawing (renderer: `engine-surface/tree.ts`, `style.ts`, `SurfaceTree.tsx`, new files beside them)

**Fields keep every letter.** Desktop loses letters here as well (13 keys at 90 ms each kept `crect-horse`), because a drawing arrives that answers older text, and the protocol does not say which. MAWS can know, by keeping one round trip open per field at a time:

- Typing changes the field at once. It is sent as `change` only while no round trip of that field is open; what is typed meanwhile waits and goes as one later `change` with the whole text, so a mod can see fewer changes than letters, as with a paste.
- A round trip is: `ui_input` sent with text B, answered; then a render of the place asked *after* that answer; then that render answered. The engine holds a state change back from redraws for up to 100 ms and reuses the last drawing meanwhile, so this render asks with a width one column different, which forces a fresh evaluation; only the field's value is taken from it. Its drawn value D is therefore the mod's answer to B.
- `handled: false` ran no hook: it closes the round trip with no drawn value. A drawing without `value`, or with the same `value` as before this round trip, is not a rewrite (the mod does not steer the field), and the text stays. Once a drawing has changed the value by itself the field is steered, and every fresh answer applies.
- When it closes with a new D: if D differs from B, the person's edit since B is carried over onto D (one contiguous edit: same position when the lengths match, kept at the end when it was at the end), with the caret after it. The result is what the field shows, and it is sent next if it differs from D.
- A drawn value from any other render is not applied while a round trip is open or the field has unsent text. With none open, it replaces the text, as today.
- Enter waits for the open round trip, with a ceiling of about a second, then submits the text as it was at that Enter; later typing belongs to the next change.
- The edit is taken from the caret and selection, not only from comparing texts.
- Nothing is sent and nothing replaces the text while an input method is composing (the owner types Korean). It resumes at the end of composition.
- A hook that never answers must not lock the field: past the ceiling the typing stays visible, and its newest state is sent when the hook answers or fails (the engine runs a mod's handlers one after another).

This is a small state machine with no React in it and its own tests, used by one-line and several-line fields. The mod is `probe-mods/g-mask`; the test is 13 letters at 0, 30, 60, 90 and 120 ms against a delayed engine.

**Everything in the element table of the desktop surface is drawn**: all theme colour names, hex, `rgb()`, `ansi256()`, each kept readable against what it stands on, as Desktop does; named spacing (`xs`..`xl`) and its defaults; sizes, weights, mono, tabular, `maxLines`, all `wrap` values, `dir`; absolute position, anchors, percent sizes, `overflowX`/`overflowY`, blur, all border styles; `hover` with named scopes; `Button` as a card with any still content, busy mark, punctuation hotkeys; `Input` with `rows`; `Progress`; `Image` (its words when the picture is bad); `Code` with line numbers and diff; whatever else the engine's types list. A theme name maps to MAWS's semantic tokens, so it follows light and dark.

An element or a property MAWS does not draw is reported once per session in the debug log, never dropped in silence.

**The interface check.** A file generated from the engine's published types lists every place, element, property, call and event the desktop surface offers, for the pinned engine. A test compares it with a hand-written table in MAWS in which each entry is `drawn` or `left out: <reason>`. The generator is run when the engine pin is raised; a new entry fails the test until someone decides. It is the reason this will not have to be done again.

### U2. Host and wire (`src/engine-host/`, `src/shared/`)

- Attach names what MAWS draws and answers: `draws` and the two further `answers` (`ui_read_selection`, `ui_view`), with a retry on the earlier list when an engine refuses the longer one. The list is one table that later units turn on, entry by entry, so MAWS never claims what it does not draw. A change of the list re-attaches or updates as the engine expects.
- `ui_placed` becomes an event with its rows. `ui_invalidate` carries `instances` through, so only those are asked again. `drawn_by` of a render answer reaches the renderer.
- Selection and view requests get an event and a command of their own: `plugin.ask` and `session.ui.answer` are closed unions.
- `$.ui.notify`: `CLAUDE_CODE_NOTIFICATIONS_HOST` is set at launch, `ui_notify` and `ui_notify_cancel` become events. (Desktop answered `no-surface` when asked; MAWS does it.)
- `session.ui.renderSite` also asks `ContextMenu`, `BesidePrompt`, `CommandRow`, `AgentRow`, `Placed`, `Theme` and `AbovePromptList`; new commands serve a `Client`'s code and its messages.
- The journal withholds the text of `ui_input`, `ui_prompt_edit`, and of the answers to `ui_prompt_read` and `ui_read_selection`; replay does not need them.
- Row properties the engine sends or accepts and MAWS lacks (`isExpanded` on tool rows, `tool_use_id` on the question card) are added.
- Another machine: refused with a sentence, as today, unless the relay already carries the command.

### U3. Rest, status and reasons (renderer: `registry.ts`, `site.ts`, `SurfaceSite.tsx`, the composer's foot)

- A session's drawings outlive its engine. When the engine stops, the last answers stay as they were, marked resting: visible, pressable, and not asked again. They go when the session is closed or archived, when the woken engine answers for that place, or when it no longer hooks the place.
- Pressing a Button, submitting a field or picking in a resting drawing wakes the session (`session.start` with no message), shows it as working, waits for the place to be drawn afresh, then presses the one element of the same kind, plugin, key and visible label (a picked option must still be offered). If there is none, or more than one, or the wake takes over 90 s, nothing is pressed and one sentence says so. The held press belongs to that wake alone and is never replayed later. No model turn is started by waking.
- Fields in a resting drawing take typing. It is sent once awake if the fresh field starts from the same value; a masked field's dots stand for text that is gone, so there the person is asked to type again.
- A wake already under way is joined. "Nothing was pressed" is said only when nothing was sent.
- Transcript marks stay as well.
- **Status line**: one quiet line in the foot under the message box, `<mod> <text>`, newest first, the rest behind `+N`, which opens a small list; at narrow widths only the count. It stays while the session rests. The places where status is drawn today keep it.
- **A mod that failed says so**: a pane or band with nothing drawn says that the mod has drawn nothing yet, and, when the engine tells why (its load issue, its log line, a failed ask), gives that reason. Desktop shows no reason.

Added on 2026-12-23, at the owner's word:

- **A pane only a command opens stays too.** A woken session's mod does not open it again, yet the engine draws a pane for whoever asks, open or not: its elements act, and it names the pane when the drawing is stale (seen on the wire, 2.1.357; it refuses only the pane's scroll and focus, "no such site"). So MAWS asks for the pane whose tab rested (`held-panes.ts`), at once where it was pressed and else when the mods have had their 3 s, and the tab stays until the person closes it or the mod, having opened it, does. A pane its mod draws nothing in without its command goes as before, with the sentence where it was pressed; so does one that Escape closes, a question of its command's (`/secret`), whose field would store nothing in the new engine.
- **What rests survives a restart of the app.** The band, the places around the message box, the panes, the status lines and the look (its sound aside) of each session are saved a few seconds after they change and as the window goes, one file a session in `<userData>/mod-drawings/` (`saved-drawings.ts`, `src/main/layout/mod-drawings.ts`), and read back as resting drawings when the session is shown. What stood in a text field is never saved, so a submit of a field the mod had filled asks to be typed again. Marks on transcript rows are not saved, and a live drawing (`Client`) says it sleeps until the session wakes.

As built (2026-12-23), what the whole-branch review settled:

- Everything a mod draws beside one of MAWS's cards inside its drawing (a question, a blocked call's "Approve and retry") stands in its own paint box, whatever the element, so nothing beside a card can cover it.
- The engine orders and hides the band's rows itself (`AbovePromptList` is inside its AbovePrompt answer), so MAWS asks no such place and adds only the person's own hiding of a row.
- A field in a place asked by name carries that place, so that the engine finds it again after a redraw; it takes none for `CommandRow` and `AbovePromptList`.

### U4. The missing places (after U1 to U3)

Right-click rows on messages and tool rows, with the mod's second line; rows placed in the conversation, after the row they name; slash-menu rows (the mod's drawing, then the command's plain name, then who it is from); agent rows; beside the message box; the hint line's `tail`; notifications, through MAWS's own notification path, titled with the mod's name, as a toast when the session is on screen; `prompt.edit` for each settled edit of the message box, at most one in flight, never delaying a keystroke, and only to an engine host that withholds the text from its journal; reading the selection and `view`. A menu of the band's mods to hide one, as in Desktop.

### U5. `Client` (after U1 and U2)

A mod's live drawing runs in a frame with `sandbox="allow-scripts"`, an opaque origin and a policy that allows no network. The code comes from the engine (`ui_client_module`); its tree comes back as data through a stricter validator (the `Client` element table: no engine slot, no handlers of the engine, no nested `Client`), and MAWS, not the frame, says which mod it is; presses, messages and faults go to the engine. Before it is switched on, two things are shown by a test in the built app: no request leaves the frame (WebRTC and navigation included, see the limits in `src/render/policies.ts`), and a frame that never yields can be ended without freezing the window. One that throws or stops answering is replaced by one sentence and does not affect its pane.

As built (2026-12-22):

- The mod's code runs in a worker inside that frame, not in the frame's document: a worker has no document to navigate, open windows or make images with, and no WebRTC, and it can be ended in the middle of a loop whichever process Chromium gave the frame. One frame serves all of a mod's drawings in a session, as the engine tells mod authors.
- Since Electron 44.12.0 the app's request filter is asked about a worker's requests for these addresses, and is not told which window or frame the worker is in. It lets such a request through only for a script of a live code frame; what keeps one mod's worker from another's scripts is the worker's own policy, which names its own address alone, and that no mod is told another's address.
- Its clock stops while it cannot be seen (a hidden window, off screen, a covered pane) and while the session rests. Seen again, it draws at once, a tick that fell due meanwhile first, so that nothing out of date stands.
- A person who asked for less motion does not stop it: the drawing is told (`isMotionReduced`) and its timers run on, as the engine's types say. MAWS cannot tell an animation from a countdown, and a countdown that stands still shows something false.
- Leaving a pane does not end its drawings: the last eight stay as they were, still, for when it is shown again.

### U6. Themes, backdrop and sound (last)

- The look of the session in front applies to the whole window, as in Desktop; the backdrop is behind the conversation only. Switching sessions switches the look; a session with none shows MAWS's own.
- Desktop's design-system names map onto MAWS's tokens in one table, and code colours follow. A theme whose text would not be readable is refused as a whole, with the reason.
- A small line where the person can see it, "Look by `<mod>` · Undo", in MAWS's own colours. Undo turns that mod's looks off for every session, at once and across restarts, and Settings lists the mods turned off so it can be reversed. No sound plays from a mod turned off, or while MAWS's sounds are off.
- Reduced motion stops a moving backdrop; a window out of sight draws none.

## Acceptance

Each probe mod is run in MAWS and compared with the Desktop pictures in the evidence folder; every row of the README's table that says no or partly for MAWS and yes for Desktop reads yes, and the two that Desktop fails (letters, notification) read yes. The owner's own mods (`to-human`, `sminos`, `cua`, `doperpowers`, `code-mode`) are run in a scratch home. Typecheck, lint, unit and probes pass on GitHub Actions.

## Order of work

U1, U2 and U3 run side by side on branches `mods-repair-draw`, `mods-repair-host`, `mods-repair-rest`, each from this branch, and merge here. U4, U5 and U6 follow on the merged result.
