// A session's journal under a MAWS profile, read as e2e/to-human.spec.ts reads it.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { JournalRow } from '@shared/wire/journal';

// A session's journal rows under a MAWS profile, every launch's file, in time order.
export function sessionJournal(userData: string, appSessionId: string): JournalRow[] {
  const dir = join(userData, 'engine-host', 'journal', appSessionId);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.jsonl'))
    .flatMap((file) => readFileSync(join(dir, file), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as JournalRow))
    .sort((a, b) => a.at.localeCompare(b.at) || a.seq - b.seq);
}
