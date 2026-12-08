// A question's placed files on a seeded record, for the app's and the page's e2e (the question sheet's C9, Track V; its
// MAWS plan's M6 and §I7): a picture and a recording placed in the context and a second recording that is not, in the
// record's stored shape, with their bytes as the record keeps them (`refs/<sha256>`, `videos/<sha256>`). The media are
// the Task Board's B7's generated ones (test/fixtures/task-board/files/PROVENANCE.md), real files a browser decodes: a
// picture of 160 by 90 and a recording of a second, each a few kilobytes. The app's Electron plays the MP4; the page's
// suite runs in Playwright's Chromium, which has no H.264, so its placed recording is the WebM. Every path and word is
// invented.
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { media, type MediaFile } from './task-board-files';

type Stored = Record<string, unknown>;
export type Recording = 'run.mp4' | 'run.webm';

/** The picture, and the two recordings. */
export const SHEET_MEDIA = { picture: media('console.png'), mp4: media('run.mp4'), webm: media('run.webm') } as const;
const recordingOf = (name: Recording): MediaFile => (name === 'run.mp4' ? SHEET_MEDIA.mp4 : SHEET_MEDIA.webm);
const otherOf = (name: Recording): Recording => (name === 'run.mp4' ? 'run.webm' : 'run.mp4');

/** The placed picture's and the placed recording's alternative texts, and where each stands. */
export const PLACED = { picture: 'the console after the change', recording: 'the run' } as const;
export const PATHS = { picture: 'shots/console.png', recording: (name: Recording) => `recordings/${name}` } as const;
const ABS = '/Users/me/work/harbour';
const AT = 1765011600000; // the files' time as the record stored it

const image = (file: MediaFile, path: string): Stored => ({ kind: 'image', path, abs: `${ABS}/${path}`, sha256: file.id, bytes: file.bytes, size: file.bytes, mtimeMs: AT, mediaType: file.kind });
const video = (file: MediaFile, path: string, place: number): Stored => ({ kind: 'video', place, path, abs: `${ABS}/${path}`, sha256: file.id, bytes: file.bytes, size: file.bytes, mtimeMs: AT, mediaType: file.kind });

/**
 * The question, `q<n>`: its context places the picture in a paragraph of its own and the recording `placed` in a
 * sentence; the other recording is not placed, and has its row. The entry's order: the picture, the placed recording,
 * the other.
 */
export const placedQuestion = (n: number, placed: Recording): Stored => ({
  id: `q${n}`,
  revision: 1,
  asker: 'main',
  askedAt: `2026-12-06T10:${String(n).padStart(2, '0')}:00.000Z`,
  callId: `toolu_01Placed${String(n).padStart(4, '0')}`,
  multiSelect: false,
  header: 'Console',
  question: 'Does the console look right after the change?',
  context: [`The console as it stands now:`, '', `![${PLACED.picture}](${PATHS.picture})`, '', `And the run that made it: ![${PLACED.recording}](${PATHS.recording(placed)}), a second long.`].join('\n'),
  options: [{ label: 'Looks right', recommended: true }, { label: 'Something is off' }],
  references: [image(SHEET_MEDIA.picture, PATHS.picture)],
  videos: [video(recordingOf(placed), PATHS.recording(placed), 2), video(recordingOf(otherOf(placed)), PATHS.recording(otherOf(placed)), 3)],
});

/** The bytes the question's files are kept under in its record, by their place in it. */
export const placedFiles = (): Record<string, Buffer> => ({
  [`refs/${SHEET_MEDIA.picture.id}`]: SHEET_MEDIA.picture.data,
  [`videos/${SHEET_MEDIA.mp4.id}`]: SHEET_MEDIA.mp4.data,
  [`videos/${SHEET_MEDIA.webm.id}`]: SHEET_MEDIA.webm.data,
});

/**
 * The question with its files on disk under `dir`, as the reader stats them: each written at its path with the record's
 * size and time, and its `abs` there, so none reads as changed since it was asked. The pictures for the owner use it, so
 * a row shows what an agent's fresh question shows; the invented `abs` of `placedQuestion` names nothing on disk, so
 * every file of it reads as changed.
 */
export function onDisk(question: Stored, dir: string): Stored {
  const bytes = new Map(Object.values(SHEET_MEDIA).map((file) => [file.id, file.data]));
  const written = (file: Stored): Stored => {
    const abs = join(dir, String(file.path));
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, bytes.get(String(file.sha256))!);
    utimesSync(abs, AT / 1000, AT / 1000);
    return { ...file, abs };
  };
  return { ...question, references: (question.references as Stored[]).map(written), videos: (question.videos as Stored[]).map(written) };
}
