// The transcript index's differential suite (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, Design §9):
// the mapping's context, rows in the shapes the mapping's own tests write (backfill.test.ts) that no recorded fixture
// holds, found by U-3's reading.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { AgentId } from '@shared/graph/ids';
import { AgentMetaSchema, type AgentMeta } from '@shared/wire/transcript';
import { FIXTURE_DIR, TRANSCRIPT_FIXTURE_DIR } from '../../../test/support/fixtures';
import { compared, coverIndexSources, joinLines, linesIn, sessionOf, shadowRun, withAndWithoutCache } from '../../../test/support/index-differential';
import { MAPPING_INPUTS } from '../../../test/support/index-mapping';
import { SHADOW_BUDGETS, shadowFollow, walkAnswers } from '../../../test/support/index-shadow';
import { MemoryFileReader } from '../../../test/support/memory-reader';

coverIndexSources('mapping');

// Rows in the shapes the mapping's own tests write them (backfill.test.ts), chained, with invented words
withAndWithoutCache("the mapping's context", () => {
  it.each(MAPPING_INPUTS)('%s', async (_name, bytes, answers) => {
    const result = await shadowRun(bytes, answers);
    expect(result.diffs).toBe(0);
    expect(result.checks).toBeGreaterThan(0);
  });

  it("a terminal's cron fire whose meta row is read after the follower's exit closed its turn", async () => {
    const bytes = readFileSync(join(FIXTURE_DIR, 'uxwave', 'u3-terminal-cron-r1.transcript.jsonl'));
    const lines = linesIn(bytes);
    const fire = lines.findIndex((line) => line.includes('"scheduled_task_fire"'));
    expect(fire).toBeGreaterThan(0);
    const result = await compared(async () => {
      const reader = new MemoryFileReader(joinLines(lines.slice(0, fire + 1)));
      const follow = shadowFollow(reader, { sessionId: sessionOf(bytes), window: SHADOW_BUDGETS[0], holders: () => 0 });
      await follow.started; // nobody holds it: the exit is supplied after the fire
      reader.append(joinLines(lines.slice(fire + 1)));
      await follow.poke();
      await walkAnswers(follow);
      follow.stop();
    });
    expect(result.diffs).toBe(0);
    expect(result.checks).toBeGreaterThan(0);
  });

  it('a subagent whose meta arrives after its tool use was read', async () => {
    const dir = join(FIXTURE_DIR, 'subagent-sidecars');
    const metas = new Map<string, { agentId: AgentId; meta: AgentMeta; prompt: string | null }>();
    for (const name of readdirSync(dir).filter((file) => file.endsWith('.meta.json'))) {
      const agentId = name.slice('agent-'.length, -'.meta.json'.length) as AgentId;
      const meta = AgentMetaSchema.parse(JSON.parse(readFileSync(join(dir, name), 'utf8')));
      if (typeof meta.toolUseId === 'string') metas.set(meta.toolUseId, { agentId, meta, prompt: null });
    }
    let written = false;
    const subagents = { byToolUseId: (id: string) => (written ? metas.get(id) ?? null : null) };
    const bytes = readFileSync(join(TRANSCRIPT_FIXTURE_DIR, 'subagent-parent.jsonl'));
    const result = await compared(async () => {
      for (const window of SHADOW_BUDGETS) {
        written = false;
        const lines = linesIn(bytes);
        const firstResult = lines.findIndex((line) => line.includes('"tool_result"'));
        const reader = new MemoryFileReader(joinLines(lines.slice(0, firstResult)));
        const follow = shadowFollow(reader, { sessionId: sessionOf(bytes), window, subagents });
        await follow.started;
        written = true; // the metas are written before the results are read
        for (const line of lines.slice(firstResult)) {
          reader.append(joinLines([line]));
          await follow.poke();
        }
        expect(follow.log.filter((event) => event.kind === 'subagent.started')).toHaveLength(metas.size);
        await walkAnswers(follow);
        follow.stop();
      }
    });
    expect(result.diffs).toBe(0);
    expect(result.checks).toBeGreaterThan(0);
  });
});
