# Claude Desktop 19.39161.4 as a client for Claude Code mods

Evidence kind: read in code (readable source of build `app-19.39161.4`), except section 0, which was seen running. Rows marked *(inferred)* follow from code but no single line states them.

File keys: `MP/x` = `main-process/index.chunk-x.js`; `W/x` = `web/app/v1/x*.js`. `W/c2719` = `c2719cf1b-DN2BHMsB.js` (drawing), `W/c95e4` = `c95e4d2cf-D8lqvMI-.js` (sites and mounts), `W/c4143` = `c4143eb19-ndSVGdT5.js` (protocol, store, tree check), `W/c9c43` = `c9c435469-B40VOv2b.js` (cloud and Remote Control bridge), `W/c3bdf` = `c3bdfa84c-B2bqAhK-.js` (backdrop), `W/ce9e6` = `ce9e6e377-Dt7n_zsg.js` (theme sound), `W/cc20d` = `cc20d4321-BOnTsR6S.js` (transcript parser).

## 0. Seen running, 2026-12-22

One session in a scratch folder holding the test mods, commands only, no model call, archived afterwards. Light theme, 2000 px window.

| Check | Result |
|---|---|
| `/g-text` ([shot](shots/desktop-text.jpg)) | Sizes, weights, mono, theme names, hex and rgb text and backgrounds, two-line limit, cut end, right-to-left: all drawn. Pale hex colours come out darker, so they stay readable |
| `/g-layout` ([shot](shots/desktop-layout.jpg)) | Named gaps, percent bar, borders, absolute card, blur, mono art, sideways scroll: all drawn |
| `/g-controls` ([shot](shots/desktop-controls.jpg)) | Card button, `/` and `1` hotkey marks, four-line field, progress bars drawn. Progress without a value is "Running…" in words |
| `/g-media` ([shot](shots/desktop-media.jpg)) | `Client` counter runs; code numbered from 40; diff; table; both Svg. The picture shows its words, because the test's PNG was damaged (since repaired) |
| Band | drawn, with room between its parts |
| Beside the message box | drawn for another installed mod; the test mod's own was not shown, since one mod holds the place |
| Hint `tail` | on its own line under the message box |
| `/g-place` | the row is drawn in the conversation |
| `/c-status` | "g-calls pinned status from g-calls" in the line under the message box; with the panel open there is only "+1", which opens a list |
| `/c-theme`, `/c-untheme` ([shot](shots/desktop-theme.jpg)) | The whole app takes the colours, sidebar and panel included; the backdrop is behind the conversation only. Nothing on the page says which mod did it |
| `/c-widget` | "isPlaced: true", seated in the dock with `placement=dock` |
| `/c-full` | takes the conversation's place, with a "show session" button |
| Several panes | one tab for all mods, a second row of tabs inside it |
| `/f-throw` ([shot](shots/desktop-failed-mod.jpg)) | "Nothing to show yet. g-faulty has not drawn in this pane." No reason |
| Right-click a message ([shot](shots/desktop-menu-row.jpg)) | the mod's row with its second line; picking it reaches the mod |
| Slash menu | the mod's drawn row, then the command's plain name, then a "Plugin" badge |
| `/c-notify` | `{"isSent":false,"reason":"no-surface"}`: no notification, although the code to show one exists |
| `/g-mask`: a field redrawn as dots, `correct-horse` typed | 90 ms a key: kept `crect-horse` ([shot](shots/desktop-masked-field.jpg)). 200 ms a key: correct. The whole word sent at once: correct |

## 1. Attach and lifecycle

| Item | Status | Behaviour | Where |
|---|---|---|---|
| Payload | yes | `{subtype:"ui_attach", surface:"desktop", client_id:"desktop-<webContents id>", viewport:{columns,rows,isFullscreen,locale}, answers:[...], draws:[...]}` | MP/eyh57yv4:663-689, MP/ls27l55b (`desktop-${e}`), viewport W/c2719:12948-12965 |
| `answers` | yes | `ui_copy, ui_prompt_read, ui_prompt_fill, ui_prompt_suggest`, then `ui_read_selection` and `ui_view` where the bundled SDK routes them (probed). Falls back to the first four when the engine refuses the longer list. `ui_prompt_paint` is never named | MP/eyh57yv4:297, 308-333, 345-372 |
| `draws` | yes, on local sessions | Collected from mounted parts and sent again when it changes: `Theme` (W/c95e4:1725), `Shader` (1720, Chromium only, with an SVG under the shader), `Audio` (1467; `RelayAudio`, mapped to `Audio`, when remote), `ClientFocus` (W/c2719:5084, after the first Client in a Pane), `PartCell` and `Placed` (9314-9315; `RelayPlaced` is rewritten to `Placed`) | MP/eyh57yv4:674-689 |
| `later_answers`, `live_redraws` | not sent | No occurrence on the local path | grep of `main-process/` |
| When | per shown session, per window | A session attaches while a view of it is mounted and detaches 400 ms after the last unmounts. The attach waits for a measured viewport, at most 5 s. Each window has its own `client_id` | W/c2719:9303-9322, W/c4143:2957-3030 |
| Viewport | yes | Real transcript column measured in a monospaced cell with a hidden probe; reported again on resize (150 ms settle); all hooked sites are asked again | W/c2719:12948-13020, W/c4143:3076-3105 |
| Detach on page loss | yes | On destroy, renderer crash or navigation every attached session is detached | MP/eyh57yv4 (`Et`, `onPageGone`), end `At` |
| Engine restart, resume | yes | `start`/`warmed` clears the record and attaches again; `serving` attaches again without clearing; `renewed` drops cached drawings | W/c4143:2911-2950, 2885-2897 |
| Parked (sleeping) session | yes | The last band, pane and theme stay on screen marked held. A press on one wakes the session, waits for the new drawing, finds the same element by plugin+key+label and delivers the press (90 s limit) | W/c4143:2735-2765; W/c2719:8189-8242 |
| Capability test | yes | The engine must list `ui_surface_v1`; then Desktop sends the attach | MP/c1lkcf0u:335-338, MP/c51lmq3a:173361-173390 |
| Function hooks switch | yes | Desktop sets `CLAUDE_CODE_ENABLE_FUNCTION_HOOKS=1` on its own launches | MP/c51lmq3a:38763-38769 |
| Mod hot reload | not set | `CLAUDE_CODE_PLUGIN_DIR_WATCH` appears only in env name lists, no code sets it. A mod under development needs `/reload-plugins` or the variable in the person's own settings | MP/m6toeadd:134, MP/mnx3a1sh:18415 |
| SSH session | yes, with limits | Same `EngineSurface` path. OS notifications are local only; copy needs a recent press there | MP/c51lmq3a:26775-26785, 173405 |
| Cloud, Remote Control | partly | A separate bridge speaks the same requests over the remote transport. No Client modules (`uiClientModule` answers null), no draft edits (`supported:false`), no secret inputs, redraw pacing, a request budget | W/c9c43:4097-4330 (4144, 4175, 4324) |
| Session running in a terminal | no *(inferred)* | The surface needs a query object this app holds; another process's session has none | MP/c51lmq3a:173383-173390 |
| Feature gates | on | `1859507018` theme sound, `2568571694` shader and held sources, `2959716033` theme style: shipped rule "always", value true. `546139953` (stop using the engine's unhooked list), `295049503` (OS notifications for mods) and `1375196581` have no shipped rule found; their default is not known from the source | MP/gyzk4auc:325687, 325963, 326171, 254220; W/c2719:14436; W/c4143:1700 |

## 2. Components

"Rewrite" = props changed by a hook are drawn by Desktop's own component. "Tree" = the mod's elements are drawn; the `engine` node holds Desktop's own drawing.

| Component | Status | Behaviour | Where |
|---|---|---|---|
| UserMessage | yes | Rewrite and tree; also for messages received from others (`task`, `from`). `isExpanded:true` always | W/c95e4:675-693, 3063-3112 |
| AssistantMessage | yes, no `isSummary` | Rewrite and tree. Props are `text`, `isFirstOfReply` only. Rows are asked while streaming, coalesced | W/c95e4:2448-2500, W/c4143:1896 |
| ToolUse | yes | Tree and rewrite; `isExpanded` not sent. Rows waiting for approval or a question are left alone | W/c95e4:2849-2877 |
| ToolResult | yes | Asked only for standalone rows with output | W/c95e4:2904-2958 |
| ToolGroup | tree only | A hook's prop rewrite, setting `isExpanded` included, is discarded: `rewritten:false` | W/c4143:2367-2374; props W/c2719:17366 |
| CommandOutput | yes | | W/c95e4:2391-2445 |
| AskUserQuestion | yes | Tree above the card and question rewrite. `tool_use_id` not sent | W/c95e4:2252-2297; W/c2719:16697-16712 |
| Spinner | yes | Rewrite, or a one-line tree | W/c2719:16028-16245 |
| SessionMode | tree only | Asked with `modes: []`; only text and Buttons drawn, one line; a `modes` rewrite is discarded | W/c2719:14739-14790, W/c4143:2367 |
| PromptHint | yes | Asked with an empty `hint`; draws `hint` + `tail` or a one-line tree under the composer, updated after 300 ms rest; hidden while something waits for approval | W/c2719:14808-14975 |
| AbovePrompt | yes | Card above the composer, at most 15 lines + padding or half the window height, then scrolls. Per-mod row: grey terminal borders are stripped, a dismiss Button becomes the close mark, a "more" menu offers "Turn off" (with Undo). `isCollapsed` not sent; `hasSurvey` always false; `maxRows` 12 | W/c2719:13975-14067, 13429-13443; W/c95e4:3930-4066 |
| AbovePromptList, BesidePromptList | engine side | Never asked by name: the engine composes them into the answer to AbovePrompt or BesidePrompt. No client work beyond the two sites | no occurrence in `W/*` |
| BesidePrompt | yes | Cells in the free gutter right of the message box; `position:absolute` boxes float over the transcript (14 rows at most). Measures the gutter, avoids overlays, hides while asking, `aria-hidden`, ignores clicks. Needs CSS anchor positioning | W/c95e4:4418-4600, 4690-4803 |
| AgentRow | yes | Rows of the background tasks list. One hidden asker per agent, refreshed every 5 s; first answer waited on 300 ms; one line, Buttons dropped; `label`, `isHidden` and tree honoured | W/c95e4:1892-2074 |
| CommandRow | yes | Slash menu. One sparing ask finds out if hooked, then one per row; one line of Box/Text; real name kept for screen readers and high contrast; a "Plugin" badge on each drawn row | W/c95e4:2540-2700 |
| ContextMenu | yes | Asked on right-click with `row`, `link`, `selection`, `code`; menu waits 300 ms (800 remote) then opens without late rows. Buttons (label + dim detail) and `https:` Links become rows. Selection withheld on cloud sessions | W/c95e4:2701-2779, 2343-2389 |
| Pane | yes | see §6 | |
| Placed | yes | Roster from `ui_placed` (last 1000), each row drawn after its message | W/c95e4:2972-3017; MP/c1lkcf0u `T`, 253-259; W/c2719:9243 |
| Backdrop | yes | Theme ask with instance `backdrop`. Drawn inert behind the conversation; glass blur, tint and opacity; stills when reduced motion, software compositing or low power; drops a scene after GPU context loss and remembers it | W/c55824 (whole), W/c3bdf:4460-4700, 4797-5041 |
| Theme | yes | Instance `theme`: colours, `overrideColorScheme`, style sheet, sound hash. Asked at most every 500 ms; sends the hashes of sources it holds so the engine need not resend | W/c2719:486-516; W/c4143:180-235, 1807; W/c95e4:1699-1875 |
| CodeBlock, ToolProgress, TurnDuration, InfoNotice, Welcome, StatusLine, Placeholder, Underlay(List), Ask | not asked | Terminal-only by the API | names appear only in a list of row kinds, W/c4143:2034-2045 |

Extra props: `onScreen` and `isPromptCovered` are never sent, nor `anchoredEdges`; `scroll`, `view.agentId`, `bodyColumns`, `isFocused` and `placement` are (W/c2719:12813-12826, 13993-14013).

## 3. Elements

| Element | Status | Notes | Where |
|---|---|---|---|
| Limits | | 262,144 characters per root child, 2,280,000 total, nesting 35, 160,000 nodes in the raw check, `div/span/b` refused. A node that fails its shape becomes a fragment of its children; an answer that fails as a whole counts as no answer (row: Desktop's own; pane: "Nothing to show yet") | W/c4143:104-140, 392-460, 1020-1105 |
| Box | yes | Flex, `position:absolute` with fractional offsets, `blur` ≤ 4 cells (≤ 4 per tree), `mono` cell mode (1.2 line height, ligatures off), `overflowX:"scroll"`, percent sizes, step names `xs`-`xl` for gap/padding/margin, border styles round/bold/double | W/c2719:2826-3052, 3643-3675 |
| Text | yes | `size` caption/footnote/body/heading/title, `weight`, `mono`, `tabular`, `maxLines` (line clamp), `wrap`, `inverse`, dim as 60% of its colour | W/c2719:2747, 3105-3163 |
| Colours | yes | About 70 terminal theme keys mapped onto Desktop's own tokens, ANSI names, hex, rgb/hsl; an unknown name draws as `currentColor` | W/c2719:2642-2743 |
| Hover | yes | Nearest keyed Box, and `scope` groups across the site; hover cards lifted to a popover that stays in the window | W/c2719:5190-5700 |
| Button | yes | Native button; `hotkey` shown as a cue and `aria-keyshortcuts`, `plain`, `primary`, `dismiss`, `autoFocus`, children including cards of Box/Image/still Svg; busy mark after 100 ms. `action` is only written as a data attribute and used to recognise "cancel" presses; no chord presses it | W/c2719:6302-6414, 8016-8105, 8815 |
| Input | yes | One line, or a text area for `rows` ≥ 2 (up to 200), `submitLabel` button, 16,384 characters, IME-safe redraw, password mode | W/c2719:2499-2582 |
| Select | yes | Native select | W/c2719:2598-2641 |
| Link | yes | http(s) only, opens in the browser | W/c2719:3187-3208 |
| Code, Markdown | yes | Desktop's own renderers, mounted as leaves; pressable links go to the mod | W/c2719:3555-3570, 2322-2345 |
| Progress | by the engine | The engine sends Box and Text to Desktop | API text |
| Svg | yes | Image, or a sandboxed frame with `script-src 'none'` when interactive; refused sources draw their `alt` | W/c2719:3244-3500 |
| Image | yes | PNG up to 2.8 MB base64 | W/c4143:690-705 |
| Client | yes | See below | W/c2719:1462-2340, 4255-5190 |
| Shader | yes, Backdrop only | WebGL in Chromium, the held Svg otherwise | W/c4143:1005-1020; W/c3bdf |

**Client.** One hidden `iframe sandbox="allow-scripts"` per session, plugin and hash, loaded from `/client-shell-v1.html` with its own CSP, holding the module text from `ui_client_module`. The frame draws nothing itself: it posts serialized trees over a MessagePort and the page validates and draws them (20,000 nodes, depth 32, 262,144 characters). Page to frame: render, setProps, resize, pointer (16 ms throttle, only if the module listens), key, ticks (32 timers, 16 ms minimum), window focus, reduced motion. Frame to page: paint, post (100,000 characters, one per animation frame, `ui_message`). Presses go through `ui_client_press`. Faults go to `ui_client_fault` and draw one line, `<plugin>: Client <module>: <reason>`. Limits: 10 s load, 2 s per render, 3 self-caused renders in a row.

## 4. Requests and pushes

| Item | Status | Behaviour | Where |
|---|---|---|---|
| `ui_toast` | yes | App toast `plugin: text`, cut at 240 characters, at least 6 s, one per mod; held until a view of the session is open | W/c2719:10044-10070, 9936-10030 |
| `ui_status` | yes | Strip right of the composer footer, one entry per mod, overflow in a `+N` popover "Plugin status lines"; text cut shows a tooltip; the app keeps lines across window reloads | W/c2719:13118-13370; MP/ls27l55b |
| `ui_log` | yes | A notice row in the transcript in Code; a line for 10 s in Cowork | W/cc20d:3233-3245, 7556-7575; MP/l4hycqii:28-52; W/c2719:9888-9927 |
| `ui_notify`, `ui_notify_cancel` | yes, local only | OS notification titled `Mod: <plugin> · <title>` when the session is not on screen, else a toast; delays, replacement by key, "until back" | MP/c51lmq3a:21080-21160; MP/gyzk4auc:436000-436135 |
| `ui_invalidate` | yes | Uses `instances` to redraw only those; without them all sites of the session. `batch` unused | W/c4143:2790-2815, 2925-2950 |
| `ui_panes` and show/focus/close | yes | | W/c2719:9153-9300 |
| `ui_scroll`, `ui_focus` | both ways | Reports offset, rows and keyed geometry; applies pushes, denials, follow-end and focus redirects | W/c2719:12440-12640 |
| `ui_copy` | yes | Local: any time. SSH and other remotes: only within 10 s of a press in that mod | MP/eyh57yv4:397-420, 1536 |
| `ui_view` | yes | Opens that subagent's transcript, only in answer to a press | MP/eyh57yv4:528-545, 1546-1565 |
| `ui_prompt_read`, `fill`, `suggest` | yes | Fill honours mode and runs, and refuses over an unread draft; `cursor` of a fill is not forwarded | MP/eyh57yv4:420-505; W/c2719:8641-8686 |
| `ui_prompt_paint` | no | Not in `answers`; the SDK has a hook for it, Desktop gives none | MP/eyh57yv4:297, 547-555 |
| `ui_prompt_edit` | yes | Every draft or caret change goes through the mod's `prompt.edit`; coloured runs and rewrites come back. Local and SSH only | W/c2719:15841-15925; MP/eyh57yv4 `dt` |
| `ui_prompt_autocomplete` | no | No occurrence in the build | grep |
| `ui_read_selection` | yes | Selected text and its row | MP/eyh57yv4:512-527; W/c2719:10088-10180 |
| `press_id`, `opens` | yes | A press can answer "open /btw with this quote" | W/c4143:374-387; W/c2719:8735-8770 |
| Audio (`ui_audio`) | yes | Start, stop, loops, gain; four at once; needs the feature gate above | MP/gn5k9eq3:28-95; W/c95e4:1377-1495 |
| Theme sound | yes | Mute, volume and ambience controls | W/ce9e6:1120-1250 |
| Who drew it | partly | Toast, status, log, notification and pane header name the mod; CommandRow has a "Plugin" badge; the band has the per-mod menu. Redrawn transcript rows carry no visible mark | as above |
| Turn a mod off | from the band and from the plugins page | Settings say when a mod holds the colours or the light/dark choice | W/c95e4:3862-3930; i18n `51HavtGLPh`, `6Ml/MMU2wG`, `HJCA7/A+MG` |
| Load errors | partly | `plugin_errors` feeds the plugin rows of SSH sessions; "Some plugins didn't load" messages exist. No display of a single skipped hook was found | MP/c51lmq3a:141988-141993; i18n `Q3ZmUGLqpT` |
| Mod config rows, `presentation` | not found | No client code | grep |

## 5. Focus, keys, slow and failing drawings

| Item | Behaviour | Where |
|---|---|---|
| Pane keyboard | Click takes the keyboard; Tab moves inside; hotkeys work once the person has clicked or used the pane, never within 500 ms of other typing or while an approval waits; Enter and Space on a Button are ignored if the button is covered | W/c2719:11729-11975, 11704-11728 |
| Band hotkeys | While focus is inside the drawing | W/c2719:7164-7206 |
| A mod asking for focus | Honoured only if the composer is empty and idle, no dialog is up and nothing waits; otherwise refused to the engine | W/c2719:9421-9500 |
| Escape | Returns to the composer, or closes a pane with `closeOnEscape` | W/c95e4:4817-4832 |
| Approval guard | After a mod's drawing changes near an approval button, a click on it counts only once the button has stood still (400 ms to 1 s) | W/c2719:14271-14434 |
| Redraw safety | Redraw waits while a pointer is down, a select is open or text is being composed; focus, selection, scroll and typed text are restored | W/c2719:4112-4214, 7770-7860, 8936-8960 |
| Slow drawing | The row shows `…` in place of a message's text for up to 5 s while a hooked row has no answer, then Desktop's own. Two unanswered asks in a row mark the component not hooked | W/c2719:16401-16404, 16430-16605; W/c4143:2240-2270 |
| Pane not drawn | "Nothing to show yet · {plugin} has not drawn in this pane" | W/c2719:12770-12812 |
| Accessibility | Site is `role="group"`; Buttons, Inputs, Selects are native with names; Svg and Image have `alt`; the group itself has no accessible name | W/c2719:12745-12762 |
| Style isolation | All mod drawings live in shadow roots | W/c2719:7592-7610, 8909-8925 |

## 6. Panes

- One tile, `plugin`, in the right side of the Code layout, with a tab row when several panes are open; header shows the title and the mod's name when expanded (W/c95e4:5604-5850). Tabs can be split into tiles of their own (4947-4995, 5000-5060).
- Opens when the first pane is placed and closes when the last goes (4999-5057). A new pane does not switch the session on screen.
- `placement`: `dock` normal; `full` expands over the main area, with Escape to leave (5235-5360, 5413-5530); `rail` is a small block in the session rail, 12 rows by default and at most 24 (4844-4900); `widget` is a tile without chrome, optionally see-through through `background_color: "transparent"` (5690-5700). `inline` is not used.
- The pane's requested `columns` are read (MP/c1lkcf0u:140-196); no use of them for the tile width was found. `rows` is used only by the rail.
- `hold_toasts` is read in the roster; no use of it was found.

## 7. Where Desktop falls short of the API

1. `ui_prompt_paint` and `ui_prompt_autocomplete`: missing.
2. ToolGroup and SessionMode prop rewrites are thrown away (so a mod cannot unfold a group by setting `isExpanded`, nor add a mode by editing `modes`).
3. `onScreen`, `isPromptCovered`, `isSummary`, AbovePrompt `isCollapsed`, ToolUse `isExpanded`, AskUserQuestion `tool_use_id` are not sent.
4. Button `action` does nothing for the keyboard.
5. No keyboard way to enter the band or a pane was found (no counterpart of the terminal's ctrl+x tab).
6. Hot reload of mods is not switched on.
7. Redrawn transcript rows do not say which mod drew them, and a skipped hook is not shown.
8. Cloud and Remote Control sessions run no Client modules and no draft edits.
9. A session running in a terminal cannot be drawn.
