// The machine's words service (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, MS12 and M4; Interfaces,
// `WordsDoor`): the part of this machine that runs `sminos words act` and `sminos words act --set` for the hosted
// store's `message` kind, which reaches it in process through mawsd's seam (src/mawsd/message-seam.ts). It registers no
// command on the bus.
//
// It is the one runner of sminos's one-line doors (../sminos-door.ts), which the channels service shares: the command
// found as the board's is, run with no shell and the parent session's variables removed (the door refuses a caller that
// is a session, exit 3), each call bounded whole; the door's set asked of the door and kept by the installed sminos's
// token; a line run only at the token whose set admitted it, and only where the caller's launch look, asked once the
// command is found, still says yes. No call rejects, and none interprets what the door said: the kind reads the exit and
// the output. The log gets an exit code and a cause, never a line, a verdict or a word.
import { sminosDoor, type DoorRun, type DoorSet, type SminosDoorDeps } from '../sminos-door';

/** The words door's bounds, each finding the command included. */
export const WORDS_TIMING = {
  actMs: 60_000, // one `sminos words act` of one line
  setMs: 15_000, // one `sminos words act --set`
};

export interface WordsService {
  act(line: string, token: string, stands: () => boolean): Promise<DoorRun>;
  doorSet(): Promise<DoorSet>;
  stop(): void;
}

export interface WordsServiceDeps extends SminosDoorDeps {
  timing?: Partial<typeof WORDS_TIMING>;
}

export function createWordsService(deps: WordsServiceDeps): WordsService {
  const timing = { ...WORDS_TIMING, ...deps.timing };
  // an installation that could not be read is a wait, never `old-door`: that refusal ends the press
  const door = sminosDoor(deps, { verb: ['words', 'act'], name: 'words', label: 'words', actMs: timing.actMs, setMs: timing.setMs, unreadable: 'unknown' });
  return {
    act: (line, token, stands) => door.act(line, token, stands),
    doorSet: () => door.doorSet(),
    stop: () => door.stop(),
  };
}
