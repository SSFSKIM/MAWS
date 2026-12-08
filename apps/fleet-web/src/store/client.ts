// Every call of the store's member routes (Z4: apps/org-protocol/src/store-member.ts and store-session.ts), as the
// page makes them (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M4). Each asks the site's own origin,
// which hands it to the hub's Worker untouched; the session's cookie is the hub's, which the page never sees.
//
// What comes back is held to Z4's guards: an answer out of its shape is the hub's fault and is no answer. A refusal is
// read by its `error`, and a `401 no-session` by its `detail` (the hub gives one always): `not-yours` says Access signed
// the browser in as another member while this browser's session is alive at the hub; any other is a session that ended
// or never was. On every route but the sign-in's two, such a `401` is told to `onLost`'s listeners before the call
// throws, so whoever shows the store stops at once. So is every loss of this member's standing in front of the session:
// a redirect into Access's own sign-in (never a `401`; the page reloads into it as a navigation), the site's refusal of
// an assertion that does not verify, and the hub's `403 not-a-member` for an Access identity its org does not hold.
import {
  isStoreBytesAnswer,
  isStoreChallenge,
  isStoreIndex,
  isStoreMachines,
  isStoreMark,
  isStorePressView,
  isStoreRecordsReadAnswer,
  isStoreSession,
  isStoreStreamRead,
  isStoreWaiting,
  STORE_MEMBER_PATHS,
  storeCancelPath,
  storeFilePath,
  storeIndexPath,
  storeMarksPath,
  storePressesPath,
  storePressLinesPath,
  storePressPath,
  storeRecordsPath,
  storeStreamPath,
  storeUploadPath,
  type Hex64,
  type StoreBytesAnswer,
  type StoreChallenge,
  type StoreIndex,
  type StoreMachines,
  type StoreMark,
  type StoreMarkCall,
  type StorePressView,
  type StorePushCall,
  type StoreRecordsReadAnswer,
  type StoreSession,
  type StoreSessionCall,
  type StoreStreamRead,
  type StoreWaiting,
} from 'org-protocol';
import { PUSH_KEY_PATH, type PushKey } from 'desk-hub/protocol';

/** The feed's socket as the page reads it: text frames, and how it closed. */
export type FeedSocket = {
  send(text: string): void;
  close(): void;
  listen(on: { message(text: string): void; closed(code: number): void }): void;
};

/** How the page reaches its own origin: a fetch, and the feed's socket once it is open. */
export type StoreTransport = {
  fetch(path: string, init: RequestInit): Promise<Response>;
  /** Opens a WebSocket at `path` of the site's `wss://` origin; rejects when it closes before it opened. */
  connect(path: string): Promise<FeedSocket>;
};

/** The browser's own: same-origin, never redirected, never cached. */
export function browserTransport(): StoreTransport {
  return {
    fetch: (path, init) => fetch(path, { credentials: 'same-origin', redirect: 'manual', cache: 'no-store', ...init }),
    connect: (path) =>
      new Promise((resolve, reject) => {
        const socket = new WebSocket(`wss://${location.host}${path}`);
        let open = false;
        let on: Parameters<FeedSocket['listen']>[0] | null = null;
        socket.addEventListener('open', () => {
          open = true;
          resolve({ send: (text) => socket.send(text), close: () => socket.close(), listen: (listener) => void (on = listener) });
        });
        socket.addEventListener('message', (event) => on?.message(String(event.data)));
        socket.addEventListener('close', (event) => {
          if (open) on?.closed(event.code);
          else reject(new StoreUnreachable(`${path}: the feed closed before it opened (${event.code})`));
        });
      }),
  };
}

/** A refusal the hub (or the site's Worker) answered: its status and its body's `error`, with what else it said. */
export class StoreRefused extends Error {
  constructor(
    readonly status: number,
    readonly error: string,
    readonly detail?: string,
    /** A press's refusal by the hub's check (`press-refused`). */
    readonly refusal?: string,
    /** What the hub said of it, in its words. */
    readonly said?: string,
  ) {
    super(`${status} ${error}${detail === undefined ? '' : ` (${detail})`}${refusal === undefined ? '' : ` ${refusal}`}`);
  }
}

/** No answer to use: the site was not reached, or answered what is not its shape, or failed (5xx). */
export class StoreUnreachable extends Error {}

/** Access's own session ended: a request was redirected to its sign-in. */
export class AccessEnded extends Error {}

/**
 * What was lost, as the page reads it:
 *   not-yours      the session is alive at the hub under another Access identity
 *   ended          the session ended, or never was (`missing`, `ended`, any other `detail`)
 *   not-a-member   Access signed the browser in as someone the org does not hold
 *   access         Access's own session ended or no longer verifies
 * In each the store is no longer this page's to show; only `ended` says the session is gone.
 */
export type Lost = 'not-yours' | 'ended' | 'not-a-member' | 'access';

const readLost = (detail: string | undefined): Lost => (detail === 'not-yours' ? 'not-yours' : 'ended');

const JSON_TYPE = { 'content-type': 'application/json' };

export class StoreClient {
  #lost = new Set<(lost: Lost) => void>();

  constructor(private readonly transport: StoreTransport) {}

  /** Told every loss (`Lost`) before the call that met it throws; a sign-in's own `401` is its answer, and no loss. */
  onLost(listener: (lost: Lost) => void): () => void {
    this.#lost.add(listener);
    return () => void this.#lost.delete(listener);
  }

  #tell(lost: Lost): void {
    for (const listener of [...this.#lost]) listener(lost);
  }

  // ---- The sign-in's (V1) ----------------------------------------------------------------------------------------

  challenge(): Promise<StoreChallenge> {
    return this.#call(STORE_MEMBER_PATHS.challenge, { method: 'POST' }, isStoreChallenge, { signIn: true });
  }

  /** `POST /api/store/session`: the hub sets its cookie with the answer. */
  signIn(call: StoreSessionCall): Promise<StoreSession> {
    return this.#call(STORE_MEMBER_PATHS.session, { method: 'POST', headers: JSON_TYPE, body: JSON.stringify(call) }, isStoreSession, { signIn: true });
  }

  session(): Promise<StoreSession> {
    return this.#call(STORE_MEMBER_PATHS.session, {}, isStoreSession);
  }

  /** Ends this browser's session at the hub. */
  async signOut(): Promise<void> {
    await this.#call(STORE_MEMBER_PATHS.session, { method: 'DELETE' }, isDone);
  }

  // ---- Reading -----------------------------------------------------------------------------------------------------

  machines(): Promise<StoreMachines> {
    return this.#call(STORE_MEMBER_PATHS.machines, {}, isStoreMachines);
  }

  index(ref: string): Promise<StoreIndex> {
    return this.#call(storeIndexPath(ref), {}, isStoreIndex);
  }

  records(ref: string, kind: string, ids: string[]): Promise<StoreRecordsReadAnswer> {
    return this.#call(storeRecordsPath(ref), { method: 'POST', headers: JSON_TYPE, body: JSON.stringify({ v: 1, kind, ids }) }, isStoreRecordsReadAnswer);
  }

  stream(ref: string, at: { kind: string; project: string; writer: string; after: number }): Promise<StoreStreamRead> {
    return this.#call(storeStreamPath(ref, at), {}, isStoreStreamRead);
  }

  /** The member's own count, what a push to them would carry now (H5's MS14): the icon's badge. */
  waiting(): Promise<StoreWaiting> {
    return this.#call(STORE_MEMBER_PATHS.waiting, {}, isStoreWaiting);
  }

  mark(ref: string, call: StoreMarkCall): Promise<StoreMark> {
    return this.#call(storeMarksPath(ref), { method: 'PUT', headers: JSON_TYPE, body: JSON.stringify(call) }, isStoreMark);
  }

  // ---- Acting ------------------------------------------------------------------------------------------------------

  upload(ref: string, sha256: Hex64, bytes: Uint8Array<ArrayBuffer>): Promise<StoreBytesAnswer> {
    return this.#call(storeUploadPath(ref, sha256), { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: bytes }, isStoreBytesAnswer);
  }

  /** Posts a press as the text it was signed into; `made` is false where the hub held the same press already. */
  async press(ref: string, text: string): Promise<{ view: StorePressView; made: boolean }> {
    const { value, status } = await this.#ask(storePressesPath(ref), { method: 'POST', headers: JSON_TYPE, body: text }, isStorePressView);
    return { view: value, made: status === 201 };
  }

  fate(ref: string, key: string): Promise<StorePressView> {
    return this.#call(storePressPath(ref, key), {}, isStorePressView);
  }

  /** A press of the member's read by its key with its lines, which the hub gives while it waits or is handed (MAWS
   * issue 1087, built as 1090); a hub of before, or an answered press, answers without them. Only this read asks for them. */
  pressLines(ref: string, key: string): Promise<StorePressView> {
    return this.#call(storePressLinesPath(ref, key), {}, isStorePressView);
  }

  /** The bytes a record names, read whole from the store's bytes route for that record: for the page to decode itself
   * (a sheet's reference), never to draw as a document. A picture or a video is drawn from the route's address. */
  async fileBytes(ref: string, sha256: Hex64, at: { kind: string; record: string }): Promise<Uint8Array> {
    const path = storeFilePath(ref, sha256, at);
    const response = await this.#answer(path, {}, {});
    if (!response.ok) throw await this.#refused(path, response, {});
    return new Uint8Array(await response.arrayBuffer());
  }

  cancel(ref: string, key: string): Promise<StorePressView> {
    return this.#call(storeCancelPath(ref, key), { method: 'POST' }, isStorePressView);
  }

  keepPush(call: StorePushCall): Promise<void> {
    return this.#call(STORE_MEMBER_PATHS.push, { method: 'PUT', headers: JSON_TYPE, body: JSON.stringify(call) }, isDone).then(() => {});
  }

  /** `quiet`: a refusal is this call's answer alone and tells no listener a loss (a drop tried across an identity's end,
   * where the hub refuses the cookie of the account before). */
  dropPush(endpoint: string, options: { quiet?: boolean } = {}): Promise<void> {
    return this.#call(STORE_MEMBER_PATHS.push, { method: 'DELETE', headers: JSON_TYPE, body: JSON.stringify({ v: 1, endpoint }) }, isDone, { quiet: options.quiet }).then(() => {});
  }

  /** The hub's push key, the `applicationServerKey` a subscription is made under: one of the hub's older routes the
   * site hands on, answered under Access alone. */
  async pushKey(): Promise<string> {
    return (await this.#call(PUSH_KEY_PATH, {}, isPushKey)).key;
  }

  /** The feed's socket. */
  feed(): Promise<FeedSocket> {
    return this.transport.connect(STORE_MEMBER_PATHS.socket);
  }

  // ---- The one way a call is made ----------------------------------------------------------------------------------

  async #call<T>(path: string, init: RequestInit, guard: (value: unknown) => value is T, how: Asking = {}): Promise<T> {
    return (await this.#ask(path, init, guard, how)).value;
  }

  async #ask<T>(path: string, init: RequestInit, guard: (value: unknown) => value is T, how: Asking = {}): Promise<{ value: T; status: number }> {
    const response = await this.#answer(path, init, how);
    if (response.ok) {
      const body: unknown = await response.json().catch(() => undefined);
      if (!guard(body)) throw new StoreUnreachable(`${path}: the answer is not its shape`);
      return { value: body, status: response.status };
    }
    throw await this.#refused(path, response, how);
  }

  /** The site's answer to one request, a redirect into Access's sign-in told and thrown. */
  async #answer(path: string, init: RequestInit, how: Asking): Promise<Response> {
    let response: Response;
    try {
      response = await this.transport.fetch(path, init);
    } catch (error) {
      throw new StoreUnreachable(`${path}: the site did not answer (${error instanceof Error ? error.message : String(error)})`);
    }
    if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
      if (!how.quiet) this.#tell('access');
      throw new AccessEnded(`${path}: Access's sign-in has ended`);
    }
    return response;
  }

  /** What an answer that is not ok is, any loss it says told first. */
  async #refused(path: string, response: Response, how: Asking): Promise<Error> {
    const tell = (lost: Lost) => void (how.quiet ? undefined : this.#tell(lost));
    const body: unknown = await response.json().catch(() => undefined);
    const refused = refusalOf(body);
    if (refused === null || response.status >= 500) return new StoreUnreachable(`${path}: ${response.status}${refused === null ? '' : ` ${refused.error}`}`);
    // The site's own refusal of an assertion that does not verify: Access is no longer in front of this browser's session.
    if (response.status === 403 && refused.error === 'access') {
      tell('access');
      return new AccessEnded(`${path}: Access refused the request`);
    }
    if (response.status === 403 && refused.error === 'not-a-member') tell('not-a-member');
    if (response.status === 401 && refused.error === 'no-session' && !how.signIn) tell(readLost(refused.detail));
    return new StoreRefused(response.status, refused.error, refused.detail, refused.refusal, refused.message);
  }
}

const isPushKey = (value: unknown): value is PushKey => typeof (value as Partial<PushKey> | null)?.key === 'string' && (value as PushKey).key.length > 0;

/** `signIn`: a sign-in's own call, whose `401` is its answer and no loss; `quiet`: no loss is told at all. */
type Asking = { signIn?: boolean; quiet?: boolean };

const isDone = (value: unknown): value is { v: 1 } => typeof value === 'object' && value !== null && (value as { v?: unknown }).v === 1;

/** A refusal's body, read loosely: the hub's own `error`s are Z4's, the site's and the older guard's are their own. */
function refusalOf(body: unknown): { error: string; detail?: string; refusal?: string; message?: string } | null {
  if (typeof body !== 'object' || body === null) return null;
  const { error, detail, refusal, message } = body as Record<string, unknown>;
  if (typeof error !== 'string') return null;
  return { error, ...(typeof detail === 'string' ? { detail } : {}), ...(typeof refusal === 'string' ? { refusal } : {}), ...(typeof message === 'string' ? { message } : {}) };
}
