// A MAWS session with no process and a question sheet, as the question sheet's C5 teller finds one (docs/doperpowers/plans/
// 2026-11-27-question-sheet-c5-maws-run.md §W): its project directory (trusted), its transcript under the engine's config
// directory with the `entrypoint` of its last writer, the index's record (a route recorded, no holder) in the profile, and
// C3's `answer-applied` pin as its record under a scratch sminos home, with the stand-in door's staging
// (test/support/fake-sminos-cli.mjs), so that an answer appended through the door leaves the pin's applied state: the
// answer pending for the main conversation under the appended line's key. Nothing here starts a process.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import { slugOf } from '../../src/engine-host/fs/paths';
import { Index } from '../../src/services/index/index';
import { summary } from './index-fixture';

const REPO_ROOT = resolve(__dirname, '../..');
const PIN = join(REPO_ROOT, 'test/fixtures/sheet/set/fixtures/answer-applied');
const PIN_KEY = 'page-0201a001'; // the pin's own key, whose place the door's staging gives the appended line
export const SHEET_DOOR = join(REPO_ROOT, 'test/support/fake-sminos-cli.mjs');
export const SHEET_SESSION = '5eed0000-0000-4000-8000-000000000002' as SessionId; // the pin's record, and the indexed session's engine id

export interface SeededSheetSession {
  appSessionId: AppSessionId;
  home: string; // the sminos home (SMINOS_HOME)
}

// A session MAWS launched, with no process: its project directory (trusted), its transcript under the engine's config
// directory with the `entrypoint` of its last writer, and the index's record (a route recorded, no holder). The
// question sheet's session is one; the Task Board's waker starts another (B3's M4). `profile` holds the index; `config`
// is the engine's config directory (CLAUDE_CONFIG_DIR); the project is made under `scratch`.
export function seedMawsSession(at: { scratch: string; profile: string; config: string }, session: SessionId, lastWriter: string, firstPrompt: string): AppSessionId {
  const project = join(at.scratch, 'work');
  mkdirSync(project, { recursive: true });
  mkdirSync(at.config, { recursive: true });
  writeFileSync(join(at.config, '.claude.json'), `${JSON.stringify({ projects: { [project]: { hasTrustDialogAccepted: true } } })}\n`);
  const slug = slugOf(project);
  mkdirSync(join(at.config, 'projects', slug), { recursive: true });
  const transcriptPath = join(at.config, 'projects', slug, `${session}.jsonl`);
  const record = (n: number, type: 'user' | 'assistant', message: object) => ({ parentUuid: n === 1 ? null : `00000000-0000-4000-8000-00000000000${n - 1}`, isSidechain: false, type, message, uuid: `00000000-0000-4000-8000-00000000000${n}`, timestamp: `2026-11-23T09:0${n}:00.000Z`, cwd: project, sessionId: session, version: '2.1.331', entrypoint: lastWriter });
  writeFileSync(transcriptPath, `${JSON.stringify(record(1, 'user', { role: 'user', content: firstPrompt }))}\n${JSON.stringify(record(2, 'assistant', { role: 'assistant', content: [{ type: 'text', text: 'Asked on the sheet.' }] }))}\n`);

  mkdirSync(at.profile, { recursive: true });
  const index = new Index(join(at.profile, 'index.sqlite'));
  let appSessionId: AppSessionId;
  try {
    const stamp = { size: readFileSync(transcriptPath).length, mtimeMs: Date.parse('2026-11-23T09:02:00.000Z') };
    const { record: indexed } = index.sessions.upsertFromSummary(summary({ sessionId: session, directory: project, slug, transcriptPath, ...stamp, entrypoint: lastWriter, firstPrompt, firstRecordAt: '2026-11-23T09:01:00.000Z', lastRecordAt: '2026-11-23T09:02:00.000Z' }));
    appSessionId = indexed.appId;
    index.sessions.setRoute(appSessionId, 'direct'); // a launch of MAWS's recorded its route (§W, the start's step b)
  } finally {
    index.close();
  }
  return appSessionId;
}

// The sheet's session, and its sminos home (made under `scratch`)
export function seedSheetSession(at: { scratch: string; profile: string; config: string }, lastWriter: string): SeededSheetSession {
  const appSessionId = seedMawsSession(at, SHEET_SESSION, lastWriter, 'Which auth method?');
  const home = join(at.scratch, 'sminos');
  const sheet = join(home, 'sheet');
  mkdirSync(sheet, { recursive: true });
  cpSync(join(PIN, 'before/sheet', SHEET_SESSION), join(sheet, SHEET_SESSION), { recursive: true });
  writeFileSync(join(sheet, SHEET_SESSION, 'inbox.jsonl'), ''); // nothing queued until the door appends
  const next = join(sheet, `${SHEET_SESSION}.next`);
  mkdirSync(next);
  cpSync(join(PIN, 'after/sheet', SHEET_SESSION, 'state.json'), join(next, 'state.json'));
  writeFileSync(join(next, 'keys.json'), JSON.stringify([PIN_KEY]));
  return { appSessionId, home };
}

// An answer appended from outside, through the stand-in door (`sminos sheet put`, as `sminos sheet answer` appends it).
// The first takes the staging's place; a later one stays queued in the inbox.
export function answerFromOutside(home: string, key: string): void {
  const line = { v: 1, key, kind: 'answer', id: 'q1', revision: 1, picks: ['OAuth'], text: 'OAuth first; passkeys later.', images: ['uploads/sketch.png'], by: 'page' };
  execFileSync(process.execPath, [SHEET_DOOR, 'sheet', 'put', '--session', SHEET_SESSION], { input: `${JSON.stringify(line)}\n`, env: { PATH: process.env.PATH ?? '/usr/bin:/bin', SMINOS_HOME: home }, stdio: ['pipe', 'ignore', 'pipe'] });
}

// What the tool's landing leaves: the answer delivered, nothing pending
export function landSheetAnswers(home: string): void {
  const file = join(home, 'sheet', SHEET_SESSION, 'state.json');
  const state = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  writeFileSync(`${file}.landing`, JSON.stringify({ ...state, pending: [], seq: (state.seq as number) + 1 }));
  renameSync(`${file}.landing`, file);
}
