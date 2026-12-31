// The endpoint's RL2 capabilities (P5 O7, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, Interfaces §M): every
// addition to RL2's vocabulary this build reads and sends, listed in its `h2`. A device sends a new message kind, a new
// `executor`, a new optional field an older endpoint would find malformed, or a stream, only to an endpoint whose `h2`
// listed it, since an older one would close the channel; each milestone that adds one appends it to LATER_CAPABILITIES and
// moves `RL2_PROTOCOL.minor`. The device's own list is src/main/machines/remote/capabilities.ts.
import { PLACES_CAPABILITY, PLACES_ENDED_CAPABILITY, PLACES_FIND_CAPABILITY } from '@shared/graph/history-place';

/**
 * Closed: no name is added here. A build from before the handshake's `moreCapabilities` (apps/org-protocol/src/channel.ts)
 * reads the first 64 names of the list and no other, so those it knows stay ahead of every later one.
 */
export const FIRST_CAPABILITIES = [
  'rl2.results', // X10
  PLACES_ENDED_CAPABILITY,
  PLACES_FIND_CAPABILITY,
  PLACES_CAPABILITY, // RW10 X9: with an engine host that serves history.window
  // M2: `query.executor` may be `machine`, the services' ledger (`machine.op`, `machine.opQuery`).
  'rl2.executor.machine',
  // M4: a `call` may name its session (`session`), which the `checkout` target rule reads (git.*'s reads).
  'rl2.call-session',
  // M4: a `sub` may name a feed (`feed`, §R): `checkout` here; `attention` is read and refused `not-offered` until M6.
  'rl2.feeds',
  // M4 (acceptance 12): `session.events` takes `maxBytes` and answers `omitted` (the registry this build's front reads).
  'rl2.events-budget',
  // M3: `query.executor` may be `pty-host`, the pty host's ledger (`pty.opQuery`), which `pty.spawn`, `.attach`, `.kill`
  // and `.listFor` go to.
  'rl2.executor.pty-host',
  // M3: the stream kinds (`streamOpen` … `streamClose`, §N): a terminal's bytes and a forwarded port's connections.
  'rl2.streams',
  // M5a: a `sub` may name the machine's `artifacts` feed (§R): its artifact and library changes, cut by the artifact rule.
  'rl2.artifacts',
  // M5a: a call's `input` and `output` and an act's `args` and `result` carry bytes in json-bytes' tagged form
  // (`{"$bytes": "<base64>"}`, `$plain` escaped): decoded and encoded here only for a device that listed it (bytes.ts).
  'rl2.bytes',
  // M5b: the read open (§N): a `streamOpen` with no `op` of the kinds `http` (an artifact page's request) and `document`
  // (an artifact's document channel), admitted by a stream row of the offer table; `streamOpened.http`; the refusal
  // `read-only`, sent only in answer to a read open. A read open from a device that listed none of it is `malformed`.
  'rl2.read-open',
  // M7: `pong` carries this machine's clock at the ping's arrival (`received`) and the pong's send (`sent`), which the
  // remote bench reads to place the machine's clock against the device's. Optional fields an older device passes by.
  'rl2.pong-clock',
  // M5c: the client port across the channel: `client` (a machine service's request for the asking device, posted only to
  // a device that listed it) and the device's `clientAnswer` (client-port.ts).
  'rl2.client-port',
  // M5c (round 3): a remote dashboard's snapshot holds, main's link's calls `artifacts.holdAssets` and `releaseAssets`,
  // which this endpoint keeps per channel (asset-holds.ts); a device asks them only of an endpoint that listed it.
  'rl2.asset-holds',
  // P5 O17 M9a (docs/doperpowers/plans/2026-11-01-p5-o17-browser.md, Interfaces §K): the agent's browser on a session.
  // The read open's `browser.screencast` kind (its `browser` fields, `streamOpened.browser`, the frame envelope, the
  // controls `ack` and `input`, the refusals `engine-changed` and `control-busy`), the act `machine.browserControl` and a
  // session's `browser.inventory` feed. A screencast open from a device that listed none of it is `malformed`.
  'rl2.browser-screencast',
  // P5 O7 M8 ("The attachment"): `session.send`'s `uploads`, files of the session's upload root this endpoint reads into
  // the send as document blocks before the engine host sees it (send-uploads.ts); a device names them only to an
  // endpoint that listed it, since an older one holds the send's args to a schema without them (`malformed`).
  'rl2.upload-blocks',
  // 2026-11-06 (the New chat's machine first): `session.spawn`'s `checkout: '~'` (HOME_CHECKOUT) from a machine owner, a
  // chat in this machine's home with no project (policy.ts' `spawnRefusal`); a device's menu offers it only on an endpoint
  // that listed it, since an older one answers it `unknown-checkout`.
  'rl2.spawn-home',
  // 2026-11-06 (the remote lane A drill-in): a lane A session's `full` stream may name one subagent's transcript (`sub`'s
  // `agentId`), held as an upstream subscription of that agent's own in sminos (plane-a.ts), its `rows`, `output` and
  // `read` asked of that transcript; a device names one only to an endpoint that listed it, since an older one passes the
  // field by and would serve the main transcript in its place.
  'rl2.agent-scope',
  // P5 O8 M7b (docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, Decision Log "M7b's channel feed"): a `sub` may name
  // the machine's `channel` feed with its `project` (channel-feed.ts): that project's to-human entries the member views, a
  // snapshot of the newest page and each new one after it. A device opens it only on an endpoint that listed it: an older
  // one reads the sub `malformed` and closes the channel.
  'rl2.channel',
  // The project registry (docs/doperpowers/plans/2026-11-10-project-registry.md, M9; Interfaces §G): this endpoint serves
  // `session.projects.link`, `relocate`, `resolve`, `update` and `remove`, and `addFolder`'s `into` and `own`; a device
  // sends a machine none of them, nor `remove`'s `expect`, unless its `h2` listed it (PROJECT_ACTS_CAPABILITY).
  'rl2.project-acts',
  // The UX wave (U9, UC-7.4; docs/doperpowers/plans/2026-11-12-ux-wave-U9-other-machines.md): this endpoint offers the
  // session acts `session.archive`, `session.update` (an unarchive alone), `session.rename`, `attention.acknowledge`,
  // `session.steer.cancel` and `maws.pane.answer`, and the archived sessions' read `session.list {includeArchived: true}`;
  // a device sends a machine none of them unless its `h2` listed it (SESSION_ACTS_CAPABILITY), since an older one has no
  // row for them and answers `not-offered`.
  'rl2.session-acts',
  // The UX wave (U10b, M4; docs/doperpowers/plans/2026-11-15-ux-wave-U10b-artifacts.md §C.3): this endpoint offers
  // `artifacts.undelete`, the undo of an agent's delete of its own draft, to the machine's owners; a device sends a
  // machine none unless its `h2` listed it, since an older one has no row for it and answers `not-offered`.
  'rl2.artifact-undelete',
  // The UX wave (U4b; docs/doperpowers/plans/2026-11-15-ux-wave-U4b-composer-integrations.md, Interfaces C): this endpoint
  // offers `session.steer.sendNow`, a message waiting at the next step sent now; a device sends a machine the act only
  // when its `h2` listed it (SEND_NOW_CAPABILITY), since an older one has no row for it and answers `not-offered`.
  'rl2.send-now',
  // The UX wave (U5b-2, M8; docs/doperpowers/plans/2026-11-15-ux-wave-U5b-review-source-control.md §D): this endpoint
  // offers `git.branchCommits`, `git.commitDiff` and `git.changesSince` under the `checkout` rule (GIT_READS_CAPABILITY);
  // a device sends a machine none of them unless its `h2` listed it, since an older one has no row for them and answers
  // `not-offered`.
  'rl2.git-reads',
  // The UX wave (U6f; docs/doperpowers/plans/2026-11-15-ux-wave-U6f-outside-file-another-machine.md, §C): this endpoint
  // offers `files.readOutside`, `files.listOutside`, `files.chooseOutside` and `files.writeOutside` on the terminal's
  // row (OUTSIDE_FILES_CAPABILITY); a device sends a machine none of them unless its `h2` listed it, since an older one
  // has no row for them and answers `not-offered`.
  'rl2.outside-files',
  // The UX wave (obs 4): this endpoint offers `engine.models` with no route, answered with the catalogue of the machine's
  // default route (a New chat's model list for a spawn here); a device asks a machine for it only when its `h2` listed it,
  // since an older one has no row for it and answers `not-offered` (ENGINE_MODELS_CAPABILITY).
  'rl2.engine-models',
  // The question sheet's C6.1 (docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md §P8): this endpoint offers
  // `sheet.view`, `sheet.lookup`, `sheet.body`, `sheet.put` and `sheet.list`, serves the machine's `sheet` feed, and words
  // the `attention` feed's bodies with their silent ids (sending a terminal session's sheet items), the last two only on
  // a channel whose device listed it too (`Endpoint.sheetListed`). A device sends a machine none of it unless its `h2`
  // listed it (`sheetOffered`): an older one has no row for the names and reads the feed's `sub` `malformed`.
  'rl2.sheet',
  // The question sheet's C6.3 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q3, §Q4; V10): this endpoint
  // serves the phone's sheet: a `web-cards` device may call `sheet.body` for a reference of an open question, act
  // `sheet.put` with its `bound` and query it, each on a session its member owns; and a `cards` subscription carries the
  // session's sheet part (`{sheet}` snapshots) and stays open for a stopped MAWS-run session, the last two only on a
  // channel whose device listed it too (`Endpoint.sheetCardsListed`). Never listed while `rl2.sheet` is withheld. A page
  // asks a machine nothing of the sheet unless its `h2` listed it.
  'rl2.sheet-cards',
  // Board 951 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, DL-18; perf-under-load M14's confirming
  // review): this endpoint reads `session.acquire`'s `speculative` option, the keystroke's acquisition in a released
  // session; a device sends a machine that option only when its `h2` listed it (SPECULATIVE_ACQUIRE_CAPABILITY), since an
  // older one refuses the field as malformed.
  'rl2.speculative-acquire',
  // 2026-12-23 (docs/doperpowers/specs/2026-12-23-remote-terminal-records-design.md): this endpoint offers
  // `session.terminalRecord`, and serves the record it answers by its app session id (offers.ts' TERMINAL_ROWS and the
  // `checkout` feed) to a caller who views the terminal session; a device asks neither of a machine whose `h2` did not
  // list it (TERMINAL_RECORDS_CAPABILITY), since an older one ranks nobody on such an id.
  'rl2.terminal-records',
  // The hosted store's H8 (T1; docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 5): the kinds this
  // daemon's settings have it send to the hub, each listed exactly while they do (`Endpoint`'s `#lists`). Not an offer:
  // a device that reads the hub's copy takes a kind not listed as switched off here, so a copy left behind by a machine
  // put back to an older build, or switched off, is not shown.
  'rl2.store-task',
  'rl2.store-question',
  // RW1's delayed controls (docs/doperpowers/specs/2026-12-20-remote-workstation-design.md):
  // this endpoint takes `session.interrupt`'s `presented` for an identified turn and hands it to an engine host
  // that checks it (`engine.turnBoundStop`), refusing it `unavailable`, unrun, where its engine host does not. A device
  // sends a bound Stop only where its `h2` listed it (the act `requires` it), and sends none unbound in its place.
  'rl2.turn-bound-stop', // TURN_BOUND_STOP_CAPABILITY
  // RL2's request-bound answer: this endpoint takes
  // `session.answer`'s `presentedEventId`, the request event the answer's window showed, and hands it only to an engine
  // host that compares it at its claim (`engine.requestBoundAnswer`), refusing it `unavailable`, unrun, where its engine
  // host does not. A device sends a bound answer only where its `h2` listed this, and sends none unbound in its place.
  'rl2.request-bound-answer', // REQUEST_BOUND_ANSWER_CAPABILITY
  // RW4 (docs/doperpowers/specs/2026-12-24-rw4-remote-runtime-design.md, *One owner above the link*): on a channel whose
  // device listed it too (`Endpoint.readyMarkListed`), a session's stream sends `ready` at the end of each opening and
  // each resume, `ended` says `why` where this endpoint knows, and a stream whose service stopped answering is `paused
  // {reason: 'service'}` until its next `ready`. A device takes a view as current only on a `ready`; one from an
  // endpoint that doesn't list it stays unverified, and acts as before.
  'rl2.ready-mark', // READY_MARK_CAPABILITY
  // RW6 (docs/doperpowers/specs/2026-12-27-rw6-operations-design.md): to a device that listed it too
  // (`Endpoint.ledgerNamesListed`), this endpoint tells the names of the machine's operation ledgers (`ledgers`,
  // ledger-names.ts), and a `queried` that says `not-received` names the ledger that says it. A device takes that word of
  // one that doesn't list it as it always did, and makes nothing further of it by itself.
  'rl2.ledger-names', // LEDGER_NAMES
  // RW6 (docs/doperpowers/specs/2026-12-27-rw6-operations-design.md, "What a machine states about a session"): to a device
  // that listed it too (`Endpoint.statedListed`), a session's `checkout` feed says `session.stated` (plane-feeds.ts): whose
  // the session is, and of an app session where its conversation stands. A device takes all of it as not stated by a
  // machine that doesn't list it.
  'rl2.stated', // STATED_CAPABILITY
  'rl2.pressed-wakes', // RW10 G2: session.send.waking, and session.acquire's `pressed`
  'rl2.waited-sends', // RW6: endpoint.stated, session.stated's waits and session.send.waited
  // RW5 (docs/doperpowers/specs/2026-12-24-rw5-current-view-design.md, "One opening instead of three reads"): a lane B
  // `sub` may ask for its launch `light`, one opening in the stream's first state instead of a replay, and
  // `session.content` gives its whole events. The opening and the content go packed (deflated) to a device that asked for
  // the one, and that listed the name for the other. Where the engine host has no opening to give the stream is as before.
  // A lane A stream's snapshot and the journal fallback (session.events) go packed to a device that listed the name.
  'rl2.light-opening',
  // RW10 G13 (docs/doperpowers/specs/2026-12-30-rw10-g13-first-answer-design.md): a `light` `sub` may ask for its launch
  // `first`, bounded: the newest of it, what is open, and the witnesses of what is older, `session.earlier` giving the rest
  // a page at a time and `session.tally` its counts. Offered while the machine's engine host lists `engine.first-answer`.
  'rl2.first-answer', // FIRST_ANSWER_CAPABILITY
  // RW7 (docs/doperpowers/specs/2026-12-27-rw7-report.md, X6): with the other side's, the channel cuts and paces what it
  // sends (sealed-channel.ts), so that what is large holds back nothing small. This endpoint reads `as` on a `call` and a
  // `sub`: the class its answer or its state goes in.
  'rl2.paced', // PACED_CAPABILITY
  // RW9 F1 (docs/doperpowers/specs/2026-12-30-rw9-f1-binding-design.md): this endpoint opens a folder before any chat runs
  // in it, for the machine's member owners: `folder.open`, `folder.list`, `folder.read`, `folder.watch` and
  // `folder.unwatch`, and the machine's `folder` feed. A device sends a machine none of them unless its `h2` listed it.
  'rl2.folders', // FOLDERS_CAPABILITY
  // RW9 F3: a file in such a folder saved (`folder.write`), an act of the machine's member owners.
  'rl2.folders.write', // FOLDER_WRITES_CAPABILITY
  // RW9 F4: and reads the checkout it is in: `folder.git.*`, whose changes come on the same feed.
  'rl2.folders.git', // FOLDER_GIT_CAPABILITY
  // RW9 F6: a chat started in such a folder: `folder.entry`, and `session.spawn`'s `folder` and `until`.
  'rl2.folders.start', // FOLDER_STARTS_CAPABILITY
  'rl2.folders.trust', // FOLDER_TRUST_CAPABILITY: the trust card by binding, not by path
  // RW9 F5 (docs/protocol/folder-binding.md, "Terminals"): a terminal in such a folder: `pty.spawnIn`, `pty.listBefore` and
  // `pty.handOver`. A device sends a machine none of them unless its `h2` listed it.
  'rl2.folder-terminals', // FOLDER_TERMINALS_CAPABILITY
  'rl2.terminal-media',
  'rl2.save-parts', // X10
  // RW10 X8 (docs/protocol/whose-session.md): asked with `terminal: true`, the `attention` feed and `session.search` answer
  // for terminal sessions too, each under the id it is listed by. A device that doesn't ask is answered as before.
  'rl2.whose-session', // WHOSE_SESSION_CAPABILITY
  // RW11 H3 (docs/doperpowers/specs/2026-12-30-rw11-h3-enrollment-design.md): a new key is held beside the one in force until
  // the org's state lists it. An app reads it before it shows a replacement's code: without it the machine stops at the code.
  'rl2.attempt',
  // RW11 H3: the rights on it end where it reads that the org dropped it. An app reads it before it shows what a removal does.
  'rl2.removal',
  // RW10 G1: and one of those requests is read on its own, for a card of a session no window has open: `attention.request`.
  'rl2.terminal-requests', // TERMINAL_REQUESTS_CAPABILITY
  // RW10 G3 (docs/protocol/session-summaries.md): the machine's `summaries` feed: what each session the member views says of
  // itself, for a Mac that shows it in a list. A device opens it only where the endpoint's `h2` listed it.
  'rl2.summaries', // SUMMARIES_CAPABILITY
  'rl2.search-ended', // SEARCH_ENDED_CAPABILITY: with a pre-search statement of ownership
  'rl2.search-places', // SEARCH_PLACES_CAPABILITY: session.search can name the message it quotes
  // RW11 H1 (docs/doperpowers/specs/2026-12-30-rw11-h1-machine-page-design.md, X12): this endpoint says what the machine's
  // parts are, as the machine's `machine` feed and in answer to `machine.check`. A device asks neither unless its `h2`
  // listed it.
  'rl2.machine-says', // MACHINE_SAYS_CAPABILITY
  'rl2.terminal-tools', // RW10 G9: TERMINAL_TOOLS_CAPABILITY
  // RW10 G7 (docs/doperpowers/specs/2026-12-30-rw10-g7-message-fate-design.md): a session's owner reads what became of the
  // messages it sent (`session.fates`), and hears that it changed on the session's `checkout` feed where the device listed
  // it too (`Endpoint.fatesListed`).
  'rl2.fates', // FATES_CAPABILITY
  // RW11 H5 (docs/doperpowers/specs/2026-12-30-rw11-h5-restart-update-design.md): this endpoint tells who may manage the
  // machine what a restart or an update would stop (`machine.stops`), and takes the restart of a part (`machine.restart`).
  // A device asks neither, and offers no restart, unless its `h2` listed this.
  'rl2.machine-restart', // MACHINE_RESTART_CAPABILITY
  'rl2.run-acts', // RUN_ACTS_CAPABILITY (RW10 G10): session.tellAgent, Fast, Reload skills, a plan's answer with a mode
] as const;

/** Every name since: a new one goes at the end of these. */
export const LATER_CAPABILITIES = [
  'rl2.sheet-pictures', // RW10 G10: sheet.picture and sheet.uploadPart
  'rl2.terminal-wakes', // RW10 G8
  'rl2.prompt-history', // RW10 G10: a prompt sent from another Mac, filed under its conversation
  'rl2.folds', 'rl2.dynamic-sign-in', // RW10 G10: conversation summaries and consent through the asking Mac
  'rl2.composer-acts', // at dispatch the engine host must list engine.composerActs (actions.ts)
  'rl2.add-directory',
  'rl2.worktree-fork',
  'rl2.delete-conversation',
  'rl2.remove-worktree',
  'rl2.side-threads', // SIDE_THREADS_CAPABILITY (RW10 G10): side.thread.open, a comment's pictures in it as their bytes
  // RW10 G11 (docs/doperpowers/specs/2026-12-30-rw10-g11-machine-setup-design.md): this endpoint tells a member who owns the
  // machine how it is set up (`machine.customized`), while its engine host can say it.
  'rl2.machine-customized', // MACHINE_CUSTOMIZED_CAPABILITY
  // and takes a list of changes to it (`machine.customize`, with `machine.customizing` for how far it is), while its engine
  // host can do each of them.
  'rl2.machine-customize', // MACHINE_CUSTOMIZE_CAPABILITY
  'rl2.delivery-connect', // Send to: Notion and Drive sign in through the asking Mac
  'rl2.machine-customize-connectors', // MACHINE_CONNECTORS_CAPABILITY: the list may hold connectors, a sign-in with its person's browser elsewhere among them
  // also of its skills and instructions: their bytes beforehand (`machine.customizePart`), and one's text (`machine.customizedText`).
  'rl2.machine-customize-settings', // MACHINE_SETTINGS_CAPABILITY: settings, with the scripts they run
  'rl2.machine-customize-files', // MACHINE_CUSTOMIZE_FILES_CAPABILITY
  'rl2.spaces', // RW10 G11: a member owner's library, including its instructions
  'rl2.chat-mod', // the chat manager's To-human override
  'rl2.pty-input', // RW12: streamOpened.pty.inputKnown
  'rl2.terminal-coverage', // ready and paused on attention say whether terminals are covered now
  'rl2.live-offers', // caps restates the engine-dependent offers across handover
] as const;

export const ENDPOINT_CAPABILITIES = [...FIRST_CAPABILITIES, ...LATER_CAPABILITIES] as const;
