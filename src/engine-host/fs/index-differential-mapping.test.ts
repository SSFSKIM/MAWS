// The transcript index's differential suite (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, Design §9):
// the mapping's context, rows in the shapes the mapping's own tests write (backfill.test.ts) that no recorded fixture
// holds, found by U-3's reading.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { AgentId } from '@shared/graph/ids';
import { AgentMetaSchema, type AgentMeta } from '@shared/wire/transcript';
import { FIXTURE_DIR, TRANSCRIPT_FIXTURE_DIR } from '../../../test/support/fixtures';
import { assistantRow, compared, coverIndexSources, GEN_SESSION, joinLines, linesIn, sessionOf, shadowRun, stamp, userRow, withAndWithoutCache } from '../../../test/support/index-differential';
import { SHADOW_BUDGETS, shadowFollow, walkAnswers } from '../../../test/support/index-shadow';
import { MemoryFileReader } from '../../../test/support/memory-reader';

coverIndexSources('mapping');

// Rows in the shapes the mapping's own tests write them (backfill.test.ts), chained, with invented words
withAndWithoutCache("the mapping's context", () => {
  const SMINOS = { kind: 'plugin', name: 'sminos' };
  const PEER = '[sminos message from session:5b2c9e10 id=aa11bb22]';
  const CONSENT = 'Permission granted for this exact command only, as one whole string: "make build". This does not approve any other command, any part of this one, or running it with added options such as turning off the sandbox, extra network access, or running in the background. You may now retry this exact command if you would like.';
  const user = (uuid: string, content: unknown, extra: Record<string, unknown> = {}) => ({ type: 'user', uuid, message: { role: 'user', content }, ...extra });
  const said = (uuid: string, content: unknown[], extra: Record<string, unknown> = {}) => ({ type: 'assistant', uuid, message: { id: `msg_${uuid}`, model: 'x', role: 'assistant', content }, ...extra });
  const system = (uuid: string, subtype: string, extra: Record<string, unknown> = {}) => ({ type: 'system', subtype, uuid, ...extra });
  const ended = (uuid: string) => system(uuid, 'turn_duration', { durationMs: 10 });

  it.each<[string, Array<Record<string, unknown>>]>([
    ['bash parts, a string interrupt marker, a row of no known type and one with no timestamp', [
      user('u1', 'Remember APPLE.'), user('u2', '<system-reminder>x</system-reminder>', { isMeta: true }), user('u3', '<bash-input>printf OK</bash-input>'),
      user('u4', '<bash-stdout>OK</bash-stdout><bash-stderr>warn</bash-stderr><bash-exit-code>3</bash-exit-code>'), user('u5', 'go'), user('m1', '[Request interrupted by user]'),
      { type: 'weird-row', uuid: 'w1', note: 'a type the mapping does not know' }, { ...user('u6', 'a prompt with no time'), timestamp: undefined },
    ]],
    ['API errors with and without their counters, and refusals', [
      user('u1', 'go'), said('a1', [{ type: 'text', text: 'working' }]),
      system('e1', 'api_error', { level: 'error', error: { message: 'overloaded', status: 529, formatted: 'Overloaded', connection: null, isNetworkDown: false, rateLimits: null, noResponse: null }, retryInMs: 1234, retryAttempt: 2, maxRetries: 10, source: 'request_retry' }),
      system('e2', 'api_error', { level: 'error', error: { message: 'x' } }),
      system('f1', 'model_refusal_fallback', { content: 'Retrying with a fallback', originalModel: 'original', fallbackModel: 'fallback', retractedMessageUuids: ['a1'] }),
      system('f2', 'model_refusal_no_fallback', { content: 'No fallback available', originalModel: 'original' }),
    ]],
    ['peer records: plain words, text blocks, text beside an image', [
      user('u1', 'go'), said('a1', [{ type: 'text', text: 'done' }]), ended('d1'),
      user('p1', 'plain words', { isMeta: true, origin: { kind: 'peer', from: 'uds:/x.sock' } }),
      user('p2', [{ type: 'text', text: 'Another Claude session sent a message:\n<cross-session-message from="uds:/tmp/cc-socks/1.sock">\nhi\n</cross-session-message>' }], { isMeta: true, origin: { kind: 'peer' } }),
      user('p3', [{ type: 'text', text: '<cross-session-message from="uds:/tmp/cc-socks/1.sock">\nsee the shot\n</cross-session-message>' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } }], { isMeta: true, origin: { kind: 'peer' } }),
    ]],
    ['a sminos bridge: words into a running turn, an interrupt and its cut, a peer delivered while idle and waiting for the next turn', [
      user('p1', 'list the files here again', { origin: { ...SMINOS, asUser: true } }),
      user('d1', [{ type: 'text', text: 'and count them' }], { isMeta: true, origin: SMINOS, promptId: 'x' }),
      user('b0', [{ type: 'text', text: `${PEER}\nA word while you work` }], { isMeta: true, origin: SMINOS, promptId: 'w' }),
      system('n1', 'informational', { isMeta: false, content: 'sminos: delivered: and count them', level: 'notice' }),
      user('m1', [{ type: 'text', text: '[Request interrupted by user]' }], { isMeta: true, origin: SMINOS, promptId: 'x' }),
      user('c1', [{ type: 'text', text: 'The interrupt cut off the reply you were writing.\nhalf a sentence' }], { isMeta: true, origin: SMINOS, promptId: 'x' }),
      system('n2', 'informational', { isMeta: false, content: 'sminos: delivered: words this transcript never held', level: 'notice' }),
      ended('d2'),
      user('b1', [{ type: 'text', text: `${PEER}\nCould you rerun the lint?` }], { isMeta: true, origin: SMINOS, promptId: 'y' }),
      user('p2', 'the next prompt'), said('a2', [{ type: 'text', text: 'ok' }]), ended('d3'),
      user('q1', `${PEER}\nAnother word`, { origin: { kind: 'plugin', name: 'sminos', asUser: true }, promptSource: 'system' }),
      said('a4', [{ type: 'text', text: 'on it' }]), ended('d4'),
      { type: 'attachment', uuid: 'k1', attachment: { type: 'queued_command', prompt: `${PEER}\nqueued for you`, commandMode: 'prompt', origin: SMINOS } },
      { type: 'attachment', uuid: 'k2', attachment: { type: 'queued_command', prompt: '<cross-session-message from="uds:/tmp/cc-socks/1.sock">\n[sminos bridge]\n</cross-session-message>', commandMode: 'prompt', origin: { kind: 'peer', from: 'uds:/tmp/cc-socks/1.sock' } } },
      // a peer waits while idle, and the model answers with no turn started: it is placed with the waiting words; then
      // a fork away from the answer and a flip back deliver it again, the peer's ids with it
      user('b2', [{ type: 'text', text: `${PEER}\nare you there?` }], { isMeta: true, origin: SMINOS, promptId: 'z' }),
      said('a9', [{ type: 'text', text: 'yes' }]),
      user('x1', 'a fork', { parentUuid: 'd4' }), said('x2', [{ type: 'text', text: 'forked' }]), ended('xd'),
      user('y1', 'back on the answer', { parentUuid: 'a9' }),
    ]],
    ['words the bridge appended into a running call, named by its mirror line: a steer taken at once', [
      user('p1', 'run the build', { origin: { ...SMINOS, asUser: true } }),
      said('a1', [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'sleep 30' } }]),
      user('d1', [{ type: 'text', text: 'Also run the linter.' }], { isMeta: true, origin: SMINOS, promptId: 'x' }),
      system('n1', 'informational', { isMeta: false, content: 'sminos: delivered: Also run the linter.', level: 'notice' }),
      user('r1', [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'done' }]),
    ]],
    ['approvals MAWS drew: held through a running call, waiting with no turn running, and let wait when the turn ends first', [
      user('p1', 'run the build', { origin: { ...SMINOS, asUser: true } }),
      said('a1', [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'sleep 30' } }]),
      { type: 'attachment', uuid: 'g1', attachment: { type: 'queued_command', prompt: [{ type: 'text', text: CONSENT }], commandMode: 'prompt', origin: { kind: 'human' }, source_uuid: 'g1', mawsDrawn: true } },
      user('r1', [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'built' }]), said('a2', [{ type: 'tool_use', id: 'toolu_2', name: 'Bash', input: { command: 'make' } }]),
      { type: 'attachment', uuid: 'g2', attachment: { type: 'queued_command', prompt: [{ type: 'text', text: CONSENT }], commandMode: 'prompt', origin: { kind: 'human' }, source_uuid: 'g2', mawsDrawn: true } },
      ended('d1'),
      { type: 'attachment', uuid: 'g3', attachment: { type: 'queued_command', prompt: [{ type: 'text', text: CONSENT }], commandMode: 'prompt', origin: { kind: 'human' }, source_uuid: 'g3', mawsDrawn: true } },
      user('p2', 'and then'), said('a3', [{ type: 'text', text: 'done' }]), ended('d2'),
    ]],
    ['a steer a hook blocked mid-turn, and a blocked prompt after an interrupted loop', [
      user('p1', 'go'), said('a1', [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'echo 1' } }]),
      user('r1', [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '1' }]),
      system('b1', 'informational', { content: 'UserPromptSubmit operation blocked by hook:\nNO_STEERS\n\nOriginal prompt: Reply STEER', level: 'warning' }),
      said('a2', [{ type: 'tool_use', id: 'toolu_2', name: 'Bash', input: { command: 'echo 2' } }]),
      user('r2', [{ type: 'tool_result', tool_use_id: 'toolu_2', content: '2' }, { type: 'text', text: '[Request interrupted by user for tool use]' }]),
      system('b2', 'informational', { content: 'UserPromptSubmit operation blocked by hook:\nNO\n\nOriginal prompt: Reply again', level: 'warning' }),
    ]],
    ['queued prompts the mapping passes over, a teammate\'s message with no origin, and the person\'s framed words appended while idle and in a tool loop', [
      user('u1', 'go'), said('a1', [{ type: 'text', text: 'r1' }]), ended('d1'),
      { type: 'attachment', uuid: 'q1', attachment: { type: 'queued_command', prompt: 'no source uuid', commandMode: 'prompt', origin: { kind: 'human' } } },
      { type: 'attachment', uuid: 'q2', attachment: { type: 'queued_command', prompt: 7, commandMode: 'prompt', origin: { kind: 'human' }, source_uuid: 'q2' } },
      { type: 'attachment', uuid: 'q3', attachment: { type: 'queued_command', prompt: 'context only', commandMode: 'task-notification', isMeta: true } },
      { type: 'attachment', uuid: 'q4', attachment: { type: 'queued_command', prompt: '<cross-session-message from="uds:/tmp/cc-socks/2.sock">\nhello there\n</cross-session-message>', commandMode: 'prompt', origin: { kind: 'peer', from: 'uds:/tmp/cc-socks/2.sock' } }, rendered: [{ content: 'Another Claude session sent a message while you were working:\n<cross-session-message from="uds:/tmp/cc-socks/2.sock">\nhello there\n</cross-session-message>' }] },
      user('t1', '<teammate-message teammate_id="river">\nThe migration is merged.\n</teammate-message>'),
      ended('d2'),
      user('w1', [{ type: 'text', text: '[sminos message from human id=0f0e0d0c]\nwhile you were away' }], { isMeta: true, origin: SMINOS, promptId: 'v' }),
      said('a2', [{ type: 'text', text: 'answered with no turn started' }]),
      user('u3', 'next'), said('a3', [{ type: 'tool_use', id: 'toolu_3', name: 'Bash', input: { command: 'ls' } }]),
      user('w2', '[sminos message from human id=0f0e0d0d]\nin the loop', { origin: { ...SMINOS, asUser: true }, promptSource: 'system' }),
      user('r3', [{ type: 'tool_result', tool_use_id: 'toolu_3', content: 'a b' }]),
      user('c2', [{ type: 'text', text: 'The interrupt cut off the reply you were writing.\nanother half' }], { isMeta: true, origin: { kind: 'plugin', name: 'doperpowers' } }),
      user('n0', '(no content)'), user('n1', [{ type: 'text', text: '(no content)' }]), user('n2', { not: 'content' }),
    ]],
    ['a rewind continued through a row the cut left undelivered, and more bridge rows than the mapping holds', [
      user('u1', 'one'), said('a1', [{ type: 'text', text: 'r1' }]),
      system('s1', 'informational', { content: 'a notice on the cut branch', level: 'warning' }),
      user('u2', 'two'), said('a2', [{ type: 'text', text: 'r2' }]),
      { type: 'last-prompt', leafUuid: 'a1', rewound: true, lastPrompt: '' },
      user('u3', 'continued', { parentUuid: 's1' }), said('a3', [{ type: 'tool_use', id: 'toolu_9', name: 'Bash', input: { command: 'sleep 1' } }]),
      ...Array.from({ length: 34 }, (_, i) => user(`br${i}`, [{ type: 'text', text: `word ${i}` }], { isMeta: true, origin: SMINOS, promptId: `p${i}` })),
      system('m0', 'informational', { isMeta: false, content: 'sminos: delivered: word 0', level: 'notice' }),
      system('m9', 'informational', { isMeta: false, content: 'sminos: delivered: word 33', level: 'notice' }),
    ]],
    ['local history a silent swap kept, hidden by a rewind past the turn it belonged to; the session carried on elsewhere', [
      user('u0', 'zero'), said('a0', [{ type: 'text', text: 'r0' }]), ended('d0'),
      user('u1', 'one'), said('a1', [{ type: 'text', text: 'r1' }]), ended('d1'),
      user('c1', '<local-command-caveat>Caveat: the messages below were generated by the user while running local commands.</local-command-caveat>', { isMeta: true }),
      user('e1', '<command-name>/foo</command-name>\n<command-message>foo</command-message>\n<command-args></command-args>', { parentUuid: 'c1' }),
      user('o1', '<local-command-stdout>x</local-command-stdout>', { parentUuid: 'e1' }),
      user('u2', 'two', { parentUuid: 'd1' }), said('a2', [{ type: 'text', text: 'r2' }]),
      { type: 'last-prompt', leafUuid: 'd0', rewound: true, lastPrompt: '' },
      user('u3', 'after the rewind', { parentUuid: 'd0' }),
      { type: 'relocated', relocatedCwd: '/work/elsewhere', sessionId: GEN_SESSION },
      { type: 'continued-in', continuedInSessionId: '44444444-4444-4444-8444-444444444444', sessionId: GEN_SESSION },
      said('a3', [{ type: 'text', text: 'and on' }]),
    ]],
  ])('%s', async (_name, records) => {
    // a record that names its parent keeps it; the rest chain on the row before, an anchor on its leaf
    const lines: string[] = [];
    let parent: string | null = null;
    records.forEach((record, i) => {
      const own = record.parentUuid !== undefined ? (record.parentUuid as string) : parent;
      const line = record.uuid === undefined ? { ...record } : { parentUuid: own, isSidechain: false, sessionId: GEN_SESSION, timestamp: stamp(i), ...(i === 0 && { cwd: '/work/gen', version: '2.1.337' }), ...record };
      lines.push(JSON.stringify(line));
      if (typeof record.uuid === 'string') parent = record.uuid;
      if (record.type === 'last-prompt') parent = record.leafUuid as string;
    });
    const result = await shadowRun(joinLines(lines), { holders: () => 1 });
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

  it('a subagent run in the foreground: started at its tool use, finished at its result', async () => {
    const meta = AgentMetaSchema.parse({ agentType: 'general-purpose', description: 'count the files', toolUseId: 'toolu_fg', spawnDepth: 1, requestShape: 'sync' });
    const subagents = { byToolUseId: (id: string) => (id === 'toolu_fg' ? { agentId: 'afg0001' as AgentId, meta, prompt: 'count them' } : null) };
    const lines = [
      userRow('u1', null, 1, 'go'),
      assistantRow('a1', 'u1', 2, [{ type: 'tool_use', id: 'toolu_fg', name: 'Agent', input: { description: 'count the files', prompt: 'count them' } }]),
      userRow('r1', 'a1', 3, [{ type: 'tool_result', tool_use_id: 'toolu_fg', content: 'there are three' }], { sourceToolAssistantUUID: 'a1' }),
      assistantRow('a2', 'r1', 4, [{ type: 'text', text: 'three' }]),
    ];
    const result = await shadowRun(joinLines(lines), { subagents });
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
