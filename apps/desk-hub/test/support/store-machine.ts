// A scripted machine for the hosted store's suites (docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md): a
// machine the org state lists, on RL1 with `store` in its hello, that says `store-ready` once welcomed with `store`,
// reads its link from `store-ask`, and makes the store's calls (H0's `STORE_PATHS`) under its own credential: a sync's
// lists, records and files, and the inbox's presses, a press's file and its answers. Records are built with the
// package's own digests, so what it sends is what a machine would send.
import {
  recordDigest,
  streamDigest,
  whoseDigest,
  STORE_PATHS,
  storeBytesPath,
  type Hex64,
  type PressAnswer,
  type StoreEnvelope,
  type StoreList,
  type StoreRecord,
  type StoreRecordsCall,
  type StoreStatus,
  type StoreStream,
} from 'org-protocol';
import { createHash } from 'node:crypto';
import { machineFetch } from '../../fake-machine/org';
import { credentialHeaders } from '../../fake-machine/link';
import type { LocalHub } from './local';
import type { Rl1Machine, TestOrg } from './rl1';

export type StoreAsk = { t: 'store-ask'; link: number; lists: boolean; presses: boolean; sites: string[] };
export type Called = { status: number; body: Record<string, unknown> };

export const ON: StoreStatus = { on: true, readOnly: false, set: null, private: [] };
export const OFF: StoreStatus = { on: false, readOnly: false, set: null, private: [] };

/** The SHA-256 of `bytes`, as a file is named. */
export const sha = (bytes: Uint8Array): Hex64 => createHash('sha256').update(bytes).digest('hex');

/** A task-like record of a whole kind, whose `whose` is its machine's. */
export function wholeRecord(kind: string, id: string, body: Record<string, unknown>, more: Partial<StoreEnvelope> = {}): StoreRecord {
  return { envelope: { v: 1, kind, id, whose: { of: 'machine' }, lapses: null, bytes: [], ...more }, body };
}

/** A message-like record of a stream kind, at `seq` of the writer's stream in the project. */
export function streamRecord(kind: string, project: string, writer: string, seq: number, body: Record<string, unknown>, more: Partial<StoreEnvelope> = {}): StoreRecord {
  return { envelope: { v: 1, kind, id: `${project}/${writer}/${seq}`, stream: { project, writer, seq }, whose: { of: 'machine' }, lapses: null, bytes: [], ...more }, body };
}

/** A record's list entry. */
export const entryOf = (r: StoreRecord) => ({ id: r.envelope.id, digest: recordDigest(r.envelope, r.body), whose: whoseDigest(r.envelope.whose) });

/** A stream entry for the records of one stream. */
export function streamOf(records: StoreRecord[]): StoreStream {
  const seqs = records.map((r) => r.envelope.stream!.seq).sort((a, b) => a - b);
  const { project, writer } = records[0].envelope.stream!;
  return { project, writer, whose: whoseDigest(records[0].envelope.whose), from: seqs[0], to: seqs.at(-1)!, count: seqs.length, digest: streamDigest(seqs) };
}

export class StoreMachine {
  /** The list number this script sends next on the present link, by kind. */
  private readonly numbers = new Map<string, number>();
  link = 0;

  private constructor(
    readonly hub: LocalHub,
    readonly rl1: Rl1Machine,
  ) {}

  /** A listed machine on RL1 that advertises `store`, welcomed; `ready` says `store-ready` and reads its link. */
  static async listed(org: TestOrg, name: string, options: { owners?: string[] } = {}): Promise<StoreMachine> {
    return new StoreMachine(org.hub, await org.machine(name, { capabilities: ['store'], owners: options.owners }));
  }

  get ref(): string {
    return this.rl1.machine.ref;
  }

  /** What the last welcome advertised. */
  get welcome(): { capabilities?: string[] } {
    return [...this.rl1.frames].reverse().find((f) => f.t === 'welcome') as unknown as { capabilities?: string[] };
  }

  /** Every `store-ask` the hub sent, in order. */
  get asks(): StoreAsk[] {
    return this.rl1.frames.filter((f) => (f.t as string) === 'store-ask') as unknown as StoreAsk[];
  }

  /** Says `store-ready` and waits for the `store-ask` it is answered with; the link is its. */
  async ready(): Promise<StoreAsk> {
    const from = this.rl1.frames.length;
    this.rl1.send([{ t: 'store-ready' } as never]);
    const ask = (await this.rl1.next((f) => (f.t as string) === 'store-ask', 'store-ask', from)) as unknown as StoreAsk;
    this.link = ask.link;
    this.numbers.clear();
    return ask;
  }

  /** Drops the socket and connects again (a new link), then says `store-ready` there. */
  async reconnect(): Promise<StoreAsk> {
    this.rl1.drop();
    await this.rl1.connect();
    return this.ready();
  }

  private async call(path: string, body: unknown): Promise<Called> {
    const response = await machineFetch(this.hub.url, this.rl1.creds, path, body);
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  /** The list of `kind`: of `records` (whole), or of the streams `records` make (`streams`), under the next number. */
  list(kind: string, records: StoreRecord[], options: { form?: 'whole' | 'streams'; status?: StoreStatus; link?: number; list?: number } = {}): StoreList {
    const number = options.list ?? (this.numbers.get(kind) ?? 0) + 1;
    this.numbers.set(kind, Math.max(this.numbers.get(kind) ?? 0, number));
    const head = { v: 1 as const, link: options.link ?? this.link, list: number, kind, status: options.status ?? ON };
    if (options.form === 'streams') {
      const by = new Map<string, StoreRecord[]>();
      for (const r of records) {
        const key = `${r.envelope.stream!.project}\n${r.envelope.stream!.writer}`;
        by.set(key, [...(by.get(key) ?? []), r]);
      }
      return { ...head, form: 'streams', streams: [...by.values()].map(streamOf) };
    }
    return { ...head, form: 'whole', entries: records.map(entryOf) };
  }

  /** Sends a list (any body, as given). */
  sendList(list: unknown): Promise<Called> {
    return this.call(STORE_PATHS.list, list);
  }

  /** Sends records for `list`. */
  sendRecords(list: { link: number; list: number; kind: string }, records: StoreRecord[]): Promise<Called> {
    return this.call(STORE_PATHS.records, { v: 1, link: list.link, list: list.list, kind: list.kind, records } satisfies StoreRecordsCall);
  }

  /** Sends a records call as given. */
  sendRecordsCall(call: unknown): Promise<Called> {
    return this.call(STORE_PATHS.records, call);
  }

  /** Uploads `bytes` under `name` (their own hash unless given); `chunked` sends them with no Content-Length; `headers`
   * are added (a seam's, BUCKET_FAULT_HEADER). */
  async put(bytes: Uint8Array, options: { name?: Hex64; chunked?: boolean; headers?: Record<string, string> } = {}): Promise<Called> {
    const headers: Record<string, string> = { ...credentialHeaders(this.rl1.creds), 'content-type': 'application/octet-stream', ...options.headers };
    const body = options.chunked
      ? new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(bytes);
            controller.close();
          },
        })
      : bytes;
    const response = await fetch(`${this.hub.url}${storeBytesPath(options.name ?? sha(bytes))}`, { method: 'PUT', headers, body, duplex: 'half' } as RequestInit);
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  /** A list, then every record it wants, then every file they lack (from `files`, by hash): one whole sync. */
  async sync(kind: string, records: StoreRecord[], files: Map<Hex64, Uint8Array> = new Map(), options: { form?: 'whole' | 'streams'; status?: StoreStatus } = {}): Promise<{ list: StoreList; want: unknown[] }> {
    const list = this.list(kind, records, options);
    const answered = await this.sendList(list);
    if (answered.status !== 200) throw new Error(`list: ${answered.status} ${JSON.stringify(answered.body)}`);
    const want = answered.body.want as unknown[];
    const wanted =
      list.form === 'whole'
        ? records.filter((r) => (want as string[]).includes(r.envelope.id))
        : records.filter((r) => (want as Array<{ project: string; writer: string; after: number | null }>).some((w) => w.project === r.envelope.stream!.project && w.writer === r.envelope.stream!.writer && (w.after === null || r.envelope.stream!.seq > w.after)));
    for (let at = 0; at < wanted.length; at += 64) {
      const taken = await this.sendRecords(list, wanted.slice(at, at + 64));
      if (taken.status !== 200) throw new Error(`records: ${taken.status} ${JSON.stringify(taken.body)}`);
      for (const r of taken.body.records as Array<{ taken: boolean; lacks?: Hex64[] }>) {
        for (const lack of r.lacks ?? []) {
          const file = files.get(lack);
          if (!file) continue;
          const put = await this.put(file);
          if (put.status !== 200) throw new Error(`file: ${put.status} ${JSON.stringify(put.body)}`);
        }
      }
    }
    return { list, want };
  }

  /** Asks for a page of its presses, from the oldest or from `after`. */
  presses(after: { recorded: string; key: string } | null = null): Promise<Called> {
    return this.call(STORE_PATHS.presses, { v: 1, after });
  }

  /** Sends answers to presses. */
  answers(answers: PressAnswer[]): Promise<Called> {
    return this.call(STORE_PATHS.answers, { v: 1, answers });
  }

  /** Sends a call to `path` as given (a transcript's step). */
  send(path: string, body: unknown): Promise<Called> {
    return this.call(path, body);
  }

  /** Fetches a file a press brings: its status and its bytes (null for a refusal). */
  async fetchFile(name: Hex64): Promise<{ status: number; bytes: Uint8Array | null }> {
    const response = await machineFetch(this.hub.url, this.rl1.creds, storeBytesPath(name));
    if (response.status !== 200) {
      await response.text();
      return { status: response.status, bytes: null };
    }
    return { status: response.status, bytes: new Uint8Array(await response.arrayBuffer()) };
  }

  close(): void {
    this.rl1.close();
  }
}
