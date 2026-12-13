// The transcript index's differential suite (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, Design §9):
// the property test, a seeded generator of line sequences and poke schedules. MAWS_INDEX_SWEEP=1 runs ten times as many.
import { describe, expect, it } from 'vitest';
import { assistantRow, base, compared, coverIndexSources, durationRow, GEN_SESSION, joinLines, linesIn, SWEEP, userRow } from '../../../test/support/index-differential';
import { seeded, SHADOW_BUDGETS, shadowFollow, walkAnswers } from '../../../test/support/index-shadow';
import { MemoryFileReader } from '../../../test/support/memory-reader';
import { parseLine } from './chain-follower';

coverIndexSources('generator');

// The generator: a seeded sequence of rows and records (turns with tool calls and crons, silent and unknown records,
// progress rows, sidechains, forks, anchored rewinds, compactions, leading NULs) appended in seeded pieces with pokes,
// holder changes and the odd replacement, every answer compared at checkpoints
function generated(seed: number, steps: number): { lines: string[]; random: () => number } {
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

describe('a seeded generator of line sequences and poke schedules (the property test)', () => {
  const RUNS = SWEEP ? 60 : 6;
  let replaced = 0;
  it.each(Array.from({ length: RUNS }, (_, i) => i + 1))('run %i', async (seed) => {
    const { lines, random } = generated(seed, SWEEP ? 160 : 60);
    const bytes = joinLines(lines);
    let holders = Math.floor(random() * 2);
    const window = SHADOW_BUDGETS[seed % SHADOW_BUDGETS.length]!;
    const result = await compared(async () => {
      const reader = new MemoryFileReader(bytes.subarray(0, Math.floor(bytes.length * random() * 0.3)));
      const follow = shadowFollow(reader, { sessionId: GEN_SESSION, window, holders: () => holders });
      await follow.started;
      let at = reader.size;
      while (at < bytes.length) {
        const piece = 1 + Math.floor(random() * 6000);
        reader.append(bytes.subarray(at, at + piece));
        at += piece;
        const roll = random();
        if (roll < 0.08) {
          holders = 1 - holders;
          await (holders === 0 ? follow.refold() : follow.poke());
        } else if (roll < 0.12) {
          // a replacement with the silent records gone: the same rows at other offsets
          const kept = linesIn(Buffer.from(reader.size === 0 ? '' : await reader.read(0, reader.size))).filter((line) => typeof parseLine(line)?.uuid === 'string' || parseLine(line) === null);
          const whole = reader.size === at ? joinLines(kept) : null;
          if (whole !== null) reader.replace(whole);
          await follow.poke();
          if (whole !== null) {
            replaced += 1;
            expect(follow.transcriptIndex!.lost).toBe(0); // every row kept, byte for byte (B-9 loses none)
            break; // the rest of the generated bytes no longer line up with the file
          }
        } else await follow.poke();
        if (random() < 0.25) await walkAnswers(follow, { cursors: 25, pages: 15 });
      }
      await follow.poke();
      await walkAnswers(follow, { cursors: 60 });
      follow.stop();
    });
    expect(result.diffs).toBe(0);
    expect(result.checks).toBeGreaterThan(0);
  });

  it('replaced the file in some run', () => {
    expect(replaced).toBeGreaterThan(0);
  });
});
