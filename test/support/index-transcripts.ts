// The parent's differential and the stored-index round trip share the fixtures and the seeded generator.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FIXTURE_DIR, TEST_FIXTURE_DIR, TRANSCRIPT_FIXTURE_DIR } from './fixtures';
import { assistantRow, base, durationRow, SWEEP, userRow } from './index-differential';
import { seeded } from './index-shadow';

const jsonl = (dir: string): string[] => readdirSync(dir).filter((name) => name.endsWith('.jsonl')).sort().map((name) => join(dir, name));
const transcriptsIn = (dir: string): string[] => jsonl(dir).filter((file) => /"uuid":/.test(readFileSync(file, 'utf8').slice(0, 4096)));
export const RECORDED = jsonl(TRANSCRIPT_FIXTURE_DIR);
export const SYNTHETIC = [...transcriptsIn(TEST_FIXTURE_DIR), ...transcriptsIn(join(TEST_FIXTURE_DIR, 'sheet', 'transcripts'))];
// Every transcript the probes recorded (a file of records, not a journal of frames), under any pass's folder
function probeTranscripts(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...probeTranscripts(file));
    else if (entry.name.endsWith('.jsonl')) {
      const text = readFileSync(file, 'utf8');
      const first = text.slice(0, text.indexOf('\n') === -1 ? text.length : text.indexOf('\n')).replace(/^\0+/, '');
      let record: unknown;
      try {
        record = JSON.parse(first);
      } catch {
        continue;
      }
      if (typeof record === 'object' && record !== null && !('direction' in record) && !('seq' in record) && typeof (record as { type?: unknown }).type === 'string' && text.includes('"parentUuid":')) out.push(file);
    }
  }
  return out.sort();
}
const PROBES = probeTranscripts(FIXTURE_DIR);
// every probe transcript under the sweep; otherwise every one outside the UX wave's many, every twentieth of those (so
// the unit lane's run stays short), and the runs that hold shapes no other default case does (a terminal's cron fire,
// the bridge's wake and steer, MAWS's answer envelope beside the person's words, which the split cuts apart), found by
// the U-3 reading
const PROBE_CHOSEN = ['u3-terminal-cron-r1', 'u1c-t-esc-1', 'u3-sminos-r2-bridge', 'u3-sminos-r1-maws', 'u704-end-prompt-first-1'].map((name) => `/uxwave/${name}.transcript.jsonl`);
export const PROBE_SAMPLE = SWEEP ? PROBES : PROBES.filter((file, i) => !file.includes('/uxwave/') || i % 20 === 0 || PROBE_CHOSEN.some((chosen) => file.endsWith(chosen)));

// The generator: a seeded sequence of rows and records (turns with tool calls and crons, silent and unknown records,
// progress rows, sidechains, forks, anchored rewinds, compactions, leading NULs) appended in seeded pieces with pokes,
// holder changes and the odd replacement, every answer compared at checkpoints
export function generated(seed: number, steps: number): { lines: string[]; random: () => number } {
  const random = seeded(seed);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
  const lines: string[] = [];
  const turnEnds: string[] = [];
  const assistants: string[] = [];
  let leaf: string | null = null;
  let n = 0;
  const next = (prefix: string) => `${prefix}${seed.toString(36)}-${(n += 1)}`;
  const push = (line: string) => lines.push(random() < 0.05 ? `\0\0${line}` : line);
  for (let step = 0; step < steps; step++) {
    const roll = random();
    if (roll < 0.45 || leaf === null) {
      const u = next('u');
      push(userRow(u, leaf, n, random() < 0.2 ? `prompt ${n} é漢🙂` : `prompt ${n} ${'p'.repeat(Math.floor(random() * 400))}`));
      let parent = u;
      if (random() < 0.4) {
        const a = next('t');
        const tool = random() < 0.3 ? 'CronCreate' : pick(['Read', 'Bash', 'Grep']);
        const id = `toolu_${seed}_${n}`;
        push(assistantRow(a, parent, n, [{ type: 'tool_use', id, name: tool, input: tool === 'CronCreate' ? { cron: '0 3 * * *', prompt: 'nightly', recurring: true } : { path: `/work/f${n}` } }]));
        const r = next('r');
        push(userRow(r, a, n, [{ type: 'tool_result', tool_use_id: id, content: tool === 'CronCreate' ? `Scheduled recurring job c${n} (Every day at 3:00 AM).` : `result ${n}` }], { sourceToolAssistantUUID: a }));
        assistants.push(a);
        parent = r;
      }
      const a = next('a');
      push(assistantRow(a, parent, n, [{ type: 'text', text: `reply ${n} ${'r'.repeat(Math.floor(random() * 600))}` }]));
      assistants.push(a);
      const d = next('d');
      push(durationRow(d, a, n));
      turnEnds.push(d);
      leaf = d;
    } else if (roll < 0.55) push(JSON.stringify(pick([{ type: 'file-history-snapshot', messageId: leaf, snapshot: {} }, { type: 'api-request', id: `r${n}`, params: { body: 'x'.repeat(300) } }, { type: 'mystery-type', at: n }])));
    else if (roll < 0.62) {
      const p = next('p');
      push(JSON.stringify({ ...base(p, leaf, n), type: 'progress', data: { type: 'hook_progress' } }));
      leaf = p;
    } else if (roll < 0.68) push(assistantRow(next('s'), leaf, n, [{ type: 'text', text: 'side' }], { isSidechain: true, agentId: 'agent-gen' }));
    else if (roll < 0.78 && turnEnds.length > 1) leaf = pick(turnEnds.slice(0, -1)); // the next prompt forks from an earlier turn's end
    else if (roll < 0.84 && assistants.length > 1) {
      const target = pick(assistants.slice(0, -1));
      push(JSON.stringify({ type: 'last-prompt', leafUuid: target, rewound: true, lastPrompt: '' }));
      leaf = target;
    } else if (roll < 0.88) {
      const c = next('c');
      push(JSON.stringify({ ...base(c, null, n), type: 'system', subtype: 'compact_boundary', logicalParentUuid: leaf, compactMetadata: { trigger: 'auto', preTokens: 1000 } }));
      leaf = c;
    } else push(JSON.stringify({ ...base(next('x'), leaf, n), type: 'attachment', attachment: { type: 'environment' } }));
  }
  return { lines, random };
}
