// The hub's double for the hosted store's machine side (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md,
// Interfaces, "Test support"): one machine's store as H0 says the hub keeps it (apps/org-protocol/src/store-sync.ts and
// store-answer.ts), held to H0 and not to the engine. It answers the six calls of `STORE_PATHS` through an injected
// `fetch`, checks every body with H0's guards, keeps H0's fences (a list's link against the present connection and the
// highest link it took a list of, its number, `list-reused`, records against the latest list, a file against what the
// records held lack, and a PUT's length against its record's), and plays the relay's side of the two frames.
//
// It keeps H0's rules of what it holds as well: one intake per press key (a second press under a key is refused), a
// stream's record kept once by its number (the same record again confirmed, another at that number taken and shown in
// the held one's place once it is whole, as H1's hub does), and a page of presses that fits a call in bytes as well as
// in count.
//
// Seams: a new connection (`connect`) and the ask the relay sends on it (`ready`, `ask`); wipe the machine's copy, or
// lose one record of it; record a press as a member would, and the files a member sent for presses; hold a call until
// the test lets it go, fail it, drop it, or take it and lose its answer; read what it holds (records, whole or not;
// files; each press's fate); move its clock. Where a test needs the hub to break one of H0's rules, the seam says so in
// its name (`breakIntake`, `serveWrong`).
import {
  canonicalize,
  isPressAnswer,
  isStoreAnswersCall,
  isStoreList,
  isStorePressesCall,
  isStoreRecordsCall,
  recordDigest,
  recordFits,
  STORE_FILE_MAX_BYTES,
  STORE_PATHS,
  STORE_PRESS_MAX_AGE_MS,
  STORE_RECORDS_MAX,
  STORE_REFUSALS,
  storeCallFits,
  streamDigest,
  whoseDigest,
  type Hex64,
  type PressAnswer,
  type PressAnswerRef,
  type PressFate,
  type StoreAskFrame,
  type StoredPress,
  type StoreEntry,
  type StoreList,
  type StoreListAnswer,
  type StoreRecord,
  type StoreRecordTaken,
  type StoreRefused,
  type StoreStream,
  type StoreStreamWant,
} from 'org-protocol';
import { createHash } from 'node:crypto';

export type StoreCall = keyof typeof STORE_PATHS | 'bytes-put' | 'bytes-get';
/** What the double does to a call: answer it 503, drop it unanswered (the network), take it and lose its answer, or refuse it as H0 names a refusal. */
export type Fault = 'fail' | 'drop' | 'lose' | { refused: StoreRefused['error'] };
/** One call as the double saw it, and its status (0: dropped). */
export type Seen = { call: StoreCall; body: unknown; status: number; answer: unknown };

type Held = { envelope: StoreRecord['envelope']; body: StoreRecord['body']; digest: Hex64 };
type KindCopy = {
  /** The last list taken, its link and number and the digest of its canonical text. */
  last: { link: number; list: number; text: string; body: StoreList } | null;
  /** By id for a whole kind; by project, writer and number for a streams kind, which keeps a record once by its number. */
  records: Map<string, Held>;
  /** A streams kind's other record at a number held, taken and not yet whole: it takes the held one's place once it is. */
  pending: Map<string, Held>;
};
type PressRow = { stored: StoredPress; state: 'waiting' | 'handed' | 'answered'; first: PressAnswer | null; verdicts: Map<string, PressAnswer>; end?: Extract<PressFate, { end: unknown }>; answeredAt?: number };

const DAY_MS = 86_400_000;
const streamKey = (s: { project: string; writer: string }) => `${s.project}\n${s.writer}`;
/** Where a copy keeps a record: its id, or its stream's name and number. */
const placeOf = (envelope: StoreRecord['envelope']) => (envelope.stream === undefined ? envelope.id : `${streamKey(envelope.stream)}\n${envelope.stream.seq}`);
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
/** A part as compared for "the same again": all of it but its time. */
const partText = (answer: PressAnswer) => canonicalize({ ...answer, at: '' });

export class StoreHub {
  /** Whether the hub says `store` in its welcome. */
  keepsStore = true;
  /** Whether the hub's welcome also says it reads a status's `waits` and a notice's `alias` (`store-waits`, H5's MS1). */
  readsWaits = true;
  /** The hosted site's hosts it names in `store-ask`. */
  sites: string[] = ['site.test'];
  /** Every call it was asked, in order. */
  readonly seen: Seen[] = [];
  /** The most file uploads it was ever sent at once. */
  peakPuts = 0;
  #puts = 0;
  /** The present connection's number (0: none yet), and the highest link a list was taken of. */
  link = 0;
  #highest = 0;
  readonly #kinds = new Map<string, KindCopy>();
  readonly #files = new Map<Hex64, Buffer>();
  readonly #presses = new Map<string, PressRow>();
  readonly #faults: Array<{ call: StoreCall; fault: Fault }> = [];
  readonly #gates: Array<{ call: StoreCall; kind: string | null; gate: Promise<void>; reached: () => void }> = [];
  readonly #rewrites: Array<{ call: StoreCall; rewrite: (answer: unknown) => unknown }> = [];
  #clock: number;
  readonly #fallback: typeof fetch | null;

  constructor(options: { now?: number; fallback?: typeof fetch } = {}) {
    this.#clock = options.now ?? Date.parse('2026-12-03T09:00:00.000Z');
    this.#fallback = options.fallback ?? null;
  }

  // ---- the relay's side ---------------------------------------------------------------------------------------------

  /** The welcome's capabilities. */
  welcomeCapabilities(): string[] {
    return this.keepsStore ? ['audience', 'store', ...(this.readsWaits ? ['store-waits'] : [])] : ['audience'];
  }

  /** A new connection of the machine: its number rises (the relay's `conn`). */
  connect(): number {
    this.link += 1;
    return this.link;
  }

  /** The ask the relay sends on the present connection: `lists` only where the hub holds no list at all for the machine. */
  ask(fields: Partial<Pick<StoreAskFrame, 'lists' | 'presses'>> = {}): StoreAskFrame {
    const lists = [...this.#kinds.values()].every((copy) => copy.last === null);
    const presses = [...this.#presses.values()].some((row) => row.state !== 'answered' && row.end === undefined);
    return { t: 'store-ask', link: this.link, lists, presses, sites: [...this.sites], ...fields };
  }

  // ---- seams --------------------------------------------------------------------------------------------------------

  get now(): number {
    return this.#clock;
  }

  /** Moves the double's clock. */
  advance(ms: number): void {
    this.#clock += ms;
  }

  /** The machine's copy lost: every list, record and file. */
  wipe(): void {
    this.#kinds.clear();
    this.#files.clear();
  }

  /** A file a member sent for its presses (the page's upload), held by its hash; answers the hash. */
  upload(data: string | Uint8Array): Hex64 {
    const bytes = Buffer.from(data);
    const hash = sha256(bytes);
    this.#files.set(hash, bytes);
    return hash;
  }

  /** The hub breaking H0's rule that a file's bytes are its name's: `data` served under `name`. */
  serveWrong(name: Hex64, data: string | Uint8Array): void {
    this.#files.set(name, Buffer.from(data));
  }

  /** A file gone from the hub. */
  forget(sha: Hex64): void {
    this.#files.delete(sha);
  }

  /** Every press forgotten, as another org's hub holds none of this one's. */
  forgetPresses(): void {
    this.#presses.clear();
  }

  /** A press as a member records it, waiting; false (nothing kept) for a key already taken, as H0's intake refuses it. */
  record(stored: StoredPress): boolean {
    if (this.#presses.has(stored.press.key)) return false;
    this.#presses.set(stored.press.key, { stored, state: 'waiting', first: null, verdicts: new Map() });
    return true;
  }

  /** The hub breaking H0's intake rule: `stored` takes the place of the press under its key, which waits again. */
  breakIntake(stored: StoredPress): void {
    this.#presses.set(stored.press.key, { stored, state: 'waiting', first: null, verdicts: new Map() });
  }

  /** The hub lost one record of `kind`'s copy (its list stays). */
  lose(kind: string, id: string): void {
    const copy = this.#kinds.get(kind);
    for (const [place, held] of copy?.records ?? []) if (held.envelope.id === id) copy!.records.delete(place);
  }

  /** The next call of `call` gets `fault`. */
  fault(call: StoreCall, fault: Fault): void {
    this.#faults.push({ call, fault });
  }

  /** The next call of `call` (of `kind`'s, where named) waits until `release` is called; `reached` resolves once it is waiting. */
  hold(call: StoreCall, kind?: string): { release(): void; reached: Promise<void> } {
    let release!: () => void;
    let reached!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const at = new Promise<void>((resolve) => (reached = resolve));
    this.#gates.push({ call, kind: kind ?? null, gate, reached });
    return { release, reached: at };
  }

  /** The next answer of `call` (a 200's) is rewritten by `rewrite` before it is sent. */
  rewrite(call: StoreCall, rewrite: (answer: unknown) => unknown): void {
    this.#rewrites.push({ call, rewrite });
  }

  /** The records held of `kind`, each with whether it is whole (every file it names held). */
  records(kind: string): Array<{ id: string; digest: Hex64; whole: boolean; record: StoreRecord }> {
    return [...(this.#kinds.get(kind)?.records.values() ?? [])].map((held) => ({ id: held.envelope.id, digest: held.digest, whole: this.#whole(held), record: { envelope: held.envelope, body: held.body } }));
  }

  /** The last list taken of `kind`, or null. */
  list(kind: string): StoreList | null {
    return this.#kinds.get(kind)?.last?.body ?? null;
  }

  /** The files held, by hash. */
  get files(): ReadonlyMap<Hex64, Buffer> {
    return this.#files;
  }

  /** What became of each press recorded. */
  fates(): PressFate[] {
    return [...this.#presses.values()].map((row) => this.#fate(row));
  }

  /** The calls seen of `call`. */
  calls(call: StoreCall): Seen[] {
    return this.seen.filter((s) => s.call === call);
  }

  // ---- the calls ----------------------------------------------------------------------------------------------------

  /** The injected `fetch`: the store's six calls, and anything else to `fallback` (or 404). */
  readonly fetch = (async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const call = this.#callOf(url.pathname, init.method ?? 'GET');
    if (call === null) return this.#fallback === null ? json(404, { error: 'not-found' }) : this.#fallback(input, init);
    if (call !== 'bytes-put') return this.#call(call, url, init);
    this.#puts += 1;
    this.peakPuts = Math.max(this.peakPuts, this.#puts);
    try {
      return await this.#call(call, url, init);
    } finally {
      this.#puts -= 1;
    }
  }) as typeof fetch;

  async #call(call: StoreCall, url: URL, init: RequestInit): Promise<Response> {
    const gate = this.#takeGate(call, init);
    if (gate !== undefined) {
      gate.reached();
      await gate.gate;
    }
    const fault = this.#take(this.#faults, call)?.fault;
    if (fault === 'drop') {
      this.seen.push({ call, body: null, status: 0, answer: null });
      throw new TypeError('fetch failed');
    }
    if (typeof fault === 'object') {
      const { status, answer } = refused(fault.refused);
      this.seen.push({ call, body: null, status, answer });
      return json(status, answer);
    }
    if (fault === 'fail') {
      this.seen.push({ call, body: null, status: 503, answer: { error: 'busy' } });
      return json(503, { error: 'busy', message: 'the double is busy' });
    }
    const answered = await this.#answer(call, url.pathname, init);
    const { status, body } = answered;
    let answer = answered.answer;
    const rewrite = status === 200 ? this.#take(this.#rewrites, call) : undefined;
    if (rewrite !== undefined) answer = rewrite.rewrite(answer);
    this.seen.push({ call, body, status, answer });
    if (fault === 'lose') throw new TypeError('fetch failed');
    return answer instanceof ArrayBuffer ? new Response(answer, { status }) : json(status, answer);
  }

  /** One step of a transcript: the body as the machine sends it, answered as the double answers it. */
  async step(call: StoreCall, body: unknown, bytes?: { sha256: Hex64; data: Uint8Array }): Promise<{ status: number; answer: unknown }> {
    if (call === 'bytes-put' || call === 'bytes-get') {
      const sha = bytes?.sha256 ?? '0'.repeat(64);
      const init: RequestInit = call === 'bytes-put' ? { method: 'PUT', body: bytes?.data ?? new Uint8Array(0) } : { method: 'GET' };
      const response = await this.fetch(`https://hub.test${STORE_PATHS.bytes}${sha}`, init);
      return { status: response.status, answer: call === 'bytes-get' && response.status === 200 ? await response.arrayBuffer() : await response.json() };
    }
    const response = await this.fetch(`https://hub.test${STORE_PATHS[call]}`, { method: 'POST', body: JSON.stringify(body) });
    return { status: response.status, answer: await response.json() };
  }

  /** The first gate for `call` whose kind, if it names one, is the body's. */
  #takeGate(call: StoreCall, init: RequestInit) {
    let kind: unknown = null;
    if (typeof init.body === 'string') {
      try {
        kind = (JSON.parse(init.body) as { kind?: unknown }).kind ?? null;
      } catch {
        kind = null;
      }
    }
    const at = this.#gates.findIndex((item) => item.call === call && (item.kind === null || item.kind === kind));
    return at === -1 ? undefined : this.#gates.splice(at, 1)[0];
  }

  #take<T extends { call: StoreCall }>(list: T[], call: StoreCall): T | undefined {
    const at = list.findIndex((item) => item.call === call);
    return at === -1 ? undefined : list.splice(at, 1)[0];
  }

  #callOf(path: string, method: string): StoreCall | null {
    if (path.startsWith(STORE_PATHS.bytes)) return method === 'PUT' ? 'bytes-put' : method === 'GET' ? 'bytes-get' : null;
    for (const [call, at] of Object.entries(STORE_PATHS)) if (call !== 'bytes' && at === path && method === 'POST') return call as StoreCall;
    return null;
  }

  async #answer(call: StoreCall, path: string, init: RequestInit): Promise<{ status: number; answer: unknown; body: unknown }> {
    if (call === 'bytes-put' || call === 'bytes-get') {
      const sha = path.slice(STORE_PATHS.bytes.length);
      return { ...(call === 'bytes-put' ? await this.#put(sha, init) : this.#get(sha)), body: sha };
    }
    let body: unknown;
    try {
      body = JSON.parse(typeof init.body === 'string' ? init.body : '');
    } catch {
      return { ...refused('bad-shape'), body: null };
    }
    if (!storeCallFits(body)) return { ...refused('too-large'), body };
    const answered = call === 'list' ? this.#list(body) : call === 'records' ? this.#records(body) : call === 'presses' ? this.#pressesCall(body) : this.#answers(body);
    return { ...answered, body };
  }

  // A list: the fence, the same list again answered again, and what the hub wants of it.
  #list(body: unknown): { status: number; answer: unknown } {
    if (!isStoreList(body)) return refused('bad-shape');
    if (body.link !== this.link || body.link < this.#highest) return refused('stale-link');
    const copy = this.#kinds.get(body.kind) ?? { last: null, records: new Map(), pending: new Map() };
    const text = canonicalize(body);
    const last = copy.last;
    if (last !== null && last.link === body.link) {
      if (body.list < last.list) return refused('stale-list');
      if (body.list === last.list && last.text !== text) return refused('list-reused');
    }
    this.#kinds.set(body.kind, copy);
    this.#highest = Math.max(this.#highest, body.link);
    copy.last = { link: body.link, list: body.list, text, body };
    const head = { v: 1 as const, link: body.link, list: body.list, kind: body.kind };
    if (body.form === 'whole') return { status: 200, answer: { ...head, form: 'whole', want: this.#installWhole(copy, body.entries) } satisfies StoreListAnswer };
    return { status: 200, answer: { ...head, form: 'streams', want: this.#installStreams(copy, body.streams) } satisfies StoreListAnswer };
  }

  #installWhole(copy: KindCopy, entries: StoreEntry[]): string[] {
    const named = new Map(entries.map((e) => [e.id, e]));
    for (const [id, held] of copy.records) {
      const entry = named.get(id);
      // removed where the list does not name it; its owners changed: not served, so dropped
      if (entry === undefined || whoseDigest(held.envelope.whose) !== entry.whose) copy.records.delete(id);
    }
    return entries.filter((e) => {
      const held = copy.records.get(e.id);
      return held === undefined || held.digest !== e.digest || !this.#whole(held);
    }).map((e) => e.id);
  }

  #installStreams(copy: KindCopy, streams: StoreStream[]): StoreStreamWant[] {
    const named = new Map(streams.map((s) => [streamKey(s), s]));
    for (const [id, held] of copy.records) {
      const at = held.envelope.stream!;
      const entry = named.get(streamKey(at));
      if (entry === undefined || at.seq < entry.from || at.seq > entry.to || whoseDigest(held.envelope.whose) !== entry.whose) copy.records.delete(id);
    }
    for (const place of copy.pending.keys()) if (!copy.records.has(place)) copy.pending.delete(place);
    const wants: StoreStreamWant[] = [];
    for (const entry of streams) {
      const held = [...copy.records.values()].filter((h) => streamKey(h.envelope.stream!) === streamKey(entry));
      const seqs = held.map((h) => h.envelope.stream!.seq);
      if (streamDigest(seqs) === entry.digest) continue;
      if (seqs.length >= entry.count) {
        for (const h of held) {
          copy.records.delete(placeOf(h.envelope));
          copy.pending.delete(placeOf(h.envelope));
        }
        wants.push({ project: entry.project, writer: entry.writer, after: null, held: 0 });
        continue;
      }
      if (seqs.length === 0) wants.push({ project: entry.project, writer: entry.writer, after: null, held: 0 });
      else wants.push({ project: entry.project, writer: entry.writer, after: Math.max(...seqs), held: seqs.length });
    }
    return wants;
  }

  // Records: each taken or not by itself, against the latest list taken of the kind.
  #records(body: unknown): { status: number; answer: unknown } {
    if (!isStoreRecordsCall(body)) return refused('bad-shape');
    const copy = this.#kinds.get(body.kind);
    const last = copy?.last ?? null;
    if (copy === undefined || last === null || last.link !== body.link || last.list !== body.list) return refused('stale-list');
    const list = last.body;
    const taken: StoreRecordTaken[] = body.records.map((record) => {
      const id = record.envelope.id;
      if (!recordFits(record)) return { id, taken: false, why: 'too-large' };
      const digest = recordDigest(record.envelope, record.body);
      if (list.form === 'whole') {
        const entry = list.entries.find((e) => e.id === id);
        if (entry === undefined) return { id, taken: false, why: 'not-listed' };
        if (entry.digest !== digest) return { id, taken: false, why: 'other-digest' };
      } else {
        const at = record.envelope.stream;
        const entry = at === undefined ? undefined : list.streams.find((s) => streamKey(s) === streamKey(at));
        if (at === undefined || entry === undefined || at.seq < entry.from || at.seq > entry.to || whoseDigest(record.envelope.whose) !== entry.whose) return { id, taken: false, why: 'not-listed' };
        // kept once by its number: the same record again changes nothing; another record at that number replaces the
        // held one, as an updated record of a whole kind does (the machine is the one writer; the design's ruling), and
        // the held one stays the one shown until the new one is whole (H1's hub as built)
        const place = placeOf(record.envelope);
        const held = copy.records.get(place);
        if (held !== undefined && held.digest === digest) return { id, taken: true, digest, lacks: this.#lacks(held) };
        if (held !== undefined) {
          const next: Held = { envelope: record.envelope, body: record.body, digest };
          if (this.#whole(next)) {
            copy.pending.delete(place);
            copy.records.set(place, next);
          } else copy.pending.set(place, next);
          return { id, taken: true, digest, lacks: this.#lacks(next) };
        }
      }
      const held: Held = { envelope: record.envelope, body: record.body, digest };
      copy.records.set(placeOf(record.envelope), held);
      return { id, taken: true, digest, lacks: this.#lacks(held) };
    });
    return { status: 200, answer: { v: 1, link: body.link, list: body.list, kind: body.kind, records: taken } };
  }

  #lacks(held: Held): Hex64[] {
    return held.envelope.bytes.filter((b) => !this.#files.has(b.sha256)).map((b) => b.sha256);
  }

  #whole(held: Held): boolean {
    return this.#lacks(held).length === 0;
  }

  /** The size a record the hub holds (or holds to show once whole) names for `sha`, where one names it; else null (the file is not wanted). */
  #named(sha: Hex64): number | null {
    for (const copy of this.#kinds.values()) for (const held of [...copy.records.values(), ...copy.pending.values()]) for (const b of held.envelope.bytes) if (b.sha256 === sha) return b.size;
    return null;
  }

  /** A record taken at a stream's number, now whole, takes the held one's place. */
  #promote(): void {
    for (const copy of this.#kinds.values()) {
      for (const [place, next] of copy.pending) {
        if (!this.#whole(next)) continue;
        copy.pending.delete(place);
        copy.records.set(place, next);
      }
    }
  }

  // A file's upload: wanted by a record held, its length the record's (no chunked body), its bytes its name's.
  async #put(sha: string, init: RequestInit): Promise<{ status: number; answer: unknown }> {
    const size = this.#named(sha);
    if (size === null) return refused('not-wanted');
    const length = lengthOf(init);
    if (length === null || length !== size) return refused('bad-shape');
    if (length > STORE_FILE_MAX_BYTES) return refused('too-large');
    const bytes = Buffer.from(await new Response(init.body ?? null).arrayBuffer());
    if (bytes.length !== size || sha256(bytes) !== sha) return refused('hash-mismatch');
    const had = this.#files.get(sha);
    if (had !== undefined && !had.equals(bytes)) return refused('hash-mismatch');
    if (had === undefined) this.#files.set(sha, bytes);
    this.#promote();
    return { status: 200, answer: { v: 1, sha256: sha, size } };
  }

  // A file a press not yet answered names.
  #get(sha: string): { status: number; answer: unknown } {
    const named = [...this.#presses.values()].some((row) => row.state !== 'answered' && row.end === undefined && Array.isArray(row.stored.press.bytes) && row.stored.press.bytes.includes(sha));
    const bytes = this.#files.get(sha);
    if (!named || bytes === undefined) return refused('not-found');
    return { status: 200, answer: new Uint8Array(bytes).buffer };
  }

  // ---- presses and answers ------------------------------------------------------------------------------------------

  #expire(): void {
    for (const row of this.#presses.values()) {
      if (row.state === 'answered' || row.end !== undefined) continue;
      if (this.#clock - Date.parse(row.stored.press.signed) > STORE_PRESS_MAX_AGE_MS) row.end = { key: row.stored.press.key, state: 'answered', at: new Date(this.#clock).toISOString(), end: 'expired' };
    }
    // an answered press is kept for the page a week, then let go
    for (const [key, row] of this.#presses) if (row.answeredAt !== undefined && this.#clock - row.answeredAt > 7 * DAY_MS) this.#presses.delete(key);
  }

  #pressesCall(body: unknown): { status: number; answer: unknown } {
    if (!isStorePressesCall(body)) return refused('bad-shape');
    this.#expire();
    const order = (row: PressRow) => [row.stored.recorded, row.stored.press.key] as const;
    const place = (recorded: string, key: string) => `${recorded}\n${key}`;
    const open = [...this.#presses.values()].filter((row) => row.state !== 'answered' && row.end === undefined).sort((a, b) => (place(...order(a)) < place(...order(b)) ? -1 : 1));
    const after = body.after;
    const from = after === null ? open : open.filter((row) => place(...order(row)) > place(after.recorded, after.key));
    // as many as fit a call, in count and in bytes (a press alone always does)
    const page: PressRow[] = [];
    for (const row of from) {
      if (page.length === STORE_RECORDS_MAX) break;
      if (page.length > 0 && !storeCallFits({ v: 1, presses: [...page, row].map((r) => r.stored), more: true })) break;
      page.push(row);
    }
    for (const row of page) row.state = 'handed';
    return { status: 200, answer: { v: 1, presses: page.map((row) => row.stored), more: from.length > page.length } };
  }

  #answers(body: unknown): { status: number; answer: unknown } {
    if (!isStoreAnswersCall(body)) return refused('bad-shape');
    this.#expire();
    const confirmed: PressAnswerRef[] = [];
    const gone: PressAnswerRef[] = [];
    for (const answer of body.answers) {
      if (!isPressAnswer(answer)) return refused('bad-shape');
      const ref: PressAnswerRef = answer.part === 'verdict' ? { key: answer.key, part: 'verdict', line: answer.line } : { key: answer.key, part: answer.part };
      const row = this.#presses.get(answer.key);
      if (row === undefined || row.end !== undefined) {
        gone.push(ref);
        continue;
      }
      if (answer.part === 'verdict') {
        if (row.first?.part !== 'receipt') {
          gone.push(ref);
          continue;
        }
        const had = row.verdicts.get(answer.line);
        if (had === undefined) row.verdicts.set(answer.line, answer);
        (had === undefined || partText(had) === partText(answer) ? confirmed : gone).push(ref);
        continue;
      }
      if (row.first === null) {
        row.first = answer;
        row.state = 'answered';
        row.answeredAt = this.#clock;
        confirmed.push(ref);
      } else (partText(row.first) === partText(answer) ? confirmed : gone).push(ref);
    }
    return { status: 200, answer: { v: 1, confirmed, gone } };
  }

  #fate(row: PressRow): PressFate {
    const key = row.stored.press.key;
    if (row.end !== undefined) return row.end;
    const first = row.first;
    if (first === null) return { key, state: row.state === 'answered' ? 'handed' : row.state };
    const at = first.at;
    if (first.part === 'refusal') return { key, state: 'answered', at, refusal: first.refusal, ...(first.detail === undefined ? {} : { detail: first.detail }) };
    const verdicts: Record<string, Record<string, unknown>> = {};
    for (const [line, v] of row.verdicts) if (v.part === 'verdict') verdicts[line] = v.verdict;
    return { key, state: 'answered', at, receipt: first.part === 'receipt' ? first.receipt : {}, verdicts };
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function refused(error: StoreRefused['error']): { status: number; answer: StoreRefused } {
  return { status: STORE_REFUSALS[error], answer: { error } };
}

/** The length `fetch` would send `init`'s body with: its header, a Blob's size, a buffer's; null for a stream (chunked). */
function lengthOf(init: RequestInit): number | null {
  const header = new Headers(init.headers).get('content-length');
  if (header !== null) return /^\d+$/.test(header) ? Number(header) : null;
  const body = init.body;
  if (body instanceof Blob) return body.size;
  if (typeof body === 'string') return Buffer.byteLength(body);
  if (body instanceof ArrayBuffer) return body.byteLength;
  if (ArrayBuffer.isView(body)) return body.byteLength;
  return null;
}
