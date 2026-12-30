// P4-B5: the owner's Send to (docs/doperpowers/plans/2026-10-19-p4-smoothing.md §4.7 and P4-B5; the schema
// src/shared/ipc/schema/delivery.ts). The owner's two rules hold for both targets: a send takes no Claude turn (no
// session is started, no prompt is sent), and MAWS holds no Google credential of its own.
//
// P5 O4 M2 (docs/doperpowers/plans/2026-10-31-p5-o4-services.md, Interfaces §G; D14, D15, D30, D38): the machine's,
// composed by the spine's root over the connectors' owner delivery, but for the export, which stays the app's step until
// O5: main's `delivery.send` exports and hands the file's path to `delivery.deliver` (main-only), which admits it only
// as an own-file export of the artifact under `<profile>/artifacts/<artifactId>/exports/` (its name in the export
// grammar for the format and revision, a regular file with no link below the profile), sends it and removes it,
// whatever the answer. A path not admitted is not the delivery's to remove: it answers `export`, nothing sent.
// P5 O7 M5c (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, Interfaces §O): `delivery.send` is the machine's
// too, the export and the delivery both here: the library's Export through the root's own (`exportArtifact`), then the
// same admission and send in process; main's own send stays the shim for a `mawsd` whose welcome lists no
// `machine.delivery`, and `delivery.deliver` stays served for the OX1 window.
//
// - Notion: the export in Notion's enhanced Markdown (X31's `notion` dialect) made into a page by Notion's
//   `notion-create-pages` through MAWS's own connection (route D, ../connectors/owner-delivery.ts), whose sign-in is
//   the one route D seals; the host admits the write.
// - Drive: the export in the owner's format uploaded by the gws CLI the owner installed on this machine (./gws.ts), run
//   with the login-shell environment the spine captured; the CLI keeps its own sign-in, which its own login makes (its
//   URL opened on the asking client). MAWS stores nothing of it. A machine with no gws reads `absent` (D38), and a
//   delivery to Drive there answers `absent`, sends nothing and removes the export.
// - A run is the window's (`runId`): cancelled until it writes, never after (a request that may have reached the service
//   is never called back, and a failure after it says so: `maybeSent`); its signal is read again after every await, the
//   last read and the write one synchronous step. One run per artifact and target at a time. A cancel for a run the
//   service does not know yet (main's hand-off is under way, D15) is a tombstone the run's start consumes, answering
//   `cancelled` with nothing sent; tombstones have no expiry and are bounded, and a cancel for a run already ended
//   answers false.
// - A located source is named back by its handle; one the service no longer keeps is refused (`source`), never found
//   afresh, so a send goes through the server the sheet showed or not at all.
// - A receipt is held in memory for the service's life (the spine's residency, D30): the latest of each artifact and
//   target, broadcast as it is made, for the header and the library's row. No delivery record persists.
import { randomUUID } from 'node:crypto';
import { constants, createWriteStream } from 'node:fs';
import { lstat, mkdtemp, open, realpath, rm, unlink, type FileHandle } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { pipeline } from 'node:stream/promises';
import { basename, dirname, extname, join, normalize } from 'node:path';
import { isNoClient, NO_CLIENT_REASON, type ClientPort } from '@shared/client/port';
import type { HandlerContext } from '@shared/ipc/client';
import { artifactExportName, type ArtifactExportFormat } from '@shared/maws/tools';
import { ipcError } from '@shared/ipc/errors'; // P5 O7 M5c
import type { CommandInput, CommandResult } from '@shared/ipc/schema';
import type { DirectSource } from '@shared/ipc/schema/connectors';
import type { DeliveryConnectAnswer, DeliveryFailure, DeliveryReceipt, DeliverySendAnswer, DeliveryStatus, DriveStatus, NotionStatus } from '@shared/ipc/schema/delivery';
import type { ServicesBus } from '@shared/spine/bus';
import type { RelayedCallbacks, RelayedReceiver } from '../connectors/relayed-callback';
import { driveConsent } from './drive-consent';
import type { DeliverySource, OwnerDelivery } from '../connectors/owner-delivery';
import type { DirectSendAnswer } from '../connectors/direct-route';
import { confirmOpened, NO_LINK, walk, WALKED } from '../fs/no-link';
import type { SpineHosts } from '../spine-root';
import { findGws, gwsLogin, gwsUpload, readGwsState, type GwsState } from './gws';
import { NOTION_CONTENT_MAX_BYTES, NOTION_HOSTS, NOTION_TOOL, notionArguments, notionTitle, readNotionAnswer } from './notion';

import { DELIVERY_STATUS_DEADLINE_MS } from './deadlines';

export { DELIVERY_STATUS_DEADLINE_MS };
export const DELIVERY_SOURCE_LIMIT = 64; // located sources' handles kept
export const DELIVERY_RECEIPT_LIMIT = 1_000;
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';
const WORDS_MAX = 300;

const MIME: Record<ArtifactExportFormat, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  pngs: 'application/zip',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  md: 'text/markdown',
  html: 'text/html',
  claude: 'application/zip',
};

export interface GwsDriver {
  find: typeof findGws;
  state: typeof readGwsState;
  login: typeof gwsLogin;
  upload: typeof gwsUpload;
}

export interface DeliveryDeps {
  bus: Pick<ServicesBus, 'register' | 'emit'>;
  hosts: Pick<SpineHosts, 'dispatch'>; // the engine host's `artifacts.get`
  relayed?: RelayedCallbacks; // the spine's one registry for connectors.callback; without it no remote consent can start
  connectors: OwnerDelivery | null; // route D's owner delivery; null: no route D
  shellEnv(): Promise<Record<string, string>>; // the login-shell environment as it is known now
  shellAnswered?(): boolean; // whether that is the shell's own answer yet; absent, it is
  port: Pick<ClientPort, 'openExternal'>; // the client port (OX4): gws's sign-in page, in the asking client's browser
  artifactsRoot: string; // <profile>/artifacts: where `delivery.deliver` admits an export
  gws?: GwsDriver; // tests
  readFile?: (file: FileHandle) => Promise<string>; // tests: the Notion export's read, through the admitted descriptor
  // P5 O7 M5c: the library's Export (`artifacts.export`) as this root answers it (mawsd: its render seam; main's embedded
  // root: main's export service), through which `delivery.send` exports here. Absent: a root that exports nothing serves
  // no `delivery.send`.
  exportArtifact?: ExportArtifact;
  now?: () => number;
  log?: (line: string) => void;
}

export type ExportArtifact = (input: CommandInput<'artifacts.export'>, context: HandlerContext) => Promise<CommandResult<'artifacts.export'>>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// The export, open, when `exportPath` is an own-file export of the artifact at `revision` in `format` under its exports
// directory, with no link below the profile (the directory's real path is the artifact's own, and the file opens as a
// regular file with no link on the way): its canonical path and the descriptor that admission opened, which is what is
// sent (the pathname may name something else by then); the caller closes it. Null otherwise. Links above
// `artifactsRoot` are the profile's own location, as the profile names it.
export interface AdmittedExport {
  readonly path: string;
  readonly file: FileHandle;
}
export async function admitExport(artifactsRoot: string, request: { artifactId: string; format: ArtifactExportFormat; revision: number; exportPath: string }): Promise<AdmittedExport | null> {
  const { artifactId, format, revision, exportPath } = request;
  if (normalize(exportPath) !== exportPath || dirname(exportPath) !== join(artifactsRoot, artifactId, 'exports')) return null;
  const name = basename(exportPath);
  const exportId = /^\d+-[a-z]+-([0-9a-f-]{36})\.[a-z]+$/.exec(name)?.[1];
  if (exportId === undefined || !UUID.test(exportId) || name !== artifactExportName(revision, format, exportId)) return null;
  let directory: string;
  try {
    directory = await realpath(dirname(exportPath));
    if (directory !== join(await realpath(artifactsRoot), artifactId, 'exports')) return null;
    if (WALKED) await walk(directory);
  } catch {
    return null;
  }
  const canonical = join(directory, name);
  let handle;
  try {
    handle = await open(canonical, constants.O_RDONLY | constants.O_NONBLOCK | NO_LINK);
  } catch {
    return null;
  }
  let admitted = false;
  try {
    await confirmOpened(handle.fd, canonical);
    admitted = (await handle.stat()).isFile();
    return admitted ? { path: canonical, file: handle } : null;
  } catch {
    return null;
  } finally {
    if (!admitted) await handle.close();
  }
}

interface Run {
  controller: AbortController;
  written: boolean; // its request may have reached the service: no longer cancelled
  exporting: boolean; // P5 O7 M5c: `delivery.send`'s export is under way here
}

const failure = (why: DeliveryFailure, extra: { maybeSent?: boolean; message?: string } = {}): DeliverySendAnswer => ({ ok: false, why, ...(extra.maybeSent && { maybeSent: true }), ...(extra.message && { message: extra.message.slice(0, WORDS_MAX) }) });
const words = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, WORDS_MAX);

// Route D's closed reasons as the sheet words them; after the write (or past it, unknown), `maybeSent`.
function notionFailure(answer: Extract<DirectSendAnswer, { ok: false }>): DeliverySendAnswer {
  // P4-B5 review: ended with no typed answer; it may have reached Notion only if its command went out
  if (answer.reason === 'lost') return answer.credential === false ? failure('unauthorized') : answer.sent ? failure('failed', { maybeSent: true }) : failure('unavailable');
  if (answer.failure === 'refused') return failure('deleted');
  switch (answer.reason) {
    case 'unauthorized':
    case 'credential':
      return failure('unauthorized');
    case 'source':
    case 'changed':
      return failure('source');
    case 'toolMissing':
    case 'taskRequired':
      return failure('toolMissing');
    case 'cancelled':
      return failure('cancelled');
    case 'timeout':
      return failure('timeout', { maybeSent: true });
    case 'transport':
    case 'notJson':
      return failure('transport', { maybeSent: true });
    case 'tooLarge':
      return failure('transport', { maybeSent: true }); // the answer was too large to carry: the page was likely made
    default: // connection, capacity, store, grant
      return failure('unavailable');
  }
}

function driveStatusOf(state: GwsState): DriveStatus {
  switch (state.state) {
    case 'ready':
      return { target: 'drive', state: 'ready', ...(state.user && { user: state.user.slice(0, 320) }) };
    case 'noDrive':
      return { target: 'drive', state: 'noDrive', ...(state.user && { user: state.user.slice(0, 320) }) };
    case 'expired':
      return { target: 'drive', state: 'expired', ...(state.message && { message: state.message.slice(0, WORDS_MAX) }) };
    case 'failed':
      return { target: 'drive', state: 'failed', ...(state.message && { message: state.message.slice(0, WORDS_MAX) }) };
    default:
      return { target: 'drive', state: state.state };
  }
}

export function startDelivery(deps: DeliveryDeps): { stop(): void } {
  const { bus } = deps;
  const gws: GwsDriver = deps.gws ?? { find: findGws, state: readGwsState, login: gwsLogin, upload: gwsUpload };
  const now = deps.now ?? (() => Date.now());
  const log = deps.log ?? ((line: string) => console.warn(`[delivery] ${line}`));
  const readExport = deps.readFile ?? ((file: FileHandle) => file.readFile('utf8'));
  const sources = new Map<string, DirectSource>(); // a located source's handle, the window's to name back
  const receipts = new Map<string, DeliveryReceipt>(); // by artifact and target
  const runs = new Map<string, Run>(); // by run id
  const tombstones = new Set<string>(); // P5 O4 D15: runs cancelled before they began here, oldest first
  const ended = new Set<string>(); // runs that began and ended here, oldest first: a late cancel of one is no tombstone
  const active = new Set<string>(); // artifact and target with a run under way
  const stopping = new AbortController(); // main's going: every run ends
  let stopped = false;

  const keep = (source: DirectSource): string => {
    const key = randomUUID();
    sources.set(key, source);
    if (sources.size > DELIVERY_SOURCE_LIMIT) sources.delete(sources.keys().next().value as string);
    return key;
  };
  const deadline = (ms: number) => AbortSignal.any([stopping.signal, AbortSignal.timeout(ms)]);

  // ── status ──
  async function notionStatus(artifactId: string): Promise<NotionStatus> {
    if (!deps.connectors) return { target: 'notion', state: 'unavailable' };
    const found = await deps.connectors.find({ tool: NOTION_TOOL, urlHosts: NOTION_HOSTS, artifactId }, deadline(DELIVERY_STATUS_DEADLINE_MS));
    if (found === null) return { target: 'notion', state: 'unavailable' };
    const first = found.sources[0];
    if (!first) return { target: 'notion', state: 'none', why: found.live === 0 ? 'noSession' : 'notFound' };
    const source = { key: keep(first.source), server: first.source.server, scope: first.source.scope, transport: first.source.transport, file: first.source.path };
    switch (first.connection) {
      case 'connected':
      case 'local':
      case 'open':
        return { target: 'notion', state: 'ready', connection: first.connection, source };
      case 'signIn':
      case 'reconnect':
      case 'busy':
        return { target: 'notion', state: first.connection, source };
      default:
        return { target: 'notion', state: 'unavailable' };
    }
  }

  async function driveState(signal: AbortSignal): Promise<{ bin: string | null; env: Record<string, string>; state: GwsState }> {
    const env = await deps.shellEnv();
    const bin = await gws.find(env);
    if (bin === null) return { bin, env, state: deps.shellAnswered?.() === false ? { state: 'failed', why: 'unreadable', message: 'MAWS is still reading your shell’s settings.' } : { state: 'absent' } };
    return { bin, env, state: await gws.state(bin, env, { signal }) };
  }

  // A source the window named by its handle (`unknown`: not kept, as once evicted), else, when it named none, the first
  // one found now that can send.
  async function sourceFor(key: string | undefined, artifactId: string, signal: AbortSignal): Promise<DeliverySource | DirectSource | 'unknown' | null> {
    if (key !== undefined) return sources.get(key) ?? 'unknown';
    const found = await deps.connectors?.find({ tool: NOTION_TOOL, urlHosts: NOTION_HOSTS, artifactId }, signal);
    return found?.sources[0] ?? null;
  }
  const directOf = (found: DeliverySource | DirectSource): DirectSource => ('source' in found ? found.source : found);

  // ── runs ──
  const bounded = (set: Set<string>, runId: string) => {
    set.add(runId);
    if (set.size > DELIVERY_RECEIPT_LIMIT) set.delete(set.values().next().value as string);
  };
  // `cancelled`: a cancel reached the service before the run did (its tombstone is consumed)
  function begin(runId: string): Run | 'cancelled' | null {
    if (tombstones.delete(runId)) return 'cancelled';
    if (stopped || runs.has(runId) || ended.has(runId)) return null;
    const run: Run = { controller: new AbortController(), written: false, exporting: false };
    runs.set(runId, run);
    return run;
  }
  function end(runId: string): void {
    if (runs.delete(runId)) bounded(ended, runId);
  }
  const signalOf = (run: Run) => AbortSignal.any([run.controller.signal, stopping.signal]);

  // gws writes one credentials file, including a shared temporary file while signing in.
  let signingInDrive = false;
  async function connect({ runId, target, artifactId, source, callback }: CommandInput<'delivery.connect'>, { client, remote, op }: HandlerContext): Promise<DeliveryConnectAnswer> {
    const elsewhere = remote === true || op !== undefined;
    if (elsewhere && (!deps.relayed || (target === 'notion' && !callback))) return { ok: false, why: 'unavailable' };
    if (target === 'drive' && signingInDrive) return { ok: false, why: 'busy' };
    const run = begin(runId);
    if (run === 'cancelled') return { ok: false, why: 'cancelled' };
    if (!run) return { ok: false, why: 'busy' };
    const signal = signalOf(run);
    const cancel = () => run.controller.abort();
    const off = elsewhere ? client.onGone(cancel) : undefined;
    let receiver: RelayedReceiver | null = null;
    let why: 'denied' | 'failed' | undefined;
    const drive = elsewhere && target === 'drive' ? driveConsent(deps.relayed!, client, signal, (failure) => { why = failure; cancel(); }) : null;
    if (target === 'drive') signingInDrive = true;
    try {
      if (target === 'notion') {
        if (callback) {
          receiver = deps.relayed?.arm(client, callback.port, cancel) ?? null;
          if (!receiver) return { ok: false, why: 'busy' };
        }
        if (!deps.connectors) return { ok: false, why: 'unavailable' };
        const found = await sourceFor(source, artifactId, signal);
        if (found === 'unknown') return { ok: false, why: 'source' };
        if (!found) return { ok: false, why: signal.aborted ? 'cancelled' : 'none' };
        const made = await deps.connectors.connect(directOf(found), signal, client, receiver?.listen);
        if (made.ok) return { ok: true };
        if (made.why === 'cancelled') return { ok: false, why: 'cancelled' };
        if (made.why === 'timeout') return { ok: false, why: 'timeout' };
        if (made.why === 'denied') return { ok: false, why: 'denied' };
        if (made.why === 'busy') return { ok: false, why: 'busy' };
        if (made.why === 'refused') return { ok: false, why: 'refused' };
        return { ok: false, why: 'failed' };
      }
      const { bin, env, state } = await driveState(signal);
      if (bin === null) return { ok: false, why: 'absent' };
      if (state.state === 'needsSetup') return { ok: false, why: 'needsSetup' };
      // a sign-in that lacks Drive keeps what it had and adds Drive; a first one asks for Drive alone
      const scopes = state.state === 'noDrive' ? [...new Set([...state.scopes, DRIVE_SCOPE])] : undefined;
      // a page the port did not open fails the login as the CLI's could-not-open (./gws.ts)
      const openUrl = async (url: string) => {
        const page = drive ? { url: await drive.arm(url), driveRunId: runId } : { url };
        if (signal.aborted) return;
        const answer = await deps.port.openExternal(client, page);
        if (isNoClient(answer) || !answer.opened) throw new Error(isNoClient(answer) ? NO_CLIENT_REASON : answer.reason);
      };
      const login = await gws.login(bin, env, { ...(scopes && { scopes }), openUrl, signal });
      if (why) return { ok: false, why };
      if (login.ok) return { ok: true };
      if (elsewhere) return { ok: false, why: login.why }; // CLI diagnostics can include the whole consent address
      return { ok: false, why: login.why, ...(login.message && { message: login.message.slice(0, WORDS_MAX) }) };
    } catch {
      log(`the ${target} sign-in failed`);
      return { ok: false, why: why ?? (signal.aborted ? 'cancelled' : 'failed') };
    } finally {
      off?.();
      receiver?.release();
      drive?.release();
      if (target === 'drive') signingInDrive = false;
      end(runId);
    }
  }

  // P5 O4 M2 (Interfaces §G; D14, D38): main's export, admitted, sent and then removed whatever the answer
  // The task review's finding 1: what is sent is read through the admitted descriptor (Notion), or a private copy made
  // through it (Drive, whose CLI takes a path), never the pathname again; the copy goes with the export.
  async function deliver(input: CommandInput<'delivery.deliver'>): Promise<DeliverySendAnswer> {
    const admitted = await admitExport(deps.artifactsRoot, input);
    if (admitted === null) {
      log(`an export handed over for ${input.target} was not admitted: nothing was sent`);
      return failure('export');
    }
    const copies: string[] = [];
    try {
      return await send(input, admitted, copies);
    } finally {
      await removeAdmitted(admitted, input.target);
      for (const directory of copies) await rm(directory, { recursive: true, force: true }).catch(() => log(`a copy of an export sent to ${input.target} was not removed`));
    }
  }

  // The admitted export's own file, unlinked only while its path still names that file (its device and inode, as the
  // descriptor reads them); a directory or another file in its place is left, and said. The descriptor closes last.
  async function removeAdmitted(admitted: AdmittedExport, target: string): Promise<void> {
    try {
      const own = await admitted.file.stat();
      const now = await lstat(admitted.path).catch(() => null);
      if (now === null) return;
      if (!now.isFile() || now.dev !== own.dev || now.ino !== own.ino) {
        log(`the export sent to ${target} was replaced meanwhile: what is in its place was left`);
        return;
      }
      await unlink(admitted.path);
    } catch {
      log(`an export sent to ${target} was not removed`);
    } finally {
      await admitted.file.close().catch(() => {});
    }
  }

  // The admitted export's bytes in a fresh file under a directory of the service's own (0700, the file 0600), for gws;
  // `copies` names the directory for the caller to remove.
  async function privateCopy(admitted: AdmittedExport, copies: string[]): Promise<string> {
    const directory = await mkdtemp(join(tmpdir(), 'maws-delivery-'));
    copies.push(directory);
    const copy = join(directory, basename(admitted.path));
    await pipeline(admitted.file.createReadStream({ start: 0, autoClose: false }), createWriteStream(copy, { flags: 'wx', mode: 0o600 }));
    return copy;
  }

  // P5 O7 M5c: what a run sends to, read before anything is sent (D38: no gws here is `absent`): Notion's connector, or
  // gws, whose own sign-in is read first (past it the CLI would reach another identity's credentials, ./gws.ts); a refusal
  // is the run's answer.
  type Prepared = { notion: DirectSource } | { drive: { bin: string; env: Record<string, string> } };
  async function prepare({ target, artifactId, source }: Pick<CommandInput<'delivery.send'>, 'target' | 'artifactId' | 'source'>, signal: AbortSignal): Promise<Prepared | DeliverySendAnswer> {
    if (target === 'notion') {
      if (!deps.connectors) return failure('unavailable');
      const found = await sourceFor(source, artifactId, signal);
      if (signal.aborted) return failure('cancelled');
      if (found === 'unknown') return failure('source');
      if (!found) return failure('none');
      return { notion: directOf(found) };
    }
    const { bin, env, state } = await driveState(signal);
    if (signal.aborted) return failure('cancelled');
    if (bin === null) return failure('absent');
    if (state.state === 'needsSetup') return failure('needsSetup');
    if (state.state !== 'ready') return failure(state.state === 'failed' ? 'failed' : 'auth', state.state === 'failed' && state.message ? { message: state.message } : {});
    return { drive: { bin, env } };
  }

  // One run, `delivery.deliver`'s and (P5 O7 M5c) `delivery.send`'s alike: begun (a cancel that came first answers
  // `cancelled`; a run id or an artifact and target under way, `busy`), its artifact read and its target prepared, then
  // `sending` (the export and its admission, then the send), ended whatever happens.
  async function underRun(request: Pick<CommandInput<'delivery.send'>, 'runId' | 'target' | 'artifactId' | 'format' | 'source'>, sending: (run: Run, signal: AbortSignal, title: string, prepared: Prepared) => Promise<DeliverySendAnswer>): Promise<DeliverySendAnswer> {
    const { runId, target, artifactId, format } = request;
    const slot = `${artifactId}\0${target}`;
    if (tombstones.delete(runId)) return failure('cancelled'); // P5 O4 D15: cancelled before it arrived
    if (active.has(slot)) return failure('busy');
    const run = begin(runId);
    if (run === 'cancelled') return failure('cancelled');
    if (!run) return failure('busy');
    active.add(slot);
    const signal = signalOf(run);
    try {
      const got = (await deps.hosts.dispatch('engine-host', 'artifacts.get', { artifactId, prepare: false })) as CommandResult<'artifacts.get'>;
      if (signal.aborted) return failure('cancelled');
      if (!got.ok) return failure('unavailable');
      if (!got.value.artifact) return failure('deleted');
      if (target === 'notion' && format !== 'md') return failure('invalid');
      const prepared = await prepare(request, signal);
      if ('ok' in prepared) return prepared;
      if (signal.aborted) return failure('cancelled'); // a cancel after the preparation's last read: nothing begins
      return await sending(run, signal, got.value.artifact.title, prepared);
    } catch (error) {
      if (signal.aborted && !run.written) return failure('cancelled'); // a read the cancel ended (gws's state)
      log(`the ${target} delivery of ${artifactId} failed: ${words(error)}`);
      return failure('failed', { maybeSent: run.written });
    } finally {
      active.delete(slot);
      end(runId);
    }
  }

  async function send(input: CommandInput<'delivery.deliver'>, admitted: AdmittedExport, copies: string[]): Promise<DeliverySendAnswer> {
    return underRun(input, (run, signal, _title, prepared) => transmit(input, admitted, prepared, run, signal, copies));
  }

  // The admitted export sent; the run's last read of its signal and its write one synchronous step, so a cancel
  // answered `cancelled` sends nothing.
  async function transmit(request: Pick<CommandInput<'delivery.deliver'>, 'target' | 'artifactId' | 'format' | 'versionId' | 'destination' | 'revision' | 'title'>, admitted: AdmittedExport, prepared: Prepared, run: Run, signal: AbortSignal, copies: string[]): Promise<DeliverySendAnswer> {
    const { path } = admitted;
    const { target, artifactId, format, versionId, destination, revision, title } = request;
    const writes = (): boolean => {
      if (signal.aborted) return false;
      run.written = true;
      return true;
    };
    const name = notionTitle(title);
    const receipt = (url: string | null, arrivedAs: string): DeliveryReceipt => ({ artifactId, target, at: now(), name: arrivedAs.slice(0, 2_000), url, format, revision, ...(versionId !== undefined && { versionId }), destination });
    if ('notion' in prepared) {
      const content = await readExport(admitted.file);
      if (signal.aborted) return failure('cancelled');
      if (Buffer.byteLength(content) > NOTION_CONTENT_MAX_BYTES) return failure('tooLarge');
      const args = notionArguments({ title, content, ...(destination.kind === 'inside' && { parent: destination.id }) });
      if (!writes()) return failure('cancelled'); // from here the request may reach Notion: no cancel calls it back (route D admits it at its write)
      const answer = await deps.connectors!.send(prepared.notion, { artifactId, tool: NOTION_TOOL, arguments: args }, stopping.signal);
      if (!answer.ok) return notionFailure(answer);
      const read = readNotionAnswer(answer.result);
      if (!read.ok) return failure('toolError', { message: read.message });
      return made(receipt(read.url, read.name ?? name));
    }
    const { drive } = prepared;
    const fileName = `${name}${extname(path)}`;
    const file = await privateCopy(admitted, copies);
    if (!writes()) return failure('cancelled'); // the upload is one request once gws runs: never called back
    const uploaded = await gws.upload(drive.bin, drive.env, { file, name: fileName, mime: MIME[format], ...(destination.kind === 'inside' && { parent: destination.id }), signal: stopping.signal });
    if (uploaded.ok) return made(receipt(uploaded.link ?? null, uploaded.name));
    switch (uploaded.why) {
      case 'timeout':
      case 'failed':
        return failure(uploaded.why, { maybeSent: true, ...(uploaded.message && { message: uploaded.message }) });
      case 'cancelled':
        return failure('cancelled', { maybeSent: true });
      default:
        return failure(uploaded.why, uploaded.message ? { message: uploaded.message } : {});
    }
  }

  // P5 O7 M5c (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "O4's surfaces: leases, the window, delivery on
  // the machine"): `delivery.send` here, where the export runs. The run begins and its target is read before anything is
  // exported (a state that cannot send exports nothing), then the library's Export (own-file, Notion's dialect for
  // Notion), its file admitted as `delivery.deliver` admits main's, then sent. A cancel during the export (the export
  // takes no signal and runs under its own budget) lets it finish and sends nothing; the export's file is removed on every
  // path, after the run ended.
  async function sendHere(input: CommandInput<'delivery.send'>, context: HandlerContext, exportArtifact: ExportArtifact): Promise<DeliverySendAnswer> {
    const held: { path: string | null; admitted: AdmittedExport | null } = { path: null, admitted: null };
    const copies: string[] = [];
    try {
      return await underRun(input, async (run, signal, title, prepared) => {
        const { runId, target, artifactId, format, versionId, board } = input;
        const asked = { artifactId, format, ownFile: true as const, ...(versionId !== undefined && { versionId }), ...(board !== undefined && { board }), ...(target === 'notion' && { dialect: 'notion' as const }) };
        // the run's last read of its signal before the export and the export's start, one synchronous step: the export
        // takes no signal, so a cancel answered before it never starts one
        if (signal.aborted) return failure('cancelled');
        run.exporting = true;
        let exported: CommandResult<'artifacts.export'>;
        try {
          exported = await exportArtifact(asked, context).catch((error: unknown): CommandResult<'artifacts.export'> => ({ ok: false, error: ipcError('internal', words(error)) }));
        } finally {
          run.exporting = false;
        }
        if (exported.ok) held.path = exported.value.path;
        if (signal.aborted) return failure('cancelled'); // D29: the export finished; its file goes below, nothing is sent
        if (!exported.ok) return failure('export', { message: exported.error.message });
        const { path, revision } = exported.value;
        held.admitted = await admitExport(deps.artifactsRoot, { artifactId, format, revision, exportPath: path });
        if (held.admitted === null) {
          log(`the export for ${target} (run ${runId}) was not admitted: nothing was sent`);
          return failure('export');
        }
        if (signal.aborted) return failure('cancelled');
        return transmit({ ...input, revision, title }, held.admitted, prepared, run, signal, copies);
      });
    } finally {
      if (held.admitted !== null) await removeAdmitted(held.admitted, input.target);
      else if (held.path !== null) await rm(held.path, { force: true }).catch(() => log(`an export for ${input.target} was not removed`));
      for (const directory of copies) await rm(directory, { recursive: true, force: true }).catch(() => log(`a copy of an export sent to ${input.target} was not removed`));
    }
  }

  function made(receipt: DeliveryReceipt): DeliverySendAnswer {
    const key = `${receipt.artifactId}\0${receipt.target}`;
    receipts.delete(key);
    receipts.set(key, receipt);
    if (receipts.size > DELIVERY_RECEIPT_LIMIT) receipts.delete(receipts.keys().next().value as string);
    bus.emit('delivery.receipt', receipt);
    return { ok: true, receipt };
  }

  bus.register('delivery.status', async ({ target, artifactId }): Promise<DeliveryStatus> => {
    if (target === 'notion') return notionStatus(artifactId);
    try {
      return driveStatusOf((await driveState(deadline(DELIVERY_STATUS_DEADLINE_MS))).state);
    } catch (error) {
      return { target: 'drive', state: 'failed', message: words(error) };
    }
  });
  bus.register('delivery.connect', connect);
  bus.register('delivery.deliver', (input) => deliver(input));
  const { exportArtifact } = deps;
  if (exportArtifact) bus.register('delivery.send', (input, context) => sendHere(input, context, exportArtifact)); // P5 O7 M5c
  bus.register('delivery.cancel', ({ runId }) => {
    const run = runs.get(runId);
    if (run) {
      if (run.written) return { cancelled: false };
      if (run.exporting) log(`a send was cancelled in its export phase (run ${runId})`); // P5 O7 M5c: main's shim's words (e2e/delivery.spec.ts)
      run.controller.abort();
      return { cancelled: true };
    }
    if (stopped || ended.has(runId)) return { cancelled: false }; // ended: nothing is called back
    bounded(tombstones, runId); // P5 O4 D15: main's hand-off is under way; the run's start answers `cancelled`
    return { cancelled: true };
  });
  bus.register('delivery.receipts', () => ({ receipts: [...receipts.values()] }));

  return {
    stop: () => {
      stopped = true;
      stopping.abort();
      tombstones.clear();
    },
  };
}
