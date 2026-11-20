# P6: Apps — the work surface as the frame, the session inside it (2026-11-20)

> **Parent:** `docs/charter.md`, the root spec (MAWS's standing purpose, §1), parent pin `d689618c4`. **Level name:** P6 (proposed; the charter's §3 paragraph and §19 entry that name it are carried by the pull request that lands this document). **Consumes:** P3 as built (`docs/doperpowers/plans/2026-10-12-p3-co-work.md`: the artifact entity, the document store, the editor host contract X32, the HTML frame and its connector bridge), P4's tool surface (`docs/doperpowers/plans/2026-10-20-p4-b4-tool-surface.md`), P5 as built (`docs/doperpowers/plans/2026-10-27-p5-org.md`: `mawsd`, the artifact endpoint, the render host, machine-scoped addresses), the UX wave's to-human view and its mirror (`docs/doperpowers/specs/2026-11-12-ux-wave/U2-transcript-structure.md`), and the owner's vault notes under `WorkStation Design/Extension System/` (2026-11-20). **Research behind it:** the four reads of 2026-11-20 summarised in §Grounding (master's seams; Claude Desktop `app-5.11492.2`; the Codex app `26.1111.21308` and the engine's mods API at 2.1.325; the outside state of MCP Apps and of extension hosts), and two spikes, `spikes/ext-apps-wire/` (met, branch `spike/ext-apps-wire`) and `spikes/ext-container/` (running).

Status: **draft design, not yet approved.** Written by doperpowers:brainstorming after two question rounds with the owner on 2026-11-20 (answers recorded in the Decision Log). Sections marked *(spike)* hold a provisional choice that a running spike confirms or changes. Decisions marked **(owner)** are the owner's; the rest are the architect's and can be overturned.

## Purpose

**Higher purpose.** The charter's: a general workstation for supervising agents on the Claude Code engine (charter §1). The owner's note of 2026-11-20 adds why breadth matters now. The models are already capable enough to change how work is done, and little has changed, partly because the products confine an agent to a chat transcript. A transcript is the right interface for supervising code and the wrong one for making a video, a diagram, a lesson or a scene: a person needs to see and touch the thing being made and to talk to the agent about it at the place they are pointing. P5 gave MAWS reach across machines and people. This phase gives it breadth: any kind of work done natively inside one agent workspace, through interfaces that their users' own agents write, and that one person can hand to another.

**What it is for.** An **App** is an interface for one kind of work: a surface the person works in, hands through which the agent changes the same state the person sees, and a thread through which the two talk at the place of the work. MAWS hosts Apps. The artifact kinds MAWS ships (documents, presentations, designs, design systems, dashboards) become instances of the same mechanism, and every later kind arrives as an App instead of as a feature.

**The inversion.** A chat application puts the app inside the conversation: Claude's interactive connectors are a view inside a message. MAWS puts the conversation inside the app: the surface is the frame and the session is a small object in it. The container for the surface is borrowed from the open standard (MCP Apps). What this phase invents is everything the standard and its hosts lack: the app as the root object that opens with no tool call and outlives sessions, first-party powers for any app, files by reference, and sessions attached as threads.

### The scenes at their best

**An app made in the session that needed it.** The owner tells a session: "I keep re-timing these lecture segments by hand; make me a board for it." The agent writes `.maws/apps/timing-board/`: an `app.json` and one HTML file whose script registers three tools. In the same turn a tab opens with the board, and the session shrinks to a bubble in the tab's corner. The owner drags a segment and the file on disk changes. The owner selects two segments, opens the bubble's bar and types "swap these and rebalance"; the selection travels with the message; the agent calls the page's `move_segment` tool and the segments move while the bubble reads "Rebalanced: 3 segments moved". The next day the board is on the Artifacts page. A week later the owner copies the folder into their plugin repository and it is installed on the mini.

**A client of a tool that already speaks MCP.** Blender's own MCP server is installed as it is today. The Blender app, which is only a surface, is pinned in the sidebar. Opening it shows a viewport of the open scene, an outliner and a bubble. "Make the roof steeper": the agent calls the Blender server's tools, MAWS replays those calls to the app, the app refetches what changed, and the viewport updates while the agent is still working. Orbiting the scene stays at the display's rate while another session's transcript streams in the split beside it.

**A new kind that nobody built into MAWS.** Whiteboard sits among "Make something new" beside Document and Presentation. It is Excalidraw in a sandbox, bound to MAWS's document store through the public bridge and nothing else. Its version history lists the owner's changes and each session's in their colours. A comment pinned to a shape opens a side thread. With every window closed, a session on the mini adds a diagram to the board, and it is there when the owner opens the board on the MacBook.

**A connector's view, unmodified.** The owner adds a connector that ships an interactive view for Claude. Its view opens in MAWS, inline at the tool call and full-pane in a tab, with nothing changed on the connector's side.

### What it must not be

- **A widget in a chat.** The standard's inline view is supported; it is not the point.
- **An iframe launcher.** A surface with no thread, no hands and no state service is a browser tab, and MAWS already has those.
- **A second plugin ecosystem.** An App is packaged as a Claude Code plugin or lives in a project; there is no new package format, registry or installer.
- **A large API.** The web platform is the API. The host adds only what a sandboxed page cannot reach by itself: sessions, tools, the store, files, and the host's chrome.
- **A cost on people who do not use it.** An installed App that is closed costs no process and no start-up time. An App that misbehaves never slows a session or the rest of the window.
- **A way for an App to speak as MAWS.** Approvals, questions, grants and the agent's messages to the person are drawn by MAWS only.
- **A regression of the built-in editors.** They stay MAWS's own code, compiled in (owner, 2026-11-20).
- **A marketplace project.** The first authors and users are the owner and their agents (owner, 2026-11-20). No review, signing or public directory is built; nothing built forecloses them.
- **The team panel.** A view over sessions themselves (group chat, inbox, board) is the owner's separate, serious initiative on the channel and board backend now being built; this phase reserves its capability and builds none of it (owner, 2026-11-20).

## Parent-level acceptance

P6 closes when, on the owner's Mac with the installed engine and a development-signed build, each item is observed, and the owner then declares the measure met after a week of daily use. Bounds marked *(spike)* take their numbers from `spikes/ext-container/` and are re-measured under the load rule.

1. **The standard, hosted.** The reference servers of the `ext-apps` repository named at dispatch open in MAWS inline and in a tab; tool input streams into the view; the view's `tools/call` reach its server; `ui/message` and model-context updates reach the session; a tool hidden from the model is callable by the view and absent from the model's list. One of Claude's commercial interactive connectors is attempted, and where it fails for a reason outside MAWS (an origin allow-list, an account rule) the reason is recorded.
2. **Blender.** The second scene, with Blender's official MCP server unmodified. The agent's change shows in the viewport within the bound *(spike)* of the tool result; orbiting holds the frame bound *(spike)* while another session streams.
3. **Whiteboard.** The third scene. The app's package imports nothing from MAWS's source and loads only in the sandbox (a lint rule and a test hold this). Created from the library; edited by the person and by a session at once; history with attribution, preview and restore; a comment pinned to a shape, surviving the shape's move; an agent's edit with no window open; two windows showing one state; PNG and SVG export.
4. **The built-ins on the registry.** Document, presentation, design, design system, dashboard, HTML and File are registered through the registry a third-party kind uses; the closed kind enum and the store's kind constraint are gone; P3's and P4's scale gates pass unchanged; nothing the owner sees differs.
5. **The thread.** Inside any app or artifact tab a session shows as a dot, a bubble, a bar, a card, a docked column or its own tab, and moves between them without losing its scroll position or draft. Several sessions show as several bubbles. An approval and a question are answered from the bubble's card, drawn by MAWS. A selection made in the app travels with the next message. The full transcript is one action away.
6. **An app within one session.** From a prompt alone, an agent in a MAWS session produces a new app (a surface, page-registered tools, state in files or in the store) that opens in a tab in that session and passes the budget check with no edit by a person. Three different briefs, three passes.
7. **Cost.** Twenty installed apps add no process and no more than the bound *(spike)* to start-up. A hidden app is unloaded after its park time and comes back with its view state. A runaway app (a busy loop; a 2 GB allocation) leaves the host's frame time within the transcript's bound. Each app's memory is shown.
8. **Another machine.** An app whose session and files are on the mini opens on the MacBook, its bundle and media served by the mini's daemon; the Whiteboard of item 3 lives on the mini and is edited from the MacBook.

## Grounding (2026-11-20)

What the design stands on, each read on that day; the Decision Log cites these by name.

- **Master's seams** (d689618c4). The kind list is closed: `ARTIFACT_KINDS` (`src/shared/artifacts/entity.ts:10`), a SQLite CHECK (`src/engine-host/documents/migrations.ts:37`), each kind a literal in about 25 files. The generic interfaces already have the right shape: `KindAdapter` and `ArtifactHost` (`src/artifacts/host.ts:108-140, 214`), the kind-agnostic `PortProvider` (`src/artifacts/provider/port.ts`), `registerArtifactEditor` (`src/renderer/src/artifacts/registry.ts`), X32's `useEditorHost`. The HTML kind's frame is already a small app host: an opaque origin on `maws-artifact://` with a per-response CSP that admits no network, hand-written range answers (`src/services/artifacts/scheme/scheme-handler.ts`), and a `MessagePort` bridge, `window.mawsConnectors`, gated by the owner's grant (`page-connectors.ts`, `ConnectorSurface` in `host.ts`). The `maws` tool server builds one instance per session with a tool list fixed at build time and advertises `listChanged` without emitting it (`src/engine-host/tool-server/server.ts:105, 153`). The report view's fold is a pure module, `src/renderer/src/owner/view/mirror.ts`, and `mawsd` holds a per-session digest (`SessionDigestSchema`, `src/shared/ipc/schema/session.ts`). Nothing in `src` handles `ui://`, `_meta.ui` or the ext-apps bridge. The engine advertises `mcp_read_resource_v1` and `mcp_tool_ui_meta_v1`.
- **Claude Desktop** (`app-5.11492.2`). It hosts third-party views with the stock `@modelcontextprotocol/ext-apps` `AppBridge` (protocol 2026-01-26) in a frame on a per-conversation sandbox origin, with CSP passed out of band and declared access shown on the approval card. The model operates an open view through four fixed tools (`apps__list_widget_tools`, `apps__call_widget_tool`, `apps__set_widget_display_mode`, `apps__read_app_message`) and pulls a view's state on a hint instead of having it injected. Its own artifact types run on a separate, server-hosted "frame" platform whose capabilities (versioned storage, a database, assets, comments, presence, attribution, `sendToClaudeSession`) no third-party view can have. A view lives inside one conversation; its "fullscreen" is a panel over the chat; approvals are refused while the panel covers the chat; there is no compact conversation inside a view. Its native path keeps at most three views and closes a parked one after 60 s.
- **The standard** (ext-apps, stable 2026-01-26 and the moving draft). A view may call its server's tools, send a message into the conversation, update the model's context, ask for a display mode, and register tools of its own that the host calls into the page (equivalent to WebMCP). ChatGPT declared full compatibility on 2026-02-22; the Codex app hosts the same views. Deferred by the spec itself or only proposed: persistence (draft PR #844, per view instance, about 64 KiB), launch without a tool call (draft PR #847, entry points `global`, `thread`, `file`, files as copied bytes), view-to-view communication. Nobody has proposed the app as the root with sessions attached.
- **The engine's mods** (2.1.325). A mod runs in a worker inside one session's process, draws declarative trees only (no HTML, no frame), sees only its own session, and ends with the process. It cannot be an app's backend; it remains the way to change a session's chrome.
- **Extension hosts elsewhere.** VS Code's regret was one origin for all webviews; Figma measured the cost of moving documents through `postMessage`; every marketplace that relied on review was abused in 2025–2026; Electron calls `<webview>` not recommended, and reports that cross-origin isolation has not held since Electron 41.

## Design

Everything below is advisory inheritance unless marked **[binding]** with its joint-view reason.

### 1. The shape

```
 client: the Electron renderer today, a browser later
 ┌──────────────────────────────────────────────────────────────────────┐
 │ MAWS's page                                                           │
 │  ├─ app frame: its own origin, sandbox and CSP, its own process       │
 │  │    the app's page  ⇄  the bridge (ext-apps `ui/*` + `maws/*`)      │
 │  └─ thread containers (dot, bubble, bar, card, column): MAWS's DOM,   │
 │     above the frame                                                   │
 └───────────────┬──────────────────────────────────────────────────────┘
                 │ the machine's channel (same-uid socket, or RL2)
 the session's machine: mawsd
  ├─ app registry: manifests found in plugins and projects
  ├─ app endpoint: an app's bundle; files by grant; ranges
  ├─ view-tool router: a live view, else an offscreen one
  ├─ engine host: the document store; the `maws` tool server with the
  │   app tools; `mcp_read_resource` and `mcp_call` on a session's servers
  └─ render host: offscreen app views for tool calls with no window open
```

An App has a machine half and a client half, as an artifact has since P5. The machine holds the app's files, its documents, its sessions and its tools; the client shows its surface. A client needs nothing installed to open an app that lives on another machine: the bundle comes from that machine's daemon, as an artifact's page does (P5 §5).

### 2. Words used in this document

- **App**: an installable unit that gives MAWS a surface and, optionally, hands, kinds and know-how.
- **Surface**: the app's web bundle. A **view** is one loaded instance of it in a frame.
- **Kind**: a type of artifact an app edits. The seven kinds of P3 are the kinds of MAWS's built-in apps.
- **Hands**: the tools through which the agent changes what the surface shows.
- **Thread**: a session shown at report density, which is the to-human view's fold: the rows the person reads, with each stretch of work between them as one line.
- **Container**: the form a thread takes on screen: dot, bubble, bar, card, column, tab.
- **Binding**: the link between a session and an app's document or instance.
- **Host namespace**: the `maws/*` methods an app finds through the bridge's capability handshake.
- **Grant**: what the owner allowed an app to reach.

### 3. What an App is **[binding — every child reads the manifest and the registry]**

**Two sources, one registry.** (a) Any MCP server that declares UI the standard's way (tools with `_meta.ui.resourceUri`, `ui://` resources, entry points) is an App with the standard's powers and no file of MAWS's. (b) A **MAWS app directory** is an `app.json` beside the app's files, found in two places: a Claude Code plugin's `apps/<id>/`, installed and updated by the engine's own plugin machinery exactly as plugins are today (P2-B; MAWS writes nothing under `~/.claude`), and a project's `.maws/apps/<id>/`, loaded only in a trusted workspace. The registry in `mawsd` holds both as one entry type with two loaders; the frame, the bridge and the thread do not know which loader an app came from.

**An App is a Claude Code plugin with a face.** The plugin already carries the app's MCP server (`.mcp.json`), its skill and its hooks, and they keep working in a terminal with no surface. The app directory adds the face. The directory of apps is therefore a plugin marketplace, which the plugins widget already installs from.

**The manifest** (the shape; names are fixed in the phase's interface ledger before any child codes against them):

```json
{
  "id": "dev.maws.whiteboard",
  "name": "Whiteboard",
  "version": "0.1.0",
  "entry": "index.html",
  "entrypoints": [{ "type": "global" }, { "type": "file", "extensions": [".excalidraw"] }],
  "kinds": [{ "id": "whiteboard", "title": "Whiteboard", "state": "store", "guide": "GUIDE.md", "initial": "blank.json" }],
  "hands": { "view": true, "servers": [] },
  "capabilities": { "store": true, "files": "none", "network": { "connect": [], "resources": [] }, "thread": true, "sessions": false },
  "session": { "skill": "whiteboard", "cwd": "project" }
}
```

`entrypoints` takes the shape the standard's draft proposes, so the key moves to the standard's when it lands. `kinds[].state` is `store`, `files` or `external` (§7). `capabilities` is what the grant card shows and the only thing granted (§10). `session` is the profile of a session started from inside the app (§8).

### 4. The container *(spike)* **[binding once the spike lands — the cost and isolation acceptance stand on it]**

**Provisional choice: a sandboxed frame on a per-app origin.** Each app is served from its own origin on a privileged scheme, `maws-app://<hash of app id and machine>/`, by the handler that serves artifacts today (ranges, the per-response policy), with the frame's sandbox set as the standard requires. The host's DOM draws above a frame, so the thread's containers, the comment card and Mark-up mode need no second native view and no captured still. The choice holds if the spike shows that such a frame gets its own renderer process and that a runaway page in it leaves the host's frame time alone. If it does not, a full-pane app is a `WebContentsView` on its own partition and the containers are drawn in a view above it; an inline view stays a frame either way.

**Network.** The policy is built by the host from the manifest's `network` and admits nothing by default. A standard server's declared domains are shown on the grant card and only what was shown is admitted (Claude Desktop's rule).

**Life of a view.** `live` while on screen; `parked` when hidden, its timers throttled; `unloaded` after the park time (60 s, Desktop's figure, until the spike gives a better one), the frame removed and its process gone. A view keeps what it must restore through the view-state call (§5) and everything else outside the page, which the standard already requires of it ("when a view loads again, it starts from your HTML"). A view serving a tool call is not unloaded until the call returns. A cap bounds live and parked app processes, least recently shown first, as the browser's tabs are bounded today (`src/shared/browser/tab.ts`).

**Display modes.** `inline`, a height-capped frame at its tool call in the transcript, unloaded when scrolled away and replayed on return; `panel`, a tab of the right panel; `tab`, a main tab, which is what the standard's `fullscreen` means in MAWS. Picture-in-picture is not offered.

**Looks.** The bridge's host context carries the theme and MAWS's tokens as the standard's CSS variables, so an app that uses them follows the light and dark themes with no MAWS-specific code.

### 5. The bridge **[binding — the public contract; an app written against it must keep working]**

**The standard, unchanged.** The host side is the official `AppBridge`, the library Claude Desktop uses, at the stable protocol, with the draft's additions adopted as they land. An app written for MAWS runs in Claude and ChatGPT with the standard's powers, and their connectors run in MAWS.

**The host namespace.** What the standard lacks is offered as `maws/*` methods, announced in the handshake's capabilities so an app detects them and degrades without them. Kept small on purpose; each group is granted separately (§10):

| Group | Methods | For |
|---|---|---|
| Documents | `maws/document.open` (answers a `MessagePort` speaking the store's sync protocol), `maws/assets.upload`, `maws/assets.url` | a kind whose state is in the store (§7) |
| Files | `maws/files.pick`, `maws/files.url` (a URL on the app's origin, with ranges), `maws/files.read`, `maws/files.write`, `maws/files.watch` | a kind whose state is files; large media by reference |
| Thread | `maws/thread.selection` (what the person is pointing at: a label, at most 4 KiB of JSON, optional anchors), `maws/thread.send` (needs a user gesture; rate-limited), `maws/thread.feed` (the report rows and the state line of bound sessions, never a request's content) | the conversation inside the app (§8) |
| Comments | `maws/anchors.rects` (the app answers where its anchors are on screen) | host-drawn pins and cards on app content |
| Header | `maws/header.set` (X32's shape: title, saved state, actions, exports) | the tab's header, as built-in editors register it |
| Tool mirror | `maws/tools.mirror` (the agent's calls and results on the app's paired servers) | live refresh of a client-only app (§6) |
| View state | `maws/view.state` (an alias of the standard's call when it lands) | restoring an unloaded view |
| Sessions | reserved: list, observe and message sessions other than the bound ones | the team panel; granted to nothing third-party |

**Bytes never cross the bridge.** Anything large is a URL on the app's origin or a transferred port. Every channel has a size and rate limit kept as constants in one module, starting from Claude Desktop's (1 MB/s with a 2 MB burst per view, 64 tools per view, 256 KiB of structured content).

### 6. Hands **[binding on the routing rule and on what the wire spike measured]**

Three ways an agent reaches an app, cheapest first. An app uses any of them.

**(a) Tools the page registers.** The page calls the standard's `registerTool`; the host lists them per view. This is how one HTML file is both a surface and its hands. The model reaches them as Claude Desktop's model does, through fixed tools on the `maws` server (`app_list_tools`, `app_call_tool`, `app_read_context`): one route serves a connector's view, whose tools exist only once its page has registered them, and a MAWS app alike, and the model's tool list never changes under it. The wire spike showed the other route works too: the engine re-lists about 100 ms after `notifications/tools/list_changed` on an SDK server, mid-turn included, and announces the new tool to the model through ToolSearch in the same turn (`spikes/ext-apps-wire/findings.md` §5). Tools an app declares in its manifest could therefore be tools of their own on the `maws` server, with their own names in permission rules. That is deferred until the fixed route is in use and shows where it falls short; the routing below is the same for both.

**The routing rule.** A call goes to a live view of that document or instance on any attached client; with none, to an offscreen view on the session's machine, loaded in the render host for the call and parked after it (delegated unknown U3). So an app's tools work in a session nobody is watching, on a machine with no window, with the page as the single implementation. Each call passes the engine's permission flow as any `maws` tool does; an approval is answered at the thread's card, so a full-pane app never blocks one, which Claude Desktop's design cannot avoid.

**(b) A server the app pairs with.** The manifest names MCP servers. The view calls their tools through the standard's `tools/call`; the host routes the call through the bound session's own connection (`mcp_call`, P3-H's route E) or, with no live session, through MAWS's direct route (route D), under the per-tool grant P3-H built for artifact pages. `mcp_call` applies no permission check and ignores a tool's visibility unless asked (measured: it ran a tool the settings deny), so the host is the gate: it admits only tools visible to `app`, only under the app's grant, and passes `check_permissions` so the owner's deny rules hold for a view as they do for the model. The host replays the agent's calls and results on those servers to a view that asked for the mirror, so a client-only app refreshes when the agent acts, with nothing built on the server's side.

**What the engine gives a host, and what the host builds** (`spikes/ext-apps-wire/findings.md`, engine 2.1.329). The engine announces the MCP Apps extension to a stdio server only when its environment carries `CLAUDE_CODE_MCP_APPS_HOST=1`, which MAWS sets on the launches it owns; a terminal session's servers are not told, so a lane A session shows no views, and its pane says so. A tool's `_meta.ui` reaches the host only in `mcp_status`'s tool rows, so the host keeps a tool-to-view map from that read. `mcp_read_resource` answers a `ui://` resource idle or mid-turn, up to 10,485,760 characters. A tool hidden from the model is absent from its list and still callable by the host. A tool call's argument streams to the host as raw JSON fragments, which the host repairs into the view's partial input. The engine gives the model a result's `structuredContent`, not its text, so the guide tells authors to put data meant only for the view in the result's `_meta`. `mcp_set_servers` replaces the whole dynamic server set, `maws` included, so nothing here uses it without naming `maws`.

**A view's state reaches the model by pull.** Every route that pushes text into a session leaves it in the conversation for good (measured, four routes). So a view's model-context update is stored by the host and read by the model through `app_read_context`; the next message the person sends carries a one-line hint that it changed, as Claude Desktop's does. The person's selection (§8) is different: it is part of the message they send, and MAWS, which owns the composer, puts it in that message's frame.

**(c) A service of the app's own** under `mawsd` (an on-demand child, with the process-group discipline of the direct stdio connectors) is reserved in the manifest and not built in this phase: neither proving app needs it, and (a) with the offscreen view covers state that outlives a window.

**Know-how.** A kind's guide and an app's skill are served from the app's directory by the generalised `artifact_describe_type`, attached to the creating turn as a built-in kind's guide is today.

### 7. State **[binding — the registry replaces the closed kind list under every child]**

A kind keeps its state in one of three homes, declared in the manifest.

- **`files`.** The documents are files or directories in a project. The agent edits them with its ordinary tools, the view watches them, and history is the repository's. The library lists them as rows with a `linkedPath`. This is the cheapest home and the agent's native medium.
- **`store`.** One Yjs document per artifact in MAWS's document store, reached from the sandbox over a port by the provider the built-in editors use. A third-party kind gets, with no code of its own on the machine: versions, attribution, restore, the library's text index, comment threads keyed by the app's anchor ids, and `artifact_read` over the generic file model. Kind behaviour that today is code (`KindAdapter`'s hooks) is, for a third-party kind, the generic behaviour plus what the manifest declares (the initial content; the guide).
- **`external`.** The state is the outside tool's. MAWS stores nothing but the app's view state.

**The registry.** `ArtifactKind` becomes a kind id resolved through the registry: the seven built-in names stay as they are in stored rows, and a third-party kind is `<app id>/<kind>`. The store's kind constraint is dropped by a migration. The built-in editors keep registering through `registerArtifactEditor`; one more editor, the app frame, is registered for every app kind and mounts the app's view with the header the app sets. The tool server's branches on kind names become reads of what the kind's entry declares.

### 8. The thread **[binding on who draws; the containers are the owner's to review]**

**One projection.** The fold of the to-human view (`mirror.ts` and its labels) and the daemon's session digest are lifted into one shared module with no DOM. It answers, for one session or several: the rows the person reads, one line per stretch of work between them, and a state line (working with its current activity, needs you, ready, blocked). The main tab's report view, the containers below and the feed an app may read all draw from it. Several sessions merged by time is the group chat of the owner's notes, which the team panel will draw from the same module.

**Who draws.** MAWS draws every container, above the app's frame. An app never draws an approval, a question, a grant or the agent's message as MAWS's. An app that wants the conversation inside its own layout reads the feed, which carries report rows and the state line and never a request's content. Under the UX wave's laws MAWS is a client of mods where a mod can draw; no mod can draw a container over an app, so the containers are MAWS's own drawing by the mod's mirrored rule (law 5), and the main tab's report view stays the mod's.

**The containers.** One view of a session per host tab, moving along two independent axes the owner's note described together: its form (dot, bubble, bar, card, column, tab) and its density (a badge; the newest message; the composer alone; the thread; the full transcript). The dot is unread state. The bubble shows the newest message when it arrives and the state line. The bar is the composer with the session's title. The card is the thread with the composer, resizable, which is P3-G's floating card made available over any app or artifact tab instead of as a state of the panel. The column docks the card. The tab is the session's own main tab. Moving between forms keeps the scroll position and the draft. Several bound sessions are several bubbles with a switcher that shows each one's state. A request shows on the bubble with its buttons when it is a plain approval and opens the card when it is a question. An always-on-top window outside the app (the Codex app's pet and pop-out) is deferred.

**Pointing.** The app tells the host what the person has selected (`maws/thread.selection`); the bar shows it as a chip; it travels with the next message as a block the model reads, with a screenshot of the selection's rectangle when the app gives one. Comments use P3's card and side threads with the app's anchor ids as locators. Mark-up mode works over any app, since it captures pixels.

**Binding.** An app tab shows the sessions linked to its document (the store's session links) that are live or unread, and the session that opened it. "+" starts a session from the app's `session` profile: the document's project as its directory, the app's skill, its paired servers. A session dragged onto an app tab binds to it. A document and the sessions bound to it are on one machine.

### 9. The App's place in the interface

Claude Desktop's design of 2026-11-10 is followed (charter D-20): apps with a `global` entry point open from the Artifacts page and can be pinned to the sidebar; an app kind has a "Make something new" card; an app's documents list in the library under their kind. A tool call that carries a view draws it inline with "Open in tab" and "Open in panel". The plugins widget shows an app under its plugin with its grant card. Settings list each app's memory, an unload action and its grants.

### 10. Trust **[binding]**

- **Always sandboxed.** Every third-party surface runs in the frame of §4 on its own origin, whoever wrote it. A project's apps load only in a trusted workspace, by the trust that already loads the project's hooks and servers.
- **Declared, shown, granted.** The manifest's `capabilities` are shown on a card MAWS draws at first open, and only what was shown is granted, per app and per machine: the store, a files scope (none, picked files, the project), each paired server's tools, the network domains, sending to the thread.
- **Nothing speaks as MAWS** (§8), and `maws/thread.send` needs a user gesture.
- **Installs are pinned.** A plugin's app is installed at a commit by the engine's machinery and does not update by itself from a source that is not official (the engine's rule).
- **Not built now:** review, signing, a public directory, organisation policy.

### 11. Performance **[binding on the rules; the numbers come from the spike and the gate]**

The owner named five properties (2026-11-20): a heavy app feels native; MAWS never slows; the agent's change shows at once; an app is fast to build; CPU and RAM stay low. Five rules serve them.

1. **Cost follows what is on screen.** A closed app is a registry entry. A hidden app is parked and then unloaded (§4).
2. **Heavy work runs on the machine.** Rendering, encoding and simulation run as processes on the session's machine, where the agent's own tools run; the surface displays the result. An app does not depend on threads in the page (cross-origin isolation is not assumed, since Electron does not currently deliver it).
3. **Bytes go by URL.** Media and large documents are fetched from the app's origin with ranges, never posted through the bridge.
4. **One process per live app**, so a runaway page cannot take the host's frames.
5. **Budgets are measured, not advised.** The host meters each app: memory, CPU while hidden, time to first paint, long tasks, bridge traffic. The same numbers are an e2e gate for the first-party apps and the answer of `app_check` to an agent that is writing an app, so an app meets its budget without a person checking.

### 12. Building an app

- **The skill.** A `maws-app` guide ships with MAWS as the kinds' guides do: the directory, the bridge, registering tools, the three homes of state, the budget, and four templates (one file; files-backed; store-backed; paired with a server).
- **The loop.** A project's app reloads when its files change. The authoring session reads the view's console and faults (`app_logs`), sees it (`app_screenshot`, the artifact screenshot generalised), opens it (`app_open`) and measures it (`app_check`).
- **Promotion.** An HTML artifact that keeps being useful becomes an app by gaining a manifest; the skill says how.
- **Sharing.** Copy the directory into a plugin's `apps/` and list the plugin in a marketplace.

### 13. The proving apps

- **Whiteboard**, on Excalidraw (MIT), in a first-party plugin in this repository, built to a static bundle. The scene is bound to a Yjs document in the store; the page registers `read_scene`, `add_elements`, `update_elements`, `delete_elements`; anchors are element ids; export is Excalidraw's own. It is the proof that a third-party kind gets first-party powers, and that an existing open-source editor becomes an app by wrapping.
- **Blender**, a client of Blender's official MCP server: a viewport, an outliner and the thread, with scene data by reference and the tool mirror for refresh. It is the proof of the client-only path, of a heavy surface and of large files.
- **The standard's reference servers**, as acceptance 1.

### 14. What this changes in recorded rulings

Recorded in charter §19 on approval:

- **D-9** is amended: MAWS gains an app surface of its own, built on the MCP Apps standard. The engine's mods remain the extension surface for a session's chrome, and "no MAWS-specific plugin API" stands for that surface.
- **P3's "not a plugin platform"** (its §1 and Decision Log 16) is amended: the built-in editors remain MAWS's own code, compiled in; they register through the registry third-party kinds use; third-party kinds run in the sandbox.
- **Charter §3** gains P6, and "Next phase, logged, not designed" is retired.
- **The UX wave's law 2** stands: apps are neither the engine's drawing nor a mod's, and the thread's containers are MAWS's own under law 5.

### 15. Delegated unknowns

| # | Unknown | Resolved by |
|---|---|---|
| U1 | What the unmodified engine gives a host for MCP Apps | **Met 2026-11-20**, `spikes/ext-apps-wire/findings.md` (branch `spike/ext-apps-wire`, 48742ea65; engine 2.1.329), folded into §6. Left unverified there: the result-size limits (read in the code only), HTTP servers, whether a real model finds a late tool unprompted, and whether anything pushes a stdio server's tool-list change to the host |
| U2 | Whether a frame on a per-app custom-scheme origin gets its own process; what a runaway page does to the host; WebGL, WebGPU, workers, storage and media ranges in the frame; cross-origin isolation; memory per app; a `WebContentsView` as the alternative | `spikes/ext-container/` (running); timing re-measured under the load rule |
| U3 | An app's page loaded offscreen in the render host serving a tool call against the store, on a machine with no window | a spike at the start of the hands child |
| U4 | Whether the engine's plugin loader tolerates an `apps/` directory in a plugin | a check at the registry child's start |
| U5 | What Blender's official MCP server exposes to a viewport (scene graph, export by path, change signals) | research at the Blender child's dispatch |
| U6 | Excalidraw bound to a Yjs document: ordering, undo, concurrent edits, text composition | a spike at the start of the Whiteboard child |
| U7 | A commercial interactive connector's reachability from a host that is not Claude (origin allow-lists, account rules) | attempted in acceptance 1; a failure outside MAWS is recorded, not fixed |
| U8 | The standard's moving parts (entry points, view state, app tools) | tracked; each sits behind one adapter in the bridge |

## Silent decisions

- The product word is **App**; "extension" keeps its present meaning in the plugins widget (plugins, skills, connectors, mods).
- A third-party kind's id is `<app id>/<kind>`; built-in kinds keep their bare names in stored rows.
- The app scheme reuses the artifact scheme's handler with a second resolver, and is proxied to the app's machine as the artifact scheme is.
- An app's origin is derived from its id and its machine, so the same app on two machines does not share page storage.
- A view's storage on its origin is a cache; nothing durable is kept there.
- Limits on the bridge start from Claude Desktop's figures and live in one module.
- An inline view unloads when scrolled out of the transcript's window and is replayed on return.
- A document and the sessions bound to it are on one machine.
- The fixed app tools join the `maws` server's list; app tools pass the engine's permission flow as its other tools do.
- The Whiteboard lives in a first-party plugin in this repository and imports nothing from `src/`.

## Rough cut (advisory; doperpowers:decomposing derives the real one)

The pieces share the manifest, the bridge and the registry, so they were designed together. A cut along the seams above: the app host (container, scheme, bridge, view life, grants; acceptance 1 and 7); the engine side (tool UI metadata, resource reads, the app tools and their routing; U1 and U3); the registry and packaging (manifest, discovery, the interface's places; acceptance 4 with the kind registry); the store opened to the sandbox; the thread (the shared projection and the containers; acceptance 5); files by reference and the tool mirror; the two proving apps; the authoring loop (acceptance 6); the finish and the owner's week.

## Deferred and out of scope

The team panel and the `sessions` capability's use; a public directory with review and signing; an app's own service under `mawsd`; an always-on-top thread window outside the app; picture-in-picture; apps on the phone; the web port of MAWS (the bridge is web-standard so that the port can host apps); sharing an app's document between people; moving the built-in editors into the sandbox.

## Decision Log

- **2026-11-20 · The owner's answers, round one.** (1) *Proving cases:* an outside-tool client and a new kind (Sheets or Whiteboard); the team panel is "what I'd take time designing for actual serious use", its backend half (channels and threads, a task board) is being built, and it is to be both an instance of this system and a serious product, a bigger work than a proof **(owner)**. (2) *Authors:* the owner and their agents; the surface sandboxed so a public directory can come later **(owner)**. (3) *Built-ins:* the same contract, built in and in-process; new kinds on the public sandboxed path **(owner)**; this bounds how far P3's Decision Log 16 is reversed. (4) *Performance:* all of heavy apps feel native, MAWS never slows, the live agent loop, fast to build, and low CPU and RAM **(owner)**.
- **2026-11-20 · The owner's answers, round two.** The outside tool is Blender; the new kind is Whiteboard, wrapping Excalidraw **(owner)**.
- **2026-11-20 · The container is borrowed and the thread is invented.** The bridge is the MCP Apps standard unchanged with MAWS's additions in a host namespace. Rejected: a MAWS-only SDK, which starts with no apps, teaches authoring agents a second API, and leaves MAWS unable to show the connectors its benchmark shows. The owner was told this is treated as settled on 2026-11-20 and may overrule it.
- **2026-11-20 · Mods are not the backend.** An engine mod lives in one session's process, draws declarative trees and sees one session; an app spans sessions and shows web content. Mods stay the surface for a session's chrome.
- **2026-11-20 · The model reaches a page's tools through fixed tools.** Claude Desktop's shape: one route for a connector's view and a MAWS app, and a tool list that never changes. U1 showed that tools of their own also work (a changed list is taken within about 100 ms and announced through ToolSearch); they are deferred, not rejected, until the fixed route shows where it falls short.
- **2026-11-20 · U1 met (the wire spike).** The engine side of §6 is written from it. Three things it changed: MAWS must set `CLAUDE_CODE_MCP_APPS_HOST=1` on its launches or servers never offer their views; the host, not the engine, enforces which tools a view may call; a view's state is pulled by the model, since every push route leaves its text in the conversation for good.
- **2026-11-20 · A page's tools run offscreen when no view is open.** Rejected: tools that exist only while a view is open (Claude's limit), which would end an app's usefulness to a session on a machine with no window, against P5's rule that a session with no app keeps its tools; and third-party code under `mawsd` as the first resort, which this phase's trust model does not cover.
- **2026-11-20 · The thread question dissolved.** Whether report density should become the main tab's default was to be asked; the main tab already shows the report view while the to-human lane is on (U2b), so the phase lifts the fold into a shared module and adds containers, and changes no default.
