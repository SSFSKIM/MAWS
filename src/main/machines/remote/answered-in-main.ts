// What main's adapters answer themselves for another machine, with no row of that machine's offer table (P5 O7 M8,
// docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "The offer audit and its contract"; the architect's ruling
// on m8-2b, item 2). A command reaches a session on another machine in exactly one of three ways: a row of the offer
// table (src/endpoint/offers.ts), an entry here, or a `REMOTE_UNAVAILABLE` entry (src/shared/ipc/remote-unavailable.ts),
// which greys its control. test/lane-b/offer-coverage.test.ts holds the three apart, every entry here to an adapter that
// takes it (the lane B adapter's `handles`, src/main/lane-b/remote.ts; lane A's `routeLaneA`, src/main/lane-a/remote.ts),
// and every name an adapter takes with no row to an entry here.
//
// Each entry says how main answers it. The list is a declaration, read by the contract test alone: the adapters route by
// their own sets, so a new name an adapter takes without a row fails the test until it is said here.
import type { CommandName } from '@shared/ipc/schema';

const LANE_A = 'lane A’s adapter drives the session through sminos’s RPCs and its RL10 plane, as `sminos.*` rows';

/** Each command main answers itself for another machine, with how it does. */
export const ANSWERED_IN_MAIN: Readonly<Partial<Record<CommandName, string>>> = {
  'sheet.upload': 'main sends the picture as sheet.uploadPart acts',
  // the lane B adapter's substitutes: reads the pane makes that no row carries, answered from one that does
  // RW10 G7: `session.fates`' changes come on the session's `checkout` feed, whoever here looks
  'session.fates.follow': 'the lane B adapter asks nothing: the machine follows it for the session’s `checkout` feed',
  // RW5: main holds the launch its subscription told it
  'session.open': 'the lane B adapter tells the launch it holds of the session’s stream',
  // RW10 G10: a comment's screenshot is this Mac's own file, whichever machine's chat it is beside
  'side.screenshot.preview': 'the lane B adapter reads this Mac’s picture; nothing is asked of the machine',
  // a document's open: the window's port bridged here to a `document` stream (the `documents.open` row)
  'artifacts.open': 'the lane B adapter opens the document over a `documents.open` stream and hands the window its port',
  // a terminal's bytes and sizes ride its stream, opened under the offered spawn or attach; the host's state is the link's
  'pty.write': 'the lane B adapter writes it on the terminal’s stream',
  'pty.resize': 'the lane B adapter sends it on the terminal’s stream',
  'pty.ack': 'the lane B adapter acknowledges on the terminal’s stream',
  'pty.checkpoint': 'the lane B adapter keeps a remote terminal’s checkpoint on this Mac',
  'pty.hostState': 'the lane B adapter answers the link’s own state for the machine’s pty host',
  // lane A: every `laneA.*` is lane A's adapter's (`stopTask` it refuses `unsupported`)
  'laneA.list': 'lane A’s adapter answers the states of the sessions this app watches there',
  'laneA.state': LANE_A,
  'laneA.watch': LANE_A,
  'laneA.unwatch': LANE_A,
  'laneA.catalog': LANE_A,
  'laneA.read': LANE_A,
  'laneA.send': LANE_A,
  'laneA.interrupt': LANE_A,
  'laneA.answer': LANE_A,
  'laneA.model': LANE_A,
  'laneA.command': LANE_A,
  'laneA.btw': LANE_A,
  'laneA.compact': LANE_A,
  'laneA.stopAgent': LANE_A,
  'laneA.tell': LANE_A,
  'laneA.stopTask': 'lane A’s adapter refuses it `unsupported`: `stop` isn’t offered remotely (P5 Decision Log 51)',
  'laneA.media': 'the endpoint stages the parts for one fenced sminos media operation',
  'laneA.fate': 'main asks this Mac’s own daemon alone: a message to another machine’s terminal is asked of its sminos',
  'laneA.accepted': 'lane A’s adapter refuses it: the session machine’s endpoint tells its own spine, inside its daemon (the UX wave’s U1a, UC-1)',
};
