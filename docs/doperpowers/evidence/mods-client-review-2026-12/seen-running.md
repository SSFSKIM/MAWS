# What was seen running

MAWS Staging build of `ux-renewal` at 9f67c07983 (two commits behind its head), engine 2.1.355, on a scratch profile and a scratch Claude home, the model answered by a local stand-in. Rig: `e2e/mods-client.rig.ts`. Probe mods: `probe-mods/`. "Wire" is the engine driven directly as a `desktop` surface (`wire.mjs`), with no app.

## Engine (wire, 2.1.355)
- `$.theme.set` answers `isDrawn:false` ("no attached desktop or mobile client draws themes yet") unless the attach's `draws` names `Theme`; with it, `ui_render` of component `Theme`, instance `theme`, answers the colours.
- `$.ui.place` answers `isPlaced:false` ("no attached surface draws placed rows yet") unless `draws` names `Placed`; the row is then `ui_placed` and `ui_render` of `Placed` answers its tree. Without it the engine still sends the `ui_placed` frame.
- `$.ui.notify` answers `isSent:false, no-surface` unless the engine's environment sets `CLAUDE_CODE_NOTIFICATIONS_HOST` (read in the 2.1.337 source; MAWS does not set it).
- `$.ui.selection` needs `ui_read_selection` in `answers`; `$.prompt.paint` needs `ui_prompt_paint`; `$.ui.view` needs `ui_view`.
- `ContextMenu`, `BesidePrompt` and `CommandRow` asks are answered with the mod's tree; `ui_client_module` serves a `Client`'s code. The engine gives all of it to any `desktop` client that asks.
- Every answer carries `drawn_by`, the names of the mods that drew.
- Opening a pane that is already open sends no `ui_panes` push, so no client can bring it forward: not a MAWS fault.
- A pane whose hook throws, or whose tree the engine refuses, answers as if no mod drew it; the reason is in the engine's debug log only.

## MAWS, mod by mod surface
| Checked | Result |
|---|---|
| attach, first command as first message | works |
| band (`AbovePrompt`), press in it | drawn; `gap="sm"` dropped, so its words and button touch; theme colours dropped |
| `SessionMode` rewrite | works |
| `Spinner` word rewrite | works |
| `PromptHint` with `tail` | nothing drawn |
| `BesidePrompt` | nothing drawn |
| `ContextMenu` | nothing: a right-click in the transcript offers no mod rows |
| `CommandRow` | the slash menu shows the plain name |
| `Placed` | nothing drawn; the mod is told `isPlaced:false` |
| `UserMessage`, `AssistantMessage`, `CommandOutput`, `AskUserQuestion` around the native row | drawn, theme colours dropped; a mark under a user message sits at the far left, away from its right-hand bubble |
| `AskUserQuestion` | MAWS turns the engine's tool off for its sessions, so this site normally never appears |
| Text: size, medium weight, mono, tabular, `maxLines` | ignored |
| Text: bold, italic, underline, strike, inverse, dim | works |
| Colours: 13 of 14 theme names, hex, rgb, any background | ignored: text is black, fills are invisible. ANSI names and `claude` work |
| Box: step-name spacing, absolute, blur, mono, sideways scroll, border colour | ignored; an absolute card lands in the flow, a wide table wraps |
| Box: hover | not re-checked running |
| Button: default, primary, plain, dim, dismiss | works |
| Button holding a card | drawn as one line of its text |
| Button hotkey: letter | works with the pane focused; punctuation does nothing |
| Input | works, fast typing kept every character |
| Input with `rows` | one line |
| Select, Link | works |
| Progress | label and figure only; the bar is invisible (its fill is a theme colour) |
| Code | highlighted, no line numbers; diff is highlighted source, not a diff view |
| Markdown with a link and a table; Svg still and interactive | works |
| Image | nothing drawn, not even its words |
| Client | not run; the pane shows "<mod> has not drawn here yet" in its place |
| Toast | works, named by mod |
| Status | not visible with the conversation in front |
| Log | a notice row, works |
| Copy, prompt fill, prompt read | works |
| Prompt paint | not painted (the composer has no such answer); Selection answers nothing |
| Theme | nothing; the mod is told `isDrawn:false` |
| Autocomplete rows for `#` | not asked |
| Pane: open, focus request, `autoFocus`, Escape with `closeOnEscape`, `$.ui.close` | works; after Escape the keyboard is on nothing rather than in the composer |
| Pane placement `widget` and `full` | an ordinary side tab |
| Pane background colour, asked columns | ignored |
| Several panes | one tab each, reading "Plugin pane · <title>": the title is cut to nothing at the default width and unselected tabs are identical icons |
| Pane whose hook throws, hangs, answers a bad tree or 3000 rows | "<mod> has not drawn here yet" for ever, with no reason |
