// A store's host for the board's components (the hosted store's H7, M1, Z7:
// docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md, "The board"), written against `StoreBoardHost` from
// what Fleet Web's store layer gives a host and nothing more. It sends nothing: its presses are an array a test moves
// through every standing (`fixture`), which a board of parts reads as the part's `presses`. H7's pictures and its
// suites mount it.
import { fixturePresses, type FixturePressesOptions, type FixturePresses } from '@shared/store-host/test-support/presses';
import type { BoardActLine } from '@shared/task-board/model';
import type { StoreBoardHost } from '../host';

export interface FixtureStoreBoardHost extends StoreBoardHost {
  readonly fixture: FixturePresses<BoardActLine>; // the part's `presses` is `fixture.presses`
  readonly pressed: BoardActLine[]; // each line handed to `press`, in order
  readonly links: string[];
}

export interface FixtureStoreBoardOptions extends FixturePressesOptions<BoardActLine> {
  current?: (task: string) => boolean; // whether the copy holds the task whole; default: every task
  wakesMawsSessions?: boolean;
  takesReopen?: boolean; // S14: the part's set takes a reopen, the kind is on and not read-only
  takesDefer?: boolean; // S14: the part's set takes a deferral (B8's `takesDefer`), the kind is on and not read-only; absent: none
  markdown?: { diagrams: boolean }; // S19: `{ diagrams: false }` as the hosted page's host gives it; absent, diagrams draw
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
    takesFiles: false, // S14: until H3's M7 says from which version a press brings files
    ...(options.markdown !== undefined && { markdown: options.markdown }),
    openLink: (url) => void links.push(url),
    press: (line) => {
      pressed.push(line);
      return fixture.press(line.task, [line]);
    },
    again: (press) => fixture.again(press),
    cancel: (press) => fixture.cancel(press),
  };
}
