// Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, M0): the recorded moves under
// spikes/protocol-probe/fixtures/uxwave/bg-move/, one set per scenario. Each set's run record names the old session;
// its successor is the other transcript in the set's project folder.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SessionId } from '@shared/graph/ids';
import { FIXTURE_DIR } from './fixtures';

export const BG_MOVES = join(FIXTURE_DIR, 'uxwave/bg-move');

export interface RecordedMove {
  x: SessionId; // the old session
  y: SessionId; // its successor
  config: string; // the set's config home
  folder: string; // the project folder both transcripts are in
  transcript(sessionId: SessionId): string;
}

export function recordedMove(set: string): RecordedMove {
  const x = (JSON.parse(readFileSync(join(BG_MOVES, set, 'run.json'), 'utf8')) as { old: SessionId }).old;
  const config = join(BG_MOVES, set, 'config');
  const folder = join(config, 'projects/-scratch-work');
  const names = readdirSync(folder);
  const y = names.map((name) => name.replace(/\.jsonl$/, '')).find((id) => id !== x && names.includes(`${id}.jsonl`));
  if (y === undefined) throw new Error(`no successor transcript in ${set}`);
  return { x, y: y as SessionId, config, folder, transcript: (sessionId) => join(folder, `${sessionId}.jsonl`) };
}

// The conversation rows of a transcript (its rows with a `uuid`), in file order.
export function conversationRows(path: string): { uuid: string; type: string; message?: { content?: unknown } }[] {
  return readFileSync(path, 'utf8')
    .split('\n')
    .flatMap((text) => {
      try {
        const record = JSON.parse(text) as { uuid?: unknown; type: string; message?: { content?: unknown } };
        return typeof record.uuid === 'string' ? [record as { uuid: string; type: string; message?: { content?: unknown } }] : [];
      } catch {
        return [];
      }
    });
}
