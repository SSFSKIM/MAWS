// MAWS #974 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, DL-19 and DL-57): a stand-in for sminos
// 1.81.0's side of a session MAWS released (doperpowers `sminos/types/released/`), for the scenes on the stub engine.
// Its command (MAWS_SMINOS_CLI) notes each call in `$SMINOS_HOME/release-calls`, the home MAWS passes it. A mark
// (`release <id>`) answers what `$SMINOS_HOME/answer` holds once it is there (0 from the start unless a scene holds it,
// to see that MAWS stops nothing before sminos answers; 1, a refusal); any other call answers 0. An event held for a marked session is listed in `$SMINOS_HOME/released/
// held.json`, written whole by a rename as sminos's daemon writes it, and stays held until a process of the session
// answers at its inbox (the stub engine's, test/support/stub-engine.ts `--stub-inbox`: a record naming the session and
// its socket); then it is pushed there once, as one JSON line, and taken off the listing. MAWS only starts the session.
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join } from 'node:path';

// One entry of the listing (src/services/sheet/held.ts reads it)
export interface HeldEntry {
  session: string;
  project: string;
  key: string;
  kind: 'say' | 'send';
  owed: string;
}

export interface StandInSminos {
  cli: string; // MAWS_SMINOS_CLI
  home: string; // SMINOS_HOME
  releases(): string[]; // each `release` call of the command, its arguments (a session's cards read the Task Board through it too)
  answer(code: number): void; // what a mark answers from now on, a mark waiting for it included
  hold(entry: HeldEntry): void; // a message said to a marked session that no process runs
  held(): HeldEntry[]; // the listing as written
  delivered(): { session: string; frame: { key: string; kind: string; project: string } }[]; // what each inbox received
  stop(): void;
}

const CLI = [
  '#!/bin/sh',
  'printf \'%s\\n\' "$*" >> "$SMINOS_HOME/release-calls"',
  '[ "$1" = release ] && [ "$3" != --end ] || exit 0',
  'while [ ! -f "$SMINOS_HOME/answer" ]; do sleep 0.1; done',
  'exit "$(cat "$SMINOS_HOME/answer")"',
  '',
].join('\n');

// `answer`: what a mark answers from the start; null holds every mark until the scene answers
export function standInSminos(root: string, inbox: string, options: { answer?: number | null } = {}): StandInSminos {
  const home = join(root, 'sminos');
  const cli = join(root, 'sminos-cli');
  mkdirSync(home, { recursive: true });
  writeFileSync(cli, CLI);
  chmodSync(cli, 0o755);
  const answer = (code: number) => {
    writeFileSync(join(home, '.answer.tmp'), String(code));
    renameSync(join(home, '.answer.tmp'), join(home, 'answer'));
  };
  if (options.answer !== null) answer(options.answer ?? 0);
  const lines = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean) : []);
  const releases = () => lines(join(home, 'release-calls')).filter((call) => call.startsWith('release '));
  const marked = (session: string) => {
    const calls = releases();
    return calls.lastIndexOf(`release ${session}`) > calls.lastIndexOf(`release ${session} --end`);
  };
  let owed: HeldEntry[] = [];
  const publish = () => {
    mkdirSync(join(home, 'released'), { recursive: true });
    const held = [...owed].sort((a, b) => a.owed.localeCompare(b.owed) || a.session.localeCompare(b.session) || a.key.localeCompare(b.key));
    writeFileSync(join(home, 'released', '.held.json.tmp'), JSON.stringify({ v: 1, held }));
    renameSync(join(home, 'released', '.held.json.tmp'), join(home, 'released', 'held.json'));
  };
  // a live process of the session with an inbox: its record, its pid alive
  const inboxOf = (session: string): string | null => {
    const dir = join(inbox, 'sessions');
    for (const name of existsSync(dir) ? readdirSync(dir) : []) {
      try {
        const record = JSON.parse(readFileSync(join(dir, name), 'utf8')) as { pid: number; sessionId: string; messagingSocketPath: string };
        if (record.sessionId !== session) continue;
        process.kill(record.pid, 0);
        return record.messagingSocketPath.replace(/^uds:/, '');
      } catch {
        // a record being written, or a process gone
      }
    }
    return null;
  };
  const push = (socket: string, entry: HeldEntry) =>
    new Promise<boolean>((resolve) => {
      const connection = createConnection(socket, () => connection.end(`${JSON.stringify({ key: entry.key, kind: entry.kind, project: entry.project })}\n`, () => resolve(true)));
      connection.on('error', () => resolve(false));
    });
  let pushing = false;
  const tick = setInterval(() => {
    if (pushing || owed.length === 0) return;
    pushing = true;
    void (async () => {
      for (const entry of [...owed]) {
        const socket = inboxOf(entry.session);
        if (socket === null || !(await push(socket, entry))) continue;
        owed = owed.filter((e) => e !== entry); // delivered once: off the listing
        publish();
      }
    })().finally(() => (pushing = false));
  }, 100);
  return {
    cli,
    home,
    releases,
    answer,
    hold(entry) {
      if (!marked(entry.session)) throw new Error(`sminos holds nothing for ${entry.session}: it was never released`);
      owed.push(entry);
      publish();
    },
    held: () => (existsSync(join(home, 'released', 'held.json')) ? (JSON.parse(readFileSync(join(home, 'released', 'held.json'), 'utf8')) as { held: HeldEntry[] }).held : []),
    delivered: () => lines(join(inbox, 'received.jsonl')).map((line) => JSON.parse(line) as ReturnType<StandInSminos['delivered']>[number]),
    stop: () => clearInterval(tick),
  };
}
