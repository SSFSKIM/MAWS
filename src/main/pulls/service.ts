// The reads of pull requests: one list for every project's repository, and one pull request whole. Each answer is held
// with the time it was read: a surface that asks again within moments gets the same one, a read in flight is joined,
// and where GitHub gives no newer answer the last stands with what stood in the way. The page asks while it is on
// screen, and nothing here asks by itself.
import { pullKey, type PullRef } from '@shared/graph/pull-request';
import type { PullChoice, PullFile, PullList, PullRow, PullStand, PullTrouble, PullView } from '@shared/ipc/schema/pulls';
import { record, type Gh, type GraphEnd, type GraphError } from './gh';
import { checksOf, missingOf, nodesOf, pageOf, rowOf, stateOf, viewOf } from './parse';
import { BASES_QUERY, HEAD_QUERY, LABELS_QUERY, listQuery, MORE_CHECKS_QUERY, MORE_THREADS_QUERY, ownerOf, requiredQuery, REVIEWERS_QUERY, statesQuery, variablesOf, VIEW_QUERY } from './queries';

export const HELD_MS = 15_000; // an answer younger than this serves another ask
const COMPUTING_HELD_MS = 3_000; // while GitHub is still working out whether it can be merged
const REPOSITORIES_AT_ONCE = 20;
const STATES_AT_ONCE = 100;
const FIRST_PAGE = 25;
const NEXT_PAGE = 50;
const LIST_ROUNDS = 4;
const FINISHED = 10;
const TOLD_ROWS = 25; // the rows of one read whose checks are asked for by name
const PAGES = 10; // of a hundred checks, threads or files
const FILE_PAGES = 5;
const VIEWS_KEPT = 60;
const FILES_KEPT = 8;

export interface Read<T> { value: T | null; readAt: string | null; trouble: PullTrouble | null }
interface Kept<T> { value: T; at: number; trouble: PullTrouble | null; readAt: number; old: boolean } // `readAt`: when its oldest part was read; `old`: an act or a push came since
type Node = Record<string, unknown>;
type Compared = PullRef & { head: string; base: string; baseOid: string | null };
export interface FileSet { files: PullFile[]; patches: ReadonlyMap<string, string>; more: number }

export interface ProjectRepositories { projects: PullList['projects']; asked: readonly string[] }
export interface PullReadsDeps {
  gh: Pick<Gh, 'read' | 'json' | 'tail'>;
  repositories(): Promise<ProjectRepositories>;
  now?(): number;
}

const chunks = <T>(list: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
export const uniqueRepositories = (names: readonly string[]): string[] => [...new Map(names.map((name) => [name.toLowerCase(), name])).values()];

export class PullReads {
  private readonly now: () => number;
  private readonly lists = new Map<string, Kept<PullList>>();
  private readonly views = new Map<string, Kept<PullView>>();
  private readonly fileSets = new Map<string, FileSet>();
  private readonly told = new Map<string, PullRow['verdict']>(); // a row's checks by name, while nothing of it moved
  private readonly stands = new Map<string, { state: PullStand['state']; at: number }>(); // a merged one stays so, and is not asked about again
  private readonly inFlight = new Map<string, Promise<unknown>>();
  // when an act on a pull request last ended, and how many have: a read begun before it is neither held nor joined
  private readonly acted = new Map<string, number>();
  private era = 0;
  private asking = 0; // moves where every read out was made with less than is known now: none is joined

  constructor(private readonly deps: PullReadsDeps) {
    this.now = deps.now ?? Date.now;
  }

  list(finished: boolean, also: readonly string[], again: boolean): Promise<Read<PullList>> {
    const key = `list:${finished}`;
    return this.join(`${key}:${this.era}:${uniqueRepositories(also).join()}`, async () => {
      const { projects, asked } = await this.deps.repositories();
      const names = uniqueRepositories([...asked, ...also]);
      const kept = this.lists.get(key);
      const current = kept !== undefined && names.length === kept.value.repositories.length && names.every((name) => kept.value.repositories.some((other) => same(name, other)));
      if (!again && current && !kept.old && this.now() - kept.at < HELD_MS) return { value: { ...kept.value, projects }, readAt: iso(kept.readAt), trouble: kept.trouble };
      if (names.length === 0) return { value: { rows: [], repositories: [], refused: [], more: [], projects }, readAt: iso(this.now()), trouble: null };
      const [began, era] = [this.now(), this.era];
      const { rows: read, unread, refused, more, trouble, answered } = await this.readList(names, finished);
      if (!answered) return { value: kept === undefined ? null : { ...kept.value, projects }, readAt: kept === undefined ? null : iso(kept.readAt), trouble };
      // of a repository that was not read to its end the rest stands as it was read last: with that age, and not called ready
      const has = new Set(read.map(pullKey));
      const last = (kept?.value.rows ?? []).filter((row) => unread.has(row.repository.toLowerCase()) && !has.has(pullKey(row))).map((row): PullRow => (row.state === 'open' ? { ...row, verdict: { ...row.verdict, state: 'partial' } } : row));
      const readAt = last.length > 0 ? kept!.readAt : began;
      const value: PullList = { rows: [...read, ...last].sort(newestFirst), repositories: names, refused, more, projects };
      if (era === this.era) this.lists.set(key, { value, at: began, trouble, readAt, old: false });
      return { value, readAt: iso(readAt), trouble };
    });
  }

  private async readList(names: readonly string[], finished: boolean): Promise<Pick<PullList, 'rows' | 'refused' | 'more'> & { unread: ReadonlySet<string>; trouble: PullTrouble | null; answered: boolean }> {
    const rows = new Map<string, PullRow>();
    const refused = new Map<string, string>();
    const unread = new Set<string>();
    const stopped: PullTrouble[] = [];
    let answered = false;
    let ask: { repository: string; after: string | null }[] = names.map((repository) => ({ repository, after: null }));
    for (let round = 0; ask.length > 0 && round < (finished ? 1 : LIST_ROUNDS); round += 1) {
      const next: typeof ask = [];
      const first = finished ? FINISHED : round === 0 ? FIRST_PAGE : NEXT_PAGE;
      const batches = chunks(ask, REPOSITORIES_AT_ONCE);
      const ends = await Promise.all(batches.map((batch) => { const { query, variables } = listQuery(batch, finished, first); return this.deps.gh.read(query, variables); }));
      ends.forEach((end, b) => {
        const batch = batches[b]!;
        if (!end.ok) {
          stopped.push(end.trouble);
          for (const { repository } of batch) {
            refused.set(repository, end.trouble.detail);
            unread.add(repository.toLowerCase());
          }
          return;
        }
        answered = true;
        batch.forEach(({ repository }, i) => {
          const alias = `r${i}`;
          const errors = end.errors.filter(({ path }) => path[0] === alias);
          const found = record(end.data[alias]);
          const pulls = record(found?.pullRequests);
          if (found === null || pulls === null) return void refused.set(repository, errors[0]?.message ?? 'GitHub gave no answer for it');
          const nodes = Array.isArray(pulls.nodes) ? pulls.nodes : [];
          nodes.forEach((node, n) => {
            const pull = record(node);
            const short = errors.some(({ path }) => path[1] === 'pullRequests' && path[2] === 'nodes' && path[3] === n);
            const row = pull === null ? null : rowOf(found, pull, short);
            if (row !== null) rows.set(pullKey(row), row);
            else refused.set(repository, errors[0]?.message ?? 'One of its pull requests could not be read');
          });
          const { hasNextPage, endCursor } = pageOf(pulls);
          if (hasNextPage === true && typeof endCursor === 'string' && !finished) next.push({ repository, after: endCursor });
        });
      });
      ask = next;
    }
    const all = [...rows.values()].sort(newestFirst);
    return {
      rows: finished || !answered ? all : await this.tellRequired(all),
      unread,
      refused: [...refused].map(([repository, detail]) => ({ repository, detail })),
      more: finished ? [] : ask.map(({ repository }) => repository),
      trouble: stopped[0] ?? null, answered,
    };
  }

  // Which checks are required, asked for the rows whose standing turns on it, in one request, and only when one moved.
  private async tellRequired(rows: readonly PullRow[]): Promise<PullRow[]> {
    const turns = rows.filter((row) => (row.checks === 'failed' || row.checks === 'running') && (row.verdict.state === 'ready' || row.verdict.state === 'blocked'));
    const stamp = (row: PullRow) => `${pullKey(row)}@${row.head.oid}:${row.checks}:${row.verdict.state}:${row.updatedAt}`;
    const held = new Map(turns.flatMap((row) => { const verdict = this.told.get(stamp(row)); return verdict === undefined ? [] : [[stamp(row), verdict] as const]; }));
    // a running check ends without moving its pull request, so what is held of one is asked again
    const ask = turns.filter((row) => row.checks === 'running' || !held.has(stamp(row))).slice(0, TOLD_ROWS);
    if (ask.length > 0) {
      const { query, variables } = requiredQuery(ask);
      const end = await this.deps.gh.read(query, variables);
      if (end.ok) ask.forEach((row, i) => {
        const pull = record(record(end.data[`r${i}`])?.pullRequest);
        const contexts = record(record(pull?.statusCheckRollup)?.contexts);
        if (pull === null || pull.headRefOid !== row.head.oid || contexts === null) return;
        // read in part, it says nothing of which are required: the row stands on GitHub's verdict alone, and is asked again
        const nodes = nodesOf(contexts);
        if (pageOf(contexts).hasNextPage === true || end.errors.some(({ path }) => path[0] === `r${i}`) || nodes.some((node) => typeof node.isRequired !== 'boolean')) return;
        const checks = checksOf(nodes);
        const named = (state: 'failed' | 'running', required: boolean) => checks.filter((check) => check.state === state && check.required === required).map(({ name }) => name);
        held.set(stamp(row), { ...row.verdict, failing: named('failed', true), running: named('running', true), optional: named('failed', false) });
      });
    }
    this.told.clear();
    for (const [key, verdict] of held) this.told.set(key, verdict);
    return rows.map((row) => { const verdict = held.get(stamp(row)); return verdict === undefined ? row : { ...row, verdict: { ...verdict, state: row.verdict.state, review: row.verdict.review } }; });
  }

  states(pulls: readonly PullRef[]): Promise<Read<PullStand[]>> {
    return this.join(`states:${this.era}:${pulls.map(pullKey).join()}`, async () => {
      const [began, era] = [this.now(), this.era];
      const due = pulls.filter((pull) => {
        const kept = this.stands.get(pullKey(pull));
        return kept === undefined || (kept.state !== 'merged' && began - kept.at >= HELD_MS);
      });
      const fresh = new Map<string, PullStand['state']>();
      let trouble: PullTrouble | null = null;
      for (const batch of chunks(due, STATES_AT_ONCE)) {
        const { query, variables } = statesQuery(batch);
        const end = await this.deps.gh.read(query, variables);
        if (!end.ok) {
          trouble = end.trouble;
          break;
        }
        batch.forEach((pull, i) => {
          const state = stateOf(record(record(end.data[`r${i}`])?.pullRequest) ?? {});
          if (state === null) return;
          fresh.set(pullKey(pull), state);
          if (era === this.era) this.stands.set(pullKey(pull), { state, at: began });
        });
      }
      const value = pulls.flatMap(({ repository, number }): PullStand[] => {
        const state = fresh.get(pullKey({ repository, number })) ?? this.stands.get(pullKey({ repository, number }))?.state;
        return state === undefined ? [] : [{ repository, number, state }];
      });
      return { value: trouble !== null && value.length === 0 ? null : value, readAt: trouble === null ? iso(began) : null, trouble };
    });
  }

  view(ref: PullRef, again: boolean): Promise<Read<PullView>> {
    const key = pullKey(ref);
    return this.join(`view:${key}:${this.acted.get(key) ?? ''}:${this.asking}`, async () => {
      const kept = this.views.get(key);
      if (!again && kept !== undefined && !kept.old && this.now() - kept.at < (kept.value.verdict.state === 'computing' ? COMPUTING_HELD_MS : HELD_MS)) return { value: kept.value, readAt: iso(kept.at), trouble: null };
      const [began, era] = [this.now(), this.acted.get(key)];
      const end = await this.readView(ref);
      if ('trouble' in end) return { value: kept?.value ?? null, readAt: kept === undefined ? null : iso(kept.at), trouble: end.trouble };
      if (era !== this.acted.get(key)) return { value: end.view, readAt: iso(began), trouble: null }; // overtaken: shown, and not held
      this.views.delete(key);
      this.views.set(key, { value: end.view, at: began, trouble: null, readAt: began, old: false });
      for (const oldest of this.views.keys()) { if (this.views.size <= VIEWS_KEPT) break; this.views.delete(oldest); }
      return { value: end.view, readAt: iso(began), trouble: null };
    });
  }

  /** What was read of it last, whenever that was. */
  lastView(ref: PullRef): PullView | null {
    return this.views.get(pullKey(ref))?.value ?? null;
  }

  private async readView(ref: PullRef): Promise<{ view: PullView } | { trouble: PullTrouble }> {
    for (let tries = 0; ; tries += 1) {
      const end = await this.deps.gh.read(VIEW_QUERY, variablesOf(ref));
      const found = pullIn(end);
      if ('trouble' in found) return found;
      const { repository, pull, errors } = found;
      const contexts = record(record(pull.checks)?.contexts);
      const checks = await this.pages(ref, MORE_CHECKS_QUERY, contexts, (page) => (page.headRefOid === pull.headRefOid ? record(page.statusCheckRollup)?.contexts : undefined));
      if (checks.moved && tries === 0) continue; // the head moved under the pages: read it once more, whole
      const threads = await this.pages(ref, MORE_THREADS_QUERY, pull.reviewThreads, (page) => page.reviewThreads);
      const missing = missingOf(pull, errors, { checks: checks.short, threads: threads.short });
      const view = viewOf({ repository, pull, contexts: checks.nodes, threads: threads.nodes, missing });
      return view === null ? { trouble: { kind: 'failed', detail: 'GitHub answered something MAWS cannot read', until: null } } : { view };
    }
  }

  // The rest of a connection's pages, up to a bound; `short`, one was not read.
  private async pages(ref: PullRef, query: string, first: unknown, of: (pull: Node) => unknown): Promise<{ nodes: Node[]; short: boolean; moved: boolean }> {
    const nodes = nodesOf(first);
    let page = pageOf(first);
    for (let read = 1; page.hasNextPage === true; read += 1) {
      if (read >= PAGES || typeof page.endCursor !== 'string') return { nodes, short: true, moved: false };
      const found = pullIn(await this.deps.gh.read(query, { ...variablesOf(ref), after: page.endCursor }));
      if ('trouble' in found || found.errors.length > 0) return { nodes, short: true, moved: false };
      const next = of(found.pull);
      if (next === undefined) return { nodes, short: true, moved: true };
      nodes.push(...nodesOf(next));
      page = pageOf(next);
    }
    return { nodes, short: false, moved: false };
  }

  async files(ref: Compared): Promise<Read<{ files: PullFile[]; more: number; moved: boolean }>> {
    const read = await this.fileSet(ref);
    if ('trouble' in read) return { value: null, readAt: null, trouble: read.trouble };
    return { value: { files: read.files, more: read.more, moved: read.moved }, readAt: iso(this.now()), trouble: null };
  }

  async patch(ref: Compared & { path: string }): Promise<string | null> {
    const read = await this.fileSet(ref);
    if ('trouble' in read) throw new Error(read.trouble.detail);
    return read.patches.get(ref.path) ?? null;
  }

  async fileSet(ref: Compared): Promise<FileSet & { moved: boolean } | { trouble: PullTrouble }> {
    const key = `${pullKey(ref)}@${ref.head}:${ref.base}@${ref.baseOid}`; // a base that moved on alone gives another comparison
    const kept = this.fileSets.get(key);
    return kept !== undefined ? { ...kept, moved: false } : this.join(`files:${key}`, () => this.readFiles(key, ref));
  }

  private async readFiles(key: string, ref: Compared): Promise<FileSet & { moved: boolean } | { trouble: PullTrouble }> {
    const files: PullFile[] = [];
    const patches = new Map<string, string>();
    let whole = false;
    for (let page = 1; page <= FILE_PAGES && !whole; page += 1) {
      const end = await this.deps.gh.json(`repos/${ref.repository}/pulls/${ref.number}/files?per_page=100&page=${page}`);
      if (!end.ok) return { trouble: end.trouble };
      const entries = Array.isArray(end.value) ? end.value : [];
      for (const entry of entries) {
        const file = fileOf(entry);
        if (file === null) continue;
        files.push(file.file);
        if (file.patch !== null) patches.set(file.file.path, file.patch);
      }
      whole = entries.length < 100;
    }
    // the REST read names no commit: these are the shown comparison's only while it is still the pull request's after them
    const after = pullIn(await this.deps.gh.read(HEAD_QUERY, variablesOf(ref)));
    if ('trouble' in after) return after;
    if (after.pull.headRefOid !== ref.head || after.pull.baseRefName !== ref.base) return { files: [], patches: new Map(), more: 0, moved: true };
    const all = this.lastView(ref)?.files ?? files.length;
    const more = whole ? 0 : Math.max(1, all - files.length);
    this.fileSets.set(key, { files, patches, more });
    for (const oldest of this.fileSets.keys()) { if (this.fileSets.size <= FILES_KEPT) break; this.fileSets.delete(oldest); }
    return { files, patches, more, moved: false };
  }

  async log({ repository, job }: PullRef & { job: number }): Promise<Read<{ text: string; cut: boolean }>> {
    const end = await this.deps.gh.tail(`repos/${repository}/actions/jobs/${job}/logs`);
    if (!end.ok) return { value: null, readAt: null, trouble: end.trouble };
    const { text, cut } = endOfLog(end.value.text);
    return { value: { text, cut: cut || end.value.cut }, readAt: iso(this.now()), trouble: null };
  }

  async choices(pull: PullRef, of: 'labels' | 'reviewers' | 'bases', like: string): Promise<Read<PullChoice[]>> {
    const query = { labels: LABELS_QUERY, reviewers: REVIEWERS_QUERY, bases: BASES_QUERY }[of];
    const end = await this.deps.gh.read(query, { ...ownerOf(pull.repository), like });
    if (!end.ok) return { value: null, readAt: null, trouble: end.trouble };
    const repository = record(end.data.repository);
    if (repository === null) return { value: null, readAt: null, trouble: refusedBy(end.errors) };
    const connection = of === 'labels' ? repository.labels : of === 'reviewers' ? repository.assignableUsers : repository.refs;
    const value = nodesOf(connection).flatMap((node): PullChoice[] => {
      const name = of === 'reviewers' ? node.login : node.name;
      const note = of === 'labels' ? node.description : of === 'reviewers' ? node.name : null;
      return typeof name === 'string' ? [{ name, note: typeof note === 'string' && note !== '' ? note : null, color: of === 'labels' && typeof node.color === 'string' ? node.color : null }] : [];
    });
    return { value, readAt: iso(this.now()), trouble: null };
  }

  /** gh has what it lacked (the login shell's PATH and sign-in): each next read is one of its own. */
  askAfresh(): void {
    this.asking += 1;
    this.forget([]);
  }

  /** An act on these ended, or a push came: what is held of them is old, and a read begun before is not held either. */
  forget(pulls: readonly PullRef[]): void {
    this.era += 1;
    for (const pull of pulls) {
      this.acted.set(pullKey(pull), this.era);
      const kept = this.views.get(pullKey(pull));
      if (kept !== undefined) kept.old = true;
      const stand = this.stands.get(pullKey(pull));
      if (stand !== undefined && stand.state !== 'merged') stand.at = Number.NEGATIVE_INFINITY;
    }
    for (const kept of this.lists.values()) kept.old = true;
  }

  private join<T>(key: string, read: () => Promise<T>): Promise<T> {
    const running = this.inFlight.get(key);
    if (running !== undefined) return running as Promise<T>;
    const next = read().finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, next);
    return next;
  }
}

const newestFirst = (a: PullRow, b: PullRow): number => b.updatedAt.localeCompare(a.updatedAt);
const iso = (at: number): string => new Date(at).toISOString();

export const refusedBy = (errors: readonly GraphError[]): PullTrouble => {
  const first = errors[0];
  return { kind: first?.type === 'NOT_FOUND' || first?.type === 'FORBIDDEN' || first === undefined ? 'no_access' : 'failed', detail: first?.message ?? 'GitHub gave no answer for it', until: null };
};

/** The one pull request of an answer with its repository, or why there is none. */
export function pullIn(end: GraphEnd): { repository: Node; pull: Node; errors: readonly GraphError[] } | { trouble: PullTrouble } {
  if (!end.ok) return { trouble: end.trouble };
  const repository = record(end.data.repository);
  const pull = record(repository?.pullRequest);
  return repository === null || pull === null ? { trouble: refusedBy(end.errors) } : { repository, pull, errors: end.errors };
}

const KINDS: Record<string, PullFile['kind']> = { added: 'added', removed: 'deleted', renamed: 'renamed' };
function fileOf(entry: unknown): { file: PullFile; patch: string | null } | null {
  const file = record(entry);
  if (file === null || typeof file.filename !== 'string') return null;
  const patch = typeof file.patch === 'string' && file.patch !== '' ? file.patch : null;
  const lines = (value: unknown) => (typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0);
  return {
    file: { path: file.filename, was: typeof file.previous_filename === 'string' ? file.previous_filename : null, kind: KINDS[String(file.status)] ?? 'modified', additions: lines(file.additions), deletions: lines(file.deletions), drawn: patch !== null },
    patch,
  };
}

const LOG_LINES = 200;
/** The end of an Actions log as someone reads it: to its last error where it has one, less the times and colours. */
export function endOfLog(raw: string): { text: string; cut: boolean } {
  // eslint-disable-next-line no-control-regex -- the escapes a terminal reads
  const lines = raw.replace(/\uFEFF/g, '').replace(/\u001B\[[0-9;?]*[ -/]*[@-~]/g, '').split(/\r?\n/).map((line) => line.replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z ?/, ''));
  while (lines.at(-1) === '') lines.pop();
  const error = lines.findLastIndex((line) => line.startsWith('##[error]'));
  const read = (error === -1 ? lines : lines.slice(0, error + 1)).filter((line) => line !== '##[endgroup]').map((line) => line.replace(/^##\[(?:group|error|warning|command|debug|section)\]/, ''));
  return { text: read.slice(-LOG_LINES).join('\n'), cut: read.length > LOG_LINES };
}
