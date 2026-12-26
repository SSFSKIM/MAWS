// The spine's commands as its root registers them through its bus (P5 O3-C's D32 list after the lane A fold; P5 O3-E: with
// the checkouts; P5 O4: with the connectors and delivery, the library's reads and the catalog's machine half), pinned by src/services/spine-root.test.ts and served by mawsd's services front (P5 O3-D M2,
// src/mawsd/daemon-spine.test.ts), sorted.
export const SPINE_COMMANDS = [
  // P5 O4 M2 (docs/doperpowers/plans/2026-10-31-p5-o4-services.md, Interfaces §C): the connectors, their sign-in and
  // delivery, composed after the checkouts (CONNECTORS_COMMANDS below), interleaved here in sorted order
  'artifacts.connectorGrants', 'artifacts.grantConnectorTool', 'artifacts.revokeConnectorTool',
  'attention.acknowledge', 'attention.list', 'attention.request', 'attention.snapshot' /* the question sheet's C6.1: the endpoint's */,
  'catalog.engine', 'catalog.engineRefresh', // P5 O4 M3: the catalog's machine half (LIBRARY_CATALOG_COMMANDS below)
  'channel.history', // P5 O8 M7b: the project channel's journal, composed with the owner channel while the run holds spine.lock
  'connectors.adoptGrant', 'connectors.call', 'connectors.callback' /* P5 O7 M5c */, 'connectors.close', 'connectors.connect', 'connectors.declare', 'connectors.disconnect', 'connectors.open',
  'connectors.reconnect', 'connectors.refresh', 'connectors.servers', 'connectors.signIn', 'connectors.signInCancel', 'connectors.signInDynamicServer' /* UX wave U11a M8 */, 'connectors.signInServer', 'connectors.unwatch',
  'connectors.visibility', 'connectors.watch', 'connectors.windowShown',
  'delivery.cancel', 'delivery.connect', 'delivery.deliver', 'delivery.receipts', 'delivery.send' /* P5 O7 M5c: on the machine */, 'delivery.status',
  // P5 O3-E M2 (docs/doperpowers/plans/2026-10-30-p5-o3-e-checkout.md, Interfaces §C, D4): the checkouts, the root's last
  // parts (CHECKOUTS_COMMANDS below), interleaved here in sorted order
  'files.admit', 'files.chooseOutside', 'files.follow' /* UX wave U6b-4c */, 'files.grant', 'files.list', 'files.listOutside', 'files.openExternal', 'files.read', 'files.readOutside', 'files.readResolved', 'files.readUploads', 'files.reveal', 'files.unwatch', 'files.upload', 'files.watch', 'files.write', 'files.writeOutside', // UX wave U6e: files.grant, files.writeOutside; U6f: files.readOutside, files.listOutside, files.chooseOutside
  'git.branchCommits', 'git.branches', 'git.changesSince', 'git.commitDiff', 'git.diff', 'git.log', 'git.lsFiles', 'git.status', 'git.unwatch', 'git.watch', // UX wave U5b-2: the three reads
  'git.worktree.add', 'git.worktree.branch', 'git.worktree.deleteBranch', 'git.worktree.list', 'git.worktree.remove', 'git.worktree.status',
  // P5 O9's lane A driver (O3 Decision Log 13): composed only while the run holds spine.lock, with no intercept or tap
  'laneA.accepted', 'laneA.answer', 'laneA.btw', 'laneA.catalog', 'laneA.command', 'laneA.compact', 'laneA.interrupt', 'laneA.list', 'laneA.media', 'laneA.model',
  'laneA.read', 'laneA.send', 'laneA.state', 'laneA.stopAgent', 'laneA.stopTask', 'laneA.tell', 'laneA.unwatch', 'laneA.watch',
  'library.content', // P5 O4 M3: the library's reads of a stored file (LIBRARY_CATALOG_COMMANDS below)
  'library.fileLinkedPaths', 'library.get', 'library.list', // P5 O3-D M5b: files' admission read, for main's mirror
  'library.openExternally', 'library.read', 'library.reveal', // P5 O4 M3
  'library.spaces',
  'machine.folders.list', // P5 O7 M9: the remote setup's folder list (src/services/machine/folders.ts)
  'machine.op', 'machine.opQuery', // P5 O3-D M4: the services' operation ledger, opened only while the run holds spine.lock
  'machine.setupTrust', // P5 O7 M9: its guarded trust read (src/services/machine/setup.ts), with the session service
  'machineSettings.get', 'machineSettings.set', // P5 O3-D M5b (Interfaces §G): the machine half, for main's settings mirror
  'messages.list', 'messages.overview', 'messages.read', 'messages.reply', // the Inbox
  'mods.list', 'mods.setFoldSummaries' /* UX wave U2b M4 */, 'mods.setSessionOverride',
  'ownerChannel.answered', 'ownerChannel.cancel', 'ownerChannel.folds' /* UX wave U2b M4 */, 'ownerChannel.markRead', 'ownerChannel.state',
  'peers.dirty', 'peers.fresh', 'peers.history', 'peers.hold', 'peers.listing', // the Peers spec's M1: the machine's listing, only while the run holds spine.lock
  'peers.seen', 'peers.send', // the Peers spec's M4: the wake's guarded send and its receipt, beside the listing
  'scm.commit', 'scm.discard', 'scm.pr.create', 'scm.pr.plan', 'scm.pr.state', 'scm.push', 'scm.push.plan', 'scm.remote.cancel', 'scm.remote.last',
  'scm.stage', 'scm.status', 'scm.unstage',
  'session.acquire', 'session.appEvents', 'session.archive', 'session.archiveOlder', 'session.create', 'session.delete',
  'session.deletions.keep', 'session.deletions.list', 'session.deletions.preview', 'session.digests', 'session.drafts.get', 'session.drafts.set',
  'session.engineStatuses', // P5 O3-D M5b fix round 6: a scenario's statuses, for main's mirror
  'session.fork', 'session.get', 'session.history.append', 'session.history.list',
  'session.intent.discard', 'session.intent.get', 'session.intent.list', 'session.intent.patch', 'session.intent.prestart', 'session.intent.prestart.withdraw' /* ticket 851, M3 */, 'session.intent.release', 'session.intent.resolveWorktree',
  'session.launchMode', 'session.list', 'session.observedFacts',
  'session.projects.add', 'session.projects.addFolder', 'session.projects.link' /* the project registry */, 'session.projects.list', 'session.projects.relocate', 'session.projects.remove', 'session.projects.resolve', 'session.projects.update',
  'session.reader.update' /* P5 O8 M6a: a reader's own pinned, lastSeen and unread */, 'session.recentTurns', 'session.rename', 'session.replay.fixtures', 'session.replay.start', 'session.revealPath', 'session.search',
  'session.setVisible', 'session.spawn', 'session.start', 'session.takeOver', 'session.takeOverPane', 'session.terminalRecord', 'session.trust.check', 'session.update',
  'session.visible', // P5 O3-D M5b: the visible set, for main's mirror
  'settings.engineApplied', 'settings.userEngineDefaults',
  'sheet.body', 'sheet.cards', 'sheet.cardsBody', 'sheet.closed', 'sheet.closedBody', 'sheet.closedQuestion' /* C11 */, 'sheet.file', 'sheet.list', 'sheet.lookup', 'sheet.put', 'sheet.read', 'sheet.session', 'sheet.upload', 'sheet.view', // the question sheet's C3 M2: composed beside lane A, only while the run holds spine.lock; C6.1: the view, the lookup and the endpoint's binding read; C6.3: the phone's cut and an open question's body; C9: a video's page
  'side.screenshot.preview', 'side.sendToMain', 'side.thread.open',
  'taskBoard.act', 'taskBoard.board', 'taskBoard.closed', 'taskBoard.file' /* B7 */, 'taskBoard.linked' /* B9 */, 'taskBoard.stage' /* B7 */, 'taskBoard.state', 'taskBoard.task', // the Task Board's B3 M1: composed beside B2's service, only while the run holds spine.lock
  'triage.act', 'triage.folders', 'triage.list', 'triage.setTerminalMod', 'triage.takeHidden', 'triage.terminalMod', 'triage.undo', // the attention sidebar
];

// P5 O3-E M2: what the checkouts register through the spine's bus, in every run (a refused one too): the 26 retagged
// commands, files.readResolved (library.read's reach) and files.upload (M3's write; refused until then), sorted
export const CHECKOUTS_COMMANDS = [
  'files.admit', 'files.chooseOutside', 'files.follow' /* UX wave U6b-4c */, 'files.grant', 'files.list', 'files.listOutside', 'files.openExternal', 'files.read', 'files.readOutside', 'files.readResolved', 'files.readUploads', 'files.reveal', 'files.unwatch', 'files.upload', 'files.watch', 'files.write', 'files.writeOutside', // UX wave U6e: files.grant, files.writeOutside; U6f: files.readOutside, files.listOutside, files.chooseOutside
  'git.branchCommits', 'git.branches', 'git.changesSince', 'git.commitDiff', 'git.diff', 'git.log', 'git.lsFiles', 'git.status', 'git.unwatch', 'git.watch', // UX wave U5b-2: the three reads
  'scm.commit', 'scm.discard', 'scm.pr.create', 'scm.pr.plan', 'scm.pr.state', 'scm.push', 'scm.push.plan', 'scm.remote.cancel', 'scm.remote.last',
  'scm.stage', 'scm.status', 'scm.unstage',
];

// P5 O4 M2 (docs/doperpowers/plans/2026-10-31-p5-o4-services.md, Interfaces §C): what the connectors, their sign-in and
// delivery register through the spine's bus, in every run (a refused one too): the 21 retagged commands and the three
// new main-only ones (`connectors.windowShown`, `connectors.adoptGrant`, `delivery.deliver`); P5 O7 M5c: `delivery.send`,
// retagged, and the main-only `connectors.callback`; sorted
export const CONNECTORS_COMMANDS = [
  'artifacts.connectorGrants', 'artifacts.grantConnectorTool', 'artifacts.revokeConnectorTool',
  'connectors.adoptGrant', 'connectors.call', 'connectors.callback' /* P5 O7 M5c */, 'connectors.close', 'connectors.connect', 'connectors.declare', 'connectors.disconnect', 'connectors.open',
  'connectors.reconnect', 'connectors.refresh', 'connectors.servers', 'connectors.signIn', 'connectors.signInCancel', 'connectors.signInDynamicServer' /* UX wave U11a M8 */, 'connectors.signInServer', 'connectors.unwatch',
  'connectors.visibility', 'connectors.watch', 'connectors.windowShown',
  'delivery.cancel', 'delivery.connect', 'delivery.deliver', 'delivery.receipts', 'delivery.send' /* P5 O7 M5c: on the machine */, 'delivery.status',
];

// P5 O4 M3 (docs/doperpowers/plans/2026-10-31-p5-o4-services.md, Interfaces §C): the library's reads of a stored file (4
// retagged) and the catalog's machine half (2 new), registered through the spine's bus in every run (a refused one too),
// sorted
export const LIBRARY_CATALOG_COMMANDS = [
  'catalog.engine', 'catalog.engineRefresh',
  'library.content', 'library.openExternally', 'library.read', 'library.reveal',
];
