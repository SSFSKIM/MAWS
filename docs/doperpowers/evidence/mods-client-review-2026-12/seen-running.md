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
| Tool rows (`ToolUse`) and groups (`ToolGroup`) around the native row | drawn, once the person has unfolded them |
| `ToolResult` | the probe's mark did not appear on an unfolded grouped Bash call; a lone tool call was not tried |
| `AgentRow` label | not drawn |
| `$.ui.ask` | a card in the composer, answered; it says "Plugin", not which mod asks |
| Client | not run; the pane shows "<mod> has not drawn here yet" in its place |
| Toast | works, named by mod |
| Status | not visible with the conversation in front: it is a line inside the folded Connectors card, and a muted line while a turn runs |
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

## Lifecycle
| Checked | Result |
|---|---|
| Two sessions, each with its band and pane | each keeps its own |
| Reload plugins | band and pane stay |
| The session's engine stops (a stop here; MAWS also stops it after 15 idle minutes, read in code) | every mod drawing goes: band, transcript marks and pane; the tab closes. They come back at the next message, the pane only if the mod opens it again |
| A new chat before its first message | no mod drawings |
| 760 wide, and dark colours forced on the page | the band and pane reflow and stay readable |
| Hidden or background windows, other machines, a session started in a terminal, screen reader | not run. Other machines are refused in code (`remote-unavailable.ts`); a terminal's session has no engine MAWS holds |

## Typing a secret into cua's `/secret` field (the real mod, a throwaway value `correct-horse`)
The field redraws with dots after each letter. MAWS puts the redraw in the field even when newer letters have been typed, so letters are lost, and it stores what is left without a word.

| Delay between letters | Stored |
|---|---|
| 120 ms | `correct-horse` |
| 60 ms | `crrect-horse` |
| none | `co-horse` |

The Mac was under heavy load (about 300), which makes the loss more likely. An ordinary field whose mod keeps the text unchanged lost nothing.
Each letter also reaches MAWS's own session journal readably, one `ui_input` frame per keystroke (file mode 0600, kept up to 30 days or 20 launches): `c`, `co`, `•r`, `••r`, `•••e` and so on.

## Real mods
| Mod | Seen |
|---|---|
| doperpowers | its button is drawn in the composer row; not pressed |
| to-human, antigravity, code-mode, case-study, tool-placement, prompt-autosave | in the session for one plain turn with nothing wrong seen; whether each loaded was not checked, and a plain turn exercises little of them |
| cua | the pane and field draw; the loss above |
| sminos | the Threads pane opens, empty; rows with threads not seen |
| Example `band` | drawn, text and button touching |
| Examples `pane`, `tool-call` | the pane works; the tool-call status is out of sight |
| Example `menu` | nothing |
| Example `look` | no colours change, and its reason is a status line out of sight |
