// SpawnThread's and StopThread's calls and what came of them (doperpowers sminos: `formatSpawnOutcome`, `_halt_pinned`,
// `_retire_one`, `stop_remote`). Pure.
import { parseAddress, type Address } from './address';
import { endUnknown, plain, reason, record, words, type ToolText } from './text';

export interface Spawned {
  outcome: 'started' | 'accepted' | 'failed' | 'unknown';
  name: string | null;
  id: string | null;
  machine: string | null; // where it runs, else the host the call asked for
  address: string | null;
  worktree: string | null; // its name under .claude/worktrees
  prompt: string;
  why: string | null;
}

export function parseSpawn(input: unknown, result: ToolText | null): Spawned | null {
  const call = record(input);
  if (typeof call?.prompt !== 'string') return null;
  const host = words(call.host);
  const asked: Spawned = { outcome: 'unknown', name: words(call.name), id: null, machine: host === 'local' ? null : host, address: null, worktree: null, prompt: call.prompt, why: null };
  if (result === null) return asked;
  const text = plain(result.text);
  if (result.isError) {
    const lost = endUnknown(text) || /outcome will arrive by message|outcome could not be parsed/.test(text);
    return { ...asked, outcome: lost ? 'unknown' : 'failed', why: reason(text) };
  }
  const started = /^Started thread (.*?) ?\(session ([0-9a-f-]*)(?: on ([^)]+))?\)/.exec(text);
  if (started) {
    return {
      ...asked, outcome: 'started', name: started[1] || asked.name, id: started[2] || null, machine: started[3] ?? asked.machine,
      address: / Address: (@"[^"]*"|@\S+)/.exec(text)?.[1] ?? null,
      worktree: / Worktree: (?:\.claude\/worktrees\/)?(\S+?)\.(?: |$)/.exec(text)?.[1] ?? null,
    };
  }
  const accepted = /^Accepted thread spawn request \S* ?for "([^"]*)"/.exec(text);
  if (accepted) return { ...asked, outcome: 'accepted', name: accepted[1] || asked.name };
  const unknown = /^Outcome unknown for thread "([^"]*)": (.*)/.exec(text);
  if (unknown) return { ...asked, name: unknown[1] || asked.name, why: unknown[2]! };
  return { ...asked, why: reason(text) };
}

export interface Stopped {
  target: Address;
  outcome: 'stopped' | 'retired' | 'failed' | 'unknown';
  name: string | null;
  kept: boolean | null; // whether its worktree is still there; null when the text does not speak of one
  branch: string | null; // the branch the text says its work is on
  why: string | null;
}

/** A target as StopThread reads it: without its `@` too it names a thread, never an agent of this session. */
function targetOf(written: string): Address {
  return written.startsWith('@') ? parseAddress(written) : { ...parseAddress(`@${written}`), written };
}

export function parseStop(input: unknown, result: ToolText | null): Stopped | null {
  const written = words(record(input)?.target);
  if (written === null) return null;
  const stopped: Stopped = { target: targetOf(written), outcome: 'unknown', name: null, kept: null, branch: null, why: null };
  if (result === null) return stopped;
  const text = plain(result.text);
  if (result.isError) {
    // Asked to stop, and whether it did could not be read; or a remote machine that did not answer.
    const lost = endUnknown(text) || /to confirm it stopped|\boutcome unknown for\b/.test(text);
    return { ...stopped, outcome: lost ? 'unknown' : 'failed', why: reason(text) };
  }
  for (const line of text.split('\n')) {
    const remote = /^remote thread (halted|retired|purged) on \S+: (.+) \([0-9a-f]+\)$/.exec(line);
    const halted = /^halted ([^:]+): /.exec(line) ?? /^(\S.*?) is stopped already\b/.exec(line);
    const ended = /^(?:retired|purged) (.+?) (?:\[[^\]]+\]|\(session )/.exec(line);
    const said = remote?.[2] ?? halted?.[1] ?? ended?.[1];
    if (said === undefined && !/^(?:halt|retire) completed$/.test(line)) continue;
    const halt = remote ? remote[1] === 'halted' : halted !== null || line === 'halt completed';
    return {
      ...stopped, outcome: halt ? 'stopped' : 'retired', name: said ? said.slice(remote ? 0 : said.indexOf('/') + 1) : null,
      kept: /was clean and is removed/.test(line) ? false : /left in place|is not clean|remove its worktree yourself/.test(line) ? true : null,
      branch: /\b(?:its branch|work is on branch) (\S+)(?= is kept| — )/.exec(line)?.[1] ?? null,
    };
  }
  return { ...stopped, why: reason(text) };
}
