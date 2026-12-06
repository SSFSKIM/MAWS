// The board's drawn files for the browser and the app suites (the Task Board's B7, docs/doperpowers/plans/2026-12-02-
// task-board-b7-files-html.md, M5): the generated media of test/fixtures/task-board/files as a task's file records, held
// under a sminos home as the store keeps them (`tasks/files/<sha256>.<ext>`, the stand-in's `task file` reads them there),
// and a store of the pin's `done-current` whose tasks carry them; and the picture the pin itself stages (M7).
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { storeOf } from './task-board-records';

export const BOARD_MEDIA = join(__dirname, '../fixtures/task-board/files');

const KINDS = { png: ['image/png', 'png'], webm: ['video/webm', 'webm'], mp4: ['video/mp4', 'mp4'] } as const;

/** A file's record as the store holds it, with its bytes. */
export interface MediaFile {
  id: string;
  name: string;
  kind: string;
  bytes: number;
  data: Buffer;
  extension: string;
}

/** One of the generated media, under the name a task holds it by (its own unless one is given). */
export function media(fixture: 'console.png' | 'run.webm' | 'run.mp4', name: string = fixture): MediaFile {
  const data = readFileSync(join(BOARD_MEDIA, fixture));
  const [kind, extension] = KINDS[fixture.slice(fixture.lastIndexOf('.') + 1) as keyof typeof KINDS];
  return { id: createHash('sha256').update(data).digest('hex'), name, kind, bytes: data.length, data, extension };
}

/**
 * The picture the pin stages (its `stage` step's input, 28 bytes of PNG), whose id the pin's door steps with files name:
 * a line naming it under the name a step gives (`shot.png`, `proof.png`) is a line the stand-in replays (the Task Board's
 * B7, M7).
 */
export function pinStaged(name = 'shot.png'): MediaFile {
  const data = readFileSync(join(__dirname, '../fixtures/task-board/set/fixtures/stage/stdin.bin'));
  return { id: createHash('sha256').update(data).digest('hex'), name, kind: 'image/png', bytes: data.length, data, extension: 'png' };
}

/** A file's record, as a task, a comment or an outcome holds it. */
export const recordOf = (file: MediaFile) => ({ id: file.id, name: file.name, kind: file.kind, bytes: file.bytes });

/** The files' bytes put under `home` as the store holds them. */
export function holdFiles(home: string, files: readonly MediaFile[]): void {
  const dir = join(home, 'tasks', 'files');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const file of files) writeFileSync(join(dir, `${file.id}.${file.extension}`), file.data, { mode: 0o600 });
}

type Tasks = Record<string, Record<string, unknown>>;

/**
 * The pin's `done-current` before its step, its tasks changed by `change`, written whole under `home` as the door
 * replaces the store, with its `seq` moved on; and `files` held beside it.
 */
export function storeWithFiles(home: string, files: readonly MediaFile[], change: (tasks: Tasks) => void): void {
  const store = JSON.parse(storeOf('done-current', 'before')!) as { seq: number; tasks: Tasks };
  change(store.tasks);
  store.seq += 1;
  holdFiles(home, files);
  const path = join(home, 'tasks', 'state.json');
  writeFileSync(`${path}.next`, JSON.stringify(store, null, 1));
  renameSync(`${path}.next`, path);
}

/** A task's body that places the picture between two steps and again in a paragraph, and names a file it does not hold. */
export const PLACING_BODY = [
  '1. Open the console',
  '',
  '   ![the console](console.png)',
  '',
  '2. Press Rotate',
  '',
  'As it looked after: ![again](shots/console.png)',
  '',
  'A picture of elsewhere: ![elsewhere](other.png)',
].join('\n');
