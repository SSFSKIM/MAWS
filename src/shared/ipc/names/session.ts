// X2 `session.*` names without their schemas, which the preload bridges (`../names.ts`). Exactly the keys of
// `../schema/session.ts`, pinned at compile time in `../schema.ts` and per namespace in `../schema.test.ts`: an entry
// added there adds its name here.
export const commands = [
  'session.launch', 'session.status', 'session.events', 'session.earlier', 'session.tally', 'session.content', 'session.recentContent' /* RW5 */, 'session.stop', 'session.pendingRequest', 'session.catalog',
  'session.send', 'session.steer', 'session.queue.hold' /* W1 */, 'session.queue.list', 'session.queue.edit', 'session.queue.remove',
  'session.queue.promote', 'session.queue.setPaused', 'session.interrupt', 'session.answer', 'session.bash',
  'session.memoryAppend', 'session.setPermissionMode', 'session.setModel', 'session.setEffort', 'session.setThinking',
  'session.applyFlagSettings', 'session.stopTask', 'session.rewind', 'session.rewindFiles', 'session.setCwd',
  'session.renameSession', 'session.generateTitle', 'session.reloadPlugins', 'session.mcpReconnect',
  'session.mcpToggle', 'session.sideQuestion', 'session.getUsage', 'session.getContextUsage', 'session.getSettings',
  'session.listPermissionRules', 'session.getHooksListing', 'session.getMemoryDialog', 'session.getSkillsDialog',
  'session.getSandboxDialog', 'session.getWorkspaceDiff', 'session.exportConversation', 'session.getStatus',
  'session.mcpStatus', 'session.listModels', 'session.getSessionCost', 'session.getBinaryVersion', 'session.search', 'session.list',
  'session.get', 'session.terminalRecord', 'session.update', 'session.reader.update' /* P5 O8 M6a */, 'session.projects.list', 'session.projects.add', 'session.projects.update',
  'session.projects.remove', 'session.projects.resolve', 'session.projects.link', 'session.projects.relocate' /* the project registry */,
  'session.drafts.get', 'session.drafts.set', 'session.terminalDraft.get', 'session.terminalDraft.set', 'session.replay.start',
  'session.replay.launch', 'session.replay.control', 'session.replay.fixtures', 'session.digests',
  'session.setVisible', 'session.launchMode', 'session.appEvents', 'session.history.list', 'session.history.append', 'session.trust.check',
  'session.forget', 'session.create', 'session.intent.get', 'session.intent.list', 'session.intent.patch',
  'session.intent.release', 'session.intent.discard', 'session.intent.resolveWorktree', 'session.start',
  'session.fork', 'session.archiveOlder', 'session.archive', 'session.takeOverPane' /* W14 */, 'session.takeOver' /* W7 */,
  'session.worktree.preview', 'session.worktree.remove', 'session.delete', 'session.addDirectory', 'session.rename', 'session.revealPath',
  'session.deletions.list', 'session.deletions.keep', 'session.deletions.preview', 'session.projects.addFolder' /* New chat */,
  // R2: the engine's remote surface
  'session.ui.render', 'session.ui.press', 'session.ui.input', 'session.ui.select', 'session.ui.focus', 'session.ui.scroll',
  'session.ui.panes', 'session.ui.paneShow', 'session.ui.paneFocus', 'session.ui.close', 'session.ui.promptEdit', 'session.ui.answer', 'session.ui.renderSite' /* UX wave U2b */,
  'session.ui.held', 'session.ui.claimNotification', 'session.ui.reply', 'session.ui.draftEdit', 'session.ui.clientModule', 'session.ui.clientPress', 'session.ui.clientMessage', 'session.ui.clientFault', // the mod client repair's U2
  'session.reloadSkills', // E8
  // P2-C start (2026-10-09): the host queue's steer cancel and the prompt record's read
  'session.steer.cancel', 'session.promptHistory',
  // P2-C end
  // P2-A start (2026-10-09)
  'session.observedFacts',
  'session.acquire',
  // P2-A end
  'session.recentTurns', // P2-D (2026-10-09): the resume chooser's preview read
  'session.setKeep', // P5 O2 M2: the owner's Keep running mark
  'session.pendingItems', // P5 O10 M8: the broker's items as a read (a `view` read, as `session.pendingRequest` is)
  'session.open', // RW5: a launch's every event, the older ones light, told in its stream's order (`session.opened`)
  'session.capabilities', // P5 O5 M5: the session's agent capabilities on its machine
  'session.fates', 'session.fates.follow', // RW10 G7: what became of the messages the session sent to other machines, its owner's alone
  'session.spawn', // P5 O7 M4: a lane B session started here at another machine's request
  'session.operations', // P5 O7 M8: the outcomes the engine host keeps by opId
  'session.steer.sendNow', // UX wave U4a: a message that waits at the next step, sent now through the engine's own request
  'session.send.waited', // RW6: a message that waited on another Mac, the endpoint's to hand over
  'session.send.waking', // RW10 G2: a Send that starts another machine's session, the endpoint's to hand over
  'session.tellAgent', // the direct tell: the person's text to one of the session's agents, through the built-in mod
  'session.intent.prestart', 'session.intent.prestart.withdraw', // ticket 851, M3: the window's prestart of a New chat's engine
] as const;

// P4-AGG M4: the engine's own MCP sign-in, main's sign-in operation alone (src/services/connectors/sign-in.ts)
// P5 O3-D: a client's session streams on mawsd's services front and the mirror's visible set, main's and mawsd's clients'
// Ticket 851, M2: the spine's prestarts, from its engine-host link alone
// RW5: what `session.open` and lane B's streams are made from, `mawsd`'s to read
export const mainOnlyCommands = ['session.applyDirectory', 'session.opening', 'session.mcpAuthenticate', 'session.mcpOAuthCallback', 'session.follow', 'session.visible', 'session.engineStatuses' /* M5b fix round 6 */, 'session.point' /* RW6: the endpoint's */, 'session.summaries' /* RW10 G3: the endpoint's */, 'session.prestart', 'session.prestart.withdraw', 'session.prestart.release'] as const;

export const events = [
  'session.eventBatch', 'session.status', 'session.queue', 'session.tally', 'session.brokerItems', 'session.operation',
  'session.forgotten', 'session.changed', 'session.removed', 'session.projects.changed', 'session.replay.progress',
  'session.digest', 'session.catalogChanged', 'session.setup', 'session.intent.changed',
  'session.visibleChanged', // P5 O3-D
  'session.opened', // RW5
  'session.capabilitiesChanged', // P5 O5 M5
  'session.fatesChanged', // RW10 G7
  'session.ui.placed', 'session.ui.notified', 'session.ui.notifyCancelled', 'session.ui.asked', // the mod client repair's U2
] as const;
