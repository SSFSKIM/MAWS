// What a release costs (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M16), proved before any Mac run:
// the request prefix compared byte for byte in the cache's order, what of it the earlier request's markers keep cached
// past the idle time, how a resume's difference is laid at the release's door or not, and the verdict the owner is shown.
import { describe, expect, it } from 'vitest';
import { cacheMarkers, comparePrefix, costAt, lifetimeMs, releaseCostVerdict, summarizeSize, toolVisibility, turnRequest, type PrefixReading, type ReleaseRun } from './release-cost';

const tool = (name: string, extra: Record<string, unknown> = {}) => ({ name, description: `${name} tool`, input_schema: { type: 'object', properties: {} }, ...extra });
const FIVE = { type: 'ephemeral' };
const HOUR = { type: 'ephemeral', ttl: '1h' };
const IDLE = 15 * 60_000;
const TOOLS = ['Bash', 'Read', 'mcp__alpha__lookup', 'mcp__beta__annotate'];
// A request as the engine sends one: tools (the last marked `toolMark`), system blocks, and messages
const request = (messages: unknown[], over: { toolMark?: object; tools?: string[]; system?: string } = {}) => {
  const names = over.tools ?? TOOLS;
  return {
    model: 'claude-test',
    tools: names.map((name, i) => tool(name, i === names.length - 1 && over.toolMark ? { cache_control: over.toolMark } : {})),
    system: [{ type: 'text', text: 'You are the engine.' }, { type: 'text', text: over.system ?? 'The environment.', cache_control: FIVE }],
    messages,
    stream: true,
  };
};
const user = (text: string, mark?: object) => ({ role: 'user', content: [{ type: 'text', text, ...(mark && { cache_control: mark }) }] });
const assistant = (text: string) => ({ role: 'assistant', content: [{ type: 'text', text }] });
const history = [user('first prompt'), assistant('first reply')];
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const toolBytes = (names = TOOLS) => names.reduce((n, name) => n + bytes(tool(name)), 0);
const systemBytes = bytes({ type: 'text', text: 'You are the engine.' }) + bytes({ type: 'text', text: 'The environment.' });
const MOVED = ['Bash', 'Read', 'mcp__beta__annotate', 'mcp__alpha__lookup'];

describe('the request prefix, before the stop against after the resume', () => {
  it('is identical when every segment of the earlier request repeats at its place, markers set aside, and keeps each segment’s size and marker', () => {
    const before = request([...history, user('prompt 1', FIVE)], { toolMark: HOUR });
    const after = request([...history, user('prompt 1'), assistant('reply'), user('prompt 2', FIVE)], { toolMark: HOUR });
    const reading = comparePrefix(before, after);
    expect(reading).toMatchObject({ identical: true, firstDifference: null, differences: [] });
    expect(reading.beforeBytes).toBe(toolBytes() + systemBytes + [...history, user('prompt 1')].reduce((n, m) => n + bytes(m), 0));
    expect(reading.sharedBytes).toBe(reading.beforeBytes);
    expect(reading.before.map((s) => [s.where, s.ttl, s.same])).toEqual([
      ['tools[0]', null, true], ['tools[1]', null, true], ['tools[2]', null, true], ['tools[3]', '1h', true],
      ['system[0]', null, true], ['system[1]', '5m', true],
      ['messages[0]', null, true], ['messages[1]', null, true], ['messages[2]', '5m', true],
    ]);
    expect(reading.before[0]!.bytes).toBe(bytes(tool('Bash')));
    expect(reading.after.map((s) => s.where).at(-1)).toBe('messages[4]');
    expect(reading.tools).toEqual({ before: TOOLS, after: TOOLS });
  });

  it('lists every segment not repeated at its place, not only the first', () => {
    const before = request([...history, user('prompt 1', FIVE)]);
    const after = request([history[0], assistant('first reply, re-rendered'), user('prompt 1'), assistant('reply'), user('prompt 2')], { tools: MOVED });
    const reading = comparePrefix(before, after);
    expect(reading.firstDifference).toBe('tools[2]');
    expect(reading.differences).toEqual(['tools[2]', 'tools[3]', 'messages[1]']);
    expect(reading.sharedBytes).toBe(bytes(tool('Bash')) + bytes(tool('Read')));
    expect(comparePrefix(before, request([user('prompt 2')])).differences).toEqual(['messages[0]', 'messages[1]', 'messages[2]']);
  });

  it('reads a string system prompt and string message content as one segment each', () => {
    const plain = { tools: [], system: 'You are the engine.', messages: [{ role: 'user', content: 'hello' }] };
    expect(comparePrefix(plain, { ...plain, messages: [...plain.messages, { role: 'assistant', content: 'hi' }] })).toMatchObject({ identical: true, before: [{ where: 'system', ttl: null }, { where: 'messages[0]', ttl: null }] });
  });
});

describe('what of the prefix is still cached at the idle time, and what the resume loses of it', () => {
  it('keeps only what a marker of the earlier request outlives the idle time with: a history change behind a 5 min marker loses nothing at 15 min', () => {
    const before = request([...history, user('prompt 1', FIVE)], { toolMark: HOUR }); // tools for an hour, the rest for 5 min
    const after = request([history[0], assistant('re-rendered'), user('prompt 1'), user('prompt 2')], { toolMark: HOUR });
    const reading = comparePrefix(before, after);
    expect(reading.differences).toEqual(['messages[1]']);
    expect(costAt(reading, IDLE)).toEqual({ liveCachedBytes: toolBytes(), lostBytes: 0, liveMarkers: ['tools[3]'] });
    // with no idle time at all every marker is live, and the same change re-writes the history after it
    expect(costAt(reading, 0).lostBytes).toBe(reading.beforeBytes - reading.sharedBytes);
    // a tool order that moves, under the hour's marker, loses the tools' cached prefix past the change
    const moved = comparePrefix(before, request(after.messages, { toolMark: HOUR, tools: MOVED }));
    expect(costAt(moved, IDLE)).toMatchObject({ liveCachedBytes: toolBytes(), lostBytes: toolBytes() - bytes(tool('Bash')) - bytes(tool('Read')) });
  });

  it('claims nothing for a 1 h marker that appears only after the resume', () => {
    const before = request([...history, user('prompt 1', FIVE)]);
    const after = request([user('other'), user('prompt 2', HOUR)], { toolMark: HOUR, tools: ['Read', 'Bash', 'mcp__alpha__lookup', 'mcp__beta__annotate'] });
    expect(costAt(comparePrefix(before, after), IDLE)).toEqual({ liveCachedBytes: 0, lostBytes: 0, liveMarkers: [] });
  });

  it('is computed again from a reading kept as JSON, with no content in it', () => {
    const before = request([...history, user('the secret prompt', FIVE)], { toolMark: HOUR });
    const reading = comparePrefix(before, request([user('other')], { toolMark: HOUR }));
    const kept = JSON.parse(JSON.stringify(reading)) as PrefixReading;
    expect(JSON.stringify(kept)).not.toContain('secret');
    expect(JSON.stringify(kept)).not.toContain('first reply');
    expect(costAt(kept, IDLE)).toEqual(costAt(reading, IDLE));
  });
});

describe('the cache markers and their lifetime', () => {
  it('lists every marker by where it sits, an absent ttl being the API’s five minutes', () => {
    const body = request([user('a'), { role: 'user', content: [{ type: 'text', text: 'b', cache_control: HOUR }] }], { toolMark: FIVE });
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

describe('the MCP servers’ tools as the model sees them', () => {
  it('reads each tool as listed, listed deferred, named only in the request’s text, or absent', () => {
    const body = { tools: [tool('Bash'), tool('mcp__alpha__lookup'), tool('mcp__alpha__summarize', { defer_loading: true })], messages: [user('<available-deferred-tools>mcp__beta__annotate</available-deferred-tools>')] };
    expect(toolVisibility(body, ['mcp__alpha__lookup', 'mcp__alpha__summarize', 'mcp__beta__annotate', 'mcp__beta__search'])).toEqual({
      mcp__alpha__lookup: 'listed', mcp__alpha__summarize: 'deferred', mcp__beta__annotate: 'named', mcp__beta__search: 'absent',
    });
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

// Readings for the summaries: the earlier request with tools for an hour and the rest for 5 min
const BEFORE = request([...history, user('prompt 1', FIVE)], { toolMark: HOUR });
const NEXT = [...history, user('prompt 1'), assistant('reply'), user('prompt 2')];
const SAME = comparePrefix(BEFORE, request(NEXT, { toolMark: HOUR }));
const TOOLS_MOVED = comparePrefix(BEFORE, request(NEXT, { toolMark: HOUR, tools: MOVED }));
const SYSTEM_CHANGED = comparePrefix(BEFORE, request(NEXT, { toolMark: HOUR, system: 'Another environment.' }));
const HISTORY_CHANGED = comparePrefix(BEFORE, request([history[0], assistant('re-rendered'), ...NEXT.slice(2)], { toolMark: HOUR }));
const run = (k: number, ms: number | null, prefix: PrefixReading | null, over: Partial<ReleaseRun> = {}): ReleaseRun => ({ k, sendToPaintMs: ms, firstKeyToPaintMs: ms === null ? null : ms + 400, launchToReadyMs: ms === null ? null : ms - 300, prefix, error: null, ...over });
const five = (prefix: PrefixReading, ms = 2_000) => [1, 2, 3, 4, 5].map((k) => run(k, ms, prefix));
const n = (value: number) => value.toLocaleString('en-US');

describe('a size’s summary', () => {
  it('takes the medians of the runs that painted, and sorts each compared run by what the release can be held to', () => {
    const s = summarizeSize('1 MB', 1 << 20, [run(1, 2_000, SAME), run(2, 2_400, TOOLS_MOVED), run(3, null, null, { error: 'no row' }), run(4, 2_200, HISTORY_CHANGED), run(5, 2_100, SYSTEM_CHANGED)], { control: SAME, idleMs: IDLE });
    expect(s).toMatchObject({ label: '1 MB', runs: 5, counted: 4, compared: 4, identical: 1, medianSendToPaintMs: 2_150, medianFirstKeyToPaintMs: 2_550, medianLaunchToReadyMs: 1_850 });
    expect(s.release).toEqual({ runs: [2], bytesMax: costAt(TOOLS_MOVED, IDLE).lostBytes, differences: ['tools[2]', 'tools[3]'] }); // the system's change sits behind a 5 min marker
    expect(s.unattributed).toEqual({ runs: [], bytesMax: 0, differences: [] });
    expect(s.lapsed).toEqual({ runs: [4, 5], differences: ['messages[1]', 'system[1]'] });
    expect(s.control).toEqual({ identical: true, differences: [], rewriteBytes: 0 });
  });

  it('holds the release to nothing it cannot tell from a live turn, and lets no early run hide a later one', () => {
    const s = summarizeSize('1 MB', 1 << 20, [run(1, 2_000, TOOLS_MOVED), run(2, 2_000, SAME), run(3, 2_000, comparePrefix(BEFORE, request(NEXT, { toolMark: HOUR, tools: ['Read', 'Bash', 'mcp__alpha__lookup', 'mcp__beta__annotate'] })))], { control: TOOLS_MOVED, idleMs: IDLE });
    // the live turn also moved the tools at tools[2]: run 1, breaking there, is not the release's; run 3 broke earlier
    expect(s.unattributed).toEqual({ runs: [1], bytesMax: costAt(TOOLS_MOVED, IDLE).lostBytes, differences: ['tools[2]', 'tools[3]'] });
    expect(s.release.runs).toEqual([3]);
    expect(s.release.differences).toEqual(['tools[0]', 'tools[1]']);
    expect(s.control).toEqual({ identical: false, differences: ['tools[2]', 'tools[3]'], rewriteBytes: costAt(TOOLS_MOVED, 0).lostBytes });
  });
});

describe('the verdict the owner is shown', () => {
  it('says plainly when the largest transcript’s median passes 5 s, and what a release re-sends at each size', () => {
    const slow = summarizeSize('100 MB', 100 << 20, five(TOOLS_MOVED, 6_000), { control: SAME, idleMs: IDLE });
    const fast = summarizeSize('1 MB', 1 << 20, five(SAME), { control: SAME, idleMs: IDLE });
    expect(releaseCostVerdict([fast, slow], { idleMs: IDLE })).toEqual([
      'The first reply on a released 100 MB session waits 6.0 s (median), over 5 s.',
      'At 1 MB, every resume repeated what the cache still held at 15 min (the prefix through tools[3], kept 60 min): a release costs nothing in tokens. The live control repeated its prefix whole.',
      `At 100 MB, 5 of 5 resumes re-sent a prefix the cache would still have held at 15 min: up to ${n(costAt(TOOLS_MOVED, IDLE).lostBytes)} bytes written to the cache again (differences at tools[2], tools[3]). The live control repeated its prefix whole.`,
    ]);
  });

  it('says a lapsed cache adds nothing, and says what it cannot tell apart from a live turn', () => {
    const lapsedOnly = request([...history, user('prompt 1', FIVE)]);
    const lapsed = summarizeSize('1 MB', 1 << 20, [run(1, 1_000, comparePrefix(lapsedOnly, request([history[0], assistant('x'), user('prompt 1'), user('prompt 2')])))], { control: SAME, idleMs: IDLE });
    expect(releaseCostVerdict([lapsed], { idleMs: IDLE })).toEqual([
      'At 1 MB, no marker of the earlier request outlives 15 min (it names 5 min): the cache has lapsed before a release, which adds no cache write (1 of 1 resumes differed, at messages[1]). The live control repeated its prefix whole.',
    ]);
    const shared = summarizeSize('1 MB', 1 << 20, [run(1, 1_000, TOOLS_MOVED), run(2, 1_000, HISTORY_CHANGED)], { control: TOOLS_MOVED, idleMs: IDLE });
    expect(releaseCostVerdict([shared], { idleMs: IDLE })).toEqual([
      `At 1 MB, 1 of 2 resumes did not repeat up to ${n(costAt(TOOLS_MOVED, IDLE).lostBytes)} bytes of what the cache still held at 15 min (differences at tools[2], tools[3]), but a live turn with no release broke there too, so this run cannot tell what the release adds. 1 of 2 differed only behind markers that lapse before 15 min (at messages[1]). The live control differed at tools[2], tools[3], re-writing ${n(costAt(TOOLS_MOVED, 0).lostBytes)} bytes.`,
    ]);
    expect(releaseCostVerdict([summarizeSize('1 MB', 1 << 20, [run(1, null, null, { error: 'x' })], { control: null, idleMs: IDLE })], { idleMs: IDLE })).toEqual([
      'At 1 MB, no resume reached a comparison of its requests, so what a release re-sends is not known from this run. No live control was compared.',
    ]);
  });
});
