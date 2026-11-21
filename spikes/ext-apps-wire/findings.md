# Ext-apps wire spike: what the engine gives a host for MCP Apps

Spike for the extension app system design (charter `docs/charter.md`, blob `8551ab5a` at master `d689618c4`; D-1 holds: the engine is unmodified). Run 2026-11-20 on branch `spike/ext-apps-wire`.

- **Engine.** The installed binary `~/.local/share/claude/versions/2.1.329` (the realpath of `~/.local/bin/claude`), run by absolute path. Code was read in the 2.1.325 readable bundle (`~/claude-code-bundle/2.1.325/cli.pretty.js`, cited `cli:<line>`). Every live claim below comes from 2.1.329.
- **Launch.** MAWS's, through the protocol probe's `launch` (`spikes/protocol-probe/scenarios/pass3/p1-common.mjs`): `ENGINE_FLAGS`, `--settings {"dialogExpiry":"never"}`, buildEnvironment's constants and `ENABLE_TOOL_SEARCH=true`. `common.mjs` adds what p1-common leaves out: the `maws` flags (`--disallowedTools AskUserQuestion --allowedTools mcp__maws__ask`), `CLAUDE_CODE_EMIT_TOOL_USE_SUMMARIES=false`, `CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING=1` and `CLAUDE_CODE_QUESTION_PREVIEW_FORMAT=html`.
  - The initialize payload is MAWS's, with `sdkMcpServers: ["maws"]` and the workspace trust attestation.
  - Each run gets its own scratch `CLAUDE_CONFIG_DIR` under `/tmp`, deleted afterwards. The owner-file delta check passed on every run.
  - The probe's stdio server (`probe-server.mjs`) is a user-scope server in the scratch `.claude.json`, so the launch line is MAWS's unchanged.
- **Model.**
  - Q1–Q3, Q5 and Q6 ran against the scripted Messages API stand-in (`spikes/protocol-probe/stub-api.mjs`). It spends nothing and records every request, so "what the model receives" is read from the request body itself.
  - Q4 is one real haiku turn through the owner's relay. It cost US$0.0034, the only spend in this spike.
- **Load.** The 1-minute load average was 16 to 31 during the runs. Every fixture records it (`load_average` rows), so latencies are indicative only.
- **Fixtures.** They are in `fixtures/`, cited `file:seq`. Strings over 24,000 characters (the 1 and 6 MB resources) are cut after the run, and the cut marker keeps their length.

Rerun: `node a-ui-meta.mjs off|on`, `node b-stream-real.mjs` (paid), `node c-dynamic-tools.mjs`, `node d-context-routes.mjs`, all run from this directory.

## 1. Tool UI metadata

**Does the engine announce the MCP Apps extension to a server? Only when the engine's environment has `CLAUDE_CODE_MCP_APPS_HOST=1`. Nothing in the host's `initialize` turns it on.**

- With MAWS's launch as it is, the stdio server's `initialize` gets `capabilities: {roots:{listChanged:true}, elicitation:{form:{},url:{}}}` (`a-ui-meta-off:170`, the `probe_server_log` row).
- With `CLAUDE_CODE_MCP_APPS_HOST=1` it also gets `extensions: {"io.modelcontextprotocol/ui": {mimeTypes: ["text/html;profile=mcp-app"]}}` (`a-ui-meta-on:170`). The code reads the variable and nothing else (`cli:1418303-1418308`).
- An SDK server's handshake gets `capabilities: {}` in both modes (`a-ui-meta-off:6`, `a-ui-meta-on:6`).
- Nothing else observed changed with the variable set: the status rows, the results and the model's requests are the same.
- MAWS's environment allowlist already passes `CLAUDE_*` variables, but `buildEnvironment` would have to set this one. That is a `src/` change, not made here.
- The engine sends `server/discover` before `initialize`, and `resources/list` right after connecting (`a-ui-meta-off:170`).

**Where does `_meta.ui` reach the host? Only in `mcp_status`.** Each tool row carries `_meta` (`a-ui-meta-off:23`, `q1_mcp_status`):
- `show_view` reads `{ui:{resourceUri:"ui://probe/view.html", visibility:["model","app"]}, "ui/resourceUri":…}`.
- The engine filters the row to `ui` and the legacy `ui/resourceUri`. The server's `anthropic/alwaysLoad` and `probe/extra` keys are dropped (`cli:442047-442052`, `cli:788099`).
- That is what `mcp_tool_ui_meta_v1` means.
- SDK servers' tools carry it too (`maws`'s `widget`, same row).
- It is absent from the initialize answer (`a-ui-meta-off:8`), from `system/init` (tool names only, `a-ui-meta-off:84`), from the assistant `tool_use` block, from `stream_event` `content_block_start` (`b-stream-real:37`) and from `can_use_tool` (`b-stream-real:343`).
- So a host maps a `tool_use` to its view by looking up the tool name in a cached `mcp_status`.

**Is the app-only tool kept from the model? Yes.**
- `app_refresh` (`visibility:["app"]`) and the SDK server's `widget_app_only` are in neither the request's `tools` nor its deferred-tools list (`a-ui-meta-off:169`, request 1).
- They are not in `system/init`'s `tools` either (`a-ui-meta-off:84`).
- A model call is refused with `No such tool available: mcp__probe__app_refresh` (`a-ui-meta-off:106`, `:155`).
- The host still sees them in `mcp_status` and can run them with `mcp_call` (Q3).

**Do a result's `structuredContent` and `_meta` reach the host intact? Yes.** They arrive on the `user` frame's `tool_use_result: {content, structuredContent, _meta}` (`a-ui-meta-off:100` for stdio, `:149` for the SDK server).

**Surprise: the model gets the `structuredContent` JSON, not the `content` text.**
- The request after `show_view` carries `tool_result.content = "{\"probe\":\"SHOW_VIEW_STRUCTURED\",…}"`. The text block `SHOW_VIEW_TEXT …` never reaches the model (`a-ui-meta-off:169`, request 2). Result `_meta` does not reach the model.
- The code prefers structuredContent (`cli:262344-262361`). Content-over-structured sits behind GrowthBook flags `tengu_expressive_quail` (app tools) and `tengu_eventual_noodle` (`cli:376752-376780`). In the owner's cached features the first is absent (default false) and the second is false, so the owner's sessions behave the same way (read from `~/.claude.json`, not run).
- This inverts the MCP Apps convention, where `structuredContent` is the view's data and stays out of the model's context.
- Code only, not run live: result `_meta` or `structuredContent` over 1 MB (8 MB for a tool that names a `ui://` resource) is left off the result (`cli:442094-442125`).

## 2. `mcp_read_resource`

**Does it work with the session idle and no turn running? Yes. It also works mid-turn.**

The idle reads are at `a-ui-meta-off:24-44` (`q2_idle_reads`, load 24 to 30):
- **Shape.** `{contents:[{uri, mimeType, text | blob, _meta}]}`. `view.html` came back as `mimeType:"text/html;profile=mcp-app"` with `_meta.ui` intact (`csp.connectDomains`, `csp.resourceDomains`, `prefersBorder`, `domain`). A blob resource came back as base64 `blob`.
- **Limit.** 10,485,760 characters of serialized contents (`cli:788158`, `cli:788207`).
  - 6,000,053 characters: success.
  - 11 MB: `mcp_read_resource: the resource exceeds the 10485760-character limit`.
- **Refusals.**
  - A non-`ui://` URI: `uri must use the ui:// scheme`.
  - An SDK server: `does not support SDK MCP servers: the caller hosts them and can read them directly`.
  - An unknown server: `Server not found`.
  - A missing URI: the server's own error.
- **Latency, round trip at the host.**
  - Small resources: 2 to 3 ms.
  - 1 MB: 29 to 30 ms.
  - 6 MB: 219 to 272 ms (`a-ui-meta-on:44`).
  - Mid-turn, during a running tool call: 3 to 4 ms (`a-ui-meta-off:130`).

## 3. View-to-server calls (`mcp_call`)

**Does `mcp_call` run the app-only tool and the model-visible one? Yes, both, idle and mid-turn.**
- Idle calls are at `a-ui-meta-off:45-55`.
- During a running 6 s `slow_tool` on the same server, `mcp_call` on both tools and a `mcp_read_resource` answered in 2 to 4 ms, before the turn ended (`a-ui-meta-off:130`, `turnResultSeenBeforeAnswers:false`).
- Its results never enter the model's context: the last request holds only the five scripted tool results (`a-ui-meta-off:169`).

**Is any permission check applied? None by default.**
- The scratch settings deny `mcp__probe__plain_echo`, and a plain `mcp_call` still ran it (`a-ui-meta-off:79`, first row).
- Two options are new since P3-H, both advertised in the initialize answer (`a-ui-meta-off:9`).
- **`check_permissions: true`** (`mcp_call_check_permissions_v1`) runs the engine's permission pipeline.
  - The denied tool answers `The tool did not run: Permission to use mcp__probe__plain_echo has been denied.`
  - Any other tool raises an ordinary `can_use_tool` to the host (`a-ui-meta-off:63`). It has a synthetic `tool_use_id: "toolu_mcp_call_…"`, `suppress_always_allow_rule: true` and no `permission_suggestions`.
- **`result_not_for_model: true`** (`mcp_call_result_not_for_model_v1`) returns the raw result: `content` as the server's array, plus `structuredContent` and `_meta`. Without it, `content` is the model-shaped string, here the structuredContent JSON (`a-ui-meta-off:79`, last row, against `:55`).
- `mcp_call` refuses SDK servers: `invoke maws directly` (`a-ui-meta-off:51`).
- The engine applies no visibility rule to `mcp_call`, so a view could call model-only tools.

## 4. Tool input streaming

**Does the host see partial input while the model writes a long UI-tool argument? Yes. It comes as raw JSON fragments, enough to feed `tool-input-partial` once the host heals them.**

One haiku turn wrote 2,759 characters of `show_view` input, load about 16 (`b-stream-real:363`):
- **Fragments.** 302 `stream_event` `input_json_delta` frames over 6.2 s, about 9 characters each, about 20 ms apart, with gaps of up to about 110 ms.
- **Order.** `content_block_start` came first, carrying the tool's name and id with `input:{}` (`b-stream-real:37`). The fragments began at once: `""`, `{"title": "sea`, `", "content": "1. The sea`, … (`:38-39`).
- **End.** The assistant frame with the whole input came 6 ms before `content_block_stop` (`:340`, `:341`), then `can_use_tool` (`:343`).
- **What the host builds.** The deltas are unparsed text. A host must accumulate them per block index and repair the truncated JSON to hand a view a partial object.
- Not tested: whether the stream differs without the fine-grained flag that MAWS sets.

## 5. Dynamic tools

**Does the engine list again after the host sends `notifications/tools/list_changed` mid-session? Yes. A tool added inside a running tool call is callable in the same turn.**

The host sends the notification as `control_request {subtype:"mcp_message", server_name:"maws", message:{jsonrpc:"2.0", method:"notifications/tools/list_changed"}}`.

**Adding a tool.**
- The host added `beta` inside `alpha`'s call. The engine answered the notification and sent `tools/list` 103 ms later, while that call was still open (`c-dynamic-tools:45-50`).
- The next request in the same turn tells the model, in a system-role message: "The following deferred tools are now available via ToolSearch … mcp__maws__beta" (`c-dynamic-tools:293`, request 2).
- **Tool search.** `ToolSearch select:mcp__maws__beta` returned `tool_reference` (`:61`), after which `beta` is in `tools` with `defer_loading:true`. A direct call ran as well (`:80`), although the reminder says it will fail.
- **Next turn.** `beta` was called again (`:119`). `mcp_status` shows it (`:95`).
- At start the session's deferred tools are listed in the first request's system-role message: built-ins plus `mcp__maws__alpha` and `mcp__maws__ask`. Tools carrying `anthropic/alwaysLoad` are in `tools` directly.

**Removing a tool.**
- The engine lists again after the notification (`c-dynamic-tools:134`, `:137`).
- The next request tells the model "The following deferred tools are no longer available. Do not search for them" (request 7).
- A call fails with `No such tool available: mcp__maws__beta. Its MCP server 'maws' is connected but does not offer this tool here` (`:152`). ToolSearch answers `No matching deferred tools found` (`:163`).
- The stale definition stays in the request's `tools` (`defer_loading:true`) for the rest of the session (requests 7 to 14).

**The runtime server set (`mcp_set_servers {servers}`, typed nowhere in `control.ts`).**
- **What a call does.** It replaces the whole dynamic set, and the initialize-declared `maws` belongs to that set.
  - `mcp_set_servers {}` answered `removed:["maws"]` and the `maws` server disappeared (`c-dynamic-tools:289`, `:292`), confirming the note in `src/services/connectors/sign-in.ts`.
  - An add must therefore name `maws: {type:"sdk", name:"maws"}` beside the new servers, and naming it made the engine re-handshake `maws` (`:179`).
- **Adding.** `{maws, maws2:{type:"sdk",name:"maws2"}, probe2:{stdio}}` answered `added:["maws2","probe2"]` in 50 ms (`:181`).
  - `maws2` was still `pending` in the next `mcp_status` (`:194`) and was handshaken over `mcp_message` (`:180`, `:199`).
  - The next turn's first request said "The following tools just became available and are ready to use: mcp__probe2__…" for the alwaysLoad stdio tools, and listed `mcp__maws2__gamma` as a deferred tool (request 10).
  - Both kinds were callable in that turn (`:226`, `:241`).
- **Removing.** `{maws}` answered `removed:["maws2","probe2"]` (`:256`).
  - The model is told "no longer available" and "Definitions of the following tools were loaded earlier … their source has since been removed. Disregard those definitions … do not call these tools" (request 13).
  - A call fails with `No such tool available` (`:271`).

## 6. Putting a view's state in front of the model without a user message

**Is there a route? Yes, four, though none of them is ephemeral.** All are read from the stub's requests (`d-context-routes:141`):

| Route | Needs | What the model receives | Fixture |
|---|---|---|---|
| Non-querying `user` frame (`shouldQuery:false`, MAWS's bash-echo shape), idle | nothing | plain user text, folded into the next user message ahead of the prompt; indistinguishable from the user's own words | `:21`, request 1 msg 0 |
| The same with `isSynthetic:true`, idle | nothing | user text prefixed `[MESSAGE FROM NON-USER SOURCE - NOT USER INPUT]` | `:29`, request 1 msg 0 |
| `shouldQuery:false` mid-turn | a running turn | "The user sent a new message while you were working: … Address the message above as you continue this turn." This misattributes the state to the user and asks the model to act on it. | `:63`, request 2 msg 3 |
| The same with `isSynthetic:true`, mid-turn | a running turn | a system-role message `[MESSAGE FROM NON-USER SOURCE - NOT USER INPUT]\n…`, delivered at the next model request in that turn | `:83`, request 3 msg 7 |
| `UserPromptSubmit` hook callback `additionalContext` (initialize `hooks`) | a user prompt | system-role text `UserPromptSubmit hook additional context: …` after the prompt | `:44`, request 1 msg 1, request 5 msg 13 |
| `PostToolUse` hook callback `additionalContext` | the model calling a matched tool | system-role `PostToolUse:mcp__probe__plain_echo hook additional context: …` | `:103`, request 4 msg 10 |

- Each idle frame is answered with an empty `result` (`num_turns:0`, `d-context-routes:28`, `:37`).
- Every route appends to the conversation. All six markers are still present in the last request, so state accumulates turn after turn.
- No control request in `control.ts` or the engine's list injects context without one of these frames. `ui_message` goes to mods, not the model.
- Not probed: Claude Desktop's pull route, an SDK tool the model calls to read the view's state. It is an ordinary tool.

## What a host must build itself

- **Declaring the extension.** Set `CLAUDE_CODE_MCP_APPS_HOST=1` in the launch environment. For its own `maws` server, MAWS needs nothing from the engine.
- **The tool-to-view map.** Take it from `mcp_status` and refresh it after list changes and `mcp_set_servers`. Nothing pushes a stdio server's list change to the host (not observed; unverified).
- **Reading views.** Read `ui://` HTML through `mcp_read_resource`, or through its own code for SDK servers. Enforce `_meta.ui.csp` and `domain`. The engine passes them through and enforces nothing.
- **The view itself.** The sandboxed view and the whole `ext-apps` postMessage bridge: initialize, `tool-input`, `tool-input-partial` (healing the JSON fragments), `tool-result`, proxied `tools/call` and `resources/read`, size changes, links.
- **Policy for view-originated calls.**
  - Allow app-visible tools only: `mcp_call` enforces no visibility.
  - Decide whether to send `check_permissions` and `result_not_for_model`.
  - Call SDK servers itself, because `mcp_call` refuses them.
- **Keeping view-only data out of the model.**
  - The engine sends `structuredContent` to the model, so data meant only for the view belongs in result `_meta`.
  - For a server the host does not own, this is a fact to design around.
- **Model context from views.**
  - Pick a route from Q6 (mid-turn `isSynthetic` frames or the hooks), send deltas, and live with their permanence in the conversation.
  - Any `toolStates`-style or `widget_context` mechanism like Desktop's is the host's to build. The engine has none.
- **Letting the model operate an open view.** That needs host-side tools, for example on `maws` with `list_changed`, which works mid-turn.

## Unverified

- The 1 MB and 8 MB result `_meta` and `structuredContent` limits (code only).
- Behaviour with the owner's served GrowthBook values, as opposed to the scratch defaults. Cached values were read for two flags only.
- HTTP servers. The `X-MCP-Features: mcp_apps_disable_form_deferral` header is set under `CLAUDE_CODE_MCP_APPS_NO_TOOL_ROUTE` (`cli:275240`), not probed.
- Whether a real model, as opposed to the scripted one, finds a late tool through ToolSearch unprompted.
- The model's own `ReadMcpResourceTool` on `ui://` URIs. The code leaves MCP Apps resources out of the model's resource list but lets it read them by URI (`cli:489884`).

## Follow-up, 2026-11-21: the engine's environment as a stdio server sees it (the Apps design's U13)

Question: does a stdio MCP server the engine starts see a variable MAWS sets in the engine's environment, and does `${VAR}` in a server's configured `env` expand from it? Asked because the design gives an app's own MCP server a door into MAWS's store, and the door needs to know which session the server is working for.

Yes to both (`e-env.mjs`, fixture `fixtures/e-env.jsonl`, engine 2.1.329, no model turn, nothing spent):

- A server configured with no `env` was started with `MAWS_SESSION_TOKEN` as the launch set it, among 33 variables: the engine passes its own environment to a stdio server.
- A server configured with `env: {"DOOR_FROM_CONFIG": "${MAWS_SESSION_TOKEN}"}` saw both, the configured one expanded to the launch's value.
- Both also saw `CLAUDE_CODE_SESSION_ID`, the engine's own session id, and the messaging socket and token the engine sets for its children.

Not verified: a server over HTTP (it is not started by the engine, so it inherits nothing), and a plugin-scope server (the probe's is user-scope).
