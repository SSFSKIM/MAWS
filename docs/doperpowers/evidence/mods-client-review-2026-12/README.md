# MAWS as a client for Claude Code mods, against Claude Desktop

2026-12-22. Branch `ux-renewal` (build 9f67c07983), engine 2.1.355, Claude Desktop 19.39161.4. A review; the repairs follow on another branch.

**Before the repairs, MAWS was not a complete mod client** (section 0 says what changed). Simple panes, bands, buttons, fields, toasts and marks on transcript rows work. Colours and spacing are mostly lost, about ten features of the interface are missing, and a session at rest shows no mod at all. None of it comes from the design: the engine gave a bare test client everything MAWS lacks.

Evidence is of three kinds. **Seen**: running, in [seen-running.md](seen-running.md) and `shots/`. Claude Desktop was run once, with the same test mods and no model call. **Read**: in code, with Desktop's citations in [claude-desktop.md](claude-desktop.md). **Inferred**: said so where it stands.

## 0. After the repairs (2026-12-23)

Everything below describes MAWS **before** the repairs. Branch `mods-client-repair` changes it; the design is `docs/doperpowers/specs/2026-12-22-mod-client-repair-design.md` there, and `src/renderer/src/engine-surface/interface.ts` is the table of every feature, held against the engine's own interface by a test.

Seen running in a scratch copy, with the probe mods and with copies of installed ones:

| Then | Now |
|---|---|
| A typed secret loses letters | stored exactly, cua's own `/secret` included; the typed text is kept out of the journal |
| Colours, spacing, sizes, pictures, progress, several-line fields missing | drawn, each colour kept readable on what it stands on |
| A session at rest shows no mod | the last band and pane stay; a press wakes the session and is carried out once, in the one element that is still the same |
| Status line out of sight | one quiet line under the message box, the others behind a count |
| No theme, backdrop | drawn, "Look by <mod>" with Undo, and "Looks by mods" in Settings |
| No menu rows, placed rows, slash rows, agent labels, place beside the message box, notifications | drawn |
| A mod's live drawing (`Client`) not run | run in a sandboxed frame |
| A pane that is empty gives no reason | says what kept it from being drawn |

Proved by tests and not looked at in the app: the text a mod is told while the person types, selection, viewing an agent.

What a mod still cannot do in MAWS, or does differently:

- Rows added with `$.session.append` are not drawn: the engine gives no desktop client a way to.
- A pane whose mod draws nothing in it until its command is run again closes when the session wakes; MAWS says so where it was pressed. Any other pane only a command opens stays and works (since the afternoon of 2026-12-23).
- A sound plays from the engine itself on macOS, so Undo of a look does not silence it.
- Two band rows of text alone, from different mods, are hidden together.
- A hover card in a conversation row is cut at the row; a `Client` scene does not answer the pointer, and a `Shader` shows its still picture.
- After a restart of MAWS, the band, the panes, the status lines and the look of a resting session are there again (since the afternoon of 2026-12-23); a mod's marks on the conversation's rows and its live drawings (`Client`) wait until the session wakes, and text left in a field is not kept.

## 1. The interface, item by item

MAWS's column is seen unless marked (read). Desktop's was seen for the pane, band, menu, slash and placed rows, theme and backdrop, hint line, status line, notification and most elements; the rest is read.

| What a mod can use | MAWS | Claude Desktop |
|---|---|---|
| **Drawing places** | | |
| Pane | partly: a side tab only; asked full, widget, width and background ignored | dock and full; a widget was seated in the dock; asked width not used |
| Band above the message box | yes, spacing and colours aside | yes, with a menu per mod to turn it off |
| Beside the message box | no | yes |
| Row placed in the conversation | no; the mod is told so | yes |
| Right-click menu rows | no | yes |
| Slash-menu row | no | yes |
| Agent row | no | yes |
| Theme and backdrop | no; the mod is told so | yes, with sound and a notice in Settings |
| User and assistant messages, tool rows, tool groups, command output, question card | yes | yes; a rewrite of a group is dropped |
| Tool result | mark not seen in one try, cause open | yes |
| Working line | word only; a drawn tree is flattened to text (read) | yes |
| Mode words by the message box | yes | trees only; a rewrite is dropped |
| Hint line | `hint` (read), not `tail` | yes |
| **Elements** | | |
| Colours | ANSI names and `claude` only | theme names and raw colours, each made readable on the page |
| Spacing by name, absolute position, mono, blur, sideways scroll, text sizes, line limits | no | yes |
| Button | yes; not as a card, no punctuation hotkeys | yes; no `action` |
| Input | one line; loses letters when the mod rewrites them | several lines; **loses letters in the same case** |
| Select, Link, Markdown, Svg | yes | yes |
| Code | no line numbers, no diff view | yes |
| Progress | words only, bar invisible | yes |
| Image | nothing, not even its words | yes (read); its words when the picture is bad |
| Client (a mod's own live drawing) | not run | yes, in a sandboxed frame |
| **Calls** | | |
| Toast, log, copy, prompt fill and read, ask, focus, close | yes; ask does not name its mod | yes |
| Status line | drawn where it is rarely seen | in the line under the message box, as a count when narrow |
| System notification | no; the mod is told so | no; the mod is told so (the code for it is there, switched off) |
| Selection, view an agent | no | yes, where its SDK supports it |
| Prompt editing as the person types | no (read: the command exists and nothing calls it) | yes |
| Prompt paint; autocomplete rows | no | no |
| Sound (`$.audio.play`) | call answers; nothing in MAWS plays it (read) | declared as supported |
| **Life of a session** | | |
| Reload, two sessions side by side | yes | yes |
| Session at rest | every drawing goes | last drawing stays; a press wakes the session |
| Another machine | refused, with a sentence (read) | cloud and Remote Control partly |
| Started in a terminal | no | no (inferred) |
| Mod that throws, hangs or draws wrongly | "has not drawn here yet", no reason | same words, no reason |
| Mod hot reload | not switched on (read) | not switched on |
| Who drew it | toasts, logs, panes by hover or not at all | header, badge and band menu; not transcript rows |
| Keyboard into a pane or band | click, or the mod's focus request | no key found either |
| Screen reader | not tested | sites are groups without names |

Desktop is not complete either: its own gaps are the "no" entries above and section 7 of its file. Reopening a pane that is already open does not bring it forward in any client, because the engine sends nothing.

## 2. Mods that fail or look worse

| Mod | What a person sees in MAWS | Cause |
|---|---|---|
| cua `/secret` | **A typed secret is stored with letters missing, and nothing says so.** Its letters are also readable in MAWS's session journal | seen: A, B |
| Example `look` | no theme, no explanation | seen: C |
| Example `menu` | no menu rows | seen: C |
| Example `band` | text and button touch | seen: D |
| Example `tool-call` | its status is out of sight | seen: E |
| sminos | colours of thread states and spacing in its pane lost; no system notifications | inferred from D and F, whose parts were seen; Desktop sends no notifications either |
| code-mode | failed calls not red | inferred from D |
| prompt-autosave | saves only on its 30-second tick, not as you type | inferred from G |
| to-human | pictures it links are missing; colours lost | inferred from C and D |
| Any mod | gone after 15 idle minutes until the next message | seen for a stopped session: H |

No fault is expected in doperpowers, antigravity, case-study, tool-placement or example `pane`; devcloud and web draw nothing. Claude Desktop loses the same letters in such a field: 13 keys at 90 ms each kept `crect-horse`.

## 3. Causes

- **A. A field takes the mod's older text over newer typing.** `SurfaceTree.tsx` `useField` replaces what is typed whenever a different value is drawn, whichever is newer. Claude Desktop does the same; the interface gives a client no way to say how new a drawing is, so MAWS has to work it out.
- **B. The journal keeps every frame as written,** `ui_input` values included (`journal.ts`).
- **C. Features never asked for or announced.** The engine gives a feature only to a client that names it when it attaches (`draws`, `answers`) or asks for the place. MAWS sends no `draws` and four `answers`.
- **D. The drawing rules are from October.** `tree.ts` and `style.ts` were written by hand from 2.1.287 and drop what they do not know without a word. The interface has grown since.
- **E. The status has no place of its own** in the session view.
- **F. `CLAUDE_CODE_NOTIFICATIONS_HOST` is not set** and `ui_notify` is not read.
- **G. `session.ui.promptEdit` is never called** from the composer.
- **H. Drawings belong to the engine process,** and MAWS forgets them when it stops one to save memory.

C and D are most of the list, and they return with every engine release because nothing compares MAWS with the engine's interface.

**The design has no lower ceiling than Desktop's.** Both apps are display clients of the same `ui_surface_v1`, and the bare test client received themes, placed rows, menu rows, side cells and `Client` code by asking. Keep it. What should change is the hand-copied list: build the renderer from the engine's published types, and add a check per engine release that fails when the engine offers a place, element, property or call that MAWS neither supports nor lists as left out. MAWS could then pass Desktop where Desktop stops: letters kept in a rewritten field, failures with a reason, notifications, prompt paint, autocomplete rows, group rewrites.

## 4. Repair plan, in the order the owner would notice

1. **Secrets and typing (A, B).** Newer typing wins, with the mod's rewrite applied to it; `ui_input` text kept out of the journal. Small, and first because it damages data.
2. **Look (D).** All colours, named spacing, sizes, mono, position, scroll, line limits, progress, pictures, cards, several-line fields, code numbers and diffs. This repairs the most mods at once.
3. **Mods stay when a session rests (H).** Keep the last band, pane and marks, and wake the session on a press.
4. **Status and pane names (E).** A visible status line; the mod's own title on the tab in place of "Plugin pane ·"; a failed pane says that the mod failed and why, as far as the engine tells.
5. **Missing places (C, F, G).** Notifications, right-click rows, placed rows, live prompt editing, slash rows, agent rows, beside the message box, selection.
6. **`Client` drawings,** in a sandboxed frame. The largest single piece; no installed mod uses it today.
7. **Themes, backdrops and sound,** with the mod named and one click to undo.
8. **The per-release check,** built with step 2 so that later steps are measured by it.

Panes follow the session tabs design (`ux-session-tabs`): a pane opens in its session's space and does not bring that session forward, which is also what Desktop does. Full placement needs a place in that design; a widget can sit in the dock, as in Desktop.

## 5. What the owner chose (2026-12-22)

1. **All of the plan, in its order,** on a branch from `ux-renewal`, reviewed, not merged to master.
2. **A mod may recolour MAWS,** backdrop and sound included. MAWS says which mod did it and one click undoes it.
3. **Mods stay on screen while a session rests,** and a press in them wakes it.
4. **The status line goes under the message box:** one quiet line, the others behind a count.

## Not checked

In Claude Desktop: a turn with tools, a session at rest, sound; other machines; screen readers; a full trial of each installed mod with live threads and agents.

To repeat: start `api.mjs` in a scratch folder, then `e2e/mods-client.rig.ts` with the variables its header names; `wire.mjs` asks the engine directly.
