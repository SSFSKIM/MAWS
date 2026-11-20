# P6: Apps — the work surface as the frame, the session inside it (2026-11-20)

> **Parent:** `docs/charter.md`, the root spec (MAWS's standing purpose, §1), parent pin `d689618c4`. **Level name:** P6 (proposed; the charter's §3 paragraph and §19 entry that name it are carried by the pull request that lands this document). **Consumes:** P3 as built (`docs/doperpowers/plans/2026-10-12-p3-co-work.md`: the artifact entity, the document store, the editor host contract X32, the HTML frame and its connector bridge), P4's tool surface (`docs/doperpowers/plans/2026-10-20-p4-b4-tool-surface.md`), P5 as built (`docs/doperpowers/plans/2026-10-27-p5-org.md`: `mawsd`, the artifact endpoint, the render host, machine-scoped addresses), the UX wave's to-human view and its mirror (`docs/doperpowers/specs/2026-11-12-ux-wave/U2-transcript-structure.md`), and the owner's vault notes under `WorkStation Design/Extension System/` (2026-11-20). **Research behind it:** the four reads of 2026-11-20 summarised in §Grounding (master's seams; Claude Desktop `app-5.11492.2`; the Codex app `26.1111.21308` and the engine's mods API at 2.1.325; the outside state of MCP Apps and of extension hosts), and two spikes, `spikes/ext-apps-wire/` (met, branch `spike/ext-apps-wire`) and `spikes/ext-container/` (running).

Status: **draft design, not yet approved.** Written by doperpowers:brainstorming after two question rounds with the owner on 2026-11-20 (answers recorded in the Decision Log), then revised after the wire spike and a critique debate of two rounds the same day, which converged (Decision Log). Sections marked *(spike)* hold a provisional choice that a running spike confirms or changes. Decisions marked **(owner)** are the owner's; the rest are the architect's and can be overturned.

## Purpose

**Higher purpose.** The charter's: a general workstation for supervising agents on the Claude Code engine (charter §1). The owner's note of 2026-11-20 adds why breadth matters now. The models are already capable enough to change how work is done, and little has changed, partly because the products confine an agent to a chat transcript. A transcript is the right interface for supervising code and the wrong one for making a video, a diagram, a lesson or a scene: a person needs to see and touch the thing being made and to talk to the agent about it at the place they are pointing. P5 gave MAWS reach across machines and people. This phase gives it breadth: any kind of work done natively inside one agent workspace, through interfaces that their users' own agents write, and that one person can hand to another.

**What it is for.** An **App** is an interface for one kind of work: a surface the person works in, hands through which the agent changes the same state the person sees, and a thread through which the two talk at the place of the work. MAWS hosts Apps. The artifact kinds MAWS ships (documents, presentations, designs, design systems, dashboards) become entries of the same registry, under the same manifest and tool namespace, and every later kind arrives as an App instead of as a feature.

**The inversion.** A chat application puts the app inside the conversation: Claude's interactive connectors are a view inside a message. MAWS puts the conversation inside the app: the surface is the frame and the session is a small object in it. The container for the surface is borrowed from the open standard (MCP Apps). What this phase adds is what the standard and its hosts lack: the app as the root object that opens with no tool call and outlives sessions, the store's powers (versions, attribution, comments) for any app, files by reference, and sessions attached as threads.

### The scenes at their best

**An app made in the session that needed it.** The owner tells a session: "I keep re-timing these lecture segments by hand; make me a board for it." The agent writes `.maws/apps/timing-board/`: an `app.json` that names three tools and one HTML file that implements them. In the same turn a tab opens with the board, and the session shrinks to a bubble in the tab's corner. The owner drags a segment and the file on disk changes. The owner selects two segments, opens the bubble's bar and types "swap these and rebalance"; the selection travels with the message; the agent calls the page's `move_segment` tool and the segments move while the bubble reads "Rebalanced: 3 segments moved". The next day the board is on the Artifacts page. A week later the owner copies the folder into their plugin repository and it is installed on the mini.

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
- **A second stack.** Where MAWS already has the mechanism (the store frame and its bridge, the floating conversation, the element picker, the one extraction of what a session said to its human), this phase extends it; §16 says what replaces what.
- **A marketplace project.** The first authors and users are the owner and their agents (owner, 2026-11-20). No review, signing or public directory is built. The surface's sandbox is necessary for a public directory and not sufficient: an app's plugin can carry code that runs on the machine, trusted as any plugin is (§10).
- **The team panel.** A view over sessions themselves (group chat, inbox, board) is the owner's separate, serious initiative on the channel and board backend now being built; this phase reserves its capability and builds none of it (owner, 2026-11-20).

## Parent-level acceptance

P6 closes when, on the owner's Mac with the installed engine and a development-signed build, each item is observed, and the owner then declares the measure met after a week of daily use. Bounds marked *(spike)* take their numbers from `spikes/ext-container/` and are re-measured under the load rule.

1. **The standard, hosted.** The reference servers of the `ext-apps` repository named at dispatch, one of them served over HTTP, open in MAWS inline and in a tab; tool input streams into the view; the view's `tools/call` reach its server; a message a view sends is staged in the composer; model-context updates reach the session; a tool hidden from the model is callable by the view and absent from the model's list. One of Claude's commercial interactive connectors is attempted, and where it fails for a reason outside MAWS (an origin allow-list, an account rule) the reason is recorded.
2. **Blender.** The second scene, with Blender's official MCP server unmodified. The view begins its refetch within the bound *(spike)* of the agent's tool result, and of a change made in Blender itself, which the watch catches; Blender's own export time is reported, not bounded. Orbiting holds the frame bound *(spike)* while another session streams.
3. **Whiteboard.** The third scene. The app's package imports nothing from MAWS's source and loads only in the sandbox (a lint rule and a test hold this). Created from the library; edited by a session while the person's view is open, and again with no window open, each change attributed to the session; a diagram a session drew, with labelled boxes and bound arrows, opens looking right, and its history still names the session after the person opens and closes it without editing; history with attribution, preview and restore; a comment pinned to a shape, surviving the shape's move; two windows showing one state; PNG and SVG export. The `app` kind holds a scale gate of its own (a board of 5,000 elements: first sync, a drag of fifty, the log's growth over ten minutes of editing).
4. **The built-ins on the registry.** Every kind, the seven built-in ones and every app's, is an entry of one registry, a manifest under one schema (a test validates the built-in seven against it), that the library, "Make something new", the guide tool and the tool surface read; a built-in kind's tools and an app's declared tools are named tools of the one `maws` server. The `html` kind's page runs in the frame host and on the bridge third-party apps use, its `mawsConnectors` kept as a shim over that bridge, so one built-in exercises the public path. P3's and P4's scale gates pass unchanged; nothing the owner sees differs.
5. **The thread.** Over an app tab the conversation floats as it does over an artifact (the card, the bar, hidden behind "Show chat", the column), and gains the bubble: the newest message when it arrives, and the session's state. Several sessions show as several bubbles, one card at a time. A waiting request shows as "Waiting for you · N" and is drawn in the card, as UC-1 and O-43 rule. A selection made in the app travels with the next message. MAWS's chords work while the app holds the keyboard. This holds for a session MAWS runs, on this machine or another; a terminal session floats as today and has no app tools.
6. **An app within one session.** Three briefs are written first, one for each home of state (files, the store, a paired server), each with a scripted check of function (an action of the person's changes the state; a tool call of the agent's changes what is shown), run by a checker that did not write the app. From each brief alone, an agent in a MAWS session produces an app that opens in a tab in that session and passes its check and the budget check within 30 minutes, with no edit and no click by a person (a project's app in a trusted workspace needs no grant for what stays inside the project).
7. **Cost.** Twenty installed apps add no process and no more than the bound *(spike)* to start-up. A hidden app is unloaded after its park time and comes back with its view state. A runaway app (a busy loop; a 2 GB allocation; a GPU-bound draw loop) leaves the host's frame time within the transcript's bound. Each app's memory is shown.
8. **Another machine.** An app whose session and files are on the mini opens on the MacBook, its bundle and media served by the mini's daemon; the Whiteboard of item 3 lives on the mini and is edited from the MacBook.

## Grounding (2026-11-20)

What the design stands on, each read on that day; the Decision Log cites these by name.

- **Master's seams** (d689618c4). The kind list is closed: `ARTIFACT_KINDS` (`src/shared/artifacts/entity.ts:10`), a SQLite CHECK (`src/engine-host/documents/migrations.ts:37`), each kind a literal in about 25 files. The generic interfaces already have the right shape: `KindAdapter` and `ArtifactHost` (`src/artifacts/host.ts:108-140, 214`), the kind-agnostic `PortProvider` (`src/artifacts/provider/port.ts`), `registerArtifactEditor` (`src/renderer/src/artifacts/registry.ts`), X32's `useEditorHost`. The HTML kind's frame is already a small app host: an opaque origin on `maws-artifact://` with a per-response CSP that admits no network, hand-written range answers (`src/services/artifacts/scheme/scheme-handler.ts`), and a `MessagePort` bridge, `window.mawsConnectors`, gated by the owner's grant (`page-connectors.ts`, `ConnectorSurface` in `host.ts`). The `maws` tool server builds one instance per session with a tool list fixed at build time and advertises `listChanged` without emitting it (`src/engine-host/tool-server/server.ts:105, 153`). The conversation already floats over an artifact in three presentations (the card, the bar, hidden behind "Show chat") and as a column beside a browser tab, one card at a time (`src/renderer/src/shell/floating.ts`; X30, X37, the UX wave's O-43), and the card is a full session pane. What a session said to its human has one extraction, read by the transcript, the owner channel and the project channel's journal on the machine (`src/shared/owner/to-human-items.ts`, `src/services/channel/`); `mawsd` holds a per-session digest with the state line (`SessionDigestSchema`, `src/shared/ipc/schema/session.ts`); the report view's fold of a transcript's rows is a renderer module (`src/renderer/src/owner/view/mirror.ts`). The store has a generic file model, a document as a map of paths to text, with `artifact_read` and `artifact_publish` over it (X25, `src/artifacts/files.ts`). Nothing in `src` handles `ui://`, `_meta.ui` or the ext-apps bridge. The engine advertises `mcp_read_resource_v1` and `mcp_tool_ui_meta_v1`.
- **Claude Desktop** (`app-5.11492.2`). It hosts third-party views with the stock `@modelcontextprotocol/ext-apps` `AppBridge` (protocol 2026-01-26) in a frame on a per-conversation sandbox origin, with CSP passed out of band and declared access shown on the approval card. On the chat surface the model operates an open view through four fixed tools (`apps__list_widget_tools`, `apps__call_widget_tool`, `apps__set_widget_display_mode`, `apps__read_app_message`; names read in the claude.ai bundle, not verified on the Code surface). In local Claude Code sessions a view's state travels with each sent message and the model pulls it on a hint instead of having it injected. Desktop drives its own artifact types a third way, with a script run from the shell. Its own artifact types run on a separate, server-hosted "frame" platform whose capabilities (versioned storage, a database, assets, comments, presence, attribution, `sendToClaudeSession`) no third-party view can have. A view lives inside one conversation; its "fullscreen" is a panel over the chat; approvals are refused while the panel covers the chat; there is no compact conversation inside a view. Its native path keeps at most three views and closes a parked one after 60 s.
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
 │  ├─ app frame: its own origin, sandbox and policy, its own process    │
 │  │    the app's page + the client module  ⇄  the bridge               │
 │  └─ the floating conversation (bubble, bar, card): MAWS's DOM,        │
 │     above the frame                                                   │
 └───────────────┬──────────────────────────────────────────────────────┘
                 │ the machine's channel (same-uid socket, or RL2)
 the session's machine: mawsd
  ├─ app registry: manifests found in plugins and projects
  ├─ app endpoint: an app's bundle and client module; files by grant; ranges
  ├─ session digests: each session's state and its newest message to the person
  ├─ engine host: the document store; the `maws` tool server with the app
  │   tools; `mcp_read_resource` and `mcp_call` on a session's servers
  └─ direct connectors (route D): an app's own server with no session
```

An App has a machine half and a client half, as an artifact has since P5. The machine holds the app's files, its documents, its sessions and its tools; the client shows its surface. A client needs nothing installed to open an app that lives on another machine: the bundle comes from that machine's daemon, as an artifact's page does (P5 §5).

### 2. Words used in this document

- **App**: an installable unit that gives MAWS a surface and, optionally, hands, kinds and know-how. In code and on the wire the namespace is `ext`, since "the app" there already means MAWS.
- **Surface**: the app's web bundle. A **view** is one loaded instance of it in a frame.
- **Kind**: a type of artifact. The seven kinds of P3 are built in; an app declares more.
- **Hands**: the tools through which the agent changes what the surface shows.
- **Thread**: a session as the person follows it inside an app: its state and what it last said to them in the bubble, the whole conversation in the card (§8).
- **Float**: the conversation drawn over a surface, as built by P3-G, P4-B3 and U10b.
- **Client module**: the script MAWS serves into every app's origin; an app's contract with MAWS.
- **Grant**: what the owner allowed an app to reach.

### 3. What an App is **[binding — every child reads the manifest and the registry]**

**Two sources, one registry.** (a) Any MCP server that declares UI the standard's way (tools with `_meta.ui.resourceUri`, `ui://` resources) is an App with the standard's powers and no file of MAWS's. (b) A **MAWS app directory** is an `app.json` beside the app's files, found in two places: a Claude Code plugin's `apps/<id>/`, installed and updated by the engine's own plugin machinery exactly as plugins are today (P2-B; MAWS writes nothing under `~/.claude`), and a project's `.maws/apps/<id>/`, loaded only in a trusted workspace. The registry in `mawsd` holds both as one entry type with two loaders; the frame, the bridge and the float do not know which loader an app came from.

**Trust is bound to the source; a document's type is not.** Grants and the app's origin key on where the app came from (a plugin of a marketplace, or a project's root) together with its `id`, so a project's app that declares another app's id gets none of that app's grants or page storage. An update keeps its grants and asks only for what the new version declares beyond them. A stored document carries only its type, the manifest's `id` and the kind's id, which must survive an update, a moved project, a second worktree and the day a project's app is copied into a plugin. Opening a document resolves its type to an installed app, as a file's extension resolves to a program; an app from a different source than the one that last opened the document asks once before it does.

**An App is a Claude Code plugin with a face.** The plugin already carries the app's MCP server (`.mcp.json`), its skill and its hooks, and they keep working in a terminal with no surface. The app directory adds the face. The directory of apps is therefore a plugin marketplace, which the plugins widget already installs from. The registry records, for each app, whether its plugin carries code that runs on the machine (a server, a hook, a command) or is a surface alone; the grant card says which (§10).

**The manifest** (the shape; names are fixed in the phase's interface ledger before any child codes against them):

```json
{
  "id": "dev.maws.whiteboard",
  "name": "Whiteboard",
  "version": "0.1.0",
  "entry": "index.html",
  "entrypoints": [{ "type": "global" }, { "type": "file", "extensions": [".excalidraw"] }],
  "kinds": [{ "id": "whiteboard", "title": "Whiteboard", "state": "store", "guide": "GUIDE.md", "initial": "blank/",
             "files": { "elements/*.json": "schemas/element.json" } }],
  "hands": {
    "tools": [{ "name": "selection", "scope": "view", "description": "…", "inputSchema": {}, "readOnly": true }],
    "servers": []
  },
  "capabilities": {
    "store": true, "files": "none", "thread": true,
    "network": { "connect": [], "resources": [] },
    "permissions": ["clipboard-write"]
  },
  "session": { "skill": "whiteboard", "cwd": "project" }
}
```

`entrypoints` takes the shape the standard's draft proposes, so the key moves to the standard's when it lands. `kinds[].state` is `store`, `files` or `external`, and for a store kind `files` maps path patterns to JSON Schemas the host checks every write against (§7). `hands.tools` declares the app's tools statically, so they are listed without loading a page and each keeps its own description, schema and read-only mark (§6). `capabilities` is what the grant card shows and the only thing granted (§10). `session` is the profile of a session started from inside the app (§8).

**The built-ins are entries under the same schema.** Each built-in kind has a manifest object compiled into MAWS, valid under the schema an app's manifest is checked against. What that sameness covers and what it does not is stated in §14.

**The SDK.** The owner's notes ask for a "MAWS extension SDK". It is these four things together: the client module (§5), the manifest's schema, the authoring guide with its templates, and the check tools (§12). There is no package to install and no build step required: a one-file app is a valid app.

### 4. The container *(spike)* **[binding once the spike lands — the cost and isolation acceptance stand on it]**

**Provisional choice: a sandboxed frame on a per-app origin.** Each app is served from its own origin on a privileged scheme, derived from the machine, the app's source and its id, by the handler that serves artifacts today (ranges, the per-response policy), with the frame's sandbox set as the standard requires. The host's DOM draws above a frame, so the float, the comment card and Mark-up mode need no second native view and no captured still. The choice holds if the spike shows that such a frame gets its own renderer process and that a runaway page in it, CPU-bound or GPU-bound, leaves the host's frame time alone.

**If it does not hold,** a full-pane app is a `WebContentsView` on its own partition. The owner's ruling for native views then applies (P3 §4.9): the conversation takes a column beside the app instead of floating over it, so acceptance 5's float over an app becomes a column for such apps. A third-party view is then not shown inline in the transcript at all, since a busy loop in a frame that shares the host's process stops the host's own thread and no watchdog can run. The spike's result decides which paragraph is the design before approval; if it is this one, whether the phase goes ahead with a column is the owner's to say.

**What a frame needs that the store frame does not give today.** The store's frames are denied every web permission and their scheme serves no `fetch`. An app's origin serves `fetch` for its own bundle and granted files, and the manifest's `permissions` names what the page may ask for (clipboard, pointer lock, fullscreen, download through the host), each shown on the grant card. MAWS's keymap listens on its own window and hears nothing while a frame holds the keyboard, which in an app is most of the time. The chords MAWS reserves are taken in main before the page sees them if the spike shows that is possible for a focused frame; otherwise by the client module, which MAWS injects ahead of the page's own scripts in every page it serves, a connector's view included, so the page does not choose the order. The host's context carries the float's rectangle as the standard's safe-area insets, so an app keeps its controls out from under the bar and the card, as the built-in editors do through `--float-bar-room`.

**Network.** The policy is built by the host from the manifest's `network` and admits nothing by default. A standard server's declared domains are shown on the grant card and only what was shown is admitted (Claude Desktop's rule).

**Life of a view.** `live` while on screen; `parked` when hidden, its timers throttled; `unloaded` after the park time (60 s, Desktop's figure, until the spike gives a better one), the frame removed and its process gone. A view keeps what it must restore through the view-state call (§5) and everything else outside the page, which the standard already requires of it ("when a view loads again, it starts from your HTML"). A view serving a tool call is not unloaded until the call returns. A cap bounds live and parked app processes, least recently shown first, as the browser's tabs are bounded today (`src/shared/browser/tab.ts`).

**Display modes.** `inline`, a height-capped frame at its tool call in the transcript, unloaded when scrolled away and replayed on return; `panel`, a tab of the right panel; `tab`, a main tab, which is what the standard's `fullscreen` means in MAWS. An app kind's view mounts through `registerArtifactEditor` as one more editor, so it sits in the panel or the main area exactly where an artifact does, with the header the app sets. Picture-in-picture is not offered.

**Looks.** The bridge's host context carries the theme and MAWS's tokens as the standard's CSS variables, so an app that uses them follows the light and dark themes with no MAWS-specific code.

### 5. The contract with an app **[binding within the phase; provisional toward authors until the finish]**

**The contract is a client module, not a wire.** MAWS injects one script into every page it serves, ahead of the page's own, as it injects the bridge script into an HTML artifact's page today (`bridge-script.ts`). It holds the standard's client (`App`, `registerTool`, the `ui/*` calls) and MAWS's own functions below. An app calls functions; the messages and ports beneath belong to MAWS and change with it. This is what lets the store's sync protocol stay private: it is a release candidate of Yjs 14 with MAWS's own frames for acknowledgement, restore and provisional edits, and no app is written against it. A one-file app has the module without fetching or building anything.

**Provisional until real apps exist.** The contract is version 0 through this phase and is frozen at its finish, after the two proving apps and the three agent-made apps of acceptance 6 have used it. Until then an app is regenerated when the contract moves; the authors are the owner's agents, for whom that costs an afternoon. Three things are durable from the first landing because they sit in stored rows and installed plugins: an app's identity, its kind ids, and the shape of a stored document.

**A connector's view speaks the standard, unchanged.** The host side of the standard is the official `AppBridge`, the library Claude Desktop uses. A server that declares its UI the standard's way runs in MAWS as it runs in Claude and ChatGPT. The reverse is narrower than the first draft claimed: a MAWS app directory has no server and no `ui://` resource, so it runs only in MAWS until it is wrapped in a server that serves it, which a later generic wrapper can do.

**MAWS's functions**, each group granted separately (§10):

| Group | Functions | For |
|---|---|---|
| Documents | open the document as a **synced file map** (paths to text; read, write, delete, observe); a transient channel between views for state that is not yet a write (a drag in progress); open a version read-only, for the history preview; upload an asset, an asset's URL | a kind whose state is in the store (§7) |
| Files | pick; a URL for a granted file (on the app's origin, with ranges); read and write small text; a one-time URL to `PUT` a large write to; watch | a kind whose state is files; large media by reference |
| Thread | tell the host what the person has selected (a label, at most 4 KiB of JSON, optional anchors); stage a message in the composer | the conversation at the place of the work |
| Anchors | answer where an anchor id is on screen | pins and cards on a canvas, where the element picker cannot see |
| Header | set the title, saved state, actions and exports (X32's shape) | the tab's header, as built-in editors register it |
| Refresh | hear the agent's calls and results on the app's paired servers; watch a read-only tool at an interval while visible (P3-H's watch) | keeping a client-only app current (§6) |
| View state | keep and restore a small state across an unload (the standard's call when it lands) | restoring an unloaded view |
| Sessions | reserved, not in version 0: a feed of what bound sessions said; list, observe and message other sessions | the team panel; granted to nothing third-party |

**Writes are coalesced by the module.** A file map write carries the whole file, so a drag of fifty elements written every frame is 1.4 MB of the store's log in a second (measured on the store's Yjs build, 2026-11-20). The module commits at the end of a gesture, or when writing pauses, and carries the positions in between on the transient channel.

**Bytes do not ride the bridge.** From host to page, anything large is a URL on the app's origin, with ranges. From page to host, a large write is a `PUT` to a URL the host grants for that one write. The bridge carries small JSON only, under size and rate limits kept as constants in one module, starting from Claude Desktop's (1 MB/s with a 2 MB burst per view, 64 tools per view, 256 KiB of structured content).

**What an app puts before the model is marked as the app's.** A selection, a view's context and a view tool's result reach an agent that runs in auto mode by default, so each arrives framed with the app's name and source, never as the person's own words. A message from a view is staged in the composer for the person to send; no view sends into a session by itself.

### 6. Hands **[binding on the rules in bold and on what the wire spike measured]**

**Changes to a document are made on the machine, under the session's own name, never in a person's view.** The store attributes every update to the replica that wrote it, and a person's view is the person's replica: a tool that ran there would sign the agent's work with the person's name, and a session on the mini would wait on a laptop's lid. So the three ways an agent reaches an app are these.

**A view never writes a file its person did not change, and then only the fields they changed.** A page that loads a file it would have written differently shows it repaired and keeps the repair in memory; if it wrote the repair, the person's name would sit on the agent's shape. The client module's write is a patch onto the file's own text for this reason. The authoring spike held the rule over 24 loads with no edit: nothing was written. (The UX wave ruled the same for the built-in editors: only a change of the person's to the content brings a repair of the document.)

**(a) The agent's own tools on the app's state.** A `files` kind is edited with the agent's ordinary tools. A `store` kind is read and written with `artifact_read` and `artifact_publish` over the generic file model, which exist today: the write lands under the session's actor, is refused by name when the person changed that file meanwhile, works with no window open, and reaches every open view through the store. Two things are added for app kinds: the read gains a listing of paths with their sizes and revisions, since a first read of a large board must not return every file; and a publish is checked against the schemas the manifest declares and refused by file name when it does not fit, which is the loader a built-in kind has in code and a third-party kind has by declaration, with none of the app's code on the machine. The kind's guide tells the agent the document's shape. Every app has this floor, and it is enough to draw well: in the authoring spike twelve agents given only a guide drew twelve boards that all opened correctly at the first attempt (`spikes/ext-whiteboard-authoring/findings.md`). Every flaw left on them was one a look would catch, so what the floor lacks is sight: a screenshot of a document with no window open, which needs the page rendered on the machine (the read half of U3) and is in this phase.

**(b) Tools the app declares.** The manifest names them and the page implements them. They are named tools of the `maws` server, as a built-in kind's tools are, each with its own description, schema and read-only mark, so permission rules, hooks and the engine's own checks see them one by one. The wire spike showed the engine takes a changed tool list within about 100 ms and announces it through ToolSearch: a session has the tools of the apps installed on its machine from its start, deferred behind ToolSearch, and gains a newly installed app's without restarting; a session launched without ToolSearch gets an app's tools when it is bound to that app. A connector's view registers its tools only once its page has loaded, so those alone are reached through two fixed tools (`app_list_tools`, `app_call_tool`). A tool's `scope` says where it may run. A `view` tool is about what a person's view shows (what is selected, what is on screen, go to this place; for a `files` kind, a convenience over files): it runs in a live view, and with none open on any client it answers "no view is open" at once. A `document` tool changes a store document with the page's own code; it runs only in a view on the session's machine bound to the session's actor, which needs the page to run with no window (U3), so it is offered once that is proven and until then the floor of (a) serves. Each call passes the engine's permission flow as any `maws` tool does, and an approval is drawn in the card (§8), so a full-pane app never blocks one, which Claude Desktop's design cannot avoid. A view's own state is read by the model through `app_read_context`.

**(c) Servers.** The manifest names MCP servers the app pairs with: an outside tool's, or the app's own, shipped in its plugin, which is the app's machine half and needs no mechanism of this phase's. The view calls their tools through the standard's `tools/call`; the host routes the call through the bound session's own connection (`mcp_call`, P3-H's route E) or, with no live session, through MAWS's direct route (route D, which starts the server with no session). The gate on both routes is the owner's grant per tool, as it is for an artifact page today: `mcp_call` applies no permission check and ignores a tool's visibility unless asked (measured: it ran a tool the settings deny), so the host admits only tools visible to `app` and only under the grant. A view is granted read tools by default, and a tool that runs code in the paired application is marked as such on the card. The view is kept current by the host replaying the agent's calls on those servers and by a watch on a read-only tool, which also catches a change made in the outside tool itself.

**What the engine gives a host, and what the host builds** (`spikes/ext-apps-wire/findings.md`, engine 2.1.329). The engine announces the MCP Apps extension to a stdio server only when its environment carries `CLAUDE_CODE_MCP_APPS_HOST=1`, which MAWS sets on the launches it owns. A tool's `_meta.ui` reaches the host only in `mcp_status`'s tool rows, so the host keeps a tool-to-view map from that read. `mcp_read_resource` answers a `ui://` resource idle or mid-turn, up to 10,485,760 characters. A tool hidden from the model is absent from its list and still callable by the host. A tool call's argument streams to the host as raw JSON fragments, which the host repairs into the view's partial input. The engine gives the model a result's `structuredContent`, not its text, so the guide tells authors to put data meant only for the view in the result's `_meta` (for a connector MAWS did not write, U10). `mcp_set_servers` replaces the whole dynamic server set, `maws` included, so nothing here uses it without naming `maws`.

**A terminal session has none of this.** The `maws` server is hosted for the sessions MAWS runs. A terminal session's servers are not told about views, it has no app tools, and it cannot change a store document; its pane says so, as it does for the other tools it lacks (P5 §4). The session of the third scene is therefore one MAWS runs. A command-line hand through the daemon (`maws`, which already reaches the machine's socket) would serve every route and is deferred.

**A view's state reaches the model by pull.** Every route that pushes text into a session leaves it in the conversation for good (measured, four routes). So a view's model-context update is stored by the host and read by the model through `app_read_context`; the next message the person sends carries a one-line hint that it changed, as Claude Desktop's does. The person's selection (§8) is different: it is part of the message they send, and MAWS, which owns the composer, puts it in that message's frame.

**Know-how.** A kind's guide and an app's skill are served from the app's directory by the generalised `artifact_describe_type`, attached to the creating turn as a built-in kind's guide is today.

### 7. State **[binding — the registry and the stored kind sit under every child]**

A kind keeps its state in one of three homes, declared in the manifest.

- **`files`.** The documents are files or directories in a project. The agent edits them with its ordinary tools, the view watches them, and history is the repository's. The library lists them as rows with a `linkedPath`. This is the cheapest home and the agent's native medium.
- **`store`.** A document of MAWS's store in the generic file model (X25): a map of paths to text, with assets beside it. The page sees it as a synced file map through the client module; the agent reads and publishes its files; both land in one document. With no code of its own on the machine, a third-party kind gets versions, attribution per file, restore, the library's text index, and comment threads keyed by the app's anchors. An app chooses its granularity by how it cuts the document into files (the Whiteboard keeps one file per element, so two writers of different shapes never collide and each shape names its last author). Collaborative rich text inside one file is not offered to third-party kinds in this phase.
- **`external`.** The state is the outside tool's. MAWS stores nothing but the app's view state.

**One stored kind for every app kind.** The kind list stays closed and gains one member, `app`, with the document's type (the manifest's `id` and the kind's id, §3) in a column beside it. The seven built-in kinds keep their names, their adapters and their exhaustive switches; every third-party store kind takes the one `app` branch, whose adapter is the generic file model's. An `app` row is always a store document, so the split between document kinds and byte kinds that the code reads in many places stays true: a `files` kind's documents are the `file` rows MAWS has today, opened by the app whose manifest names their extension, and an `external` kind has no rows. This is one store migration and one new enum value on the wire, not a change to each place a kind is named.

**The registry.** Every kind is an entry: the built-in seven, compiled in, and each app's, read from its manifest. The library's filter and its "Make something new" cards, `artifact_describe_type` and the tool surface read the registry instead of naming kinds. The built-in editors keep registering through `registerArtifactEditor`; one more editor, the app frame, is registered for the `app` kind. The `html` kind's page moves onto the frame host and bridge of §4 and §5, with `window.mawsConnectors` kept as a shim over it, so a built-in runs on the public path and there is one sandbox bridge, not two.

**A document whose app is gone** stays in the library, opens to "this app is not installed" with its files exportable, and opens normally again when the app returns.

**Going back and mixed builds.** After the migration an older build opens the store read-only (`storeTooNew`), so this phase's first landing follows the UX wave's cross-build window (its acceptance 6, UC-14) and says so in its release note. An older client of a newer daemon must not fail a listing on the unknown kind: the listing carries `app` only to a client whose handshake names the capability (OX1), and others do not see app documents.

### 8. The thread **[binding on what is reused and on who draws; the bubble is the owner's to review]**

**The float is the one already built, with two states added.** An app's view is an editor in the panel or the main area, so the conversation floats over it as it floats over an artifact today: the card, the bar, hidden behind "Show chat", and the column beside a native view, one card at a time, bound by the layout (the session whose pane yielded). Expand, Dock, Restore split and Show chat keep their meanings. The float's model gains two states it does not have: a bar with no session, over an app opened by itself; and a session that has no tab in the layout becoming the one the card draws. The card, the column and a session's own tab are the session pane, drawn by the to-human mod where a mod draws; this phase redraws none of them.

**What is added: the bubble, and more than one session.** The bubble is the float's smallest presentation: a mark that shows the newest thing the session said to the person when it arrives, and the session's state (working with its current activity, waiting for you, ready, blocked). Opening it gives the bar or the card. Beside the layout's session, an app tab offers the other sessions linked to its document that are live or unread, each as a bubble; choosing one makes it the session the card draws. There is still one card. No mod can draw a bubble over an app, so the bubble is MAWS's own drawing (the UX wave's law 5).

**The bubble reads the digest, on the machine.** `mawsd` already holds a digest per session with its state and its last line. It gains one field, the newest thing the session said to its human, taken by the one extraction MAWS has (`to-human-items`, which the transcript, the owner channel and the project channel's journal read). A bubble loads no transcript: ten bubbles are ten digests, on this machine or over the link, and the work between two messages is folded into lines only when the card opens, by the session pane as today. With the to-human lane off, the bubble shows the digest's last line. A feed of everything bound sessions said, for an app that wants the conversation in its own layout or for the group chat of the owner's notes, needs a per-session index that does not exist (the project channel's journal is per project, starts empty and holds no prompts); it belongs to the team panel's initiative and is not in version 0.

**Requests keep their ruling.** A waiting request is not drawn where a session shows without its transcript (UC-1, O-43): the bubble and the bar read "Waiting for you · N", which opens the card, where MAWS draws the request. An app never draws one.

**Pointing.** The app tells the host what the person has selected; the bar shows it as a chip; it travels in the next message as a block marked as the app's, with a screenshot of the selection's rectangle when the app gives one. Comments use the card and side threads as built: the element picker MAWS injects into an HTML artifact's page works in any app drawn with DOM, and an app that draws on a canvas answers where its own anchors are. Mark-up mode works over any app, since it captures pixels.

**Starting from the app.** An app opened with no session shows the bar reading "Start a chat", which starts a session from the app's `session` profile: the document's project as its directory, the app's skill, its paired servers. A document and the sessions bound to it are on one machine. An always-on-top window outside MAWS (the Codex app's pet and pop-out) is deferred.

### 9. The App's place in the interface

Claude Desktop's design of 2026-11-10 is followed (charter D-20): apps with a `global` entry point open from the Artifacts page and can be pinned to the sidebar; an app kind has a "Make something new" card; an app's documents list in the library under their kind. An app runs on a machine: a pin remembers its machine, and opening an app installed on several asks which, as "+ Session" does. A tool call that carries a view draws it inline with "Open in tab" and "Open in panel". The plugins widget shows an app under its plugin with its grant card. Settings list each app's memory, an unload action and its grants.

### 10. Trust **[binding]**

- **The surface is always sandboxed**, in the frame of §4 on its own origin, whoever wrote it. A project's apps load only in a trusted workspace, by the trust that already loads the project's hooks and servers, and need no further grant for what stays inside the project.
- **The sandbox covers the surface, not the plugin.** An app whose plugin carries a server, a hook or a command runs that code on the machine as any plugin does. The registry knows which apps are a surface alone, and the grant card says "runs code on this machine" for the others.
- **Declared, shown, granted.** The manifest's `capabilities` are shown on a card MAWS draws at first open, and only what was shown is granted, per app (by source and id) and per machine: the store, a files scope (none, picked files, the project), each paired server's tools one by one, the network domains, the web permissions.
- **A grant is as strong as what it reaches.** A paired tool that executes code gives the page that power; the card marks such tools, and a view gets read tools unless the owner grants more.
- **Nothing speaks as MAWS or as the person** (§5, §8).
- **Installs are pinned.** A plugin's app is installed at a commit by the engine's machinery and does not update by itself from a source that is not official (the engine's rule).
- **Not built now:** review, signing, a public directory, organisation policy.

### 11. Performance **[binding on the rules; the numbers come from the spike and the gate]**

The owner named five properties (2026-11-20): a heavy app feels native; MAWS never slows; the agent's change shows at once; an app is fast to build; CPU and RAM stay low. Five rules serve them.

1. **Cost follows what is on screen.** A closed app is a registry entry. A hidden app is parked and then unloaded (§4).
2. **Heavy work runs on the machine**, by the agent's own tools or the app's server. Rendering, encoding and simulation do not run in the page, and an app does not depend on threads in the page (cross-origin isolation is not assumed, since Electron does not currently deliver it).
3. **Bytes go by URL** (§5).
4. **One process per live app**, so a runaway page cannot take the host's frames.
5. **Budgets are measured, not advised.** The host meters each app: memory, CPU while hidden, time to first paint, long tasks, bridge traffic. The same numbers are an e2e gate for the first-party apps and the answer of `app_check` to an agent that is writing an app.

### 12. Building an app

- **The guide.** A `maws-app` guide ships with MAWS as the kinds' guides do: the directory, the client module, declaring and implementing tools, the three homes of state, the budget, and four templates (one file; files-backed; store-backed; paired with a server).
- **The loop.** A project's app reloads when its files change. The authoring session reads the view's console and faults (`app_logs`), sees it (`app_screenshot`, the artifact screenshot generalised), opens it (`app_open`) and measures it (`app_check`). It needs no person: a project's app in a trusted workspace runs without a grant card for what stays in the project.
- **Promotion.** An HTML artifact that keeps being useful becomes an app by gaining a manifest; the guide says how.
- **Sharing.** Copy the directory into a plugin's `apps/` and list the plugin in a marketplace.

### 13. The proving apps

- **Whiteboard**, on Excalidraw (MIT), in a first-party plugin in this repository, built to a static bundle. The scene is a store document with one file per element in a short, versioned dialect close to Excalidraw's own element skeletons, which the page expands in memory at load (ids from file names, seeds from a hash, text measured once fonts load, bound arrows routed from the shapes they join). The spike chose it over Excalidraw's raw elements: a person's drag of a labelled box with two arrows changes one file instead of four, so the author's name stays on what the person did not touch, and another agent revises a board at half the cost. The agent draws by publishing element files, guided by the kind's guide and held to its schemas; the page declares view tools (the selection, go to an element); anchors are element ids; export is Excalidraw's own. It is the proof that a third-party kind gets the store's powers through the client module alone, and that an existing open-source editor becomes an app by wrapping.
- **Blender**, a client of Blender's official MCP server: a viewport, an outliner and the float, with scene data by reference, read tools granted to the view, and the replay and the watch for refresh. It is the proof of the client-only path, of a heavy surface and of large files.
- **The standard's reference servers**, as acceptance 1.

### 14. What this changes in recorded rulings

Recorded in charter §19 on approval:

- **D-9** is amended: MAWS gains an app surface of its own, built on the MCP Apps standard. The engine's mods remain the extension surface for a session's chrome, and "no MAWS-specific plugin API" stands for that surface.
- **P3's "not a plugin platform"** (its §1 and Decision Log 16) is amended: the built-in editors remain MAWS's own code, compiled in; every kind is an entry of one registry; third-party kinds run in the sandbox.
- **How the owner's ruling on the built-ins is read** ("the same manifest, tool namespace and host API as any app, but compiled in and in-process"). The same: the registry entry, a manifest under one schema; the tool namespace, named tools of one server; the header, the float, the comment card, the library, the history list and the export registry, which an app reaches through the client module and a built-in through the same host interface in-process. Not the same: a built-in editor holds its raw document, with rich text and an adapter of its own in code, and an app holds a file map with declared schemas. The `html` kind and the Whiteboard are the two first-party things that run wholly on the public path. This reading is the owner's to confirm at approval.
- **Charter §1** names the workstation as one for "supervising AI coding agents". P3 already took it past code; this phase makes that general. Whether §1's sentence changes is the owner's to say at approval.
- **Charter §3** gains P6, and "Next phase, logged, not designed" is retired.
- **The UX wave's rulings stand unchanged**: law 2 (the session pane is the mod's), UC-1 and O-43 (requests), the float's presentations.

### 15. Delegated unknowns

| # | Unknown | Resolved by |
|---|---|---|
| U1 | What the unmodified engine gives a host for MCP Apps | **Met 2026-11-20**, `spikes/ext-apps-wire/findings.md` (branch `spike/ext-apps-wire`, 48742ea65; engine 2.1.329), folded into §6. Left unverified there: the result-size limits (read in the code only), whether a real model finds a late tool unprompted, and whether anything pushes a stdio server's tool-list change to the host |
| U2 | Whether a frame on a per-app custom-scheme origin gets its own process; what a CPU-bound and a GPU-bound runaway page does to the host; throttling of a hidden frame; whether main can take a reserved chord before a focused frame sees it; WebGL, WebGPU, workers, storage and media ranges in the frame; cross-origin isolation; memory per app; a `WebContentsView` as the alternative | `spikes/ext-container/` (running); timing re-measured under the load rule |
| U3 | An app's page running in a view with no window on the session's machine. Its read half: rendering a document for a screenshot, which U6 showed is what turns an acceptable board into a correct one. Its write half: bound to the session's actor, serving a `document` tool | the read half: a spike at the start of the child that owns `app_screenshot`, in this phase (the capture window already renders an `html` artifact with no window). The write half: deferred; nothing binding stands on it |
| U4 | Whether the engine's plugin loader tolerates an `apps/` directory in a plugin | a check at the registry child's start |
| U5 | What Blender's official MCP server exposes to a viewport (scene graph, export by path, a cheap revision read for the watch) | research at the Blender child's dispatch |
| U6 | Whether an agent can draw acceptable boards from a guide alone, as element files, with repairs kept in memory; and Excalidraw over a file-per-element store document: ordering, undo, concurrent edits, text composition | the authoring half: **met 2026-11-20**, yes, `spikes/ext-whiteboard-authoring/findings.md` (branch `spike/ext-whiteboard-authoring`, 0b4dbbc0b): 12 of 12 boards opened correctly, one author per cell, so it shows the bar can be reached and not how often. The rest: a spike at the start of the Whiteboard child |
| U7 | A commercial interactive connector's reachability from a host that is not Claude (origin allow-lists, account rules) | attempted in acceptance 1; a failure outside MAWS is recorded, not fixed |
| U8 | The standard's moving parts (entry points, view state, tools a view registers) | tracked; each sits behind the client module |
| U9 | The same wire facts for a server over HTTP, which is what commercial connectors are | a probe before the host child binds its engine side |
| U10 | Whether a host hook's `updatedToolOutput` can keep a connector's view-only `structuredContent` out of the model's context | one probe, with U9 |
| U11 | Whether `mcp_call`'s `check_permissions` costs a classifier call per gesture in auto mode, and what holds on route D, where there is no engine to ask | a probe; until then the grant is the only gate, as for artifact pages today |
| U12 | The store's own path under a file map's write rate: commits per second, an attribution row per log row, the search refresher reading every file (the Yjs side was measured in the critique: 5,000 files sync in about 100 ms and the state stays bounded) | the `app` kind's scale gate, written before the Whiteboard child codes against the store |

### 16. What replaces what

| Today | After this phase |
|---|---|
| The store frame for an `html` artifact, and `window.mawsConnectors` | the one frame host; `mawsConnectors` a shim over the bridge |
| The float over an artifact (card, bar, hidden, column) | the same float over an app, unchanged, plus the bubble and more than one session |
| The element picker injected into an HTML artifact's page | the same picker in any app drawn with DOM; the anchors call only for a canvas |
| `to-human-items`, the owner channel, the project channel's journal | unchanged; the bubble and an app's feed read them |
| The closed kind list | closed, with one more member, `app`; a registry of entries over all kinds |
| `artifact_read` and `artifact_publish` on the generic file model | unchanged; the agent's floor on every store kind |
| P3-H's connector grant, call and watch | unchanged; an app's paired servers use them |

## Silent decisions

- The product word is **App**; in code and on the wire the namespace is `ext`. "Extension" keeps its present meaning in the plugins widget (plugins, skills, connectors, mods).
- The app scheme reuses the artifact scheme's handler with a second resolver, and is proxied to the app's machine as the artifact scheme is.
- An app's origin is derived from its machine, its source and its id.
- A view's storage on its origin is a cache; nothing durable is kept there.
- Limits on the bridge start from Claude Desktop's figures and live in one module.
- An inline view unloads when scrolled out of the transcript's window and is replayed on return.
- A document and the sessions bound to it are on one machine.
- An app's declared tools join the `maws` server's list under names the registry keeps unique on a machine; they pass the engine's permission flow as its other tools do.
- The Whiteboard lives in a first-party plugin in this repository and imports nothing from `src/`.
- The client module is injected ahead of the page's scripts in every page MAWS serves and carries the standard's client, so a one-file app has no dependency to fetch.

## Rough cut (advisory; doperpowers:decomposing derives the real one)

The pieces share the manifest, the client module and the registry, so they were designed together. A cut along the seams above: the frame host (container, scheme, the standard's bridge, view life, grants; `html` moved onto it; acceptance 1 and 7); the engine side (the launch variable, the tool-to-view map, resource reads, an app's named tools and the two fixed ones for connector views, the read's listing and the publish's schema check; U9 to U11); the registry and packaging (manifest, discovery, identity, the stored `app` kind and its migration, the interface's places; acceptance 4); the client module's MAWS functions (documents, files, refresh, view state); the thread (the bubble and the digest's new field, several sessions, the float's two new states, selection; acceptance 5); the two proving apps; the authoring loop (acceptance 6); the finish and the owner's week.

## Deferred and out of scope

The team panel and the `sessions` capability's use; a public directory with review and signing; `document` tools (a page's own code changing a document on the machine; U6 showed the floor draws well without them); a feed of what bound sessions said, for apps; a command-line hand for terminal sessions; collaborative rich text for third-party kinds; a wrapper that serves a MAWS app directory to other hosts; an always-on-top conversation window outside MAWS; picture-in-picture; apps on the phone; the web port of MAWS (the client module is web-standard so that the port can host apps); sharing an app's document between people; moving the built-in editors into the sandbox.

## Decision Log

- **2026-11-20 · The owner's answers, round one.** (1) *Proving cases:* an outside-tool client and a new kind (Sheets or Whiteboard); the team panel is "what I'd take time designing for actual serious use", its backend half (channels and threads, a task board) is being built, and it is to be both an instance of this system and a serious product, a bigger work than a proof **(owner)**. (2) *Authors:* the owner and their agents; the surface sandboxed so a public directory can come later **(owner)**. (3) *Built-ins:* the same contract, built in and in-process; new kinds on the public sandboxed path **(owner)**; this bounds how far P3's Decision Log 16 is reversed. (4) *Performance:* all of heavy apps feel native, MAWS never slows, the live agent loop, fast to build, and low CPU and RAM **(owner)**.
- **2026-11-20 · The owner's answers, round two.** The outside tool is Blender; the new kind is Whiteboard, wrapping Excalidraw **(owner)**.
- **2026-11-20 · The container is borrowed.** MAWS hosts the MCP Apps standard unchanged, and its own functions sit beside the standard's client in one module. Rejected: a surface that does not host the standard, which starts with no apps, teaches authoring agents a second way to do what the standard does, and leaves MAWS unable to show the connectors its benchmark shows. The owner was told this is treated as settled on 2026-11-20 and may overrule it.
- **2026-11-20 · Mods are not the backend.** An engine mod lives in one session's process, draws declarative trees and sees one session; an app spans sessions and shows web content. Mods stay the surface for a session's chrome.
- **2026-11-20 · An app's declared tools are named tools; first decided otherwise.** The first draft reached every app tool through fixed list and call tools, the shape Claude uses on its chat surface, to keep the model's tool list still. U1 showed the engine takes a changed list within about 100 ms and announces it through ToolSearch, and the critique pointed out what the fixed route costs: one tool name for every app's every tool, so no per-tool permission rule, read-only mark, hook matcher or schema check, and a second class of tool beside the built-in kinds', against the owner's "same tool namespace". Declared tools are therefore named tools of the `maws` server; the two fixed tools remain for a connector's view, whose tools exist only once its page has loaded.
- **2026-11-20 · U1 met (the wire spike).** The engine side of §6 is written from it. Three things it changed: MAWS must set `CLAUDE_CODE_MCP_APPS_HOST=1` on its launches or servers never offer their views; the host, not the engine, enforces which tools a view may call; a view's state is pulled by the model, since every push route leaves its text in the conversation for good.
- **2026-11-20 · An agent's change to a document is made on the machine, under the session's name.** The first draft sent a page tool's call to a live view first and to an offscreen view otherwise. The critique showed that this signs the agent's work with the person's name (the store attributes an update to the replica that wrote it) and makes a session on another machine wait on a laptop. Now: the agent's floor on a store kind is `artifact_read` and `artifact_publish` on the generic file model; a page tool that changes a document runs only in a view on the machine bound to the session's actor, offered once U3 is met; a `view` tool runs in a live view or answers at once that none is open.
- **2026-11-20 · The thread question dissolved.** Whether report density should become the main tab's default was to be asked; the main tab already shows the report view while the to-human lane is on (U2b), so no default changes.
- **2026-11-20 · The critique, round one: adopted.** (1) *The thread.* The first draft proposed six containers and a new shared projection. Four of the six already ship as the float (P3-G, P4-B3, U10b), bound by layout, and what a session said to its human already has one extraction read on the machine. §8 now reuses both, adds only the bubble and more than one session, reads the machine-side feed instead of folding transcripts, and keeps UC-1 and O-43: a request is drawn in the card, not on the bubble. (2) *The contract.* It was the wire, on a release candidate of the store's CRDT and a draft of the standard. It is now a client module MAWS serves, version 0 until the finish, with the store offered as a synced file map over the generic file model. The SDK the owner's notes ask about is named (§3). The claim that a MAWS app directory runs in Claude and ChatGPT was false and is withdrawn. (3) *Trust.* The sandbox covers the surface and not the plugin; identity is the source and the id; a grant is per tool and as strong as the tool; what an app puts before the model is marked as the app's and a view's message is staged, not sent. (4) *The kind list.* Opening the enum was a rebuild of every place a kind is named, with an unanswered question about older builds. Instead one stored kind, `app`, with one migration, a capability for older clients, and a stated state for a document whose app is gone; `html` moves onto the public bridge so a built-in exercises it. (5) *Acceptance.* Item 6 gains a check of function, a time bound and the rule that needs no person; item 3 an agent's edit while the person's view is open; item 2 a refresh that also catches a change made in Blender; item 5 the keyboard and the routes it holds on. (6) §16 says what replaces what.
- **2026-11-20 · The critique, round two: adopted; the debate converged.** The critic conceded the routing rule, the one stored kind and the file map. Adopted from its second round: (1) a stored document carries its type, never its source, and opening resolves the type to an installed app, since keying rows on the source orphaned every document at an update, a move or a promotion; (2) a view never writes a file its person did not change; a publish is checked against schemas the manifest declares; the read gains a listing; (3) an `app` row is always a store document, and a files kind rides the `file` rows; (4) the module coalesces writes, after a measurement showed a drag of fifty elements writing 1.4 MB of log in a second; the `app` kind gets a scale gate; a version opens read-only for the history preview; (5) the bubble reads the digest with one new field, and the feed for apps leaves version 0, since no per-session feed exists; (6) the float gains two states and is not "unchanged"; (7) reserved chords are taken in main if they can be, and the module is injected, not loaded by the page; (8) with frames not isolated, no third-party view is shown inline; (9) acceptance 6 takes one brief per home of state, and acceptance 3 an agent-drawn diagram whose history survives an open and close; (10) the authoring half of U6 runs before approval. Left to the owner: the reading of the built-ins ruling (§14), charter §1, and, if U2 fails isolation, whether the phase goes ahead with a column.
- **2026-11-20 · U6's authoring half met: the floor is enough, in a sketch dialect.** Twelve fresh agents (three boards, two formats, two model classes), each given a guide and a brief and nothing else, drew boards that all opened correctly at the first attempt; three had layout flaws only. The Whiteboard's files are a short dialect the page expands in memory, chosen over Excalidraw's raw elements for what a person's edit touches (one file against four for a dragged box) and for the cost of revising another's board. `document` tools stay deferred. What the spike added to the phase is sight: every flaw found was visual, so the screenshot of a document with no window open is in (the read half of U3).
