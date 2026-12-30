import { QueryClientProvider } from '@tanstack/react-query';
import { useEffect } from 'react';
import { Shell } from './app/Shell';
import { connectScenarioSessionCreator } from './app/scenario-session-creator';
import { connectPluginToasts } from './app/plugin-toasts'; // R1
import { connectEngineSurface, connectSurfaceAsks } from './engine-surface'; // R2
import { connectModAsks } from './session/mod-asks'; // the mod client repair's U4
import { connectPluginPanes } from './engine-surface/panes'; // R2
import { connectAttention } from './attention/navigation';
import { connectChannelAction } from './channel/open-action'; // U11a M5
import { registerShellActions } from './app/shell-actions';
import { ipc } from './ipc/client';
import { connectShell } from './ipc/events';
import { connectReplyHandOver } from './projects/reply-handover';
import { connectLaneA } from './stores/lane-a'; // P5 O9 M5
import { connectSheets } from './stores/sheet'; // the question sheet's C3 M2
import { connectTaskBoard } from './stores/task-board'; // the Task Board's B3 M2
import { connectInboxMessages } from './inbox/messages-store';
import { connectInboxWaiting } from './inbox/waiting';
import { connectOtherMacs } from './task-board-app/other-macs'; // the hosted store's H8
import { openTaskBoard } from './main/task-board'; // the Task Board's B3 M3
import { windowBoardTasks } from './task-board-app/session-tasks';
import { connectLanded } from './known/landed-feed';
import { linkBoardTasks } from './transcript/view/markdown/task-mentions';
import { connectRemoteLaneA } from './lane-a/remote-connect'; // P5 O9 M9
import { connectRemoteLaneB } from './lane-b/remote-connect'; // P5 O7 M2
import { connectHubAccess } from './stores/hub-access'; // P5 O7 M2
import { connectLocalOwner } from './stores/local-owner'; // P5 O8 M5b
import { connectOrgEnroll } from './stores/org-enroll'; // 2026-12-01: Add machine… in the machine menu
import { connectSshAdd } from './stores/ssh-add'; // board 934: the run over SSH and the links, for the picker, its sheet and the Org page
import { connectUpkeep } from './stores/upkeep';
import { connectPolicies } from './stores/policies'; // P5 O8 M6b
import { connectReaderGrades } from './sessions/share/reader-connect'; // board 525
import { queryClient } from './ipc/query';
import { connectActions, connectKeys } from './keymap/dispatcher';
import { connectEditClaimants } from './keymap/edit-claimants'; // P4-B2 K6
import { connectVisits } from './keymap/visits'; // UX wave U6b-5a (M3): Back and Forward
import { connectTerminalAttach } from './tools/terminal/attach'; // UX wave U6b-5a (M2): Attach selection to chat
import { connectZoom } from './stores/zoom'; // UX wave U6b-5b: the window's zoom
import { connectVisibility } from './session/visibility';
import { connectWindowFocus } from './app/window-active'; // ticket 979
import { persistLayout } from './stores/layout-persist';
import { useSettings } from './stores/settings';
import { LookHost } from './look/LookHost'; // mod client repair, U6
import { usePeople } from './stores/people'; // P5 O8 M5
import { connectTriageUndo } from './triage/acts';
import { registerTriageActions } from './triage/menu-acts';
import { connectArchivedRest } from './sessions/archived-rest';
import { connectElsewhere } from './shell/elsewhere';
import { registerArtifactRemoval } from './shell/unsaved';
import { SnoozeMenuHost } from './triage/SnoozeMenu';
import { connectTriage } from './triage/store';
import { connectFleet } from './fleet-page/store';
import { useFleetView } from './fleet-page/view';
import { connectTakeHidden } from './sidebar/take-hidden';
import { useSidebarView } from './sidebar/view';
import { connectTranscript } from './transcript/shell'; // C6
// C8a start
import { registerSlot } from './app/slots';
import { connectPanelEvents } from './ipc/events';
import { connectPanelHost, registerPanelTool } from './panel/host';
import { PanelHost } from './panel/PanelHost';
import { adoptTerminals, terminalTool } from './tools/terminal';
// C8a end
// C7 start
import { ComposerAppKeys, connectComposer, connectInlineEdit, WidgetDialogHost } from './composer';
import { connectRequestCard } from './request-card';
import { connectStatusLine } from './statusline';
import { newSessionOn, openKnownSession } from './known';
import { DEFAULT_ACTIONS, registerTranscriptActions } from './transcript';
import { setHostActions, turnFileLinks } from './transcript/view/context'; // P3-F wave S (F14 review 2); UX wave U6b-4b
// C7 end
import { registerBlockedCalls } from './blocked-call'; // UX wave U1c
// C8c start
import { connectCodeEvents } from './ipc/events';
import { codeTranscriptActions, registerCodeTools, reviewTranscriptActions } from './tools/code';
import { registerTranscriptActions as registerCodeTranscriptActions } from './transcript';
// C8c end
// C10 start
import { registerSetupIntentHook } from './composer/setup-intent';
import { connectSessions } from './sessions/connect';
import { SessionDialogs } from './sessions/SessionDialogs';
import { useSetupIntent } from './sessions/useSetupIntent';
// C10 end
// P4-AGG M3
import { connectCatalogEvents } from './customize/discover/read';
import { connectSignInEvents } from './customize/connectors/sign-in';
// C8b start
import { connectAgentWorkEvents } from './ipc/events';
import { agentTranscriptActions, registerAgentTools } from './tools/agents';
import { registerPeersTool } from './tools/peers'; // Peers M2: beside the agent tools
import { connectPressedOn } from './sessions/pressed-on'; // RW10 G2
import { connectThreadStanding } from './sessions/thread-standing'; // Peers M3: the guard before a thread Peers showed is started
// C8b end
// C11 start
import { registerGatewayActions } from './gateway/actions';
import { connectDirectLogin } from './gateway/direct-login';
import { startRelayMonitor } from './gateway/relay-monitor';
import { GatewayDialogs } from './gateway/SwitchSheet';
import { sessionInfoTool } from './tools/session-info';
import { registerAllWidgets } from './widgets';
import { connectMonoFont, connectTranscriptWidth, registerSettingsTab } from './settings-tab';
// C11 end
// C12 start
import { BudgetSheets } from './budget/BudgetSheets';
import { connectBudget } from './budget/store';
import { connectQuitWait } from './lifecycle/quit-wait';
// C12 end
// W6 start
import { registerUsage } from './usage';
// W6 end
// E9 start
import { DictationKeys } from './composer';
// E9 end
// E5 start
import { EditorDialogs } from './tools/code';
// E5 end
// E1 start
import { mawsTranscriptActions } from './tools/maws/actions';
import { askSheetTool } from './tools/maws/ask/AskSheetTool';
import { connectAsks } from './tools/maws/ask/connect';
import { connectSheetRefusals } from './tools/sheet/not-applied'; // the hosted store's H8
import { openSheet, sheetTool } from './tools/sheet/SheetTool'; // the question sheet's C3 M4
import { connectPaneShows } from './tools/maws/panes/connect';
import { registerTranscriptActions as registerMawsTranscriptActions } from './transcript';
// E1 end
// E6 start
import { registerScmTool } from './tools/scm';
// E6 end
import { pullTool } from './pulls/PullTool';
import { readTool } from './transcript/far/ReadTool';
import { pageTools } from './pages/PageTab';
import { connectPageActions } from './pages/ways';
// E3 start
import { CommentComposerHost } from './side/CommentComposer';
import { connectSide, registerSidePane } from './side/register';
// E3 end
// E2 start
import { registerTranscriptActions as registerArtifactTranscriptActions } from './transcript';
// E2 end
// E10 start
import { connectSupervisorNotices } from './app/supervisor-notices';
// E10 end
// E4a start
import { browserTool } from './tools/browser/BrowserTool';
import { BrowserTab } from './tools/browser/BrowserTab';
import { connectBrowser } from './tools/browser/store';
// E4a end
// E4d start
import { connectBrowserComment } from './tools/browser/comment/connect';
import { CommentToggle } from './tools/browser/comment/CommentToggle';
import { openBrowserUrl } from './tools/browser/comment/actions';
import { registerChromeExtra } from './tools/browser/extras';
import { registerTranscriptActions as registerBrowserTranscriptActions } from './transcript';
// E4d end
// P5 O7 M3 start
import { terminals } from './terminal/registry';
// P5 O7 M3 end
import { openLinkInApp, openWebLink } from './tools/browser/local-link'; // UX wave U6b-4b
// E4b start
import { connectBrowserImport } from './tools/browser/import/store';
// E4b end
// cua #90 start
import { ProfileSheets } from './tools/browser/import/ProfileSheets';
// cua #90 end
// E4c start
import { openBrowserTab } from './tools/browser/agent/actions';
import { connectBrowserActivity } from './tools/browser/agent/activity'; // E13
import { connectBrowserAgent } from './tools/browser/agent/connect';
import { registerTranscriptActions as registerBrowserAgentTranscriptActions } from './transcript';
// E4c end
// P3-L start
import { openArtifactTab, showOpenArtifactTab, undeleteSessionArtifact } from './library/actions'; // P3-F wave S (F14); UX wave U6d: showOpenArtifactTab; UX wave U10b: undeleteSessionArtifact
import { artifactsTool, openArtifactInPanel } from './tools/artifacts/ArtifactsTool';
import { registerByteViewers } from './tools/artifacts/viewers/register';
import { Library } from './library/Library';
import { connectLibrary } from './library/store';
// P3-L end
// P3-B start
import { registerDocumentEditor } from './tools/document';
// P3-B end
// P3-D start
import { DOCUMENT_DESIGN_SYSTEM } from './artifacts/design-system/documents';
import { registerDesignSystemEditor } from './artifacts/design-system/editor';
import { DesignSystemHostProvider } from './artifacts/design-system/provider';
import { provideDocumentDesignSystem } from './tools/document/design-system';
// P3-D end
// P3-C start
import { registerPresentationEditor } from './tools/presentation';
// P3-C end
// P3-E start (E1 M3; E2 M3)
import { registerDesignEditor } from './tools/design';
import { registerDashboardEditor } from './tools/dashboard';
// P3-E end
// P4-B5 start
import { connectDelivery } from './delivery/store';
import { connectIntents } from './intents/connect'; // RW6
import { connectStarts } from './sessions/start-chat';
import { connectRemoteSurfaces } from './artifacts/remote-surfaces'; // P5 O7 M5c
import { SendToHost } from './delivery/SendToSheet';
import { ProjectActSheet } from './sidebar/ProjectActSheet'; // the project registry's M12: maws aimed at another machine
// P4-B5 end

// C10 start: C7's composer binds an unstarted session's chips and Send through C10's hook; registered at module load,
// before any composer renders, so the function the composer calls as a hook is fixed for the page's life (C7's rule)
registerSetupIntentHook(useSetupIntent);
// C10 end
// P3-D start: D's apply API for B's document page (the P3 spec's Decision Log 61): the page calls its `systemFor` as a hook,
// so it is provided at module load, before any page renders, and fixed for the page's life (C7's rule, as C10's above)
provideDocumentDesignSystem(DOCUMENT_DESIGN_SYSTEM);
// P3-D end
// P3-F wave S (F14 review 2): the actions a Markdown surface outside any Transcript reads (the Side tool's answer, the ask
// sheet's previews, the Code tool's preview, a plugin surface) open an artifact link's main tab, so its chip works there;
// at module load, before any surface renders
setHostActions({ ...DEFAULT_ACTIONS, openArtifactTab });
turnFileLinks(true); // UX wave U6b-4b (decision 17): the window draws a `file:` link with an empty host as a path link; the desk does not
linkBoardTasks(windowBoardTasks); // a task's number in the assistant's words opens the task; the desk, which has no board of this machine, links none

export function App() {
  useEffect(() => useSettings.getState().connect(), []);
  useEffect(() => connectShell(), []); // C5: sessions, attention and layout, app-wide
  useEffect(() => connectReaderGrades(), []); // establish whose New chats to show before taking starts and messages
  useEffect(() => connectIntents(ipc), []); // RW6: the messages on their way, their lines and their ends
  useEffect(() => connectReplyHandOver(ipc), []); // RW10 G3: a reply not sent, in the composer of the session once it is opened
  useEffect(() => connectStarts(ipc), []); // RW9 F6: the chats that are starting on other machines, brought in as they are there
  useEffect(() => connectLaneA(), []); // P5 O9 M5: the terminal sessions MAWS drives through their sminos bridges
  useEffect(() => connectSheets(ipc), []); // the question sheet's C3 M2: this machine's sheets, in lane A's order
  useEffect(() => connectTaskBoard(ipc), []); // the Task Board's B3 M2: this machine's board, for the Inbox and its board
  useEffect(() => connectInboxWaiting(), []); // the Inbox: what waits, and what was said, for its row and its page
  useEffect(() => connectInboxMessages(ipc), []);
  useEffect(() => connectOtherMacs(ipc), []); // the hosted store's H8: the tasks of the person's other Macs, for the same two
  useEffect(() => connectSheetRefusals(), []); // H8: an answer to another Mac's question that was not applied, told once
  useEffect(() => connectRemoteLaneA(), []); // P5 O9 M9: other machines' terminal sessions: their rows' opener, their cards
  useEffect(() => connectRemoteLaneB(), []); // P5 O7 M2: other machines' lane B sessions: their rows' opener, their panes' reads (after connectShell)
  useEffect(() => connectHubAccess(), []); // P5 O7 M2 (A2): the sidebar's "Hub unreachable"
  useEffect(() => connectPolicies(), []); // P5 O8 M6b: each machine's sessions' reach, for the rows' marks (after connectHubAccess)
  useEffect(() => connectLocalOwner(), []); // P5 O8 M5b: this Mac's one owner, for Add owner on its own sessions
  useEffect(() => connectOrgEnroll(), []); // 2026-12-01: whether this Mac may enroll a machine, for the machine menu's Add machine…
  useEffect(() => connectUpkeep(), []); // RW11 H5: what may be done to the other machines' MAWS over SSH, and what runs
  useEffect(() => connectSshAdd(), []); // board 934: ssh.add.status, followed
  useEffect(() => persistLayout(ipc), []); // C5: changed layout keys back to main
  useEffect(() => connectVisits(), []); // UX wave U6b-5a (M3): the record of places Back and Forward walk, from the hydrated layout
  useEffect(() => connectTerminalAttach(), []); // UX wave U6b-5a (M2): Attach selection to chat, while a terminal holds the keyboard
  useEffect(() => connectZoom(), []); // UX wave U6b-5b: the window's zoom, its three acts and the line that says the size
  useEffect(() => registerShellActions(), []); // C5: the frame's action handlers
  useEffect(() => connectAttention(), []); // C5: ⌘⇧J, notification clicks and the fallback toast
  useEffect(() => connectChannelAction(), []); // U11a M5: View › Project channel, while the tab in front has a project with a channel
  useEffect(() => connectPluginToasts(), []); // R1: a plugin's toast, for a session this window shows
  useEffect(() => connectEngineSurface(), []); // R2: the engine's drawings re-asked when it invalidates them
  useEffect(() => connectSurfaceAsks(), []); // R2: a plugin's copy and prompt requests, answered by this window
  useEffect(() => connectModAsks(), []); // the mod client repair's U4: its asks for the selection and a view
  useEffect(() => connectPluginPanes(), []); // R2: a plugin's panes as panel tabs, from the engine's roster
  useEffect(() => connectKeys(), []); // C5: renderer-sink chords, bound to the element that holds focus
  useEffect(() => connectActions(), []); // C5: menu actions in, the enabled set out
  useEffect(() => connectEditClaimants(), []); // P4-B2 K6: Edit ▸ Undo and Redo, the focused editor's or native
  useEffect(() => connectScenarioSessionCreator(), []); // C5: the stub's session creator in launch mode scenario
  useEffect(() => connectWindowFocus(), []); // ticket 979: this window's native focus, which the in-app browser does not take
  useEffect(() => connectVisibility(), []); // C5: which sessions are on screen, for the unread rule
  useEffect(() => connectTranscript(), []); // C6: the transcript slot and its path chips' file tabs
  useEffect(() => connectCatalogEvents(), []); // P4-AGG M3: Discover's reads stale on catalog.changed, shown or not
  useEffect(() => connectSignInEvents(), []); // P4-AGG M4: a connector's sign-in, heard whatever the page shows
  // C8a start: the panel host into C5's slot, and its store-driven transitions (the hydration barrier, reconciliation,
  // the collapse focus). Below `persistLayout` on purpose: the barrier writes inside the hydration notification, and
  // persistence must already be subscribed to hear it.
  useEffect(() => {
    registerSlot('panelHost', PanelHost);
    return connectPanelHost();
  }, []);
  useEffect(() => connectPanelEvents(), []); // the summary's git.changed and fs.workflowChanged
  useEffect(() => void usePeople.getState().load(), []); // P5 O8 M5: the sidebar's People toggles, read once
  useEffect(() => connectTriage(ipc), []); // the attention sidebar: what the person did with each session
  useEffect(() => connectFleet(ipc), []); // the teams, their channels, and where the person put a session
  useEffect(() => connectTriageUndo(), []);
  useEffect(() => registerTriageActions(), []);
  useEffect(() => connectArchivedRest(), []); // session tabs, 2026-12-22
  useEffect(() => connectElsewhere(), []);
  useEffect(() => registerArtifactRemoval(), []);
  useEffect(() => connectTakeHidden(ipc), []); // what an earlier build hid from its sidebar, once, as snoozed
  useEffect(() => void useSidebarView.getState().load(), []); // how the person left the sidebar
  useEffect(() => void useFleetView.getState().load(), []);
  // Tool registration is the panel host's line (ruling O2). Never unregistered: a registration's disposer closes the
  // tool's tabs, which StrictMode's effect replay would do on every mount.
  useEffect(() => {
    registerPanelTool(terminalTool); // C9's Terminal
    // After a renderer reload the PTY host still runs the shells of the restored Terminal tabs: re-adopt them. A tab
    // restored before this answers waits for it (`ensureTerminal`), so it reattaches rather than starting a second shell.
    void adoptTerminals();
  }, []);
  // C8a end
  // C7 start: the X4 card in C5's requestCard slot (docked, card, hover) and C6's transcript request slot (inline)
  useEffect(() => connectRequestCard(), []);
  useEffect(() => connectStatusLine(), []); // the shared ClaudeUsage read, app-wide
  useEffect(() => connectComposer(), []); // the composer in C5's composer slot
  useEffect(() => connectInlineEdit(), []); // W3 (B6): a bubble's Edit, and a blocked prompt's Edit prompt (W1), edit the bubble in place
  // C7 end
  useEffect(() => registerBlockedCalls(), []); // UX wave U1c: "Approve and retry" under a call auto mode blocked
  // C8c start: Review, Files, the file viewer and the diff tab, registered once and never unregistered, as C8a's block
  // does (a registration's disposer closes the tool's tabs); main's files.changed; and the transcript's two callbacks
  // (K3), registered after C6's `connectTranscript` so they win over its file-tab default.
  useEffect(() => {
    registerCodeTools();
  }, []);
  useEffect(() => connectCodeEvents(), []);
  useEffect(() => registerCodeTranscriptActions(codeTranscriptActions), []);
  useEffect(() => registerCodeTranscriptActions(reviewTranscriptActions), []); // UX wave U5b-2: the chip of a commit's comment opens Review
  // C8c end
  // C10 start: the setup store and C5's tab retention at once (before hydration's snapshots answer); in launch mode
  // `index`, the newSession slot, the session creator, the close guard, the unstarted title and the session actions
  useEffect(() => connectSessions(), []);
  // C10 end
  // C8b start: the agent tools (Subagents, Background work and the Log). Registration is never undone (a registration's
  // disposer closes the tool's tabs, which StrictMode's effect replay would do); the transcript's subagent rows open
  // Subagents (a workflow's, Background work) and its "Open full log" opens the Log (openFullLog); a task list changed
  // on disk refreshes its checklist.
  useEffect(() => registerAgentTools(), []);
  useEffect(() => registerPeersTool(), []); // Peers M2 (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §6): after Agents
  useEffect(() => connectPressedOn(), []); // RW10 G2: what a press on another machine's session was made on goes with it
  useEffect(() => connectThreadStanding(), []); // Peers M3 (§9): the command client asks where a thread Peers showed stands before starting it
  useEffect(() => registerTranscriptActions(agentTranscriptActions), []);
  useEffect(() => registerTranscriptActions({ known: { open: openKnownSession, newSessionOn } }), []); // the sessions and machines a row names
  useEffect(() => connectAgentWorkEvents(), []);
  // C8b end
  // C11 start: Settings… and Open ClaudeUsage in the action table (W6: Usage is the usage popover's); the relay
  // monitor's app-wide banner while a routed session is live; a widget for every name of the slash palette
  useEffect(() => registerGatewayActions(), []);
  useEffect(() => startRelayMonitor(), []);
  useEffect(() => registerAllWidgets(), []);
  // M4: a Direct session's login from every get_status answer (W2: the routing footer left with the status line; the
  // route and its switch are Session info's)
  useEffect(() => connectDirectLogin(queryClient), []);
  // Session info in the panel's "+" menu, registered once and never unregistered, as C8a's block does
  useEffect(() => {
    registerPanelTool(sessionInfoTool);
  }, []);
  // M5: the Settings tab in C5's slot (W6: the Accounts tab retired into the top bar's usage popover), and
  // appearance.monoFont as the root --font-mono override
  useEffect(() => {
    registerSettingsTab();
  }, []);
  useEffect(() => connectMonoFont(), []);
  useEffect(() => connectTranscriptWidth(), []); // W2: appearance.transcriptWidth as the root --measure
  // C11 end
  // C12 start: the engine host's memory budget (Session info's line, Settings' default) and its app-wide banner
  useEffect(() => connectBudget(), []);
  useEffect(() => connectQuitWait(), []); // M4: Quit when idle's banner while main holds the quit
  // C12 end
  // W6 start: the top bar's usage pill and its popover, the copy of ClaudeUsage's panel (E1), and the Usage action
  useEffect(() => registerUsage(), []);
  // W6 end
  // E1 start: the maws tool server's renderer side: a pane `show_pane` asks for, opened by a window that knows the
  // session; the capsule's and the delivery row's actions (the Question sheet, Open externally, Reveal in Finder)
  useEffect(() => connectPaneShows(), []);
  useEffect(() => registerMawsTranscriptActions(mawsTranscriptActions), []);
  // M4: the Question sheet, registered once and never unregistered (C8a's rule above), and the live asks that feed its
  // store (UX wave U1b: an ask opens no sheet; the person opens it)
  useEffect(() => {
    registerPanelTool(askSheetTool);
  }, []);
  useEffect(() => connectAsks(), []);
  useEffect(() => connectLanded(), []); // tool rows: how a pull request or a task a row names stands now
  // The question sheet's C3 M4: the side sheet beside it, registered once and never unregistered (C8a's rule above), and
  // the one way a person's act shows it (a row's Open, a line of the "Waiting for you" card, a notice, a sidebar row that waits)
  useEffect(() => {
    registerPanelTool(sheetTool);
  }, []);
  useEffect(() => registerMawsTranscriptActions({ openSheet }), []);
  // The Task Board's B3 M3: every task's line opens this machine's board at the task, through the one opener
  useEffect(() => registerMawsTranscriptActions({ openTaskBoard }), []);
  // E1 end
  // E6 start: the Source control tool in the panel's "+" menu (and `show_pane`'s `source-control`), registered once and
  // never unregistered, as C8a's block does
  useEffect(() => {
    registerScmTool();
  }, []);
  // E6 end
  useEffect(() => void registerPanelTool(pullTool), []); // a pull request as a tab of a session's space
  useEffect(() => void registerPanelTool(readTool), []); // RW10: a conversation no session is in, to be read
  useEffect(() => pageTools.forEach((tool) => void registerPanelTool(tool)), []); // the sidebar's pages as tabs
  useEffect(() => connectPageActions(), []);
  // E3 start: side threads (E3 execution document, M3): the Side pane, registered once and never unregistered (C8a's
  // rule above); the comment composer in E5's seam and the transcript's summary-row Open
  useEffect(() => {
    registerSidePane();
  }, []);
  useEffect(() => connectSide(), []);
  // E3 end
  // E2 start: the panel tool registered once and never unregistered (C8a's rule above); the transcript's artifact row
  // and a delivered file's name open it. P3-L (M6b): the Artifacts tool, E2's Deliverables tool and its main tab gone.
  useEffect(() => {
    registerPanelTool(artifactsTool);
  }, []);
  useEffect(() => registerArtifactTranscriptActions({ openArtifact: openArtifactInPanel, openArtifactTab, showOpenArtifactTab, undeleteArtifact: undeleteSessionArtifact }), []); // P3-F wave S (F14): openArtifactTab, an artifact link's ⌘-click; UX wave U6d: showOpenArtifactTab, the main tab a mention's click shows when one holds the artifact; UX wave U10b: undeleteArtifact, the delete row's Undo
  // E2 end
  // E10 start: the supervisor's update and incompatibility banners and its crash toast, from main's host.status; this
  // connects the hosts store app-wide (Diagnostics and Settings read it too)
  useEffect(() => connectSupervisorNotices(), []);
  // E10 end
  // E4a start: the Browser tool and its main tab, registered once and never unregistered (C8a's rule above), and the
  // window's mirror of main's browser tabs (the list, then its events)
  useEffect(() => {
    registerPanelTool(browserTool);
    registerSlot('browserTab', BrowserTab);
  }, []);
  useEffect(() => connectBrowser(), []);
  // E4a end
  // E4d start: comment mode (E4d execution document, M3): the chrome's Comment toggle in E4a's extras slot, and main's
  // comment-mode events (the toggle's store; a pick opens E3's composer through E5's seam); the transcript's page-element
  // chip opens its page in the in-app browser
  useEffect(() => registerChromeExtra(CommentToggle), []);
  useEffect(() => connectBrowserComment(), []);
  useEffect(() => registerBrowserTranscriptActions({ openBrowserUrl }), []);
  // E4d end
  // P5 O7 M3 start (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "Forwarding"): a loopback link out of another
  // machine's session, in its transcript or its terminal, opens in the in-app browser through a forwarded port; any other
  // link opens as before (main told the session's machine). UX wave U6b-4b (R3): and a loopback http(s) link of a session
  // on this Mac opens in its in-app browser, unless ⌘ was held in a transcript (tools/browser/local-link.ts)
  useEffect(() => registerBrowserTranscriptActions({ openExternal: openWebLink }), []);
  useEffect(() => terminals.forwardLinksWith(({ appSessionId, machine }, url) => openLinkInApp(appSessionId, url, { machine })), []);
  // P5 O7 M3 end
  // E4b start: the Chrome profile import's mirror (the run's progress and end, the imported records), app-wide so a run
  // that ends with no sheet mounted still makes its profile the active one
  useEffect(() => connectBrowserImport(), []);
  // E4b end
  // E4c start: the browser action rows' Open tab (E4c execution document, Design §10; the rows of journals written before
  // the browser tools left, P1 A-54); the Browser tool following the agent (restored for cua's leases, A-54 amended)
  useEffect(() => connectBrowserActivity(), []); // E13: what an agent did through cua, for the transcript's rows
  useEffect(() => registerBrowserAgentTranscriptActions({ openBrowserTab }), []);
  useEffect(() => connectBrowserAgent(), []);
  // E4c end
  // P3-L start: the library store reads main's index again at every committed change (`library.changed`), and the
  // `artifact` tab kind's handlers
  useEffect(() => connectLibrary(), []);
  useEffect(() => registerSlot('artifactsLibrary', Library), []); // the Artifacts tab's library, in P3-G's slot
  useEffect(() => registerByteViewers(), []); // M5b: the html and file viewers on maws-artifact:, and their frames' console
  // P3-L end
  // P3-B start: the document kind's editor in L's registry (the panel's Artifacts tool and an `artifact` main tab)
  useEffect(() => registerDocumentEditor(), []);
  // P3-B end
  // P3-D start: the Design System page as the `design_system` kind's editor in L's registry (the library's tab and the
  // panel's Artifacts tool mount it)
  useEffect(() => registerDesignSystemEditor(), []);
  // P3-D end
  // P3-C start: the deck editor as the `presentation` kind's editor in L's registry (the library's tab and the panel's
  // Artifacts tool mount it)
  useEffect(() => registerPresentationEditor(), []);
  // P3-C end
  // P3-E start: the dashboard editor as the `dashboard` kind's editor in L's registry (B's document body with E's charts,
  // the Datasets action and the source sheet; docs/doperpowers/plans/2026-10-16-p3-e2-dashboard.md M3)
  useEffect(() => registerDashboardEditor(), []);
  // the design workbench as the `design` kind's editor in L's registry (E1 M3; the library's tab and the
  // panel's Artifacts tool mount it)
  useEffect(() => registerDesignEditor(), []);
  // P3-E end
  useEffect(() => connectDelivery(), []); // P4-B5: main's Send to receipts, for the headers and the library's rows
  useEffect(() => connectRemoteSurfaces(), []); // P5 O7 M5c: what each other machine doesn't offer, for O4's surfaces there

  return (
    <QueryClientProvider client={queryClient}>
      {/* P3-D start: every design-system consumer reaches the store through the window's ArtifactHost */}
      <DesignSystemHostProvider>
      {/* P3-D end */}
      {/* mod client repair, U6: the window's theme, and the look of the session in front over it; before what it colours */}
      <LookHost />
      <Shell />
      {/* C7 start: the one app-level ⌘. and ⌘L, resolving the focused pane's session */}
      <ComposerAppKeys />
      {/* W3 (C6): the slash widgets' floating dialog */}
      <WidgetDialogHost />
      {/* C7 end */}
      {/* C10 start: the small sheets (rename, fork, archive, delete, cleanup, archived sessions) */}
      <SessionDialogs />
      <SnoozeMenuHost />{/* the attention sidebar */}
      {/* C10 end */}
      {/* C11 start: the route switch's confirm and pickDirectModel's dialog */}
      <GatewayDialogs />
      {/* C11 end */}
      {/* C12 start: the memory budget's blocked sessions and stop sheets */}
      <BudgetSheets />
      {/* C12 end */}
      {/* E9 start: dictation's one controller, for the composer microphone's clicks and the composer.dictate hold once bound */}
      <DictationKeys />
      {/* E9 end */}
      {/* E5 start: the editor's close sheet (registerEditor's guard, registered by C8c's registerCodeTools) */}
      <EditorDialogs />
      {/* E5 end */}
      {/* E3 start: the comment composer's sheet, opened through E5's seam */}
      <CommentComposerHost />
      {/* E3 end */}
      {/* cua #90: the profile popover's Re-import this profile…, the removal's then the import's sheet */}
      <ProfileSheets />
      {/* P4-B5: the Send to sheet, from an editor header's Send to or a library row's Export menu */}
      <SendToHost />
      {/* the project registry's M12: the confirmation of a maws command aimed at another machine */}
      <ProjectActSheet />
      {/* P3-D start */}
      </DesignSystemHostProvider>
      {/* P3-D end */}
    </QueryClientProvider>
  );
}
