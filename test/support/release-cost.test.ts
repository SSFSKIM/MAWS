// What a release costs (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M16), proved before any Mac run:
// the request prefix compared byte for byte in the cache's order, the cache lifetime the markers name, and the verdict
// the owner is shown.
import { describe, expect, it } from 'vitest';
import { cacheMarkers, comparePrefix, lifetimeMs, releaseCostVerdict, summarizeSize, turnRequest, type ReleaseRun } from './release-cost';

const tool = (name: string, extra: Record<string, unknown> = {}) => ({ name, description: `${name} tool`, input_schema: { type: 'object', properties: {} }, ...extra });
const EPHEMERAL = { type: 'ephemeral' };
const HOUR = { type: 'ephemeral', ttl: '1h' };
// A request as the engine sends one: tools, system blocks, and messages whose last user block carries the marker
const request = (messages: unknown[], over: Record<string, unknown> = {}) => ({
  model: 'claude-test',
  max_tokens: 32_000,
  tools: [tool('Bash'), tool('Read'), tool('mcp__alpha__lookup'), tool('mcp__beta__annotate', { cache_control: EPHEMERAL })],
  system: [{ type: 'text', text: 'You are the engine.' }, { type: 'text', text: 'The environment.', cache_control: EPHEMERAL }],
  messages,
  stream: true,
  ...over,
});
const user = (text: string, marked = false) => ({ role: 'user', content: [{ type: 'text', text, ...(marked && { cache_control: EPHEMERAL }) }] });
const assistant = (text: string) => ({ role: 'assistant', content: [{ type: 'text', text }] });
const history = [user('first prompt'), assistant('first reply')];
const before = request([...history, user('prompt 1', true)]);
const after = request([...history, user('prompt 1'), assistant('⟦t1:1⟧ reply'), user('prompt 2', true)]);
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

describe('the request prefix, before the stop against after the resume', () => {
  it('is identical when tools, system and the earlier request’s messages repeat byte for byte, markers moved aside', () => {
    const reading = comparePrefix(before, after);
    expect(reading.identical).toBe(true);
    expect(reading.firstDifference).toBeNull();
    const whole = [...before.tools, ...before.system].map((t) => JSON.stringify(t).replace(/,"cache_control":\{"type":"ephemeral"\}/, '')).reduce((n, s) => n + Buffer.byteLength(s), 0) + [...history, user('prompt 1')].reduce((n, m) => n + bytes(m), 0);
    expect(reading.beforeBytes).toBe(whole);
    expect(reading.sharedBytes).toBe(whole);
    expect(reading.cachedBytes).toBe(whole); // the last user message carries a marker: the write covered all of it
    expect(reading.rewriteBytes).toBe(0);
    expect(reading.tools).toEqual({ before: ['Bash', 'Read', 'mcp__alpha__lookup', 'mcp__beta__annotate'], after: ['Bash', 'Read', 'mcp__alpha__lookup', 'mcp__beta__annotate'] });
  });

  it('names the first segment where the resume leaves the earlier request, and what the cache writes again', () => {
    const reordered = request(after.messages, { tools: [tool('Bash'), tool('Read'), tool('mcp__beta__annotate'), tool('mcp__alpha__lookup', { cache_control: EPHEMERAL })] });
    const reading = comparePrefix(before, reordered);
    expect(reading.identical).toBe(false);
    expect(reading.firstDifference).toBe('tools[2]');
    expect(reading.sharedBytes).toBe(bytes(tool('Bash')) + bytes(tool('Read')));
    expect(reading.rewriteBytes).toBe(reading.cachedBytes - reading.sharedBytes);
    expect(reading.tools.after).toEqual(['Bash', 'Read', 'mcp__beta__annotate', 'mcp__alpha__lookup']);

    const system = comparePrefix(before, request(after.messages, { system: [{ type: 'text', text: 'You are the engine.' }, { type: 'text', text: 'Another environment.', cache_control: EPHEMERAL }] }));
    expect(system.firstDifference).toBe('system[1]');
    const message = comparePrefix(before, request([history[0], assistant('first reply, re-rendered'), user('prompt 1'), user('prompt 2', true)]));
    expect(message.firstDifference).toBe('messages[1]');
    const short = comparePrefix(before, request([user('prompt 2', true)]));
    expect(short.firstDifference).toBe('messages[0]');
  });

  it('reads a string system prompt and string message content as one segment each', () => {
    const plain = { tools: [], system: 'You are the engine.', messages: [{ role: 'user', content: 'hello' }] };
    expect(comparePrefix(plain, { ...plain, messages: [...plain.messages, { role: 'assistant', content: 'hi' }, { role: 'user', content: 'again' }] })).toMatchObject({ identical: true, cachedBytes: 0, rewriteBytes: 0 });
  });

  it('counts as cached only what precedes the earlier request’s last marker', () => {
    const unmarked = request([...history, user('prompt 1')]);
    const reading = comparePrefix(unmarked, request(after.messages, { tools: [tool('Other')] }));
    const throughSystem = [...unmarked.tools, ...unmarked.system].reduce((n, t) => n + Buffer.byteLength(JSON.stringify(t).replace(/,"cache_control":\{"type":"ephemeral"\}/, '')), 0);
    expect(reading.cachedBytes).toBe(throughSystem);
    expect(reading.sharedBytes).toBe(0);
    expect(reading.rewriteBytes).toBe(throughSystem);
  });
});

describe('the cache markers and their lifetime', () => {
  it('lists every marker by where it sits, an absent ttl being the API’s five minutes', () => {
    const body = request([user('a'), { role: 'user', content: [{ type: 'text', text: 'b', cache_control: HOUR }] }]);
    expect(cacheMarkers(body)).toEqual([
      { where: 'tools[3]', ttl: '5m', ms: 300_000 },
      { where: 'system[1]', ttl: '5m', ms: 300_000 },
      { where: 'messages[1].content[0]', ttl: '1h', ms: 3_600_000 },
    ]);
    expect(lifetimeMs('30s')).toBe(30_000);
    expect(lifetimeMs('2h')).toBe(7_200_000);
    expect(lifetimeMs('soon')).toBeNull();
  });
});

describe('the turn’s request among the stand-in’s', () => {
  const kept = (n: number, main: boolean, body: Record<string, unknown>) => ({ n, main, body });
  it('is the main request whose last message carries the turn’s prompt; the first after a point, or the last before it', () => {
    const requests = [
      kept(1, true, request([user('prompt ⟨1⟩')])),
      kept(2, false, { messages: [user('a title for prompt ⟨1⟩')] }),
      kept(3, true, request([user('prompt ⟨1⟩'), assistant('r'), user('a suggestion')])),
      kept(4, true, request([user('prompt ⟨1⟩'), assistant('r'), user('prompt ⟨2⟩')])),
      kept(5, true, request([user('prompt ⟨1⟩'), assistant('r'), user('prompt ⟨2⟩'), assistant('r'), user('a suggestion')])),
    ];
    expect(turnRequest([requests[1]!, ...requests], '⟨1⟩', { before: 4 })?.n).toBe(1);
    expect(turnRequest([...requests.slice(0, 3), kept(4, true, request([user('prompt ⟨1⟩'), assistant('r'), user('prompt ⟨1⟩ again')])), requests[4]!], '⟨1⟩', { before: 4 })?.n).toBe(4); // the last of the turn's
    expect(turnRequest(requests, '⟨2⟩', { before: 5 })?.n).toBe(4);
    expect(turnRequest(requests, '⟨2⟩', { after: 0 })?.n).toBe(4);
    expect(turnRequest(requests, '⟨2⟩', { after: 4 })).toBeNull();
  });
});

const run = (k: number, sendToPaintMs: number | null, over: Partial<ReleaseRun> = {}): ReleaseRun => ({
  k, sendToPaintMs, launchToReadyMs: sendToPaintMs === null ? null : sendToPaintMs - 300, firstDifference: null, rewriteBytes: 0, lifetimesMs: [300_000], error: null, ...over,
});

describe('a size’s summary and the verdict the owner is shown', () => {
  it('takes the medians of the runs that reached their first row, and counts the identical prefixes', () => {
    const summary = summarizeSize('1 MB', 1 << 20, [run(1, 2_000), run(2, 2_400), run(3, null, { error: 'no row' }), run(4, 2_200, { firstDifference: 'tools[2]', rewriteBytes: 9_000 }), run(5, 2_100)]);
    expect(summary).toMatchObject({ label: '1 MB', runs: 5, counted: 4, medianSendToPaintMs: 2_150, medianLaunchToReadyMs: 1_850, identical: 3, compared: 4, rewriteBytesMax: 9_000, lifetimesMs: [300_000] });
  });

  it('says plainly when the 100 MB median passes 5 s and when a release re-sends what the cache would have served', () => {
    const slow = summarizeSize('100 MB', 100 << 20, [1, 2, 3, 4, 5].map((k) => run(k, 6_000, { lifetimesMs: [3_600_000], firstDifference: 'tools[2]', rewriteBytes: 40_000 })));
    const fast = summarizeSize('1 MB', 1 << 20, [1, 2, 3, 4, 5].map((k) => run(k, 2_000, { lifetimesMs: [3_600_000] })));
    expect(releaseCostVerdict([fast, slow], { idleMs: 900_000, control: { firstDifference: null } })).toEqual([
      'The first reply on a released 100 MB session waits 6.0 s (median), over 5 s.',
      'A release re-sends a prefix the cache would otherwise have served: up to 40,000 bytes written to the cache again (first difference at tools[2]; a live turn repeats the prefix whole). The cache lifetime is 60 min, longer than the 15 min idle time.',
    ]);
  });

  it('says a release adds nothing when the cache has lapsed before it, or when the prefix repeats and outlives it', () => {
    const lapsed = summarizeSize('1 MB', 1 << 20, [run(1, 1_000, { firstDifference: 'system[1]', rewriteBytes: 100 })]);
    expect(releaseCostVerdict([lapsed], { idleMs: 900_000, control: { firstDifference: null } })).toEqual([
      'The cache lifetime is 5 min, shorter than the 15 min idle time: the cache has lapsed before a release, so the release adds no cache write (the prefix differed at system[1] on 1 of 1 resumes).',
    ]);
    const kept = summarizeSize('1 MB', 1 << 20, [run(1, 1_000, { lifetimesMs: [300_000, 3_600_000] })]); // the longest-lived marker outlives the idle time
    expect(releaseCostVerdict([kept], { idleMs: 900_000, control: { firstDifference: null } })).toEqual([
      'The prefix repeats byte for byte after every resume and the cache lifetime (60 min) is longer than the 15 min idle time: a release costs nothing in tokens.',
    ]);
    const both = summarizeSize('1 MB', 1 << 20, [run(1, 1_000, { lifetimesMs: [3_600_000], firstDifference: 'messages[3]', rewriteBytes: 500 })]);
    expect(releaseCostVerdict([both], { idleMs: 900_000, control: { firstDifference: 'messages[3]' } })).toEqual([
      'The prefix differs after a resume at messages[3], and a live turn with no release differs there too: the release adds no cache write a turn would not make.',
    ]);
  });
});
