# P6: Apps — the work surface as the frame, the session inside it (2026-11-20)

> **Parent:** `docs/charter.md`, the root spec (MAWS's standing purpose, §1), parent pin `92d962e78` (the design was read at `d689618c4` and read again at this pin on 2026-11-21). **Level name:** P6 (proposed; the charter's §3 paragraph and §19 entry that name it are carried by the pull request that lands this document). **Consumes:** P3 as built (`docs/doperpowers/plans/2026-10-12-p3-co-work.md`: the artifact entity, the document store, the editor host contract X32, the HTML frame and its connector bridge), P4's tool surface (`docs/doperpowers/plans/2026-10-20-p4-b4-tool-surface.md`), P5 as built (`docs/doperpowers/plans/2026-10-27-p5-org.md`: `mawsd`, the artifact endpoint, the render host, machine-scoped addresses), the UX wave's to-human view and its mirror (`docs/doperpowers/specs/2026-11-12-ux-wave/U2-transcript-structure.md`), and the owner's vault notes under `WorkStation Design/Extension System/` (2026-11-20). **Research behind it:** the four reads of 2026-11-20 summarised in §Grounding (master's seams; Claude Desktop `app-5.11492.2`; the Codex app `26.1111.21308` and the engine's mods API at 2.1.325; the outside state of MCP Apps and of extension hosts), and three spikes whose findings and harnesses land with this document: `spikes/ext-apps-wire/`, `spikes/ext-container/` and `spikes/ext-whiteboard-authoring/`. **Layout:** this file is the design and its roadmap, one document: the design up to Silent decisions, then the children, their contracts and the record. Children dispatch per their grain hint, each carrying its section as its spec; each child's execution document, ledger and pull request open by citing this document (path, child id, parent pin).

Status: **design approved by the owner on 2026-11-21** ("Approve; spec and cut next"; Decision Log). **The owner approved the cut (Children to Tracking map) on 2026-11-27 and holds its start: the idea is developed further first, and nothing is dispatched, registered on the board or merged to master until the owner says start (Decision Log, 2026-11-27). Where this document says "at the gate", read "at the start".** Written by doperpowers:brainstorming after two question rounds with the owner on 2026-11-20 (answers recorded in the Decision Log), then revised after three spikes and a critique debate of two rounds the same day, which converged, and on 2026-11-21 after the owner's answer that an app's own MCP server is where its authors will put its tools from the start (Decision Log). Bounds marked *(gate)* are set from a re-measure under the load rule; the spikes' timings were taken at a 1-minute load of 5 to 12 on a Mac in use and are indicative. Decisions marked **(owner)** are the owner's; the rest are the architect's and can be overturned.

## Purpose

**Higher purpose.** The charter's: a general workstation for supervising agents on the Claude Code engine (charter §1). The owner's note of 2026-11-20 adds why breadth matters now. The models are already capable enough to change how work is done, and little has changed, partly because the products confine an agent to a chat transcript. A transcript is the right interface for supervising code and the wrong one for making a video, a diagram, a lesson or a scene: a person needs to see and touch the thing being made and to talk to the agent about it at the place they are pointing. P5 gave MAWS reach across machines and people. This phase gives it breadth: any kind of work done natively inside one agent workspace, through interfaces that their users' own agents write, and that one person can hand to another.

**What it is for.** An **App** is an interface for one kind of work: a surface the person works in, hands through which the agent changes the same state the person sees, and a thread through which the two talk at the place of the work. MAWS hosts Apps. The artifact kinds MAWS ships (documents, presentations, designs, design systems, dashboards) become entries of the same registry, under the same manifest and tool namespace, and every later kind arrives as an App instead of as a feature.

**The inversion.** A chat application puts the app inside the conversation: Claude's interactive connectors are a view inside a message. MAWS puts the conversation inside the app: the surface is the frame and the session is a small object in it. The container for the surface is borrowed from the open standard (MCP Apps). What this phase adds is what the standard and its hosts lack: the app as the root object that opens with no tool call and outlives sessions, the store's powers (versions, attribution, comments) for any app, files by reference, and sessions attached as threads.

### The scenes at their best

**An app made in the session that needed it.** The owner tells a session: "I keep re-timing these lecture segments by hand; make me a board for it." The agent writes `.maws/apps/timing-board/`: an `app.json` and one HTML file that reads and writes a `timings.json` beside the lecture. The agent's reply names the board as a link. The owner clicks it and the board opens beside the chat; with ⌘-click it opens in a tab of its own, where the session shrinks to a bubble in the tab's corner. The owner drags a segment and the file on disk changes. The owner selects two segments, opens the bubble's bar and types "swap these and rebalance"; the selection travels with the message; the agent edits the file with its ordinary tools and the segments move while the bubble reads "Rebalanced: 3 segments moved". The next day the board is on the Artifacts page. A week later the owner copies the folder into their plugin repository and it is installed on the mini.

**A studio that brings its own server.** The animation studio's plugin carries the surface and an MCP server whose tools are the studio's own verbs: add a scene, set a timing, render a preview. The agent calls them; the server edits the scene files and runs the renderer on the machine; the page, watching the files, plays the new preview. The owner scrubs to a frame, selects it and says "slower here", and the selection travels with the message. This is the shape its authors will build from the start (owner, 2026-11-21).

**A client of a tool that already speaks MCP.** Blender's own MCP server is installed as it is today. The Blender app, which is only a surface, is pinned in the sidebar. Opening it shows a viewport of the open scene, an outliner and a bubble. "Make the roof steeper": the agent calls the Blender server's tools, MAWS replays those calls to the app, the app refetches what changed, and the viewport updates while the agent is still working. Orbiting the scene stays at the display's rate while another session's transcript streams in the split beside it.

**A new kind that nobody built into MAWS.** Whiteboard sits among "Make something new" beside Document and Presentation. It is Excalidraw in a sandbox, bound to MAWS's document store through the client module and nothing else. Its version history lists the owner's changes and each session's in their colours. A comment pinned to a shape opens a side thread. With every window closed, a session MAWS runs on the mini adds a diagram to the board, and it is there when the owner opens the board on the MacBook.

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

P6 closes when, on the owner's Mac with the installed engine and a development-signed build, each item is observed, and the owner then declares the measure met after a week of daily use. Bounds marked *(gate)* start from the container spike's indicative figures, given beside them, and are fixed by the gate's own measurement.

1. **The standard, hosted.** The reference servers of the `ext-apps` repository named at dispatch, one of them served over HTTP, open in MAWS inline and in a tab; tool input streams into the view; the view's `tools/call` reach its server; a message a view sends is staged in the composer; model-context updates reach the session; a tool hidden from the model is callable by the view and absent from the model's list. One of Claude's commercial interactive connectors is attempted, and where it fails for a reason outside MAWS (an origin allow-list, an account rule) the reason is recorded.
2. **Blender.** The second scene, with Blender's official MCP server unmodified. The view begins its refetch within 100 ms *(gate)* of the agent's tool result reaching MAWS, and at the watch's next tick for a change made in Blender itself; Blender's own export time is reported, not bounded. Orbiting holds the display's rate, p95 within 1.5 frames, while another session streams (the spike: a three.js scene beside a host at 120 frames a second).
3. **Whiteboard.** The third scene. The app's package imports nothing from MAWS's source and loads only in the sandbox (a lint rule and a test hold this). Created from the library; edited by a session while the person's view is open, and again with no window open, each change attributed to the session; a tool of the Whiteboard's own MCP server (lay out a group of shapes) changes the board through the door, under the session's name; a diagram a session drew, with labelled boxes and bound arrows, opens looking right, and its history still names the session after the person opens and closes it without editing; history with attribution, preview and restore; a comment pinned to a shape, surviving the shape's move; two windows showing one state; PNG and SVG export. The `app` kind holds a scale gate of its own (a board of 5,000 elements: first sync, a drag of fifty, the log's growth over ten minutes of editing).
4. **The built-ins on the registry.** Every kind, the seven built-in ones and every app's, is an entry of one registry, a manifest under one schema (a test validates the built-in seven against it), that the library, "Make something new", the guide tool and the tool surface read; a built-in kind's tools and an app's declared tools are named tools of the one `maws` server. The `html` kind's page runs in the frame host and on the bridge third-party apps use, its `mawsConnectors` kept as a shim over that bridge, so one built-in exercises the public path. P3's and P4's scale gates pass unchanged; nothing the owner sees differs.
5. **The thread.** Over an app tab the conversation floats as it does over an artifact (the card, the bar, hidden behind "Show chat", the column), and gains the bubble: the newest message when it arrives, and the session's state. Several sessions show as several bubbles, one card at a time. A waiting request shows as "Waiting for you · N" and is drawn in the card, as UC-1 and O-43 rule. A selection made in the app travels with the next message. MAWS's chords work while the app holds the keyboard. This holds for a session MAWS runs, on this machine or another; a terminal session floats as today and has no app tools.
6. **An app within one session.** Three briefs are written first, one for each shape of app (one file with its state in files; a store document; a surface with an MCP server the agent writes beside it), each with a scripted check of function (an action of the person's changes the state; a tool call of the agent's changes what is shown), run by a checker that did not write the app. From each brief alone, an agent in a MAWS session produces an app that passes its check and the budget check within 30 minutes, both run on the session's machine with no window, with no edit and no click by a person (a project's app in a trusted workspace needs no grant for what stays inside the project), and names the app in its reply as a link that opens it.
7. **Cost.** Twenty installed apps add no process and no measurable start-up time *(gate)*. One more live app of a trivial page costs no more than 40 MB *(gate; the spike: 21 to 25 MB)* and appears within 50 ms when parked and 200 ms cold *(gate; the spike: 23 ms and about 90 ms)*. A hidden app stops drawing at once, is unloaded after its park time and comes back with its view state. A page in a busy loop, one that allocates 2 GB and one that crashes each leave the host's frame time unchanged, and MAWS ends and reloads that app alone. A page whose drawing starves the shared GPU, which no container isolates, is parked by MAWS within 3 s *(gate)* with a notice and a Resume, and the host's frames recover. Each app's memory is shown.
8. **Another machine.** An app whose session and files are on the mini opens on the MacBook, its bundle and media served by the mini's daemon; the Whiteboard of item 3 lives on the mini and is edited from the MacBook.

## Grounding (2026-11-20)

What the design stands on, each read on that day; the Decision Log cites these by name.

- **Master's seams** (d689618c4). The kind list is closed: `ARTIFACT_KINDS` (`src/shared/artifacts/entity.ts:10`), a SQLite CHECK (`src/engine-host/documents/migrations.ts:37`), each kind a literal in about 25 files. The generic interfaces already have the right shape: `KindAdapter` and `ArtifactHost` (`src/artifacts/host.ts:108-140, 214`), the kind-agnostic `PortProvider` (`src/artifacts/provider/port.ts`), `registerArtifactEditor` (`src/renderer/src/artifacts/registry.ts`), X32's `useEditorHost`. The HTML kind's frame is already a small app host: an opaque origin on `maws-artifact://` with a per-response CSP that admits no network, hand-written range answers (`src/services/artifacts/scheme/scheme-handler.ts`), and a `MessagePort` bridge, `window.mawsConnectors`, gated by the owner's grant (`page-connectors.ts`, `ConnectorSurface` in `host.ts`). The `maws` tool server builds one instance per session with a tool list fixed at build time and advertises `listChanged` without emitting it (`src/engine-host/tool-server/server.ts:105, 153`). The conversation already floats over an artifact in three presentations (the card, the bar, hidden behind "Show chat") and as a column beside a browser tab, one card at a time (`src/renderer/src/shell/floating.ts`; X30, X37, the UX wave's O-43), and the card is a full session pane. What a session said to its human has one extraction, read by the transcript, the owner channel and the project channel's journal on the machine (`src/shared/owner/to-human-items.ts`, `src/services/channel/`); `mawsd` holds a per-session digest with the state line (`SessionDigestSchema`, `src/shared/ipc/schema/session.ts`); the report view's fold of a transcript's rows is a renderer module (`src/renderer/src/owner/view/mirror.ts`). The store has a generic file model, a document as a map of paths to text, with `artifact_read` and `artifact_publish` over it (X25, `src/artifacts/files.ts`). Nothing in `src` handles `ui://`, `_meta.ui` or the ext-apps bridge. The engine advertises `mcp_read_resource_v1` and `mcp_tool_ui_meta_v1`.
- **Claude Desktop** (`app-5.11492.2`). It hosts third-party views with the stock `@modelcontextprotocol/ext-apps` `AppBridge` (protocol 2026-01-26) in a frame on a per-conversation sandbox origin, with CSP passed out of band and declared access shown on the approval card. On the chat surface the model operates an open view through four fixed tools (`apps__list_widget_tools`, `apps__call_widget_tool`, `apps__set_widget_display_mode`, `apps__read_app_message`; names read in the claude.ai bundle, not verified on the Code surface). In local Claude Code sessions a view's state travels with each sent message and the model pulls it on a hint instead of having it injected. Desktop drives its own artifact types a third way, with a script run from the shell. Its own artifact types run on a separate, server-hosted "frame" platform whose capabilities (versioned storage, a database, assets, comments, presence, attribution, `sendToClaudeSession`) no third-party view can have. A view lives inside one conversation; its "fullscreen" is a panel over the chat; approvals are refused while the panel covers the chat; there is no compact conversation inside a view. Its native path keeps at most three views and closes a parked one after 60 s.
- **The standard** (ext-apps, stable 2026-01-26 and the moving draft). A view may call its server's tools, send a message into the conversation, update the model's context, ask for a display mode, and register tools of its own that the host calls into the page (equivalent to WebMCP). ChatGPT declared full compatibility on 2026-02-22; the Codex app hosts the same views. Deferred by the spec itself or only proposed: persistence (draft PR #844, per view instance, about 64 KiB), launch without a tool call (draft PR #847, entry points `global`, `thread`, `file`, files as copied bytes), view-to-view communication. Nobody has proposed the app as the root with sessions attached.
- **The engine's mods** (2.1.325). A mod runs in a worker inside one session's process, draws declarative trees only (no HTML, no frame), sees only its own session, and ends with the process. It cannot be an app's backend; it remains the way to change a session's chrome.
- **Read again on 2026-11-21**, at master `92d962e78`, 433 commits later, for the cut: every seam above still holds (Decision Log). What the second read added is in Surprises and discoveries and in the Inheritance lines of the children it bears on.
- **Extension hosts elsewhere.** VS Code's regret was one origin for all webviews; Figma measured the cost of moving documents through `postMessage`; every marketplace that relied on review was abused in 2025–2026; Electron calls `<webview>` not recommended; its reported loss of cross-origin isolation since Electron 41 did not reproduce in the container spike and is fixed upstream.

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
  ├─ direct connectors (route D): an app's own server with no session
  └─ the door: a session's artifact tools, for the processes it starts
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
    "servers": ["whiteboard"],
    "tools": [{ "name": "selection", "description": "…", "inputSchema": {}, "readOnly": true }]
  },
  "capabilities": {
    "store": true, "files": "none", "thread": true,
    "network": { "connect": [], "resources": [] },
    "permissions": ["clipboard-write"]
  },
  "session": { "skill": "whiteboard", "cwd": "project" }
}
```

`entrypoints` takes the shape the standard's draft proposes, so the key moves to the standard's when it lands. `kinds[].state` is `store`, `files` or `external`, and for a store kind `files` maps path patterns to JSON Schemas the host checks every write against (§7). `hands.servers` names the MCP servers the app works with, its own first; `hands.tools` declares the few tools the page itself implements, statically, so they are listed without loading a page and each keeps its own description, schema and read-only mark (§6). `capabilities` is what the grant card shows and the only thing granted (§10). One capability is not in the example because it is off unless asked for: `open`, which lets a tool open the app instead of the person's click (§9). `session` is the profile of a session started from inside the app (§8).

**The built-ins are entries under the same schema.** Each built-in kind has a manifest object compiled into MAWS, valid under the schema an app's manifest is checked against. What that sameness covers and what it does not is stated in §14.

**The SDK.** The owner's notes ask for a "MAWS extension SDK". It is these four things together: the client module (§5), the manifest's schema, the authoring guide with its templates, and the check tools (§12). There is no package to install and no build step required: a one-file app is a valid app.

### 4. The container **[binding — the cost and isolation acceptance stand on it; measured by `spikes/ext-container/findings.md`]**

**A sandboxed frame on a per-app origin, for every app and every display mode.** Each app is served from its own origin on a privileged scheme, derived from the machine, the app's source and its id, by the handler that serves artifacts today (ranges, the per-response policy), in a frame with `sandbox="allow-scripts allow-same-origin"` as the standard requires. The spike measured what the choice stood on, on Electron 44.4.5 and again on 45.4.1:

- **A frame on its own origin gets its own renderer process.** Two apps are two processes; two views of one app share one. A busy loop, a 2 GB allocation and a crash in the frame left the host at 120 frames a second, and the host ended and reloaded that app's process alone in 0.9 s. (A frame that shared the host's origin froze the host's thread for the whole of a 2 s loop, so nothing third-party is ever served from MAWS's own origin.)
- **The host's DOM draws over a frame at no cost**, so the float, the comment card and Mark-up mode need no second native view and no captured still.
- **The frame has what a heavy surface needs**: WebGL2, WebGPU, WASM, workers, storage of its own (IndexedDB, OPFS), and a 3.1 GB video served by the handler with ranges, seeking to 92 %.
- **It is cheap**: 21 to 25 MB for each further app of a trivial page; a scene in three.js about 350 MB for the first, most of it the GPU process, and about 95 MB for each after; first paint about 90 ms cold and 23 ms for a frame loaded ahead; a round trip on the bridge 0.1 ms.

**What no container gives: the GPU is shared.** A page that draws WebGL from a timer loop, or a 2D canvas with heavy shadow blur, took the host to 1 to 3 frames a second in a frame and in a native view alike, with the host's own thread free and its frames waiting on the GPU process. MAWS's defence is its own: it watches its frame time, and when it degrades while an app is on screen it parks that app (below), says so with a Resume, and restores it if the frames do not recover. The guide tells authors to draw from the frame callback, and `app_check` fails an app that draws from a timer.

**Cross-origin isolation is not offered in this phase.** A frame is isolated only if MAWS's own page is, and MAWS's page is served from `file://`, which cannot send the headers. A native view isolates by its own headers, and that is the one thing the spike found it does that a frame cannot. Neither proving app needs threads in the page, and rule 2 of §11 puts heavy computation on the machine. An app that needs threaded WASM in its page waits for a later phase, by one of two known routes: a `WebContentsView` for that app, with the conversation in a column beside it as the owner ruled for native views (P3 §4.9), or MAWS's own page served with the headers.

**What a frame needs that the store frame does not give today.** The store's frames are denied every web permission and their scheme serves no `fetch`. An app's origin serves `fetch` for its own bundle and granted files, and the manifest's `permissions` names what the page may ask for (clipboard, pointer lock, fullscreen, download through the host), each shown on the grant card. MAWS's keymap listens on its own window and hears nothing while a frame holds the keyboard, which in an app is most of the time: a guard in the client module, which MAWS injects ahead of the page's own scripts in every page it serves, a connector's view included, takes the chords MAWS reserves before the page's listeners and forwards them (measured: ⌘K and ⌘1 reached the host and not the app). The host's context carries the float's rectangle as the standard's safe-area insets, so an app keeps its controls out from under the bar and the card, as the built-in editors do through `--float-bar-room`.

**Network.** The policy is built by the host from the manifest's `network` and admits nothing by default. A standard server's declared domains are shown on the grant card and only what was shown is admitted (Claude Desktop's rule).

**Life of a view.** `live` while on screen. `parked` when hidden: the frame is taken out of layout (`display: none`), which the spike showed stops its frame callbacks and cuts its timers to one a second, where `visibility: hidden` does not. `unloaded` after the park time (60 s, Desktop's figure), the frame removed and its process gone. A view keeps what it must restore through the view-state call (§5) and everything else outside the page, which the standard already requires of it ("when a view loads again, it starts from your HTML"). A view serving a tool call is not unloaded until the call returns. A cap bounds live and parked app processes, least recently shown first, as the browser's tabs are bounded today (`src/shared/browser/tab.ts`). Main is not told when a frame's process dies, so the host knows a view is gone or hung by the bridge going quiet, and recovers it by ending the process, since navigating a hung frame returns it to the same process.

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
| Thread | tell the host what the person has selected (a label, at most 4 KiB of JSON, optional anchors). A message is staged in the composer with the standard's own call, not a function of MAWS's | the conversation at the place of the work |
| Anchors | answer where an anchor id is on screen | pins and cards on a canvas, where the element picker cannot see |
| Header | set the title, saved state, actions and exports (X32's shape) | the tab's header, as built-in editors register it |
| Refresh | hear the agent's calls and results on the app's paired servers; watch a read-only tool at an interval while visible (P3-H's watch) | keeping a client-only app current (§6) |
| View state | keep and restore a small state across an unload (the standard's call when it lands) | restoring an unloaded view |
| Sessions | reserved, not in version 0: a feed of what bound sessions said; list, observe and message other sessions | the team panel; granted to nothing third-party |

**Writes are coalesced by the module.** A file map write carries the whole file, so a drag of fifty elements written every frame is 1.4 MB of the store's log in a second (measured on the store's Yjs build, 2026-11-20). The module commits at the end of a gesture, or when writing pauses, and carries the positions in between on the transient channel.

**Bytes do not ride the bridge.** From host to page, anything large is a URL on the app's origin, with ranges. From page to host, a large write is a `PUT` to a URL the host grants for that one write. The bridge carries small JSON only, under size and rate limits kept as constants in one module, starting from Claude Desktop's (1 MB/s with a 2 MB burst per view, 64 tools per view, 256 KiB of structured content).

**What an app puts before the model is never the person's words.** A selection, a view's context and a view tool's result reach an agent that runs in auto mode by default, and the engine's permission classifier reads a user-role message as the person's own (charter §19, 2026-11-16). A label on such text does not change that, so no text an app controls rides a user-role message: each reaches the model as a tool's result, framed with the app's name and source. A message from a view is staged in the composer as an attachment the person can read and remove, not as text of theirs: when they send, their own words go as their message, and the app's text is read by the model as the app's proposal, through the same pull as a view's state (§6). No view sends into a session by itself.

### 6. Hands **[binding on the rules in bold and on what the wire spike measured]**

**Changes to a document are made on the machine, under the session's own name, never in a person's view.** The store attributes every update to the replica that wrote it, and a person's view is the person's replica: a tool that ran there would sign the agent's work with the person's name, and a session on the mini would wait on a laptop's lid.

**A view never writes a file its person did not change, and then only the fields they changed.** A page that loads a file it would have written differently shows it repaired and keeps the repair in memory; if it wrote the repair, the person's name would sit on the agent's shape. The client module's write is a patch onto the file's own text for this reason. The authoring spike held the rule over 24 loads with no edit: nothing was written. (The UX wave ruled the same for the built-in editors: only a change of the person's to the content brings a repair of the document.)

Under these two rules an agent reaches an app in three ways, the first of which is the one its authors will use from the start (owner, 2026-11-21).

**(a) The app's own MCP server.** The app ships a server in its plugin, as Blender ships its own. The engine connects each session to it as to any plugin's server, the model sees its tools under the plugin's own name, and MAWS neither proxies nor renames them. The server is where an app's own verbs live: add a keyframe, cut a clip, lay out a diagram. What it works on follows from where the app keeps its state (§7): it reads and writes a `files` kind's files, it relays to an outside tool, and it reaches a `store` document through the door below. An app may equally name a server it does not ship, such as Blender's.

**The door: a session's artifact tools, for the processes that session starts.** MAWS sets a token in the engine's environment at launch, and the engine's stdio servers and shell commands inherit it (measured, `spikes/ext-apps-wire/findings.md`, the follow-up of 2026-11-21). The `maws` command, which already reaches the machine's socket for `maws project`, gains artifact verbs with the meaning of the tool server's own: list, read, publish, screenshot, one implementation behind both. A write through the door is the session's write: attributed to it, refused by name when the person changed that file meanwhile, checked against the kind's schemas. So an app's server changes a store document under both rules above, in any language that can run a command. The door grants what the session's own artifact tools grant and no more. It never asks the person and never widens a rule: a verb, a read as much as a write, is carried out only where MAWS can establish that the session's own call of the `maws` tool it stands for would be allowed without asking the person (an allow rule it can read, or a permission mode in which the engine allows it), and is refused by name otherwise, with a deny rule, an ask rule, a mode that would ask, or a state it cannot establish. Auto mode is the one judgment here that is not a reading of the engine: there the engine's classifier decides each of the model's calls, the door cannot consult it, and a plugin's server was never under it. The door acts in auto mode (owner, 2026-11-27: "Yes, in auto mode too"), and the guide says that the classifier does not see what an app's server does. A write through the door is recorded as made through the door, so history tells a session's own publish from its app's server's. A server MAWS starts itself (below) has no token and reads only.

**One server per session, so no state in its memory.** The engine starts an app's server once for each session, and MAWS starts one more, with no token, for the calls that app's pages make (below). An app's state therefore lives in files, in the store, or in a process the server connects to, as Blender's relay connects to Blender; the guide says so. A server that needs one long-lived process of its own starts it as plugins do today; MAWS manages no service for an app in this phase.

**The view and the server.** The view calls the server's tools through the standard's `tools/call`; the host routes it by one rule, which turns on what the target holds and not on whose page is calling: **a page's call never reaches a process that holds a session's token.** Every stdio server the engine starts for a session holds it. So a page's call to a stdio server, the app's own or one it only pairs with, goes only to an instance MAWS started itself (P3-H's route D), which holds no token, whether or not a session is live. A remote server runs no process of the session's and keeps P3-H's two routes: the bound session's own connection (`mcp_call`, route E) or, with no live session, the direct route. These calls are for reading, computing and acting on an outside tool. A person's change to a store document is written by the page through the client module, under the person's name, never by a call to the server, which would sign it as the session's. The route holds that rule and timing does not: the session's instance of an app's server holds the door's token and a page's call never reaches it, and the instance a page does reach cannot write, whenever its work runs. MAWS starts a server itself only when it can verify both its source and its approval, and never guesses either from a name (P3 Decision Log 81 and the direct route's rulings, `docs/doperpowers/plans/2026-10-17-p3-hd-direct-route.md`): for a plugin's server, the installed and enabled plugin's own configuration, which the registry found the app beside, with `${CLAUDE_PLUGIN_ROOT}` the one expansion it resolves; for a project's server, the project's entry together with the engine's record that the server was approved; for a server of the user's own configuration, as the direct route does today. Where it cannot, a page's calls to that server are refused, the view says so, and the agent's own calls are untouched. This narrows what P3-H gave an artifact's page, whose call to a local server could ride a live session's connection (§16). The gate on both routes is the owner's grant per tool, as it is for an artifact page today: `mcp_call` applies no permission check and ignores a tool's visibility unless asked (measured: it ran a tool the settings deny), so the host admits only tools visible to `app` and only under the grant. A view is granted read tools by default, and a tool that runs code in the paired application is marked as such on the card. The view is kept current by the store itself for a store kind, by watching files for a `files` kind, and for an outside tool by the host replaying the agent's calls on the server and by a watch on a read-only tool, which also catches a change made in the outside tool itself.

**(b) MAWS's own tools on the app's state.** The floor every app has, with or without a server. A `files` kind is edited with the agent's ordinary tools. A `store` kind is read and written with `artifact_read` and `artifact_publish` over the generic file model, which exist today and are what the door exposes: the write lands under the session's actor, is refused by name when the person changed that file meanwhile, works with no window open, and reaches every open view through the store. Two things are added for app kinds: the read gains a listing of paths with their sizes and revisions, since a first read of a large board must not return every file; and a publish is checked against the schemas the manifest declares and refused by file name when it does not fit, which is the loader a built-in kind has in code and a third-party kind has by declaration. (The generic model is today the fallback that only legacy designs reach, the built-in kinds having a read and a publish of their own, so the `app` kind is its first heavy user: U12.) The kind's guide tells the agent the document's shape. The floor is enough to draw well: in the authoring spike twelve agents given only a guide drew twelve boards that all opened correctly at the first attempt (`spikes/ext-whiteboard-authoring/findings.md`). Every flaw left on them was one a look would catch, so what the floor lacks is sight: a screenshot of a document with no window open, which needs the page rendered on the machine (U3) and is in this phase.

**(c) Tools the page declares.** A few things only a person's view knows: what is selected, what is on screen, go to this place. The manifest names such tools and the page implements them; they are also how an app of one file, with no server, has tools at all. They are named tools of the `maws` server, as a built-in kind's tools are, each with its own description, schema and read-only mark, so permission rules, hooks and the engine's own checks see them one by one. The wire spike showed the engine takes a changed tool list within about 100 ms and announces it through ToolSearch: a session has the tools of the apps installed on its machine from its start, deferred behind ToolSearch, and gains a newly installed app's without restarting; a session launched without ToolSearch gets an app's tools when it is bound to that app. A connector's view registers its tools only once its page has loaded, so those alone are reached through two fixed tools (`app_list_tools`, `app_call_tool`). A page's tool runs in a live view of the document or app the calling session is bound to, never in a view of other work, and with none open on any client it answers "no view is open" at once. It does not change a store document: that is the server's work, or the floor's. Each call passes the engine's permission flow as any `maws` tool does, and an approval is drawn in the card (§8), so a full-pane app never blocks one, which Claude Desktop's design cannot avoid. A view's own state is read by the model through `app_read_context`. Every tool this phase adds to the `maws` server, and every text of one it changes, takes a dated line in the charter's X9 record (the UX wave's UC-15); an app's named tools are listed beside MAWS's own pinned list, not in it.

**What the engine gives a host, and what the host builds** (`spikes/ext-apps-wire/findings.md`, engine 2.1.329). The engine announces the MCP Apps extension to a stdio server only when its environment carries `CLAUDE_CODE_MCP_APPS_HOST=1`, which MAWS sets on the launches it owns. A tool's `_meta.ui` reaches the host only in `mcp_status`'s tool rows, so the host keeps a tool-to-view map from that read. `mcp_read_resource` answers a `ui://` resource idle or mid-turn, up to 10,485,760 characters. A tool hidden from the model is absent from its list and still callable by the host. A tool call's argument streams to the host as raw JSON fragments, which the host repairs into the view's partial input. The engine gives the model a result's `structuredContent`, not its text, so the guide tells authors to put data meant only for the view in the result's `_meta` (for a connector MAWS did not write, U10). `mcp_set_servers` replaces the whole dynamic server set, `maws` included, so a call of it here names the whole set it means to keep, `maws` and every other dynamic server.

**A terminal session has none of this.** The `maws` server is hosted for the sessions MAWS runs. A terminal session's servers are not told about views, it has no app tools, and it cannot change a store document; its pane says so, as it does for the other tools it lacks (P5 §4). The session of the third scene is therefore one MAWS runs. The door is the same command a terminal session would use, once such a session can be given an identity the daemon trusts; that is deferred.

**A view's state reaches the model by pull.** Every route that pushes text into a session leaves it in the conversation for good (measured, four routes). So a view's model-context update is stored by the host and read by the model through `app_read_context`; the next message the person sends carries a one-line hint that it changed, as Claude Desktop's does. The person's selection (§8) travels with the message they send as a reference MAWS writes, which holds none of the app's text; the selection itself is read through `app_read_context`, like any other state of the view.

**Know-how.** A kind's guide and an app's skill are served from the app's directory by the generalised `artifact_describe_type`, attached to the creating turn as a built-in kind's guide is today.

### 7. State **[binding — the registry and the stored kind sit under every child]**

A kind keeps its state in one of three homes, declared in the manifest.

- **`files`.** The documents are files or directories in a project. The agent edits them with its ordinary tools, the view watches them, and history is the repository's. The library lists them as rows with a `linkedPath`. This is the cheapest home and the agent's native medium.
- **`store`.** A document of MAWS's store in the generic file model (X25): a map of paths to text, with assets beside it. The page sees it as a synced file map through the client module; the agent reads and publishes its files, directly or through the app's own server and the door; all land in one document. With no code of its own on the machine, a third-party kind gets versions, attribution per file, restore, the library's text index, and comment threads keyed by the app's anchors. An app chooses its granularity by how it cuts the document into files (the Whiteboard keeps one file per element, so two writers of different shapes never collide and each shape names its last author). Collaborative rich text inside one file is not offered to third-party kinds in this phase.
- **`external`.** The state is the outside tool's. MAWS stores nothing but the app's view state.

**One stored kind for every app kind.** The kind list stays closed and gains one member, `app`, with the document's type (the manifest's `id` and the kind's id, §3) in a column beside it. The seven built-in kinds keep their names, their adapters and their exhaustive switches; every third-party store kind takes the one `app` branch, whose adapter is the generic file model's. An `app` row is always a store document, so the split between document kinds and byte kinds that the code reads in many places stays true: a `files` kind's documents are the `file` rows MAWS has today, opened by the app whose manifest names their extension, and an `external` kind has no rows. This is one store migration and one new enum value on the wire, not a change to each place a kind is named.

**The registry.** Every kind is an entry: the built-in seven, compiled in, and each app's, read from its manifest. The library's filter and its "Make something new" cards, `artifact_describe_type` and the tool surface read the registry instead of naming kinds. The built-in editors keep registering through `registerArtifactEditor`; one more editor, the app frame, is registered for the `app` kind. The `html` kind's page moves onto the frame host and bridge of §4 and §5, with `window.mawsConnectors` kept as a shim over it, so a built-in runs on the public path and there is one sandbox bridge, not two.

**A document whose app is gone** stays in the library, opens to "this app is not installed" with its files exportable, and opens normally again when the app returns.

**Going back and mixed builds.** After the migration an older build opens the store read-only (`storeTooNew`), so the migration's landing follows the UX wave's cross-build window (its acceptance 6, UC-14) and says so in its release note. An older client of a newer daemon must not fail a listing on the unknown kind: the listing carries `app` only to a client whose handshake names the capability (OX1), and others do not see app documents. An older daemon is a different case: it reads the store itself, and its reader lists every row into a reply whose kinds are a closed list, counts included (`src/engine-host/library/reads.ts`, `src/shared/ipc/schema/library.ts`), so one `app` row would cost it the whole library. So the readers are first made to drop a kind they do not know, as a landing of its own with no migration, and the migration lands only once no build older than that one is a build the owner may go back to.

### 8. The thread **[binding on what is reused and on who draws; the bubble is the owner's to review]**

**The float is the one already built, with two states added.** An app's view is an editor in the panel or the main area, so the conversation floats over it as it floats over an artifact today: the card, the bar, hidden behind "Show chat", and the column beside a native view, one card at a time, bound by the layout (the session whose pane yielded). Expand, Dock, Restore split and Show chat keep their meanings. The float's model gains two states it does not have: a bar with no session, over an app opened by itself; and a session that has no tab in the layout becoming the one the card draws. The card, the column and a session's own tab are the session pane, drawn by the to-human mod where a mod draws; this phase redraws none of them.

**What is added: the bubble, and more than one session.** The bubble is the float's smallest presentation: a mark that shows the newest thing the session said to the person when it arrives, and the session's state (working with its current activity, waiting for you, ready, blocked). Opening it gives the bar or the card. Beside the layout's session, an app tab offers the other sessions linked to its document that are live or unread, each as a bubble; choosing one makes it the session the card draws. There is still one card. No mod can draw a bubble over an app, so the bubble is MAWS's own drawing (the UX wave's law 5).

**The bubble reads the digest, on the machine.** `mawsd` already holds a digest per session with its state and its last line. It gains one field, the newest thing the session said to its human, taken by the one extraction MAWS has (`to-human-items`, which the transcript, the owner channel and the project channel's journal read). A bubble loads no transcript: ten bubbles are ten digests, on this machine or over the link, and the work between two messages is folded into lines only when the card opens, by the session pane as today. With the to-human lane off, the bubble shows the digest's last line. A feed of everything bound sessions said, for an app that wants the conversation in its own layout or for the group chat of the owner's notes, needs a per-session index that does not exist (the project channel's journal is per project, starts empty and holds no prompts); it belongs to the team panel's initiative and is not in version 0.

**Requests keep their ruling.** A waiting request is not drawn where a session shows without its transcript (UC-1, O-43): the bubble and the bar read "Waiting for you · N", which opens the card, where MAWS draws the request. An app never draws one.

**Pointing.** The app tells the host what the person has selected; the bar shows it as a chip; the person's next message carries a reference to it that MAWS writes, and the model reads the selection, with a picture of its rectangle when the app gives one, through `app_read_context` (§5: nothing an app controls rides the person's message). Comments use the card and side threads as built: the element picker MAWS injects into an HTML artifact's page works in any app drawn with DOM, and an app that draws on a canvas answers where its own anchors are. Mark-up mode works over any app, since it captures pixels.

**Starting from the app.** An app opened with no session shows the bar reading "Start a chat", which starts a session from the app's `session` profile: the document's project as its directory, the app's skill, its paired servers. A document and the sessions bound to it are on one machine. An always-on-top window outside MAWS (the Codex app's pet and pop-out) is deferred.

### 9. The App's place in the interface

Claude Desktop's design of 2026-11-10 is followed (charter D-20): apps with a `global` entry point open from the Artifacts page and can be pinned to the sidebar; an app kind has a "Make something new" card; an app's documents list in the library under their kind. An app runs on a machine: a pin remembers its machine, and opening an app installed on several asks which, as "+ Session" does. A tool call that carries a view draws it inline with "Open in tab" and "Open in panel". The plugins widget shows an app under its plugin with its grant card. Settings list each app's memory, an unload action and its grants. An agent names an app or its document in its reply as a link, and the person opens it: beside the chat with a click, in a main tab with ⌘-click. By default the agent opens no app by itself (the UX wave's O-44; Decision Log, 2026-11-21). The owner ruled on 2026-11-27 that this is the default and that someone who wants opening as a tool may have it: an app whose manifest declares the `open` capability, and whose owner granted it on the card, is opened by the tool `app_open`, beside the calling session's chat and nowhere else. For an app without that grant the tool opens nothing and answers with the sentence that teaches the link, as `show_pane` does for an artifact. The built-in kinds do not declare it, so O-44 stands for them as built.

### 10. Trust **[binding]**

- **The surface is always sandboxed**, in the frame of §4 on its own origin, whoever wrote it. A project's apps load only in a trusted workspace, by the trust that already loads the project's hooks and servers, and need no further grant for what stays inside the project.
- **The sandbox covers the surface, not the plugin.** An app whose plugin carries a server, a hook or a command runs that code on the machine as any plugin does. The registry knows which apps are a surface alone, and the grant card says "runs code on this machine" for the others.
- **Declared, shown, granted.** The manifest's `capabilities` are shown on a card MAWS draws at first open, and only what was shown is granted, per app (by source and id) and per machine: the store, a files scope (none, picked files, the project), each paired server's tools one by one, the network domains, the web permissions.
- **An app's server acts with its session's authority over artifacts.** What the session's own artifact tools may read and write, a process that session started may, through the door; nothing wider, and never where the session's own call of the tool would ask the person (§6).
- **A grant is as strong as what it reaches.** A paired tool that executes code gives the page that power; the card marks such tools, and a view gets read tools unless the owner grants more.
- **Nothing speaks as MAWS or as the person** (§5, §8).
- **Installs are pinned.** A plugin's app is installed at a commit by the engine's machinery and does not update by itself from a source that is not official (the engine's rule).
- **Not built now:** review, signing, a public directory, organisation policy.

### 11. Performance **[binding on the rules; the numbers come from the spike and the gate]**

The owner named five properties (2026-11-20): a heavy app feels native; MAWS never slows; the agent's change shows at once; an app is fast to build; CPU and RAM stay low. Five rules serve them.

1. **Cost follows what is on screen.** A closed app is a registry entry. A hidden app is parked and then unloaded (§4).
2. **Heavy work runs on the machine**, by the app's server or the agent's own tools. Rendering, encoding and simulation do not run in the page, and an app does not depend on threads in the page (§4: cross-origin isolation is not offered in this phase).
3. **Bytes go by URL** (§5).
4. **One process per live app**, so a page that loops, leaks or crashes cannot take the host's frames; and a watch on MAWS's own frame time for the one resource no process boundary divides, the GPU (§4).
5. **Budgets are measured, not advised.** The host meters each app: memory, CPU while hidden, time to first paint, long tasks, bridge traffic. The same numbers are an e2e gate for the first-party apps and the answer of `app_check` to an agent that is writing an app.

### 12. Building an app

- **The guide.** A `maws-app` guide ships with MAWS as the kinds' guides do: the directory, the client module, writing the app's own MCP server and reaching the store through the door, the three homes of state, why a server keeps no state in its memory, the budget, and four templates (one file; a surface with its own server over files; a store kind with its own server; a client of an outside tool's server).
- **The loop.** A project's app reloads when its files change. The authoring session reads the page's console and faults (`app_logs`), sees it (`app_screenshot`, the artifact screenshot generalised) and measures it (`app_check`), each on the session's machine with no window (U3). It needs no person: a project's app in a trusted workspace runs without a grant card for what stays in the project. By default the agent opens nothing in the person's window (O-44): its reply names the app as a link (§9 has the one granted exception). A server the agent writes during its session is connected for that session with no restart and no person; A14 settles how, by a probe.
- **Promotion.** An HTML artifact that keeps being useful becomes an app by gaining a manifest; the guide says how.
- **Sharing.** Copy the directory into a plugin's `apps/` and list the plugin in a marketplace.

### 13. The proving apps

- **Whiteboard**, on Excalidraw (MIT), in a first-party plugin in this repository, built to a static bundle. The scene is a store document with one file per element in a short, versioned dialect close to Excalidraw's own element skeletons, which the page expands in memory at load (ids from file names, seeds from a hash, text measured once fonts load, bound arrows routed from the shapes they join). The spike chose it over Excalidraw's raw elements: a person's drag of a labelled box with two arrows changes one file instead of four, so the author's name stays on what the person did not touch, and another agent revises a board at half the cost. The agent draws by publishing element files, guided by the kind's guide and held to its schemas; the plugin carries a small MCP server of the Whiteboard's own whose tools (lay out a group, insert a node between two) change the board through the door, which is the proof of the pattern its authors will use; the page declares view tools (the selection, go to an element); anchors are element ids; export is Excalidraw's own. It is the proof that a third-party kind gets the store's powers through the client module alone, and that an existing open-source editor becomes an app by wrapping.
- **Blender**, a client of a server the app does not ship, Blender's official one: a viewport, an outliner and the float, with scene data by reference, read tools granted to the view, and the replay and the watch for refresh. It is the proof of the client-only path, of a heavy surface and of large files.
- **The standard's reference servers**, as acceptance 1.

### 14. What this changes in recorded rulings

Recorded in charter §19 on approval:

- **D-9** is amended: MAWS gains an app surface of its own, built on the MCP Apps standard. The engine's mods remain the extension surface for a session's chrome, and "no MAWS-specific plugin API" stands for that surface.
- **P3's "not a plugin platform"** (its §1 and Decision Log 16) is amended: the built-in editors remain MAWS's own code, compiled in; every kind is an entry of one registry; third-party kinds run in the sandbox.
- **How the owner's ruling on the built-ins is read** ("the same manifest, tool namespace and host API as any app, but compiled in and in-process"). The same: the registry entry, a manifest under one schema; the tool namespace, named tools of one server; the header, the float, the comment card, the library, the history list and the export registry, which an app reaches through the client module and a built-in through the same host interface in-process. Not the same: a built-in editor holds its raw document, with rich text and an adapter of its own in code, and an app holds a file map with declared schemas. The `html` kind and the Whiteboard are the two first-party things that run wholly on the public path. The owner confirmed this reading on 2026-11-21.
- **Charter §1** names the workstation as one for "supervising AI coding agents". P3 already took it past code; this phase makes that general. The owner ruled on 2026-11-21 that §1 gains the breadth: it keeps coding agents as the base and gains a sentence saying that other kinds of work are done through Apps, the wording drafted here for the owner to edit. As it stands on this branch, after §1's sentence on P5: "From P6 (2026-11-21) its work is not only code: a kind of work that needs an interface of its own (a document, a board, a scene, a video) is done in an App, a surface the person works in with the session inside it as a thread, written by its users' own agents and installed as a plugin (§3, P6). Coding agents stay the base, and supervising them stays the first measure of the workstation."
- **Charter §3** gains P6, and "Next phase, logged, not designed" is retired.
- **The UX wave's rulings stand unchanged**: law 2 (the session pane is the mod's), UC-1 and O-43 (requests), the float's presentations.

### 15. Delegated unknowns

| # | Unknown | Resolved by |
|---|---|---|
| U1 | What the unmodified engine gives a host for MCP Apps | **Met 2026-11-20**, `spikes/ext-apps-wire/findings.md` (48742ea65; engine 2.1.329), folded into §6. Left unverified there: the result-size limits (read in the code only), whether a real model finds a late tool unprompted, and whether anything pushes a stdio server's tool-list change to the host |
| U2 | The container | **Met 2026-11-20**, `spikes/ext-container/findings.md` (fce81ceb3; Electron 44.4.5 and 45.4.1), folded into §4. Left for A2, each needing a focused window the spike could not take: whether main's `before-input-event` fires for a key in a focused frame (the injected guard is the proven route); pointer lock, clipboard and a drop from Finder; and every timing, re-measured by the gate |
| U3 | An app's page rendered with no window on the session's machine, for a screenshot (which U6 showed is what turns an acceptable board into a correct one), its console and its measurements | A14's spike, at the gate (the render host already draws an `html` artifact with no window: `src/render-host/`, `src/render/capture.ts`) |
| U4 | Whether the engine's plugin loader tolerates an `apps/` directory in a plugin | A1, at its start |
| U5 | What Blender's official MCP server exposes to a viewport (scene graph, export by path, a cheap revision read for the watch) | A13's research, at the gate |
| U6 | Whether an agent can draw acceptable boards from a guide alone, as element files, with repairs kept in memory; and Excalidraw over a file-per-element store document: ordering, undo, concurrent edits, text composition | the authoring half: **met 2026-11-20**, yes, `spikes/ext-whiteboard-authoring/findings.md` (0b4dbbc0b): 12 of 12 boards opened correctly, one author per cell, so it shows the bar can be reached and not how often. The rest: A12's spike, at the gate |
| U7 | A commercial interactive connector's reachability from a host that is not Claude (origin allow-lists, account rules) | attempted in acceptance 1, by A6; a failure outside MAWS is recorded, not fixed |
| U8 | The standard's moving parts (entry points, view state, tools a view registers) | tracked; each sits behind the client module |
| U9 | The same wire facts for a server over HTTP, which is what commercial connectors are | A6's probes |
| U10 | Whether a host hook's `updatedToolOutput` can keep a connector's view-only `structuredContent` out of the model's context | A6's probes |
| U11 | Whether `mcp_call`'s `check_permissions` costs a classifier call per gesture in auto mode, and what holds on route D, where there is no engine to ask | A6's probes; until then the grant is the only gate, as for artifact pages today |
| U13 | Whether a process a session starts can be told which session it works for | **Met 2026-11-21**: a stdio server the engine starts inherits the engine's environment, and `${VAR}` in a configured `env` expands from it (`spikes/ext-apps-wire/findings.md`, the follow-up; `fixtures/e-env.jsonl`). Left for A4: a plugin-scope server, and how the daemon checks the token |
| U12 | The store's own path under a file map's write rate: commits per second, an attribution row per log row, the search refresher reading every file (the Yjs side was measured in the critique: 5,000 files sync in about 100 ms and the state stays bounded) | A3's scale gate, on master before A12 codes against the store |
| U14 | What happens to stored documents when an app's file schemas change between versions, or between a fork and its upstream. Every write is checked against the installed manifest's schemas (AX7), and a page writes a person's change as a patch onto the file's own text (AX6), so an old file with one field changed can fail the new schema and the person's edit would be refused | A8's plan settles the rule (the direction: a file carries its dialect's version, a kind's schemas accept every version the app has written, and a page may rewrite into the new dialect only a file its person changed); A12's spike gives the first case |

### 16. What replaces what

| Today | After this phase |
|---|---|
| The store frame for an `html` artifact, and `window.mawsConnectors` | the one frame host; `mawsConnectors` a shim over the bridge |
| The float over an artifact (card, bar, hidden, column) | the same float over an app, unchanged, plus the bubble and more than one session |
| The element picker injected into an HTML artifact's page | the same picker in any app drawn with DOM; the anchors call only for a canvas |
| `to-human-items`, the owner channel, the project channel's journal | unchanged; the bubble and an app's feed read them |
| The closed kind list | closed, with one more member, `app`; a registry of entries over all kinds |
| `artifact_read` and `artifact_publish` on the generic file model | unchanged; the agent's floor on every store kind |
| P3-H's connector grant, call and watch | the grant and the watch unchanged, and an app's servers use them; a page's call to a local server goes to an instance of MAWS's own and no longer rides a live session's connection (AX9) |
| The `maws` command (`maws project …`) on the machine's socket | gains artifact verbs: the door |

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
- The door's verbs and the tool server's artifact tools share one implementation; the door adds no authority the session does not have.
- The client module is injected ahead of the page's scripts in every page MAWS serves and carries the standard's client, so a one-file app has no dependency to fetch.

## Children

The cut follows the design's seams: where state lives (the registry in `mawsd`, the store, the engine host's tool server, the window) and how each part is proved (a measured bound, a wire probe, a scene). There are fifteen children, A1 to A15. Each child's executor is a fresh context, and the grain hint names the grain of its brief. A child's execution document goes under `docs/doperpowers/plans/`, its branch is `apps/<child id>`, and both open by citing this document (path, child id, parent pin). What binds every child is in Cross-child contracts. A child's Inheritance line names the design sections it starts from, with the grade each carries where it stands; whatever is not marked binding there is advisory, and a child overturns it with a dated Decision Log entry here.

| child | what it gives | grain | can start |
|---|---|---|---|
| A1 | the registry: manifests, sources, identity, grants | plan | at the gate |
| A2 | the frame host: container, bridge, the client module's skeleton | plan | at the gate |
| A3 | the `app` kind in the store, and the agent's floor on it | plan | at the gate |
| A4 | the door: a session's artifact tools for the processes it starts | plan | at the gate |
| A5 | the thread: the bubble, several sessions, pointing | plan, after a drawn example the owner looks at | the drawn example at the gate |
| A6 | the standard, hosted: connector views on the engine | plan | its probes at the gate; the rest after A1 and A2 |
| A7 | tools that run in a view | plan | after A1 and A2 |
| A8 | documents for an app: the file map, history, comments | plan | after A2 and A3 |
| A9 | files for an app: a files kind, bytes by reference | plan | after A1 and A2 |
| A10 | the App's place in the interface, and the grant card | plan | after A1; its library rows after A3 |
| A11 | `html` on the public path | plan | after A2 and A6 |
| A12 | Whiteboard | plan, after a spike | its spike at the gate; the rest after A3, A4, A7, A8, A10 |
| A13 | Blender | plan, after research | its research at the gate; the rest after A6, A9 |
| A14 | building an app: the guide, the templates, the checks | plan, after a spike | its spike at the gate; its tools after A1, A2; the rest after A4, A7, A8, A9 |
| A15 | the finish and the owner's week | plan | after every other child |

### A1: The registry — plan

**Purpose.** One answer, on each machine, to what apps and kinds exist there: found in their sources, checked against one schema, given an identity that trust can key on, and held with what the owner granted each. Every other child reads it.

**Acceptance.**
1. An `app.json` written into a trusted project's `.maws/apps/<id>/`, and one in an installed plugin's `apps/<id>/`, becomes an entry of that machine's registry with no restart of MAWS or of a session: the project's within 2 s of the write *(gate)*, the plugin's at its install or update. An untrusted project's apps are not loaded, and the registry says so for that project.
2. A manifest that fails the schema is an entry in error whose message names the field, readable by the session that wrote the file. It is never dropped silently and never half-loaded.
3. Two apps that declare one `id` from two sources are two entries with two origins and separate grants. An update from the same source keeps its grants and lists what the new version declares beyond them as pending. An entry's origin is the same after a restart and on every client of that machine.
4. The seven built-in kinds are entries from manifests compiled into MAWS, and a test validates each against the schema an app's manifest is checked against.
5. Grants are kept per app (source and id) and per machine, and each place that enforces one reads what was declared, what was granted and what is pending (AX5). A project's app in a trusted workspace holds the store and its project's files without a card, and nothing beyond them. An entry says whether its plugin carries code that runs on the machine.
6. An MCP server that declares UI the standard's way is an entry of the same type, through a third loader that A6's read of a session's servers feeds. A1 builds that loader's interface and proves it with a fake.
7. Twenty installed apps add no process and no measurable start-up time *(gate)*.
8. A client on another machine reads the registry of the machine it is looking at over that machine's channel. A client whose handshake lacks the capability is sent nothing it does not know (OX1).
9. U4 is answered at the child's start: a probe on the pinned engine, with its fixture, shows whether the plugin loader accepts a plugin that has an `apps/` directory.

**Edges.** Blocked by nothing. Blocks A6, A7, A9, A10 and A14; A2's item 13; A3's items 4 and 5; A5's item 5.
**Contracts.** AX1 and AX2 (owner), AX5 (owner of the model), AX13.
**Inheritance.** §3 [binding], §10 [binding]. How installed plugins and their directories are found (P2-B's aggregator, `docs/doperpowers/specs/2026-10-24-plugin-aggregator-design.md`) is the child's to ground [advisory]. Workspace trust is the engine's own record, read on demand by `src/services/sessions/trust.ts`. The grants an artifact's page holds for a connector's tools (`artifact_connector_grants`, P3-H) are keyed by artifact and stay as they are; an app's grants key on the app and are new.
**Required.** For parent acceptance (4, 6, 7).
**Status.** not dispatched; dispatchable at the gate.

### A2: The frame host — plan

**Purpose.** The container every surface runs in and the bridge beneath it: an origin, a sandbox, a policy and a process for each app; the life of a view; the defence of MAWS's own frames; and the skeleton of the client module, to which each later child adds its functions.

**Acceptance.** Bounds marked *(gate)* are set by the child's own measurement under the load rule, starting from the container spike's figures.
1. A page from an app's directory loads in a frame with `sandbox="allow-scripts allow-same-origin"` on that app's own origin, in a main tab and in the right panel. `fetch` on its origin returns its bundle. A 3 GB video plays and seeks through range requests. A test holds that nothing third-party is served from MAWS's own origin.
2. Two apps are two processes, and two views of one app share one. A page in a busy loop, one that allocates 2 GB and one that crashes each leave the host's frame time unchanged, and MAWS ends and reloads that app alone. A view that stops answering the bridge is found within 5 s *(gate)* and recovered by ending its process.
3. A hidden view stops drawing at once (it is taken out of layout), is unloaded after 60 s, and returns with the state it kept through the view-state call. A view serving a call is not unloaded until the call returns. A cap bounds live and parked app processes, least recently shown first.
4. A page whose drawing starves the GPU is parked within 3 s *(gate)* with a notice and a Resume, and the host's frames recover. A three.js scene drawn from the frame callback, orbited by hand, is not parked.
5. One more live app of a trivial page costs no more than 40 MB *(gate)* and appears within 50 ms when parked and 200 ms cold *(gate)*.
6. The client module is injected ahead of the page's own scripts in every page MAWS serves. The standard's handshake completes against the official `AppBridge`. The host context carries the theme and MAWS's tokens as the standard's CSS variables, and the float's rectangle as safe-area insets.
7. The chords MAWS reserves, read from the one keymap (UC-6), reach MAWS while the frame holds the keyboard, and the page does not also receive them. Pointer lock, the clipboard and a drop from Finder are tried in a focused window, and what each needs is recorded (U2's remainder).
8. The frame's policy is built from the manifest's `network` and the grant, and admits nothing by default. A web permission is given only when it is declared and granted, and is otherwise answered as denied.
9. An app sets its title, saved state, actions and exports, and they show in the tab's header as a built-in editor's do. View state survives an unload.
10. A message over the bridge's limits is refused with a named error. The limits are constants in one module.
11. Each app's memory, CPU while hidden, time to first paint, long tasks and bridge traffic can be read (AX14).
12. An app whose files are on another machine opens here: its origin is served by that machine's daemon, as an artifact's page is.
13. An app from the registry with a `global` entry point opens in a tab.

**Edges.** Items 1 to 12 are blocked by nothing and are built against fixture entries of AX1's type; item 13 is blocked by A1. Blocks A5's item 7, A6, A7, A8, A9, A10's item 4, A11 and A14. The bridge and the module's skeleton (items 1, 6, 9 and 10) are a first landing of their own, since five children wait on them.
**Contracts.** AX3 (owner), AX4 (owner of the skeleton and of the Header and View state groups), AX5 (enforces), AX13, AX14 (owner).
**Inheritance.** §4 [binding], §5 on the module and the limits [binding within the phase], §11. The artifact scheme is registered in `src/render/scheme.ts`, its resolvers are beside `src/services/artifacts/scheme/artifact-handler.ts`, and another machine's pages come through `src/main/artifacts/remote-scheme.ts`; an editor's props carry the machine since pull request #783. A measured group is declared as P3's are (a switch in the group's script, the group listed in `MEASURED_E2E` in `.github/workflows/gate.yml`) and runs behind the settle guard.
**Required.** For parent acceptance (5's chords, 7, 8).
**Status.** not dispatched; dispatchable at the gate.

### A3: The `app` kind — plan

**Purpose.** One stored kind for every third-party store kind, and the agent's floor on it: the tools every app has, with or without a server of its own.

**Acceptance.**
1. Two landings carry the kind. The first changes no stored form: every reader of the store and of a library reply drops a kind it does not know and still lists, counts and reads everything else. The second is the migration: the store gains the kind `app`, with the document's type (the manifest's `id` and the kind's id) in columns beside it. A store the second landing migrated opens read-only in an older build (`storeTooNew`). The proof is a store that holds a document of a built-in kind and an `app` document: the build of the first landing lists and reads the built-in one, and an older client of the new daemon parses the rows and the counts it is sent. The release note says what going back costs, and the landing owes the cross-build runs UC-10 asks of a stored form.
2. An `app` document is always a document of the generic file model (X25). It is created from its kind's `initial` files, by the agent's create tool and by the service "Make something new" calls.
3. A listing sent to a client whose handshake lacks the capability holds no `app` row; one sent to a client that has it does.
4. `artifact_read` gains a listing of paths with their sizes and revisions, and a read of chosen paths. Every write to an `app` document is checked at the machine, where it is committed, against the schemas the kind's manifest declares: a file that does not fit is refused by its name with the schema's message, and its contents, revision and attribution stay as they were. That holds for `artifact_publish` and for a write from a person's page alike (A8 consumes the check and builds none of its own). A publish is attributed to the session, is refused by name when the person changed that file meanwhile, and works with no window open.
5. `artifact_describe_type` answers for every registered kind, serving a kind's guide and an app's skill from the app's directory.
6. Opening a document resolves its type to an installed app. An app from a different source than the one that last opened the document is reported as needing the person's yes, once. A document whose app is not installed stays listed, reports that state, and exports its files.
7. Versions, attribution per file, restore and the library's text index hold for an `app` document.
8. The `app` kind's scale gate exists and passes at the bounds it sets: a document of 5,000 files of the Whiteboard's size, its first sync, a drag of fifty elements written as the client module will write it, and ten minutes of editing, with commits a second, attribution rows and the search refresher measured (U12). It is on master before A12 codes against the store.
9. P3's and P4's scale gates pass unchanged, and each place that switches over the seven kinds gains one branch.

**Edges.** Nothing blocks the first landing, the code of the second, or items 2, 3 and 7 to 9. The migration's landing on master is blocked by `external:` the owner's word that no build older than the first landing is one they may go back to (the UX wave's cross-build window, UC-14). Items 4's check and 5 are blocked by A1. Where it touches the artifact tools' implementation it starts from A4's extraction of it. Blocks A4's item 2 (the check), A8, A10's library rows and A12.
**Contracts.** AX2 (the type), AX6, AX7 (owner), AX13; UC-15 for each tool text it changes.
**Inheritance.** §7 [binding], §6 (b), §3's paragraph on identity [binding]. The store's schema is at version 4 (`src/engine-host/documents/migrations.ts`), so this is version 5. The generic file model (`src/artifacts/files.ts`) is today a fallback that only legacy designs reach (`src/engine-host/tool-server/artifact-context.ts`), and `artifact_publish` refuses three kinds by name (`artifact-publish.ts`); the `app` kind is the model's first heavy user. The readers with closed kind lists are `readSnapshot` in `src/engine-host/library/reads.ts` and the reply schemas in `src/shared/ipc/schema/library.ts` (`LibraryCountsSchema` among them).
**Required.** For parent acceptance (3, 4).
**Status.** not dispatched; dispatchable at the gate.

### A4: The door — plan

**Purpose.** Let a process a session starts, an app's own MCP server above all, act on that session's artifacts with that session's name and authority.

**Acceptance.**
1. In a session MAWS runs, `maws artifact list`, `read`, `publish` and `screenshot`, run from the agent's shell or from a stdio server the engine started (a plugin's server included), act on the session's artifacts with the meaning of the tool server's own tools. One implementation is behind both entries, and one set of cases runs through both.
2. A publish through the door is attributed to the session and recorded as made through the door, refused by name when the person changed that file meanwhile, and checked against the kind's schemas (A3's check). The stored form of the door's mark is settled with A3 before the migration lands, so that one migration carries it.
3. The token is per session and unguessable, and is set in the engine's environment at launch and nowhere else. It is not written to the transcript, to a log or to `mcp_status`. A token of an ended session is refused. A process with no token cannot write, whenever its write comes: that is what keeps a page's call from writing as the session (AX9; the proof of the two together is A6's item 4).
4. The door never asks the person and never widens a rule. Every verb, `list`, `read` and `screenshot` as much as `publish`, is carried out only where MAWS can establish that the session's own call of the `maws` tool it stands for would be allowed without asking the person: an allow rule it can read, or a permission mode in which the engine allows it. With a deny rule, with an ask rule, in a mode that would ask, in plan mode, and in a state MAWS cannot establish, the verb is refused by name and says to have the agent call the tool. Each of the five is a test, and one of them is a read or a screenshot whose tool is denied. In auto mode the door acts (owner, 2026-11-27), and the guide says that the classifier does not see what an app's server does. The child grounds where the mode and the rules are read (MAWS hosts the engine's permission prompts and sets the mode); what it cannot read counts as not established.
5. What a process with no token may read (the instance MAWS starts for a page's calls) is settled in the child, and is never more than the page it serves may read.
6. The door works for a session on another machine, on that machine.

**Edges.** Blocked by nothing for its extraction of the tools' implementation and items 1 and 3 to 6. Item 2's schema case is blocked by A3's item 4. Blocks A6's item 4 (its last proof), A12 and A14's templates.
**Contracts.** AX6, AX9, AX11 (owner).
**Inheritance.** §6 "The door" [binding on its rules: the door grants what the session's own artifact tools grant and no more; it never asks the person and acts only where the tool itself would not ask; a process with no token cannot write]; U13's remainder (a plugin-scope server; how the daemon checks the token). Today the daemon knows one token for each profile (`<profile>/mawsd/mawsd.token`, read by `reachMachine` in `src/mawsd/machine-client.ts`) and nothing tells it which session a caller works for; the command is `src/mawsd/maws-cli.ts`, whose only verbs are `maws project …`; the engine's environment is built by `buildEnvironment` in `src/engine-host/launch.ts`. Of the `maws` server's tools only `ask` is allowed at launch (`--allowedTools`), so an artifact tool passes the engine's permission flow as any tool does. A stdio server holds the token from its launch, before any call of the agent's, so nothing about the door may be argued from "the call that led to it": hence item 4.
**Required.** For parent acceptance (3).
**Status.** not dispatched; dispatchable at the gate.

### A5: The thread — plan, after a drawn example of the bubble that the owner looks at

**Purpose.** The conversation at the place of the work: the float as built, its smallest presentation, more than one session over one surface, and pointing.

**Acceptance.**
1. A drawn example of the bubble (its states, several bubbles, the bar with no session) is put to the owner, and the bubble is built as the owner leaves it.
2. Over an artifact tab and over an app tab the float shows as it does today and gains the bubble: the newest thing the session said to the person, when it arrives, and the session's state (working with its current activity, waiting for you, ready, blocked). Opening the bubble gives the bar or the card.
3. A bubble reads the session's digest and loads no transcript; a test holds that ten bubbles are ten digest reads. The digest's new field is filled by the one extraction (`to-human-items`). With the to-human lane off, the bubble shows the digest's last line.
4. The other sessions linked to the tab's subject that are live or unread show as bubbles. Choosing one makes it the session the card draws. There is one card.
5. A surface opened with no session shows the bar reading "Start a chat", which starts a session from the app's `session` profile. A linked session that has no tab in the layout can be the card's session.
6. A waiting request reads "Waiting for you · N" on the bubble and on the bar and is drawn in the card only (UC-1, O-43); a test holds that nothing else draws one.
7. Pointing. What the app says is selected shows as a chip on the bar. The person's next message carries a reference to it that MAWS writes, holding none of the app's text, and the model reads the selection, with a picture of its rectangle when the app gives one, through `app_read_context`. A test holds that no text an app controls reaches the model in a user-role message (AX10).
8. Each item is stated for the three routes (the UX wave's law 5): a session MAWS runs here, one on another machine, and a terminal session, which floats and shows a bubble and has no app tools.
9. Expand, Dock, Restore split and Show chat keep their meanings, and the float's existing scenes pass unchanged.

**Edges.** Item 1 waits for the owner. Items 2 to 4, 6, 8 and 9 need no other child and start from a master that holds the UX wave's landings on the float (`external:` U10b). Item 5's profile is blocked by A1, and item 7 by A2's first landing and A6's item 5. Blocks A15.
**Contracts.** AX4 (the Thread group: the selection), AX10, AX12 (owner); UC-1, UC-5, UC-7.
**Inheritance.** §8 [binding on what is reused and on who draws]. Today the session a float shows is the layout's and is never read from links (`src/renderer/src/shell/floating.ts`); an artifact tab with no session has no float; links are rows of the store's `artifact_sessions` table, which an app with no document does not have, so what such an app's sessions are linked to is the app on its machine [advisory]. The column also sits beside a document editor (`src/renderer/src/shell/DocumentSessionSpace.tsx`). The digest's last line is taken by `message-call.ts` in `src/services/sessions/digest.ts`; the new field sits beside it.
**Required.** For parent acceptance (5).
**Status.** not dispatched; the drawn example is dispatchable at the gate.

### A6: The standard, hosted — plan

**Purpose.** Host the MCP Apps standard on the unmodified engine: a server that declares UI the standard's way runs in MAWS as it runs in Claude, and its view reaches its server through MAWS's gate.

**Acceptance.** Parent acceptance 1 as written, and:
1. Probes on the pinned engine, with fixtures under `spikes/ext-apps-wire/`, answer U9 (the wire facts of U1 for a server over HTTP), U10 (whether a hook's `updatedToolOutput` keeps a view-only `structuredContent` from the model), U11 (what `mcp_call`'s `check_permissions` costs in auto mode, and what holds where there is no engine to ask), what the engine reports that identifies the source of a plugin's and of a project's server, and where its approval of a project's server is recorded.
2. MAWS sets `CLAUDE_CODE_MCP_APPS_HOST=1` on the launches it owns. A session's server that declares UI becomes a registry entry with its declared domains, through A1's third loader.
3. A tool call that carries a view draws the view inline at its row, with a capped height, unloaded when scrolled away and replayed on return, with "Open in tab" and "Open in panel". The tool's input streams into the view as it is written. Where a mod has drawn that row, the child states where the view shows (the UX wave's law 2: a mod cannot host a frame).
4. A view's `tools/call` reaches its server (for a connector's view the server that declared it, for an app directory each server its manifest names). Only tools visible to `app` are admitted, each under the owner's grant for that tool. A view holds read tools by default, and a tool that runs code in the paired application is marked on the card. A tool hidden from the model is callable by the view and absent from the model's list. A page's call never reaches an app's server in a process that holds a session's token (AX9): a page's call to a stdio server, the app's own or one it only pairs with, goes only to an instance MAWS started itself, with no token, whether or not a session is live, and a remote server keeps the two routes an artifact's page has today. MAWS starts an instance only when the server's source and its approval are both verified: a plugin's from the installed plugin's configuration, with `${CLAUDE_PLUGIN_ROOT}` resolved, a project's from its entry and the engine's approval record, and the user's own as the direct route verifies it today; otherwise the page's calls to that server are refused. The rule holds for an `html` artifact's page from this child's landing. Four proofs. A second app's page that pairs with another app's server reaches the instance with no token, as that app's own page does. A real plugin's server is started with no session. An app beside a project server the engine has not approved gets no instance, and its view says so. With one tool of an app's server called by the agent and from the page, a write the server makes after the page's call has returned, and an agent's write that overlaps a page's call: only the agent's writes land (with A4).
5. A message a view sends is staged in the composer as an attachment the person can read and remove, and is not sent. When the person sends, their own words are the message. The staged text, a view's model-context update and what the person has selected are kept by the host and read through `app_read_context`, and the message carries one line MAWS writes saying that there is something to read, with none of the app's text. A test reads the message as submitted on the wire, after Send, and finds in it no text an app controls. No route pushes a view's text into the session.
6. An app hears the agent's calls and results on its paired servers, and can watch a read-only tool at an interval while it is visible (the Refresh group).
7. A resource over the engine's limit, a server that is gone and a refused call each show a named state in the view's place.
8. A test holds that nothing calls `mcp_set_servers` with less than the whole dynamic set it means to keep, `maws` and every other server.
9. Each item is stated per route: a session MAWS runs, here and on another machine; a terminal session's servers are not told about views, and its pane says so.

**Edges.** Item 1 is blocked by nothing. The rest is blocked by A1 and by A2's first landing; item 3 also by the transcript model's one writer (`external:` UC-3), and item 5's staged message by the composer's one writer in the UX wave (`external:` U4b). Item 4's last proof is blocked by A4. Blocks A5's item 7, A7's item 5, A11 and A13.
**Contracts.** AX9 and AX10 (owner), AX4 (the standard's calls from a view, and the Refresh group), AX5 (enforces the grant per tool); UC-15 for `app_read_context`.
**Inheritance.** §6 "What the engine gives a host" [binding: measured] and "A view's state reaches the model by pull" [binding: measured], §5 "A connector's view speaks the standard" [binding], §4 on display modes. An MCP call's cell is `src/renderer/src/transcript/view/cells/McpDetail.tsx`. The two routes a view's call takes exist for an artifact's page (`src/services/connectors/engine-route.ts` and `direct-route.ts`, with `broker.ts` holding the watch's rules), and are generalised, not rebuilt. The direct route's source check is `src/engine-host/connectors/provenance.ts`, which today answers `engineOnly` for any server outside the user and local scopes. The direct route's own rulings (`docs/doperpowers/plans/2026-10-17-p3-hd-direct-route.md`: a source and an approval both verified, entries with no `${...}` only, a minimal environment for MAWS's own instance, which is why that instance has no token) stand; this child adds the registry as a source and the one expansion, each recorded there by a dated line.
**Required.** For parent acceptance (1).
**Status.** not dispatched; its probes are dispatchable at the gate.

### A7: Tools that run in a view — plan

**Purpose.** The few things only a person's view knows (what is selected, what is on screen, go to this place) become tools the agent calls, each named and permissioned by itself. They are also how an app of one file, with no server, has tools at all.

**Acceptance.**
1. The tools a manifest declares are named tools of the `maws` server in every session MAWS runs on that machine, deferred behind ToolSearch from the session's start. A newly installed app's tools appear in a running session without a restart. A session launched without ToolSearch has an app's tools only once it is bound to that app. A tool's name is unique on its machine.
2. A call runs in a live view of the document or app the calling session is bound to, on that work's machine, and returns its result marked as the app's. A view of other work is never used: with two documents of one app, a session bound to the first gets nothing from a view of the second, also when only the second is open. With no eligible view open on any client it answers "no view is open" at once. The view is not unloaded while it serves the call.
3. Each call passes the engine's permission flow as any `maws` tool does: a permission rule and a hook match the tool by its name, its read-only mark is honoured, and an approval is drawn in the card.
4. A view tool does not change a store document (AX6). The child settles how that is held, and a test shows it.
5. A connector view's tools, which exist only once its page has loaded, are reached through `app_list_tools` and `app_call_tool`.
6. Each item is stated per route: a session MAWS runs, here and on another machine, where the view may be on a client that is not the session's machine; a terminal session has none.
7. `app_open` opens an app, or a document or a file of it, beside the calling session's chat, only for an app that declares the `open` capability and holds the owner's grant for it. For any other app, and for a built-in kind, it opens nothing and answers with the sentence that teaches the link. It never opens anything in another session's tab.

**Edges.** Blocked by A1 and by A2's first landing; item 5 also by A6. Blocks A12 and A14.
**Contracts.** AX8 (owner), AX6, AX10; UC-15.
**Inheritance.** §6 (c) [binding on named tools; measured by the wire spike]; the silent decision on names. Which view takes a call when several eligible ones are open is the child's [advisory: the one on the client where the session's conversation is on screen].
**Required.** For parent acceptance (3, 4, 6).
**Status.** not dispatched.

### A8: Documents for an app — plan

**Purpose.** A third-party kind gets the store's powers through the client module alone. The page sees its document as a synced file map, and history, attribution, restore and comments work for it with no code of the app's on the machine.

**Acceptance.** Proved with a fixture app of a few lines, a list whose items are files.
1. The page opens its document as a file map: it reads, writes, deletes and observes paths. Two windows show one state. An agent's publish appears in an open view without a reload.
2. A write is a patch onto the file's own text and carries only what the person changed (AX6). A test loads documents the page would have written differently, makes no edit, and finds nothing written. A write that does not fit the kind's schemas is refused at the machine by A3's check, through the page's own call: the page is told which file, and no window, version or later read shows the write.
3. The module coalesces writes: positions during a gesture ride a transient channel between views, and the commit comes at the gesture's end or when writing pauses. The log's growth for a drag of fifty elements is within the bound A3's scale gate sets.
4. An `app` document opens in its app's frame through the editor registry, in the panel and in the main area, with the header the app sets.
5. History lists versions with their authors (the person, and each session). A version opens read-only in the app for the preview. Restore works.
6. A comment pinned to an anchor the app names opens the comment card and a side thread as built (UC-5), and stays with its anchor when the anchored thing moves. For an app drawn with DOM the element picker gives the anchors; an app that draws on a canvas answers where its anchors are. Mark-up mode works over any app, since it captures pixels.
7. An asset is uploaded and read back by a URL on the app's origin. No bytes ride the bridge.
8. A document whose app is not installed opens to that state, with its files exportable, and opens normally when the app returns. (The ask for an app from a different source is A10's card.)
9. An app document on another machine opens and is edited from here.

**Edges.** Blocked by A2's first landing and by A3's landing of the kind (it is built on A3's branch while the migration waits for the owner's word); item 2's refusal by A3's item 4, and item 3's bound by A3's item 8. Blocks A12 and A14's store template.
**Contracts.** AX4 (the Documents and Anchors groups), AX6, AX7; UC-5.
**Inheritance.** §5 [binding within the phase], §7 on the `store` home, §6's second rule [binding]. Whether the page holds a replica of the store's document or the host holds it and sends changes by file is the child's, under item 2's refusal, which a replica that commits by itself could not give [advisory: the store's wire stays private either way].
**Required.** For parent acceptance (3).
**Status.** not dispatched.

### A9: Files for an app — plan

**Purpose.** The cheapest home of state, and the way large media reach a page: a kind whose documents are files in a project, and bytes by reference.

**Acceptance.**
1. Within the files scope its grant gives (none, picked files, the project), a page reads and writes small text, gets a URL on its own origin for a granted file that answers range requests, and watches a file or a directory inside the project. A picked file outside the project is read and written and not watched: the files service watches nothing outside a root, and this child does not widen that. Outside the scope every call is refused with a named error.
2. A pick is made on the machine that holds the files. For an app on this machine it is the window's picker (OX4). For an app on another machine it is that machine's chooser, as U6f built it, under both of its gates: the daemon admits only a person who may open a terminal there, and the window offers the chooser only to that machine's owners. That machine's daemon records the choice and keeps the grant.
3. A grant to an app replaces none of the files service's own rules. A file outside the project's folders is reached only through a pick the daemon recorded, by the rules the owner set for such files (charter §19, 2026-11-13 to 2026-11-18): the profile's own folder and app bundles are refused, the real path is compared at a save, and each choice and save is logged. A pick grants that file alone. Where the evidence those rules ask for does not exist, the call is refused and says so. The proof tries a pick outside the project on another filesystem, a caller below the terminal's grade, a person who is not an owner of that machine, and a watch of a picked file outside the project.
4. A large write goes by a one-time URL the host grants for that write. Nothing large rides the bridge.
5. A `files` kind's documents are the `file` rows MAWS has. A file whose extension an installed app's manifest names opens in that app, from the Files tool and from the library, with the app's header. Its history is the repository's.
6. The first scene's shape holds as a fixture: one HTML file that reads and writes a JSON file beside it. A drag in the page changes the file on disk, and an edit of the file by the agent's ordinary tools changes the page at the watch's next tick.
7. A granted file on another machine is read, written and streamed from here, and watched when it is inside the project.

**Edges.** Blocked by A1 and by A2's first landing. Blocks A13 and A14.
**Contracts.** AX4 (the Files group), AX5 (enforces the files scope), AX13; UC-7.
**Inheritance.** §5 on Files, §7 on the `files` home, §11's rule 3. The files service's rules for a file outside a session's folders, on its machine and from another (charter §19, 2026-11-13, 2026-11-14, 2026-11-15 and 2026-11-18; `docs/doperpowers/plans/2026-11-15-ux-wave-U6f-outside-file-another-machine.md`), stand whole [binding: a trust rule only the whole design sees].
**Required.** For parent acceptance (2, 6).
**Status.** not dispatched.

### A10: The App's place in the interface — plan

**Purpose.** The ways in, and the one card on which the owner grants: where an app is found, opened, pinned, granted and measured.

**Acceptance.**
1. Apps with a `global` entry point are listed on the Artifacts page and open in a main tab. One can be pinned to the sidebar (which pins only sessions today); a pin remembers its machine, and opening an app installed on several machines asks which, as "+ Session" does.
2. "Make something new" shows a card for each app kind whose state is in the store; choosing it creates the document and opens it. The library lists app documents under their kind, and its filter reads the registry.
3. The first open of an app draws its grant card: what the manifest declares (the store, the files scope, each paired server's tools one by one, the network domains, the web permissions) and, for an app whose plugin carries code that runs on the machine, the words "runs code on this machine". Only what was shown is granted. An update asks only for what it adds. A document opened by an app from a different source asks once.
4. Customize shows an app under its plugin, with its grants and a way to take each back. Settings lists each live and parked app's memory, an unload action and its grants.
5. An agent's mention of an app's document is the artifact link as built (O-44). A mention of an app that has no document is a link of the same look that opens the app beside the chat, and in a main tab with ⌘-click. The agent opens no app by itself unless the app holds the `open` grant, which the card shows as "may be opened by the agent" and which is off until the owner turns it on (A7's item 7).
6. What each of these does for an app on another machine is stated (UC-7), and nothing stored breaks an older build's reader (UC-14).

**Edges.** Blocked by A1; item 2's library rows by A3's landing of the kind; item 4's memory by A2. Blocks A15.
**Contracts.** AX1, AX5 (the card), AX14; UC-7, UC-12, UC-14; UC-15 for the one sentence of instructions item 5 needs.
**Inheritance.** §9, §10 "Declared, shown, granted" [binding].
**Required.** For parent acceptance (4, 7's last sentence).
**Status.** not dispatched.

### A11: `html` on the public path — plan

**Purpose.** One sandbox bridge, not two: the `html` kind's page runs in the frame host and on the bridge third-party apps use, so a built-in exercises the public path every day.

**Acceptance.**
1. An `html` artifact's page runs in the frame host, with `window.mawsConnectors` kept as a shim over the bridge; the artifacts and connector scenes that exist today pass unchanged, and nothing the owner sees differs, but for the route AX9 gives a page's call to a local server.
2. An HTML artifact's page can reach nothing it could not reach before: no network, no storage it did not have, no other artifact's page [binding: moving a built-in must not widen what untrusted content reaches].
3. The frame code and the bridge script the `html` kind had are gone.
4. P3's and P4's scale gates pass unchanged.

**Edges.** Blocked by A2 and by A6's gate on a view's calls (AX9). `external:` the UX wave's landings that change the HTML frame (U10b, U6b). Blocks A15.
**Contracts.** AX3, AX9.
**Inheritance.** §7 "The registry" (its last sentence), §16's first row. Whether the life of a view (parked, unloaded) applies to an `html` page as it does to an app's is the child's, under item 1 [advisory].
**Required.** For parent acceptance (4).
**Status.** not dispatched.

### A12: Whiteboard — plan, after a spike

**Purpose.** The proof that a third-party kind gets the store's powers through the client module alone, that an existing open-source editor becomes an app by wrapping it, and that an app's own MCP server changes a store document through the door.

**Acceptance.** Parent acceptance 3 as written, and:
1. A spike answers U6's remainder before the plan is written: Excalidraw over a store document of one file per element, with ordering, undo, concurrent edits and text composition, against the store's own Yjs build. Its findings land under `spikes/`, and what they ask of A8's file map is flowed back before A8's plan is final.
2. The app is a first-party plugin in this repository that imports nothing from `src/`; a lint rule and a test hold that.
3. The budget check of A14 passes for it, and it is one of the e2e gates that measure a first-party app.

**Edges.** Item 1 is blocked by nothing. The rest is blocked by A3 (its scale gate on master), A4, A7 and A8; its creation from the library by A10's item 2; the scene's bubble by A5; item 3 by A14's item 4. Blocks A15.
**Contracts.** AX4, AX6, AX7, AX11.
**Inheritance.** §13 on the Whiteboard, with `spikes/ext-whiteboard-authoring/findings.md` (the sketch dialect, the write rule, the loader). Whether the plugin is enabled on the owner's machines by default is asked of the owner at this child's dispatch.
**Required.** For parent acceptance (3).
**Status.** not dispatched; its spike is dispatchable at the gate.

### A13: Blender — plan, after research

**Purpose.** The proof of the client-only path, of a heavy surface and of large files: an app that is only a surface, over a server it does not ship.

**Acceptance.** Parent acceptance 2 as written, and:
1. Research answers U5 before the plan is written: what Blender's official MCP server gives a viewport (the scene graph, an export by path, a cheap read that tells the watch something changed), on the Blender and server versions it names, and whether a second instance of it can be connected to Blender at the same time: a page's calls go to an instance of MAWS's own (AX9) while a session holds another. If the server cannot feed a viewport unmodified, that flows back to this document before anything is built.
2. Scene data reaches the page by reference (a URL with ranges), never over the bridge.
3. The view holds read tools only until the owner grants more, and a tool that runs code in Blender is marked on the card.

**Edges.** Item 1 is blocked by nothing. The rest is blocked by A6 and A9; the scene's pin by A10's item 1 and its bubble by A5. Blocks A15.
**Contracts.** AX4, AX5, AX9, AX14.
**Inheritance.** §13 on Blender, §6 "The view and the server", §11.
**Required.** For parent acceptance (2).
**Status.** not dispatched; its research is dispatchable at the gate.

### A14: Building an app — plan, after a spike

**Purpose.** An agent in a session writes an app from a brief and checks it without a person: the guide and its templates, the checks, and the proof that the contract can be built against.

**Acceptance.** Parent acceptance 6 as written, and:
1. A spike answers U3 before the plan is written: an app's page rendered on the session's machine with no window, for a screenshot, its console and its measurements. The render host already draws an `html` artifact that way (`src/render-host/`, `src/render/capture.ts`), and `artifact_screenshot` refuses every kind but three.
2. The `maws-app` guide ships as the kinds' guides do, with four templates (one file; a surface with its own server over files; a store kind with its own server; a client of an outside tool's server), and says how an HTML artifact becomes an app.
3. A project's app reloads when its files change. The authoring session reads the page's console and faults (`app_logs`), sees it (`app_screenshot`) and measures it (`app_check`), each with no window open. `artifact_screenshot` answers for an `app` document the same way, so the door's `screenshot` verb does too. A check never writes to a person's document: a scripted action runs against a copy.
4. `app_check` reports the budgets of §11 (memory, CPU while hidden, time to first paint, long tasks, bridge traffic) and fails an app that draws from a timer. The same numbers are an e2e gate for the first-party apps.
5. The three briefs and their scripted checks are written before any of the three apps, and the checker is not the author.
6. A server the agent writes during its session becomes callable by that session under its own MCP name, with no restart and no click, and by the checker's fresh session with nothing installed beforehand. A probe at the child's start settles how the engine takes a project's server written mid-session; a change of the dynamic server set names the whole set (A6's item 8).

**Edges.** Item 1 and item 6's probe are blocked by nothing. The tools are blocked by A1 and A2; the templates and item 5 by A4, A7, A8 and A9; the link of parent acceptance 6 by A10's item 5. Blocks A12's item 3 (by its item 4) and A15.
**Contracts.** AX4, AX6, AX11, AX14; UC-15.
**Inheritance.** §12, §11's rule 5, §6 (b) on sight.
**Required.** For parent acceptance (6).
**Status.** not dispatched; its spike is dispatchable at the gate.

### A15: The finish and the owner's week — plan

**Purpose.** Close the phase as a whole: the parent's acceptance on the owner's machines, the contract frozen, and the owner's verdict.

**Acceptance.**
1. Each of the eight items of the parent's acceptance is observed on the owner's Mac with the installed engine and a development-signed build, every *(gate)* bound re-measured under the load rule, and item 8 with the mini.
2. The client module's contract is frozen as version 1 after the two proving apps and the three agent-made apps have used it; what changed from version 0 is listed, and the guide and the templates match it.
3. The interface ledger is reconciled against master, and every delegated unknown is closed or carried by name.
4. The owner uses the build for a week and declares the measure met, or names what is carried.

**Edges.** Blocked by every other child.
**Contracts.** All.
**Required.** For parent acceptance.
**Status.** not dispatched.

## Cross-child contracts

**Consumed, binding as they stand.** From P5: OX1 (wire compatibility; every new thing a client is sent is behind a capability), OX2 (machine-scoped addresses), OX4 (the client port, for a pick), OX9 (every namespace this phase adds declares its grade, or the endpoint refuses it). From P3 and P4: X25 (the generic file model), X32 (the editor host), X9 (the `maws` tool server). From the UX wave: its laws 2 and 5; UC-1 and O-43 (requests); UC-3 (the transcript's model has one writer at a time); UC-5 (one comment card); UC-6 (one keymap); UC-7 (an act on a session works on another machine, or says why not); UC-8 (shared files have an owner); UC-10 (building and landing, as it stands at each child's dispatch); UC-11 (the repository is public); UC-12 (destinations and the Settings dialog); UC-14 (what is stored, an older build can still read); UC-15 (the `maws` tool texts are frozen: every tool this phase adds and every text it changes takes a dated line in the charter's X9 record, in the pull request that makes the change); and O-44 (the agent opens no artifact by itself).

**AX1 · The manifest and the registry entry.** Owner A1; binds all. The manifest's shape is §3's. Its field names are fixed in the interface ledger before any child codes against them, and a change after that is a dated line there. The registry, in `mawsd`, holds one entry type for every source: the manifest's fields, the entry's `source` (`builtin`, a plugin of a marketplace, a project's root, or a session's server), its `origin` (AX2), whether its plugin carries code that runs on the machine, and an error when the manifest failed. Reads are list, get and watch, over the machine's channel. Only A1's loaders write an entry; A6 feeds the loader for servers through the interface A1 defines.

**AX2 · Identity, and a document's type.** Owners A1 (identity and origin) and A3 (the type); binds all; **durable from the first landing**. Trust keys on the source together with the id. An app's origin is derived from the machine's ref (OX2), the source and the id by one function, A1's; the frame, the grants and a page's storage use that function, and nothing else derives an origin. A stored document carries the manifest's `id` and the kind's id, never a source. An app's identity, its kind ids and the shape of a stored document do not move with the contract's version (AX4).

**AX3 · The frame host.** Owner A2; binds A5 to A14. One host mounts a view, given the app, its subject (a document, a file, or none), a display mode (`inline`, `panel`, `tab`) and the session bound to it, if any. A view is `live`, `parked` or `unloaded`, and one that is serving a call is not unloaded. The sandbox's flags and the policy come from the entry, so a built-in entry can declare stricter ones than an app's (A11). A child that needs a call into a page, or a message from one, registers a function group (AX4); no child opens a channel to a page of its own.

**AX4 · The client module, contract version 0.** Owner A2 for the skeleton and its build; binds A5 to A14. The module is one script, injected by MAWS ahead of the page's own; the wire beneath it is private. Each function group of §5 is owned end to end, its half in the page and its half in the host, by one child, lives in files of its own, and is granted separately (AX5):

| group | owner |
|---|---|
| the standard's client, the keyboard guard, the host context, the limits | A2 |
| Header, View state | A2 |
| Thread (the selection) | A5 |
| the standard's calls from a view (a call to its server, a staged message, a context update) and Refresh (the agent's calls replayed; a watch) | A6 |
| Documents (the file map, the transient channel, a version read-only, assets) and Anchors | A8 |
| Files | A9 |
| Sessions | reserved; built by nobody in this phase |

The contract is version 0 until A15 freezes it. Until then an app is regenerated when it moves, and a change to a function's name or meaning is a dated line in the interface ledger that names the apps and templates to regenerate.

**AX5 · Declared, shown, granted.** Owner A1 (the model and its reads) and A10 (the card); enforced by A2 (the network policy, the web permissions), A6 (each paired server's tools), A8 (the store) and A9 (the files scope). A grant is per app (source and id) and per machine. No enforcer acts on the manifest alone: it reads the grant. A project's app in a trusted workspace holds the store and its project's files without a card.

**AX6 · Who writes.** Binds A3, A4, A7, A8, A12 and A14. (1) A change the agent makes to a document is made on the machine, under the session's own name, never in a person's view. (2) A view never writes a file its person did not change, and then only the fields they changed. The reasons are §6's first two paragraphs, and a child that finds a case the rules do not fit flows it back.

**AX7 · The stored `app` kind.** Owner A3; binds A8, A10 and A12. The kind list gains one member, `app`, with the type beside it (AX2). An `app` row is always a document of the generic file model. A `files` kind's documents are `file` rows, and an `external` kind has none. `app` rows go only to a client whose handshake names the capability, and the migration lands only after a landing that makes every reader drop a kind it does not know (A3's item 1). Every write to an `app` document, a publish and a page's alike, passes one check against the kind's schemas at the machine, where it is committed; A3 owns that check and no other child builds one. The floor's meanings are A3's items 4 and 5, and the door's verbs have the same (AX11).

**AX8 · A call into a view.** Owner A7; binds A12 and A14, whose app and templates declare such tools. A call from the machine to a view runs only in a live view of the document or app the calling session is bound to, on that work's machine; it answers "no view is open" at once when there is none on any client, and holds its view live until it returns. Which of several eligible views takes it is A7's. Its result reaches the model marked as the app's (AX10).

**AX9 · A page's call to a server.** Owner A6; binds A4, A11 and A13. The host is the gate, since `mcp_call` checks nothing by default: only tools visible to `app`, each under the owner's grant for that tool, read tools by default. **A page's call never reaches a process that holds a session's token.** The rule turns on what the target holds, not on whose page calls. Every stdio server the engine starts for a session holds the token, so a page's call to a stdio server goes only to an instance MAWS started itself, with no token, whether or not a session is live. MAWS starts one only when the server's source and its approval are both verified, and guesses neither (P3 Decision Log 81 and the direct route's rulings); where it cannot, a page's calls to that server are refused and the view says so. A remote server runs no process of the session's and keeps P3-H's two routes. The rule binds every page, an `html` artifact's included, from A6's landing. The rule is held by the route, never inferred from timing: a write that comes after a call has returned, and a write of the agent's during a page's call, are both decided right. A call of `mcp_set_servers` names the whole dynamic set it means to keep.

**AX10 · What an app puts before the model.** Owner A6; binds A5 and A7. The engine's permission classifier reads a user-role message as the person's own words, and a label does not change that (charter §19, 2026-11-16, ticket 711). So no text an app controls rides a user-role message. A selection, a view's context and a view tool's result reach the model as a tool's result, framed with the app's name and source; what MAWS adds to the person's message about them is a line of its own with none of the app's text, the app's name included. A message from a view is staged in the composer as an attachment the person can read and remove; when they send, their own words are the message and the staged text is read by the model through the pull, as the app's proposal. The proof reads the message as submitted on the wire. A view's state reaches the model by pull (`app_read_context`), never by a push into the conversation.

**AX11 · The door.** Owner A4; binds A12 and A14. MAWS sets one variable in the engine's environment at launch, named in the interface ledger, holding a per-session token. `maws artifact list`, `read`, `publish` and `screenshot` share one implementation with the tool server's artifact tools. A write through the door is the session's write and is granted exactly what the session's own artifact tools are granted. The door never asks the person and never widens a rule: every verb, a read as much as a write, is carried out only where MAWS can establish that the session's own call of the `maws` tool it stands for would be allowed without asking the person (an allow rule it can read, or a permission mode in which the engine allows it), and is refused by name otherwise. Auto mode is the one case that is not a reading of the engine, since the door cannot consult the classifier: the door acts there (owner, 2026-11-27). A write through the door is recorded as made through the door. A process with no token cannot write, which is what keeps a page's call from writing as the session (AX9).

**AX12 · Who draws.** Owner A5; binds every child that puts something on screen. Requests, grants and the agent's messages to the person are drawn by MAWS only. A waiting request is drawn in the card and nowhere a session shows without its transcript (UC-1, O-43). The bubble reads the session's digest, whose new field is named in the interface ledger. An app draws no request, no grant and no part of the float.

**AX13 · The machine dimension.** Binds all. Every service an app's view uses is on the app's machine and is reached over that machine's channel, so nothing assumes the window is on the session's machine. Each namespace this phase adds declares its grade (OX9), each new thing sent to a client is behind a capability (OX1), and each address is machine-scoped (OX2). A document and the sessions bound to it are on one machine.

**AX14 · Limits and meters.** Owner A2; binds A10, A12, A13 and A14. The bridge's size and rate limits are constants in one module, starting from Claude Desktop's (§5). The host meters each app (memory, CPU while hidden, time to first paint, long tasks, bridge traffic) and offers one read of those numbers, which Settings, `app_check` and the first-party apps' e2e gate all use.

**AX15 · Shared files, and the order they land in.** Binds all; UC-8's rule holds. The interface ledger lists each file two children change and who lands first: the tool server's tool list and texts (A3, A6, A7 and A14 as they arrive: each addition stands alone, and none waits for A3's migration); the artifact tools' implementation (A4's extraction first, then A3); the scheme handler (A2 first; A9 and A11 as they arrive); the client module's build (A2, then each group's owner); the editor registry (A8 and A11 as they arrive); the float (A5, after the UX wave's U10b); the transcript's model (A6, under UC-3); the composer (A6, for a staged message, after the UX wave's U4b).

**The interface ledger.** `docs/doperpowers/ledgers/2026-11-21-p6-interfaces.md`, drafted by this document's writer on 2026-11-21 and binding from the first dispatch. It holds every name this phase adds (the manifest's fields, the entry type, the namespaces and their grades, the capability names, the token's variable, the door's verbs, the tools' names, the client module's functions by group, the digest's field), each with its owner and its consumers, and AX15's files. It is kept current as children land and reconciled against master by A15.

**Building and landing.** UC-10 as it stands at each child's dispatch binds every child, with `apps/<child id>` as the branch. Each child's execution document gets an adversarial review before its executor starts, and each branch gets `doperpowers:review-code` before it lands. Delicate by this document, so reviewed by the panel: A2 (a privileged scheme, a sandbox and a policy for code nobody vetted), A3's migration, A4 (a token that grants writes), A6's gate on a view's calls, A9 (a session's files served to a third-party page) and A11 (untrusted content moved to a new host). Nothing lands on master and no build of this phase reaches the owner's machines without the owner's word.

## Ordering and dependency map

| child | blocked by | starts |
|---|---|---|
| the interface ledger | — | drafted; binds from the first dispatch |
| A1 | — | at the gate |
| A2 | items 1 to 12: —; item 13: A1 | at the gate |
| A3 | its first landing (tolerant readers) and the code of the rest: —; the migration's landing on master: `external:` the owner's word that no older build is one to go back to; item 4's check and item 5: A1; the tools' implementation after A4's extraction | at the gate |
| A4 | the extraction and items 1 and 3 to 6: —; item 2's schema case: A3's item 4 | at the gate |
| A5 | item 1: the owner; items 2 to 4, 6, 8, 9: `external:` the UX wave's U10b on master; item 5's profile: A1; item 7: A2's first landing and A6's item 5 | the drawn example at the gate |
| A6 | item 1: —; the rest: A1 and A2's first landing; item 3 also `external:` UC-3; item 4's last proof: A4; item 5's staged message also `external:` the UX wave's U4b | its probes at the gate |
| A7 | A1 and A2's first landing; item 5: A6 | |
| A8 | A2's first landing and A3's landing of the kind; item 2's refusal: A3's item 4; item 3's bound: A3's item 8 | |
| A9 | A1 and A2's first landing | |
| A10 | A1; its library rows: A3's landing of the kind; its memory list (item 4): A2 | |
| A11 | A2 and A6; `external:` the UX wave's U10b and U6b on master | |
| A12 | item 1: —; the rest: A3 (its scale gate on master), A4, A7, A8; the library's card: A10; the scene's bubble: A5; item 3: A14's item 4 | its spike at the gate |
| A13 | item 1: —; the rest: A6 and A9; the scene's pin: A10; its bubble: A5 | its research at the gate |
| A14 | item 1 and item 6's probe: —; its tools: A1, A2; its templates and briefs: A4, A7, A8, A9; the link of parent acceptance 6: A10's item 5 | its spike at the gate |
| A15 | every other child | |

- **What starts at the gate.** Four plans (A1, A2, A3, A4) and five pieces of knowledge (A5's drawn example; A6's probes; A12's spike; A13's research; A14's spike). The five are early on purpose: each answers a question that could change a sibling's contract (U6's remainder bears on A8's file map, U5 on whether Blender's server can be used unmodified, U3 on how an agent checks an app with no person), and none needs anything unbuilt.
- **A1 and A2's first landing open the middle.** A6, A7, A9 and A10 start when both are on master. A8 needs the kind as well: it is built on A3's branch while the migration waits for the owner's word, and lands after it. A2 lands in two parts for that reason. A3 lands in two for another: readers that tolerate a kind they do not know go first, and the migration waits for the owner's word (Risks).
- **The proving apps come last but one.** A12 and A13 are the first real users of the contract, and A14's three agent-made apps the next; A15 freezes the contract only after all of them.
- **Beside the UX wave.** The wave is still landing. Three of this phase's children change files it is changing (the float, the HTML frame, the transcript's model) and start from a master that holds the wave's landings there. The measured groups of this phase run on the project's own runner, one at a time, as UC-10's lanes rule.

**Milestones the owner sees.**
- **M1, an app opens** (A1, A2, A6, A7, A9 and A10's ways in): a session writes a one-file app over a file in its project, names it in its reply, and the owner opens it beside the chat and works in it; a connector's interactive view opens inline and in a tab.
- **M2, an app is a kind, with its thread** (A3, A4, A5, A8, A11, A12): the Whiteboard, created from "Make something new", drawn on by a session and by the owner, with history, comments and the bubble.
- **M3, outside tools, building, and the finish** (A13, A14, A15): Blender; three apps written from briefs with no person; the contract frozen; the owner's week.

## Risks and mitigations

| risk | mitigation |
|---|---|
| The store's migration cannot be undone: an older build then opens the store read-only, and a build whose readers have a closed kind list would lose its whole library to one `app` row | A3 lands tolerant readers first, with no migration; the migration lands alone, only on the owner's word that no build older than the tolerant one is one to go back to, with the cross-build runs UC-10 asks, a store that holds both kinds as the proof, and a release note; `app` rows go only to clients that name the capability |
| The UX wave is landing in the same files (the float, the HTML frame, the transcript's model, the tool texts) | `external:` edges on A5, A6 and A11; UC-8 and AX15 give each shared file an owner and an order; UC-15 for tool texts |
| The contract moves under apps already written (version 0) | the three durable things are fixed first, by A1 and A3 (AX2); the authors are the owner's agents, who regenerate; AX4's ledger line names what to regenerate |
| Excalidraw does not sit well on a document of one file per element (U6's remainder) | A12's spike runs at the gate, before A8's plan is final; the fallback is a coarser cut of the document into files, which changes the Whiteboard's guide and not A8's functions |
| Blender's official server gives a viewport too little, or Blender takes only one instance of it at a time (U5) | A13's research runs at the gate; if the server cannot be used unmodified, or a page's instance cannot connect beside a session's, that returns to the owner before anything is built, since the scene says "unmodified" |
| An app's page cannot be rendered with no window (U3) | A14's spike runs at the gate; the capture window already renders an `html` artifact that way; the fallback is checks that run in an open view when there is one, which weakens acceptance 6 and returns to the owner |
| The GPU watch parks a legitimate heavy app | A2's item 4 measures both sides (a starving page is parked, an orbited scene is not); the bound is set by the gate; Resume is one click |
| Named tools from many apps crowd the model's tool list or the instructions' budget | they are deferred behind ToolSearch; a session without ToolSearch gets an app's tools only when bound to it; nothing is added to the instructions for them (UC-15) |
| A token, a grant or an origin is wrong in a way tests do not show | the panel reviews A2, A3's migration, A4, A6's gate, A9 and A11; AX2 allows one function to derive an origin; AX5 forbids enforcing from the manifest alone; AX9 to AX11 keep a view's call from writing as the session and an app's text from reading as the person's |
| The standard moves (entry points, view state, tools a view registers) | each sits behind the client module (U8); the `ext-apps` version is pinned at A6's dispatch |
| The plugin loader refuses a plugin that has an `apps/` directory (U4) | A1's first act is the probe; a refusal returns here, since §3's packaging stands on it |
| Wave one runs four plans and five pieces of knowledge beside the UX wave, on one Mac runner and one keeper of master | the knowledge items need no runner; the measured groups queue; the keeper of master lands in the order AX15 gives |

## Deferred and out of scope

**Deferred (may return).** The team panel and the use of the `sessions` capability; a public directory with review and signing; a long-lived service MAWS manages for an app; the door for terminal sessions; a feed of what bound sessions said, for apps; collaborative rich text for third-party kinds; a wrapper that serves a MAWS app directory to other hosts; cross-origin isolation, for an app that needs threads in its page; an always-on-top conversation window outside MAWS; picture-in-picture; apps on the phone; the web port of MAWS (the client module is web-standard so that the port can host apps); sharing an app's document between people.

**Out of scope (standing).** A page's own code run on the machine to change a document: the app's server and the door make it unnecessary (Decision Log, 2026-11-21). Moving the built-in editors into the sandbox: they stay MAWS's own code, compiled in (owner, 2026-11-20). An app that draws a request, a grant or the agent's message to the person (AX12).

## Tracking map

The owner approved the cut on 2026-11-27 and holds its start. Nothing is dispatched and nothing is on the board until the owner says start. This map and the children's Status lines are the phase's progress record.

| child | board | execution document | ledger or findings | status |
|---|---|---|---|---|
| the interface ledger | — | `docs/doperpowers/ledgers/2026-11-21-p6-interfaces.md` | — | drafted 2026-11-21; binds from the first dispatch |
| A1 | — | — | — | not dispatched; dispatchable at the gate |
| A2 | — | — | `spikes/ext-container/findings.md` (U2, met) | not dispatched; dispatchable at the gate |
| A3 | — | — | — | not dispatched; dispatchable at the gate |
| A4 | — | — | `spikes/ext-apps-wire/findings.md`, the follow-up (U13, met) | not dispatched; dispatchable at the gate |
| A5 | — | — | — | not dispatched; the drawn example dispatchable at the gate |
| A6 | — | — | `spikes/ext-apps-wire/findings.md` (U1, met) | not dispatched; its probes dispatchable at the gate |
| A7 | — | — | — | not dispatched; blocked by A1, A2 |
| A8 | — | — | — | not dispatched; blocked by A2, A3 |
| A9 | — | — | — | not dispatched; blocked by A1, A2 |
| A10 | — | — | — | not dispatched; blocked by A1 |
| A11 | — | — | — | not dispatched; blocked by A2, A6 |
| A12 | — | — | `spikes/ext-whiteboard-authoring/findings.md` (U6's authoring half, met) | not dispatched; its spike dispatchable at the gate |
| A13 | — | — | — | not dispatched; its research dispatchable at the gate |
| A14 | — | — | — | not dispatched; its spike dispatchable at the gate |
| A15 | — | — | — | not dispatched; blocked by every other child |

## Surprises and discoveries

From the three spikes of 2026-11-20 and the grounding for the cut of 2026-11-21. Each changed the design or a child's section where it is cited.

- Observation: the GPU process is shared, so no container keeps a page that starves it from slowing MAWS.
  Evidence: `spikes/ext-container/findings.md`: WebGL drawn from a timer loop took the host to 1.3 to 1.5 frames a second in a frame and in a native view alike, with the host's own thread free. §4's watch on MAWS's own frame time, and A2's item 4, exist for this.
- Observation: the engine gives the model a tool result's `structuredContent`, not its text.
  Evidence: `spikes/ext-apps-wire/findings.md` (engine 2.1.329). So data meant only for a view goes in the result's `_meta` (§6; U10 for a connector MAWS did not write).
- Observation: `mcp_call` applies no permission check by default and ran a tool the settings deny.
  Evidence: the same findings. So the host is the gate on a view's calls (AX9).
- Observation: every route that pushes text into a session leaves it in the conversation for good.
  Evidence: the same findings, four routes. So a view's state reaches the model by pull (AX10).
- Observation: the engine announces the MCP Apps extension to a stdio server only when its environment carries `CLAUDE_CODE_MCP_APPS_HOST=1`, and a stdio server the engine starts inherits the engine's environment.
  Evidence: the same findings and their follow-up (`fixtures/e-env.jsonl`). The first is A6's item 2; the second is what the door stands on (A4).
- Observation: twelve agents given only a guide drew twelve boards that opened correctly at the first attempt, and every flaw left on them was one a look would catch.
  Evidence: `spikes/ext-whiteboard-authoring/findings.md`. So the floor is enough to draw, and what it lacks is sight (A14's item 1).
- Observation (2026-11-21): the approved design's first scene and its `app_open` tool had the agent open an app in the person's window, which the owner ruled out for artifacts a week earlier.
  Evidence: the UX wave's O-44 (`docs/doperpowers/specs/2026-11-12-ux-wave/U6-files-links-keyboard.md`, "O-44"; charter §19, 2026-11-14): "MAWS opens nothing by itself, by the owner's direction on O-44". Corrected in the first scene, acceptance 6, §9 and §12 (Decision Log).
- Observation (2026-11-21): the generic file model exists, and almost nothing uses it. Design, presentation and design system register a read and a publish of their own, and the generic one is the fallback that legacy designs reach.
  Evidence: `src/engine-host/tool-server/artifact-context.ts` (the fallback), `artifact-publish.ts` (what a publish refuses). So the `app` kind is the model's first heavy user, and A3's scale gate is not a formality.
- Observation (2026-11-21): the daemon knows one token for each profile, and nothing identifies which session a caller works for.
  Evidence: `src/mawsd/machine-client.ts` (`reachMachine`), `src/shared/host/socket-server.ts` (the hello's check). The door's token is that identity, and it is new (A4).
- Observation (2026-11-21): the session digest's last line is taken by `message-call.ts`, not by `to-human-items`.
  Evidence: `src/services/sessions/digest.ts` (`foldDigest`). The bubble's field is a new one beside it, filled by the one extraction (A5's item 3).
- Observation (2026-11-21): the session a float shows is chosen by the layout and never read from an artifact's links, and an artifact tab with no session has no float at all.
  Evidence: `src/renderer/src/shell/floating.ts` (`cardHost`), the store's `artifact_sessions` table. Both of §8's new states are new code, and an app with no document has no row to hold a link (A5's Inheritance).
- Observation (2026-11-21): a mod may replace a tool call's row in the transcript, and a mod cannot host a frame.
  Evidence: `src/renderer/src/transcript/surface/Rows.tsx` and `Tools.tsx`; an MCP call's own cell is `src/renderer/src/transcript/view/cells/McpDetail.tsx`. A6 states where an inline view shows when a mod has drawn the row (the UX wave's law 2).
- Observation (2026-11-21, the review of the cut): the direct route refuses the featured case. It answers `engineOnly` for any server outside the user and local scopes, so an app's own plugin server could not be started for a view with no session.
  Evidence: `src/engine-host/connectors/provenance.ts` (`verifyOnce`); P3 Decision Log 81, which forbids guessing a source from a server's name. The registry's entry gives the source for an app's own server (A6's item 4, AX9).
- Observation (2026-11-21, the review of the cut): an older daemon's library reader lists every row into a reply whose kinds are a closed list, counts included, so the capability that keeps `app` rows from an older client does nothing for an older daemon on a migrated store.
  Evidence: `src/engine-host/library/reads.ts` (`readSnapshot`), `src/shared/ipc/schema/library.ts` (`LibraryCountsSchema`). A3's first landing makes the readers tolerant, and the migration waits (A3's item 1).
- Observation (2026-11-21, the review of the cut): of the `maws` server's tools only `ask` is allowed at launch, so an artifact tool passes the engine's permission flow, and the door is a way around it unless it says what it honours.
  Evidence: `src/engine-host/launch.ts` (`--allowedTools`). AX11 and A4's item 4 now say.
- Observation (2026-11-21, the confirm round): the direct route admits only an entry with no `${...}` in it, and gives its own instance a minimal environment. A plugin's server usually names `${CLAUDE_PLUGIN_ROOT}`, and a project's server also needs the engine's approval record.
  Evidence: `docs/doperpowers/plans/2026-10-17-p3-hd-direct-route.md` (its Decision 98 and the lines after it). The minimal environment is why MAWS's own instance holds no token, which AX9 now stands on; the one expansion and the approval check are A6's items 1 and 4.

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
- **2026-11-20 · The critique, round two: adopted; the debate converged.** The critic conceded the routing rule, the one stored kind and the file map. Adopted from its second round: (1) a stored document carries its type, never its source, and opening resolves the type to an installed app, since keying rows on the source orphaned every document at an update, a move or a promotion; (2) a view never writes a file its person did not change; a publish is checked against schemas the manifest declares; the read gains a listing; (3) an `app` row is always a store document, and a files kind rides the `file` rows; (4) the module coalesces writes, after a measurement showed a drag of fifty elements writing 1.4 MB of log in a second; the `app` kind gets a scale gate; a version opens read-only for the history preview; (5) the bubble reads the digest with one new field, and the feed for apps leaves version 0, since no per-session feed exists; (6) the float gains two states and is not "unchanged"; (7) reserved chords are taken in main if they can be, and the module is injected, not loaded by the page; (8) with frames not isolated, no third-party view is shown inline; (9) acceptance 6 takes one brief per home of state, and acceptance 3 an agent-drawn diagram whose history survives an open and close; (10) the authoring half of U6 runs before approval. Left to the owner: the reading of the built-ins ruling (§14) and charter §1. (The third, whether the phase would go ahead with a column if frames were not isolated, fell away when U2 was met.)
- **2026-11-20 · U6's authoring half met: the floor is enough, in a sketch dialect.** Twelve fresh agents (three boards, two formats, two model classes), each given a guide and a brief and nothing else, drew boards that all opened correctly at the first attempt; three had layout flaws only. The Whiteboard's files are a short dialect the page expands in memory, chosen over Excalidraw's raw elements for what a person's edit touches (one file against four for a dragged box) and for the cost of revising another's board. `document` tools stay deferred. What the spike added to the phase is sight: every flaw found was visual, so the screenshot of a document with no window open is in (the read half of U3).
- **2026-11-20 · U2 met: the frame is the container, for inline and full-pane alike.** A frame on a per-app origin has its own process and leaves the host untouched by a loop, a 2 GB allocation and a crash; the host's DOM draws over it for nothing; it has WebGL2, WebGPU, storage and ranged media; a further app costs 21 to 25 MB. The spike recommended a native view for a full-pane heavy app, for one reason: only a view gets cross-origin isolation from its own headers. Not taken: no proving app needs threads in its page, heavy computation is on the machine by rule, a frame keeps the float as built, and a native view would put the conversation in a column by the owner's ruling. Isolation waits for a later phase by one of two known routes. Two findings the design did not expect: the GPU process is shared, so a page that starves it slows MAWS in either container, and MAWS's own watch parks such an app; and Electron's reported loss of cross-origin isolation (issue 50242) did not reproduce and is fixed upstream.
- **2026-11-21 · An app's own MCP server is the first of its hands; it gets a door into the store (owner).** Asked whether an app's declared tools sit on MAWS's tool server or in its own plugin's server, the architect answered that both exist and that an app's own server had no way into MAWS's store in the draft. The owner: "app authors will use their own tools in their mcp servers from start -- like if they're building animation studio or video editing studio, they'll bring their own MCP that allows agents to interact with the animation and video editing itself, like Blender MCP would." §6 is reordered around that: the app's own server first; MAWS's generic tools as the floor; the page's tools for what only a view knows. The door is designed in: a token in the engine's environment, which a probe the same day showed a stdio server inherits (U13), and artifact verbs on the `maws` command sharing the tool server's implementation, so a server's write is the session's write. With it a page's own code never needs to run on the machine to change a document, and that idea leaves the design. The Whiteboard's plugin carries a small server of its own as the proof.
- **2026-11-21 · Approved (owner).** To three questions put with the design: (1) "Approve; spec and cut next": the living spec is written from this design and cut into children, the cut is brought to the owner, and nothing is dispatched or merged to master before the owner's gate on the cut. (2) The reading of the built-ins ruling in §14 is right: third-party apps get the file map, with versions, attribution and comments; collaborative rich text inside one file stays a built-in power for now. (3) Charter §1 gains the breadth, keeping coding agents as the base.
- **2026-11-21 · The verification call.** The design had its critique debate before approval (two rounds, converged). This document as extended by the cut gets one adversarial review (the `doperpowers:adversarial-reviewer` agent: whether the children cover the design, are well cut, and can each be dispatched from this document and the code) before it goes to the owner's gate. Each child's execution document gets an adversarial review before its executor starts. Each branch gets `doperpowers:review-code` before it lands: the panel for the six landings Building and landing names, a single reviewer at the medium rung otherwise. The phase closes by recomposition (A15) and a scale review of the whole.
- **2026-11-21 · The cut: fifteen children.** What moved from the design's rough cut, and why. (1) The "engine side" became A6 (the standard's wire) and A7 (tools that run in a view): one is a gate on a view's calls out and the other a call into a view, with different invariants and different consumers. Its two items on the store (the read's listing, the publish's schema check) went to A3, whose state they are. (2) "The client module's MAWS functions" is not a child. Each function group is built end to end by the child that owns its state (AX4): a group's half in the page is small and its half in the host is the work, and a child that owned only the page halves would wait on every other. (3) The ways into an app and the grant card are A10, apart from A1: one is the window's and proved by scenes, the other `mawsd`'s and proved by unit tests. (4) `html` on the public path is A11, apart from the frame host, so the frame host does not carry P3's regression gates. (5) The two proving apps are two children. (6) Five pieces of knowledge start at the gate, since each could change a sibling's contract. Rejected: a cut by scene, one child for each proving app building what it needs, which would have built the frame, the bridge and the grants twice and let the contract be settled by whichever landed first; and one child for the frame host and the standard together, which joins a measured container to a wire protocol proved another way.
- **2026-11-21 · The design contradicted O-44 and was corrected to follow it.** The grounding for the cut found that the approved design had the agent open an app in the person's window: the first scene ("in the same turn a tab opens"), the tool `app_open` in §12, and acceptance 6 ("opens in a tab in that session ... with no click by a person"). The owner ruled on 2026-11-14 that the agent opens no artifact by itself and that its mention is a link the person opens (the UX wave's O-44, built by U6d), and the critique of 2026-11-20 did not catch the conflict. A recorded ruling stands until the owner reverses it, so the design now follows it: the agent's reply names the app as a link, the person opens it, `app_open` is not built, and the authoring loop checks an app on the session's machine with no window (U3), which a session on another machine needs in any case. Rejected for now: treating an app the agent has just made as an exception, which only the owner can rule; it is put to the owner at the gate on the cut.
- **2026-11-21 · Master moved 433 commits; the parent pin is `92d962e78`; the seams were read again.** The branch was merged with master and every code claim of the Grounding section was verified again by a fresh reader. All hold. Two files of those named had changed (`src/renderer/src/artifacts/registry.ts`, which now carries the machine in an editor's props, and `src/renderer/src/owner/view/mirror.ts`), neither in a way the design leans on. Five facts the first read did not have are in Surprises and discoveries and in the sections of the children they bear on.
- **2026-11-21 · The charter's amendments are on this branch.** As §14 lists them: §1's sentence on breadth, D-9's amendment, §3's P6 paragraph, a §19 entry, and P3's two lines amended where they stand. They land with this document, after the owner's gate. §1's wording is the owner's to edit.
- **2026-11-21 · The adversarial review of the cut: ten findings, all adopted; the fifteen children stand.** The reviewer found no child to merge or split. What changed. (1) *A view's call must not write as the session.* On the session's route a view reaches the very process that holds the door's token, so a button in a page could sign a change with the session's name; the door now refuses a session's writes while a view's call is in flight for it (§6, AX9, AX11, A4's item 5, A6's item 4). (2) *A label does not make an app's text the app's.* The classifier reads a user-role message as the person's, so the selection no longer rides the person's message: MAWS writes a reference with none of the app's text and the model reads the selection through `app_read_context` (§5, §6, §8, AX10, A5's item 7). The staged message and the context's store moved to A6 with it, which also removed an edge in each direction between A5 and A6. (3) *The direct route refused an app's own server.* Its source is now taken from the registry's entry, and a server whose source cannot be verified is reached through a session only (§6, AX9, A6's items 1 and 4). (4) *The door and the engine's permission flow.* The door adds no prompt and refuses a verb whose tool the session's settings deny; rejected: repeating the engine's allow, ask and deny logic in MAWS, which would guess at the engine, and asking the person at the door, which would be a second kind of request outside UC-1 (AX11, A4's item 4). (5) *The migration.* Tolerant readers land first, the migration waits for the owner's word, and the proof is a store holding both kinds (§7, A3's item 1). (6) *One schema check, at the machine*, for a publish and a page's write alike (A3's item 4, A8's item 2, AX7). (7) *A pick is made on the machine that holds the file*, a grant to an app replaces none of the files service's rules, and a pick grants one file (A9). (8) *A call into a view is bound to the session's work*, not only to the app (§6, AX8, A7's item 2). (9) *A server written mid-session* has an owner, A14's item 6. (10) *Item-level edges* were added where one child's proof needs another's item.
- **2026-11-21 · The confirm round on those fixes: six findings, adopted.** Two of the first round's fixes failed on their own terms, and this entry replaces points (1) and (4) of the entry above. (1) *A page's call and the door.* Refusing writes while a view's call was in flight inferred the caller from timing: a server that queues its work writes after the call has returned, and an agent's write during a view's call was refused for nothing. Now the route decides: a page's call never reaches an app's server in a process that holds a session's token; an app's own stdio server takes a page's calls only in an instance MAWS started itself, which has no token, and a server the app only pairs with keeps the routes it has (§6, AX9, A6's item 4, A4's item 3). Rejected: a mark carried in the call for the server to pass on, which trusts the server. (2) *The door and an ask rule.* "The call that led to the door passed the engine's flow" was false: a stdio server holds the token from its launch. The door now acts only where MAWS can establish that the session's own call of the tool would run without asking the person, and refuses otherwise; it does not run auto mode's classifier, and it records its writes as made through the door (§6, §10, AX11, A4's items 2 and 4). (3) *An approval, not only a source*, before MAWS starts a project's server itself; `${CLAUDE_PLUGIN_ROOT}` is the one expansion resolved (A6's items 1 and 4). (4) *A staged message* is an attachment, not text of the person's: on Send the person's words are the message and the app's text is read through the pull, so AX10 has no exception (§5, AX10, A6's item 5). (5) *A9* watches nothing outside the project and states both gates of another machine's chooser. (6) *The ledger's landing orders* no longer put A3's migration in front of A6's and A7's tools. The reviewer found no cycle in the first round's edges.
- **2026-11-21 · The last round: two findings in the binding rules, adopted; the review stops.** (1) The route's rule had an exception by ownership (a server an app only pairs with kept the session's connection), and the same process holds the same token whichever app's page calls it. The rule now turns on the target: a page's call never reaches a process that holds a session's token, so a page's call to any stdio server goes to an instance of MAWS's own or is refused, and only a remote server keeps the session's connection. Two costs are taken with it: an outside tool such as Blender must accept a second instance beside a session's (U5), and an `html` artifact's page loses the one case in which its call to a local server MAWS cannot verify rode a live session (§16, A11's item 1). (2) The door's permission rule covered writes only; it now covers every verb. What is left open on purpose is auto mode, where the door cannot consult the engine's classifier: that one is the owner's and is asked at the gate. The staged message's rule was found clean. Three rounds were run on the cut; A4's and A6's execution documents get their own adversarial review on these boundaries before an executor starts.
- **2026-11-27 · The owner's answers at the gate on the cut.** (1) *The cut:* "Approve the cut (Recommended)". (2) *O-44:* "that's default -- if any user want to create opening artifact as a tool, then allow them to do so. Does this seem right?" The architect's answer: yes, as a capability that is declared, shown and granted like every other. An app that wants to be opened by a tool declares `open`; the owner grants it on the card; `app_open` then opens that app beside the calling session's chat and nowhere else, and refuses for every other app with the sentence that teaches the link (§3, §9, A7's item 7, A10's item 5). The built-in kinds do not declare it, so O-44 stands for them as built; a setting that let the agent open built-in artifacts again was not added, since it would undo a ruling a week old and the owner's words are about what an author chooses to build. Told to the owner, to correct if they meant more. (3) *The door in auto mode:* "Yes, in auto mode too (Recommended)" (§6, AX11, A4's item 4). (4) *The start:* "UX wave is almost done, so let's just finish developing idea to full extent and hold on to starting". So nothing is dispatched or registered on the board; the design is developed further first, and the start waits for the owner's word.
- **2026-11-29 · U14 added (schema change across versions and forks).** Found while reading the owner's note "Liquid Software layer" (2026-11-26: every user forks, customises and republishes), which makes two versions of one kind's schemas the normal case and not the rare one. No decision changes; the unknown is A8's, with A12's spike as its first case.

## Outcomes and retrospective

Pending — written when the unit closes. Closing is a recomposition check (A15): the parent's acceptance is verified as written, which is not the same event as every child having landed, and then the retrospective is written.
