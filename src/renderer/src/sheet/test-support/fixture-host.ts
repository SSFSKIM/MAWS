// A host for the sheet's components that records what it is asked (the C3 plan's M3): the sheet's suites, the harness's
// `#sheet` page and desk-web's suite draw the components over it. Each answer can be replaced: a test makes a Send fail,
// or never answer, or a body arrive late. The question sheet's C9 (§I4): with `frame`, a frame's document is minted an
// address of its own, recorded with whether it was released; the address is never loaded (a suite's DOM does not navigate).
// Track V (§I4): with `file`, each file asked is recorded, and answered an address of its own recorded with whether it
// was released, or what the test's function answers.
import type { AttachedFileLoad } from '@shared/attached-files/host';
import type { AttachedKind } from '@shared/attached-files/kinds';
import type { SealedFrameLoad } from '@shared/sealed-frame/host';
import type { SheetBodyRequest, SheetLine, SheetPutResult } from '@shared/sheet/model';
import type { RemoteSheetBody } from '@shared/sheet/view';
import type { SheetHost, SheetSendResult } from '../host';

export interface RecordingHost extends SheetHost {
  readonly sent: { session: string; lines: SheetLine[] }[];
  readonly links: string[];
  readonly files: { abs: string; line: number | null }[];
  readonly paths: { path: string; line: number | undefined; main: boolean; agent?: string; conversation?: string }[]; // MAWS issue 1073: path links opened
  readonly bodies: SheetBodyRequest[];
  readonly images: { session: string; mediaType: string; bytes: Uint8Array }[];
  readonly frames: { document: string; url: string; released: boolean }[]; // C9: each address minted, in order
  readonly frameAsks: string[]; // C9: each document a frame was asked for, minted or not
  readonly fileAsks: { session: string; sha256: string; kind: AttachedKind }[]; // C9, Track V: each file asked for, in order
  readonly fileUrls: { sha256: string; url: string; released: boolean }[]; // C9, Track V: each address `file: true` made
}

export interface FixtureHostOptions {
  by?: SheetHost['by'];
  send?: (session: string, lines: SheetLine[]) => Promise<SheetSendResult>;
  body?: (session: string, of: SheetBodyRequest) => Promise<RemoteSheetBody>; // a remote host's may be too large (C6.1)
  saveImage?: boolean; // offer pasting; each saved image answers `uploads/maws-fixture-<n>.png`
  openFile?: boolean;
  openPath?: boolean; // MAWS issue 1073: open a path link as the app does, recorded in `paths`
  sessionHeld?: boolean;
  // C9: serve a frame's document. `true`: every ask is minted `https://frame.test/<n>`; a function: its answer, in turn
  // (`'mint'` for such an address, `'none'` for no address, a promise for an answer the test gives later)
  frame?: true | ((document: string) => 'mint' | 'none' | Promise<SealedFrameLoad>);
  // C9, Track V: read a question's files. `true`: every ask is answered `blob:fixture/<n>`; a function: its answer
  file?: true | ((session: string, file: { sha256: string; kind: AttachedKind }, signal: AbortSignal) => Promise<AttachedFileLoad>);
  history?: SheetHost['history']; // C11: the session's previous questions, as the suite answers them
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
  const frames: RecordingHost['frames'] = [];
  const frameAsks: string[] = [];
  const fileAsks: RecordingHost['fileAsks'] = [];
  const fileUrls: RecordingHost['fileUrls'] = [];
  let keys = 0;
  const host: RecordingHost = {
    by: options.by ?? 'maws',
    sent,
    links,
    files,
    paths,
    bodies,
    images,
    frames,
    frameAsks,
    fileAsks,
    fileUrls,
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
  if (options.history !== undefined) host.history = options.history;
  if (options.openFile) host.openFile = (abs, line) => void files.push({ abs, line });
  if (options.openPath) host.openPath = (path, line, { main, agent, conversation }) => void paths.push({ path, line, main, ...(agent !== undefined && { agent }), ...(conversation !== undefined && { conversation }) });
  if (options.sessionHeld !== undefined) host.sessionHeld = options.sessionHeld;
  if (options.frame !== undefined) {
    const answer = options.frame === true ? () => 'mint' as const : options.frame;
    const mint = (document: string): SealedFrameLoad => {
      const entry = { document, url: `https://frame.test/${frames.length + 1}`, released: false };
      frames.push(entry);
      return { ok: true, url: entry.url, release: () => void (entry.released = true) };
    };
    host.frame = (document) => {
      frameAsks.push(document);
      const given = answer(document);
      return given === 'mint' ? Promise.resolve(mint(document)) : given === 'none' ? Promise.resolve({ ok: false }) : given;
    };
  }
  if (options.file !== undefined) {
    const given = options.file;
    host.file = (session, file, signal) => {
      fileAsks.push({ session, sha256: file.sha256, kind: file.kind });
      if (given !== true) return given(session, file, signal);
      const entry = { sha256: file.sha256, url: `blob:fixture/${fileUrls.length + 1}`, released: false };
      fileUrls.push(entry);
      return Promise.resolve({ ok: true, url: entry.url, release: () => void (entry.released = true) });
    };
  }
  return host;
}
