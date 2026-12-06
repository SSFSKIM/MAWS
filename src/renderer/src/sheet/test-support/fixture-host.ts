// A host for the sheet's components that records what it is asked (the C3 plan's M3): the sheet's suites, the harness's
// `#sheet` page and desk-web's suite draw the components over it. Each answer can be replaced: a test makes a Send fail,
// or never answer, or a body arrive late.
import type { SheetBodyRequest, SheetLine, SheetPutResult } from '@shared/sheet/model';
import type { RemoteSheetBody } from '@shared/sheet/view';
import type { SheetHost } from '../host';

export interface RecordingHost extends SheetHost {
  readonly sent: { session: string; lines: SheetLine[] }[];
  readonly links: string[];
  readonly files: { abs: string; line: number | null }[];
  readonly paths: { path: string; line: number | undefined; main: boolean; agent?: string; conversation?: string }[]; // MAWS issue 1073: path links opened
  readonly bodies: SheetBodyRequest[];
  readonly images: { session: string; mediaType: string; bytes: Uint8Array }[];
}

export interface FixtureHostOptions {
  by?: SheetHost['by'];
  send?: (session: string, lines: SheetLine[]) => Promise<SheetPutResult>;
  body?: (session: string, of: SheetBodyRequest) => Promise<RemoteSheetBody>; // a remote host's may be too large (C6.1)
  saveImage?: boolean; // offer pasting; each saved image answers `uploads/maws-fixture-<n>.png`
  openFile?: boolean;
  openPath?: boolean; // MAWS issue 1073: open a path link as the app does, recorded in `paths`
  sessionHeld?: boolean;
}

/** Every line queued, as the door answers a stopped session's Send. */
export const queuedResult = (lines: readonly SheetLine[]): SheetPutResult => ({ ok: true, results: lines.map((line) => ({ key: line.key, state: 'queued' as const })) });

export function fixtureHost(options: FixtureHostOptions = {}): RecordingHost {
  const sent: RecordingHost['sent'] = [];
  const links: string[] = [];
  const files: RecordingHost['files'] = [];
  const paths: RecordingHost['paths'] = [];
  const bodies: SheetBodyRequest[] = [];
  const images: RecordingHost['images'] = [];
  let keys = 0;
  const host: RecordingHost = {
    by: options.by ?? 'maws',
    sent,
    links,
    files,
    paths,
    bodies,
    images,
    newKey: () => `maws-fixture-${String((keys += 1)).padStart(4, '0')}`,
    send: (session, lines) => {
      sent.push({ session, lines });
      return options.send ? options.send(session, lines) : Promise.resolve(queuedResult(lines));
    },
    openLink: (url) => void links.push(url),
    body: (session, of) => {
      bodies.push(of);
      return options.body ? options.body(session, of) : Promise.resolve({ kind: 'gone' });
    },
  };
  if (options.saveImage) {
    host.saveImage = (session, image) => {
      images.push({ session, ...image });
      return Promise.resolve({ ok: true, path: `uploads/maws-fixture-${images.length}.png` });
    };
  }
  if (options.openFile) host.openFile = (abs, line) => void files.push({ abs, line });
  if (options.openPath) host.openPath = (path, line, { main, agent, conversation }) => void paths.push({ path, line, main, ...(agent !== undefined && { agent }), ...(conversation !== undefined && { conversation }) });
  if (options.sessionHeld !== undefined) host.sessionHeld = options.sessionHeld;
  return host;
}
