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

/** The WebM with three empty MiB before its pictures (an EBML Void), so a player has to go on reading to play it. */
export function longVideo(name = 'long.webm'): MediaFile {
  const run = media('run.webm', name);
  const cluster = run.data.indexOf(Buffer.from([0x1f, 0x43, 0xb6, 0x75]));
  const segment = run.data.indexOf(Buffer.from([0x18, 0x53, 0x80, 0x67])) + 4; // its size, in eight bytes
  const size = Buffer.from([0x10, 0, 0, 0]);
  size.writeUInt32BE(0x10000000 + 3 * 1024 * 1024);
  const pad = Buffer.concat([Buffer.from([0xec]), size, Buffer.alloc(3 * 1024 * 1024)]);
  const data = Buffer.concat([run.data.subarray(0, cluster), pad, run.data.subarray(cluster)]);
  data.writeBigUInt64BE(data.readBigUInt64BE(segment) + BigInt(pad.length), segment);
  return { ...run, id: createHash('sha256').update(data).digest('hex'), bytes: data.length, data };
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

// The Task Board's B9 (docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md, M3): a task's linked copies for the
// browser and the app suites, held as the store keeps them (`tasks/files/<sha256>.linked`, which the stand-in's
// `task file` reads from the set's version 11), each with its record as a task or an agent's comment holds it.

/** A linked copy: the link's path, its bytes, the kind the writer read of them, and its id, the bytes' SHA-256. */
export interface LinkedCopyFile {
  path: string;
  id: string;
  kind: string;
  bytes: number;
  data: Buffer;
}

/** When the suites' copies were made. */
export const COPIED_AT = '2026-12-06T14:02:00.000Z';

/** A linked copy of `data` under the link's `path`, its kind as the writer reads it (text where it is UTF-8 with no NUL, else other, but for `kind` given). */
export function linkedCopy(path: string, data: Buffer | string, kind?: string): LinkedCopyFile {
  const bytes = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
  let text = !bytes.includes(0);
  if (text) {
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      text = false;
    }
  }
  return { path, id: createHash('sha256').update(bytes).digest('hex'), kind: kind ?? (text ? 'text/plain' : 'application/octet-stream'), bytes: bytes.length, data: bytes };
}

/** One of the generated media as a linked copy under the link's `path`. */
export function linkedMedia(fixture: 'console.png' | 'run.webm' | 'run.mp4', path: string): LinkedCopyFile {
  const file = media(fixture);
  return { path, id: file.id, kind: file.kind, bytes: file.bytes, data: file.data };
}

/** A linked copy's record, as a task and an agent's comment hold it. */
export const linkRecordOf = (copy: LinkedCopyFile, at = COPIED_AT) => ({ path: copy.path, id: copy.id, kind: copy.kind, bytes: copy.bytes, at });

/** The copies' bytes put under `home` as the store holds them, `<id>.linked`. */
export function holdLinked(home: string, copies: readonly LinkedCopyFile[]): void {
  const dir = join(home, 'tasks', 'files');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const copy of copies) writeFileSync(join(dir, `${copy.id}.linked`), copy.data, { mode: 0o600 });
}

/** A Markdown report: a heading on its third line, a bold word, and a web link. */
export const LINKED_REPORT = ['Notes from the run', '', '# The report', '', 'The migration **held** on every shard. See [the dashboard](https://dashboard.example/runs/42).', '', '- shard a: 41 s', '- shard b: 39 s', ''].join('\n');

/** A run's log. */
export const LINKED_LOG = ['12:00:01 start', '12:00:02 shard a ok', '12:00:03 shard b ok', '12:00:04 done', ''].join('\n');

/** A PDF's head: bytes that are no UTF-8, so a copy of another kind. */
export const LINKED_PDF = Buffer.concat([Buffer.from('%PDF-1.4\n%', 'latin1'), Buffer.from([0xe2, 0xe3, 0xcf, 0xd3, 0x0a, 0x00]), Buffer.from('1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n', 'latin1')]);

/**
 * Copies that must not run (Q.l): an HTML document and an SVG, each with a script and a request it would make, and a
 * Markdown file with an HTML block, an image by a path, an inline data image, a path link, a mail link, a web link, and a
 * `mermaid` fence whose diagram would hold an image and a link of its own.
 */
export const HOSTILE = {
  html: '<!doctype html><html><body><h1>hostile</h1><img src="https://hostile.example/pixel.png"><script>fetch("https://hostile.example/ran");document.title="ran"</script><iframe src="https://hostile.example/frame"></iframe></body></html>\n',
  svg: '<svg xmlns="http://www.w3.org/2000/svg" onload="fetch(\'https://hostile.example/svg\')"><script>document.title="ran"</script><image href="https://hostile.example/svg.png"/></svg>\n',
  markdown: ['# Notes with markup', '', '<div onclick="document.title=\'ran\'"><img src="https://hostile.example/block.png">a block</div>', '', 'An image by a path: ![the chart](charts/chart.png)', '', 'An inline one: ![a dot](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==)', '', 'A path link: [the plan](docs/plan.md), a mail link: [write](mailto:someone@example.com), a web link: [the site](https://site.example/page).', '', 'A diagram:', '', '```mermaid', 'graph TD', '  A["<img src=\'https://hostile.example/diagram.png\'>"] --> B', '  click A "https://hostile.example/away"', '```', ''].join('\n'),
};
