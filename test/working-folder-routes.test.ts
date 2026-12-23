// The routes, and one answer on them (UX wave U8c-2, M2; docs/doperpowers/plans/2026-11-12-ux-wave-U8c-live-working-folder.md,
// Interfaces §E, acceptance B-1 and B-2). The probe's two recorded sessions, one MAWS ran headless and one run in a
// terminal (spikes/protocol-probe/fixtures/pass3/uxwave/uxwave-folder-{headless,terminal}.jsonl), are replayed step by
// step through the summary and the index over a git repository made here with the worktrees the probe used: at each
// step the transcript holds the rows every step so far added (by their recorded index, up to the step's total), at the
// project folder the step found it in, with each row's recorded type, cwd, gitBranch, isSidechain and relocatedCwd, the
// probe's folders re-rooted here. Both give §E's table; and the fields build F's record carries are at every step what
// the probe recorded from the index before this landing (uxwave-folder-index-{headless,terminal}.json).
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { workingFolder } from '@shared/sessions/working-folder';
import { slugOf } from '../src/engine-host/fs/paths';
import { HEAD_TAIL_BYTES, summarize } from '../src/engine-host/fs/summarize';
import { Index } from '../src/services/index/index';
import { FIXTURE_DIR } from './support/fixtures';
import { gitCheckout, gitWorktree, tempDir } from './support/index-fixture';

const PROBE = join(FIXTURE_DIR, 'pass3/uxwave');
const ROW_KEYS = ['type', 'cwd', 'gitBranch', 'isSidechain', 'relocatedCwd'] as const;

type ProbeRow = { i: number } & Partial<Record<(typeof ROW_KEYS)[number], unknown>>;
interface StepRecord {
  name: string;
  transcript: { file: string; total: number; added: ProbeRow[] }[];
}
interface IndexStep {
  step: string;
  rows: number;
  record: { directory: string; worktree: { path: string; branch: string | null } | null; branch: string | null };
}

const lines = (file: string) => readFileSync(join(PROBE, file), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as { frame: { event?: string } });
const stepRecords = (file: string): StepRecord[] => lines(file).flatMap(({ frame }) => (frame.event === 'step_record' ? [frame as unknown as StepRecord] : []));

// One session's transcript in a scratch engine store, written whole at each step at the project folder of the folder it
// is filed under; a step that files it elsewhere moves it there, as the engine renames it.
class Transcript {
  private path: string | null = null;
  constructor(
    private readonly store: string,
    readonly sessionId: string,
  ) {}

  write(folder: string, rows: object[]): string {
    const slug = slugOf(folder);
    const path = join(this.store, 'projects', slug, `${this.sessionId}.jsonl`);
    if (this.path !== null && this.path !== path) rmSync(this.path);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, rows.map((row) => `${JSON.stringify(row)}\n`).join(''));
    this.path = path;
    return path;
  }

  // What the engine host sends the index for the file as it stands: its 64 KiB head and tail windows summarised.
  summary(): ReturnType<typeof summarize> {
    const path = this.path!;
    const bytes = readFileSync(path);
    const stat = statSync(path);
    const head = bytes.subarray(0, HEAD_TAIL_BYTES);
    const tail = bytes.subarray(Math.max(0, bytes.length - HEAD_TAIL_BYTES));
    return summarize(head, tail, { size: stat.size, mtimeMs: stat.mtimeMs, birthtimeMs: stat.birthtimeMs }, path, dirname(path).split('/').pop()!);
  }
}

interface Replayed {
  step: string;
  record: SessionRecord;
}

describe('the working folder on the routes (§E)', () => {
  let tree: ReturnType<typeof tempDir>;
  const indexes: Index[] = [];
  const at = (rel: string) => join(tree.path, 'probe', rel);
  const work = () => at('work');
  const alpha = () => at('work/.claude/worktrees/pz-alpha');
  const beta = () => at('work/.claude/worktrees/pz-beta');

  // The probe's repository: `work` on master, `.claude/worktrees/pz-alpha` on worktree-pz-alpha (the tool's), and
  // `.claude/worktrees/pz-beta` on pz-beta with a `sub` folder (made by hand, reached by `cd`).
  beforeAll(async () => {
    tree = tempDir('maws-routes-');
    await gitCheckout(work(), 'master');
    await gitWorktree(work(), alpha(), 'worktree-pz-alpha');
    await gitWorktree(work(), beta(), 'pz-beta');
    mkdirSync(join(beta(), 'sub'));
  });
  afterAll(() => {
    for (const index of indexes) index.close();
    tree.dispose();
  });

  const openIndex = (name: string) => {
    const index = new Index(join(tree.path, `${name}.sqlite`));
    indexes.push(index);
    return index;
  };

  // The recorded steps of one session, replayed through `summarize` and one index in step order. The headless
  // session's resume (uxwave-folder-headless-resume.jsonl) is the same session's next step, `s9-after-resume`.
  const replayProbe = (name: string, files: string[]): { steps: Replayed[]; recorded: Map<string, IndexStep>; probeRoot: string } => {
    const steps = files.flatMap(stepRecords);
    const mainFile = (file: string) => /^[^/]+\/[^/]+\.jsonl$/.test(file);
    const first = steps[0].transcript.find((t) => mainFile(t.file))!;
    const sessionId = first.file.split('/')[1].replace(/\.jsonl$/, '');
    const probeRoot = dirname(first.added.find((row) => typeof row.cwd === 'string')!.cwd as string);
    const reroot = (value: unknown) => (typeof value === 'string' && value.startsWith(`${probeRoot}/`) ? at(value.slice(probeRoot.length + 1)) : value);
    const folderOfSlug = new Map(['work', 'work/.claude/worktrees/pz-alpha'].map((rel) => [slugOf(`${probeRoot}/${rel}`), at(rel)]));
    const index = openIndex(name);
    const transcript = new Transcript(join(tree.path, `${name}-store`), sessionId);
    const rows = new Map<number, object>();
    const replayed: Replayed[] = [];
    for (const step of steps) {
      const main = step.transcript.find((t) => mainFile(t.file))!;
      for (const row of main.added) rows.set(row.i, Object.fromEntries(ROW_KEYS.filter((key) => key in row).map((key) => [key, reroot(row[key])])));
      const kept = [...rows].filter(([i]) => i < main.total).sort(([a], [b]) => a - b).map(([, row]) => row);
      const folder = folderOfSlug.get(main.file.split('/')[0]);
      expect(folder, `${name} ${step.name}: a project folder of the probe's`).toBeDefined();
      transcript.write(folder!, kept);
      const { record } = index.sessions.upsertFromSummary(transcript.summary());
      expect(record.engineSessionId).toBe(sessionId as SessionId);
      replayed.push({ step: step.name, record });
    }
    const recorded = JSON.parse(readFileSync(join(PROBE, `uxwave-folder-index-${name}.json`), 'utf8')) as IndexStep[];
    return { steps: replayed, recorded: new Map(recorded.map((entry) => [entry.step, entry])), probeRoot };
  };

  // §E's first table; folders relative to the probe's scratch root, the selector's `launch` being `work` at every step.
  const table = (step: string) => {
    if (step === 's1-enter-worktree' || step === 's2-run-there') return { path: alpha(), cwd: alpha(), moved: true, facts: 'launch' };
    if (step === 's4-cd-second-worktree' || step === 's4b-run-after-cd') return { path: beta(), cwd: beta(), moved: true, facts: 'agent' };
    if (step === 's5-cd-subfolder' || step === 's5b-run-after-subfolder') return { path: beta(), cwd: join(beta(), 'sub'), moved: true, facts: 'agent' };
    return { path: work(), cwd: work(), moved: false, facts: 'neither' }; // s0, s3, s3b, s6 and every later step
  };
  const factsOf = (record: SessionRecord) => (record.launchFolder !== undefined ? (record.agentFolder !== undefined ? 'both' : 'launch') : record.agentFolder !== undefined ? 'agent' : 'neither');

  const fixtures = {
    headless: ['uxwave-folder-headless.jsonl', 'uxwave-folder-headless-resume.jsonl'],
    terminal: ['uxwave-folder-terminal.jsonl'],
  } as const;

  describe.each(Object.keys(fixtures) as (keyof typeof fixtures)[])('the %s session', (name) => {
    it("keeps build F's fields as the index recorded them before this landing, and the selector answers §E's folders at every step", () => {
      const { steps, recorded, probeRoot } = replayProbe(name, [...fixtures[name]]);
      const reroot = (value: string) => (value.startsWith(`${probeRoot}/`) ? at(value.slice(probeRoot.length + 1)) : value);
      for (const { step, record } of steps) {
        const before = recorded.get(step);
        expect(before, `${step}: recorded by the probe's index`).toBeDefined();
        expect({ directory: record.directory, worktree: record.worktree, branch: record.branch }, step).toEqual({
          directory: reroot(before!.record.directory),
          worktree: before!.record.worktree === null ? null : { path: reroot(before!.record.worktree.path), branch: before!.record.worktree.branch },
          branch: before!.record.branch,
        });
        const folder = workingFolder(record);
        const want = table(step);
        expect(folder.launch, `${step}: launch`).toBe(work());
        expect({ path: folder.path, cwd: folder.cwd, moved: folder.moved }, step).toEqual({ path: want.path, cwd: want.cwd, moved: want.moved });
        expect(folder.moved, step).toBe(folder.path !== folder.launch);
        expect(factsOf(record), `${step}: the facts behind the table`).toBe(want.facts);
      }
      expect(steps.map((s) => s.step)).toContain('s5b-run-after-subfolder');
    });
  });
});
