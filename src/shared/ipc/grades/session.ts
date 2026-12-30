// OX9 grades of `session.*` (`../grades.ts`; M4's rubric in docs/doperpowers/plans/2026-10-27-p5-o1-seams.md).
import type { CommandGrades, GradeSpec } from '../grades';

// Text written into the session's input, or released into it from the queue: a slash command is graded by its effect
// (RL §5.5, indirect paths included).
const words = { floor: 'converse', byEffect: true } as const satisfies GradeSpec;

export const grades = {
  // lifecycle and state
  'session.launch': 'spawn',
  'session.status': 'view',
  'session.events': 'view',
  'session.open': 'view', // RW5
  'session.content': 'view',
  'session.recentContent': 'view',
  'session.earlier': 'view',
  'session.tally': 'view',
  'session.stop': 'manage',
  'session.pendingRequest': 'view',
  'session.pendingItems': 'view', // P5 O10 M8: the broker's items, as `session.pendingRequest` reads one
  'session.fates': 'manage', // RW10 G7: the owner's alone, which no share gives: who may read a conversation is told nothing of what its recipients do
  'session.fates.follow': 'manage',
  'session.capabilities': 'view', // P5 O5 M5: what the session's agent can do on its machine (OX9)
  'session.catalog': 'view',
  // the composer
  'session.send': words,
  'session.steer': words,
  'session.queue.hold': 'converse',
  'session.queue.list': 'view',
  'session.queue.edit': words,
  'session.queue.remove': 'converse',
  'session.queue.promote': words, // writes a queued entry as a user message
  'session.queue.setPaused': words, // unpausing releases the queued entries
  'session.interrupt': 'converse',
  'session.answer': { floor: 'converse', byEffect: true }, // a question takes converse, a permission approve
  'session.bash': 'shell', // `!`: a shell command run on the machine (RL §5.5's policy: no arbitrary shell)
  'session.memoryAppend': { floor: 'manage', byEffect: true }, // `#`: a project or path file; the user's memory is machine-wide
  // mutations
  'session.setPermissionMode': 'manage',
  'session.setModel': 'converse',
  'session.setEffort': 'converse',
  'session.setThinking': 'converse',
  'session.addDirectory': 'manage',
  'session.applyDirectory': 'internal',
  'session.applyFlagSettings': { floor: 'manage', byEffect: true }, // graded by the settings it applies (no arbitrary flags)
  'session.stopTask': 'converse',
  'session.rewind': 'manage',
  'session.rewindFiles': 'manage',
  'session.setCwd': 'manage',
  'session.renameSession': 'manage',
  'session.setKeep': 'manage', // P5 O2 M2: the Keep running mark changes when a session may be released
  'session.generateTitle': 'manage',
  'session.reloadPlugins': 'manage',
  'session.mcpReconnect': 'converse',
  'session.mcpToggle': 'manage',
  'session.sideQuestion': 'converse',
  'session.operations': 'view', // P5 O7 M8: an operation's outcome, the completion `session.operation` carries
  // structured reads
  'session.getUsage': 'view',
  'session.getContextUsage': 'view',
  'session.getSettings': 'view',
  'session.listPermissionRules': 'view',
  'session.getHooksListing': 'view',
  'session.getMemoryDialog': 'view',
  'session.getSkillsDialog': 'view',
  'session.getSandboxDialog': 'view',
  'session.getWorkspaceDiff': 'view',
  'session.exportConversation': 'view',
  'session.getStatus': 'view',
  'session.mcpStatus': 'view',
  'session.listModels': 'view',
  'session.getSessionCost': 'view',
  'session.getBinaryVersion': 'view',
  // the index's records, projects and drafts
  'session.search': 'view', // hits carry transcript snippets: the endpoint keeps the sessions the caller views
  'session.list': 'list',
  'session.get': 'view',
  'session.terminalRecord': 'view',
  'session.terminalDraft.get': 'view',
  'session.terminalDraft.set': 'converse',
  'session.update': { floor: 'view', byEffect: true }, // unread, lastSeen and pinned at the floor; title and archived take manage
  'session.reader.update': 'list', // P5 O8 M6a (Interfaces §P): the caller's own reading, which reveals nothing of the session
  'session.projects.list': 'list', // the endpoint keeps the folders of the sessions the caller may list, unless they own the machine or may start work there
  'session.projects.add': 'spawn',
  'session.projects.update': 'machine-admin',
  'session.projects.remove': 'machine-admin',
  'session.projects.addFolder': 'spawn',
  'session.projects.resolve': 'list', // the project registry (Interfaces §G)
  'session.projects.link': 'machine-admin',
  'session.projects.relocate': 'machine-admin',
  'session.drafts.get': 'view',
  'session.drafts.set': 'converse',
  'session.replay.start': 'spawn',
  'session.replay.launch': 'spawn',
  'session.replay.control': 'manage',
  'session.replay.fixtures': 'spawn',
  'session.digests': 'list',
  'session.setVisible': 'view',
  'session.launchMode': 'list',
  'session.appEvents': 'view',
  'session.history.list': 'view',
  'session.history.append': 'converse',
  // setup, start and the record's actions
  'session.trust.check': 'spawn',
  'session.forget': 'manage',
  'session.create': 'spawn',
  'session.intent.get': 'view',
  'session.intent.list': 'list',
  'session.intent.patch': 'spawn',
  'session.intent.release': 'spawn',
  'session.intent.discard': 'spawn',
  'session.intent.resolveWorktree': 'spawn',
  'session.intent.prestart': 'spawn', // ticket 851, M3: it starts an engine, as the start it prepares does
  'session.intent.prestart.withdraw': 'spawn',
  'session.start': 'spawn',
  'session.fork': 'spawn',
  'session.archiveOlder': 'manage',
  'session.archive': 'manage',
  'session.takeOverPane': 'spawn',
  'session.takeOver': 'spawn',
  'session.worktree.preview': 'manage',
  'session.worktree.remove': 'manage',
  'session.delete': 'manage',
  'session.rename': 'manage',
  'session.revealPath': 'view',
  'session.deletions.list': 'manage',
  'session.deletions.keep': 'manage',
  'session.deletions.preview': 'manage',
  // R2: the engine's remote surface
  'session.ui.render': 'view',
  'session.ui.renderSite': 'view', // UX wave U2b: as session.ui.render
  // press, input and select run the plugin callback the caller names, a submission included, which may execute or
  // manage: the endpoint classifies the target or refuses it
  'session.ui.press': { floor: 'converse', byEffect: true },
  'session.ui.input': { floor: 'converse', byEffect: true },
  'session.ui.select': { floor: 'converse', byEffect: true },
  'session.ui.focus': 'view',
  'session.ui.scroll': 'view',
  'session.ui.panes': 'view',
  'session.ui.paneShow': 'converse',
  'session.ui.paneFocus': 'converse',
  'session.ui.close': 'converse',
  'session.ui.promptEdit': { floor: 'converse', byEffect: true }, // a text edit at the floor; a keyed edit is forwarded with what it triggers unknown
  'session.ui.answer': 'converse', // the attached surface's copy and prompt read, fill and suggest answers; nothing executes
  // the mod client repair's U2
  'session.ui.held': 'view',
  'session.ui.claimNotification': 'converse', // takes it from every other window
  'session.ui.reply': 'converse', // as session.ui.answer
  'session.ui.draftEdit': { floor: 'converse', byEffect: true }, // as session.ui.promptEdit
  'session.ui.clientModule': 'view',
  'session.ui.clientPress': { floor: 'converse', byEffect: true }, // as session.ui.press; so is a message, which runs the plugin's hook
  'session.ui.clientMessage': { floor: 'converse', byEffect: true },
  'session.ui.clientFault': 'converse',
  'session.reloadSkills': 'manage',
  'session.steer.cancel': 'converse',
  'session.steer.sendNow': 'converse', // UX wave U4a (decision 4): carries no content; ends the running turn, as session.interrupt may
  'session.send.waking': { floor: 'converse', byEffect: true }, // RW10 G2: as session.send
  'session.send.waited': 'converse', // RW6: text alone, no command and no shell input (the endpoint and the engine host refuse them)
  'session.tellAgent': 'converse', // the direct tell: the person's words to an agent of the session, as the relay's steer is
  'session.promptHistory': 'view',
  'session.observedFacts': 'view',
  'session.acquire': { floor: 'converse', byEffect: true }, // joins a ready or starting session; a resume relaunches it
  'session.recentTurns': 'view',
  'session.spawn': 'spawn', // P5 O7 M4: a lane B session started here at another machine's request (the endpoint's spawn guard over its args)
  // main-only
  'session.mcpAuthenticate': 'internal',
  'session.mcpOAuthCallback': 'internal',
  'session.opening': 'internal', // RW5
  'session.follow': 'internal', // P5 O3-D: a local client's streams on the services front; a remote device's are plane B's
  'session.visible': 'internal', // P5 O3-D: the mirror's snapshot
  'session.engineStatuses': 'internal', // P5 O3-D M5b fix round 6: the mirror's snapshot of a scenario's statuses
  'session.point': 'internal', // RW6: the endpoint's read, which it states to a session's readers itself
  'session.summaries': 'internal', // RW10 G3: the endpoint's read for its `summaries` feed, which cuts it to each reader
  'session.prestart': 'internal', // ticket 851, M2: the spine's, through its engine-host link
  'session.prestart.withdraw': 'internal',
  'session.prestart.release': 'internal',
} as const satisfies CommandGrades<'session'>;
