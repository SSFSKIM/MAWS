// A store's host for the board's components (the hosted store's H7, M1, Z7:
// docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md, "The board"), written against `StoreBoardHost` from
// what Fleet Web's store layer gives a host and nothing more. It sends nothing: its presses are an array a test moves
// through every standing (`fixture`), which a board of parts reads as the part's `presses`. H7's pictures and its
// suites mount it.
//
// M3 adds what its suites need: a press read by its key as the hub gives it (`read`, a `StorePressView` whose `lines`
// are the hub's `PressLine`s, MAWS issue 1087), read back into the board's lines as a host does; and, as options, a file's
// bytes and a staging, whose id is the SHA-256 of the bytes staged, as the store names them (the table's `stage`).
import type { StorePressView } from 'org-protocol';
import type { AttachedFileHost } from '@shared/attached-files/host';
import type { AttachedKind } from '@shared/attached-files/kinds';
import { fixturePresses, type FixturePressesOptions, type FixturePresses } from '@shared/store-host/test-support/presses';
import { BoardActLineSchema, type BoardActLine } from '@shared/task-board/model';
import type { StoreBoardHost } from '../host';

export interface FixtureStoreBoardHost extends StoreBoardHost {
  readonly fixture: FixturePresses<BoardActLine>; // the part's `presses` is `fixture.presses`
  readonly pressed: BoardActLine[]; // each line handed to `press`, in order
  readonly links: string[];
  /** A press read by its key as the hub answers it: its `lines`, where the read carries them, read back into the board's
   *  lines (a line that does not read is none: the press is then held with no lines). */
  read(view: StorePressView): void;
}

export interface FixtureStoreBoardOptions extends FixturePressesOptions<BoardActLine> {
  current?: (task: string) => boolean; // whether the copy holds the task whole; default: every task
  wakesMawsSessions?: boolean;
  takesReopen?: boolean; // S14: the part's set takes a reopen, the kind is on and not read-only
  takesDefer?: boolean; // S14: the part's set takes a deferral (B8's `takesDefer`), the kind is on and not read-only; absent: none
  markdown?: { diagrams: boolean }; // S19: `{ diagrams: false }` as the hosted page's host gives it; absent, diagrams draw
  file?: AttachedFileHost['file']; // the store's bytes of a record that names the id; absent: files are drawn by their names
  takesFiles?: boolean; // whether a press brings files (H3's M7); default false (S14). With it, the host stages
}

async function sha256Of(file: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function storeBoardHost(options: FixtureStoreBoardOptions = {}): FixtureStoreBoardHost {
  const fixture = fixturePresses<BoardActLine>(options);
  const pressed: BoardActLine[] = [];
  const links: string[] = [];
  let keys = 0;
  return {
    fixture,
    pressed,
    links,
    newKey: () => `00000000-0000-4000-8000-${String((keys += 1)).padStart(12, '0')}`,
    current: options.current ?? (() => true),
    wakesMawsSessions: options.wakesMawsSessions ?? false,
    takesReopen: options.takesReopen ?? false,
    ...(options.takesDefer !== undefined && { takesDefer: options.takesDefer }),
    takesFiles: options.takesFiles ?? false, // S14: until H3's M7 says from which version a press brings files
    ...(options.markdown !== undefined && { markdown: options.markdown }),
    ...(options.file !== undefined && { file: options.file }),
    ...(options.takesFiles === true && {
      admit: () => () => true,
      // uploaded under the SHA-256 of the bytes as chosen, which is the id the store keeps them by; the kind as chosen
      stage: async (file: Blob) => ({ ok: true as const, file: { id: await sha256Of(file), kind: file.type as AttachedKind, bytes: file.size } }),
    }),
    openLink: (url) => void links.push(url),
    press: (line) => {
      pressed.push(line);
      return fixture.press(line.task, [line]);
    },
    again: (press) => fixture.again(press),
    cancel: (press) => fixture.cancel(press),
    read(view) {
      const lines = view.lines?.map((line) => BoardActLineSchema.safeParse(line));
      fixture.view(view, lines === undefined || lines.some((line) => !line.success) ? null : lines.map((line) => line.data!));
    },
  };
}
