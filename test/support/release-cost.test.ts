// What a release costs (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M16), proved before any Mac run:
// the request prefix compared byte for byte in the cache's order, block by block, what of it the earlier request's
// markers keep live past the idle time, each at its own block and lifetime, and the verdict the owner is shown, which
// says only what the runs showed.
import { describe, expect, it } from 'vitest';
import { cacheMarkers, comparePrefix, followUpMarkers, lifetimeMs, prefixAt, releaseCostVerdict, summarizeSize, toolVisibility, turnRequest, type PrefixReading, type ReleaseRun } from './release-cost';

const tool = (name: string, extra: Record<string, unknown> = {}) => ({ name, description: `${name} tool`, input_schema: { type: 'object', properties: {} }, ...extra });
const FIVE = { type: 'ephemeral' };
const HOUR = { type: 'ephemeral', ttl: '1h' };
const IDLE = 15 * 60_000;
const TOOLS = ['Bash', 'Read', 'mcp__alpha__lookup', 'mcp__beta__annotate'];
// A request as the engine sends one: tools (the last marked `toolMark`), system blocks (the last kept 5 min), and messages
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
const block = (text: string, mark?: object) => ({ type: 'text', text, ...(mark && { cache_control: mark }) });
const user = (text: string, mark?: object) => ({ role: 'user', content: [block(text, mark)] });
const assistant = (text: string) => ({ role: 'assistant', content: [block(text)] });
const history = [user('first prompt'), assistant('first reply')];
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const toolBytes = (names = TOOLS) => names.reduce((n, name) => n + bytes(tool(name)), 0);
const systemBytes = bytes(block('You are the engine.')) + bytes(block('The environment.'));
const MOVED = ['Bash', 'Read', 'mcp__beta__annotate', 'mcp__alpha__lookup'];

describe('the request prefix, before the stop against after the resume', () => {
  it('is identical when every block of the earlier request repeats at its place, markers set aside, and keeps each block’s size, role and own marker', () => {
    const before = request([...history, user('prompt 1', FIVE)], { toolMark: HOUR });
    const after = request([...history, user('prompt 1'), assistant('reply'), user('prompt 2', FIVE)], { toolMark: HOUR });
    const reading = comparePrefix(before, after);
    expect(reading).toMatchObject({ identical: true, firstDifference: null, differences: [] });
    expect(reading.beforeBytes).toBe(toolBytes() + systemBytes + bytes(block('first prompt')) + bytes(block('first reply')) + bytes(block('prompt 1')));
    expect(reading.sharedBytes).toBe(reading.beforeBytes);
    expect(reading.before.map((s) => [s.where, s.role ?? null, s.ttl, s.same])).toEqual([
      ['tools[0]', null, null, true], ['tools[1]', null, null, true], ['tools[2]', null, null, true], ['tools[3]', null, '1h', true],
      ['system[0]', null, null, true], ['system[1]', null, '5m', true],
      ['messages[0].content[0]', 'user', null, true], ['messages[1].content[0]', 'assistant', null, true], ['messages[2].content[0]', 'user', '5m', true],
    ]);
    expect(reading.before[0]!.bytes).toBe(bytes(tool('Bash')));
    expect(reading.after.map((s) => s.where).at(-1)).toBe('messages[4].content[0]');
    expect(reading.tools).toEqual({ before: TOOLS, after: TOOLS });
  });

  it('lists every block not repeated at its place, not only the first; a role is part of a block', () => {
    const before = request([...history, user('prompt 1', FIVE)]);
    const after = request([history[0], assistant('first reply, re-rendered'), user('prompt 1'), assistant('reply'), user('prompt 2')], { tools: MOVED });
    const reading = comparePrefix(before, after);
    expect(reading.firstDifference).toBe('tools[2]');
    expect(reading.differences).toEqual(['tools[2]', 'tools[3]', 'messages[1].content[0]']);
    expect(reading.sharedBytes).toBe(bytes(tool('Bash')) + bytes(tool('Read')));
    expect(comparePrefix(before, request([user('first prompt'), user('first reply'), user('prompt 1')])).differences).toEqual(['messages[1].content[0]']);
  });

  it('reads a string system prompt and string message content as one segment each', () => {
    const plain = { tools: [], system: 'You are the engine.', messages: [{ role: 'user', content: 'hello' }] };
    expect(comparePrefix(plain, { ...plain, messages: [...plain.messages, { role: 'assistant', content: 'hi' }] })).toMatchObject({ identical: true, before: [{ where: 'system', ttl: null }, { where: 'messages[0]', role: 'user', ttl: null }] });
  });
});

describe('the still-live prefix at the idle time, and what of it the resume no longer shares', () => {
  it('keeps only what a marker of the earlier request outlives the idle time with: a history change behind a 5 min marker loses nothing at 15 min', () => {
    const before = request([...history, user('prompt 1', FIVE)], { toolMark: HOUR }); // tools for an hour, the rest for 5 min
    const after = request([history[0], assistant('re-rendered'), user('prompt 1'), user('prompt 2')], { toolMark: HOUR });
    const reading = comparePrefix(before, after);
    expect(reading.differences).toEqual(['messages[1].content[0]']);
    expect(prefixAt(reading, IDLE)).toEqual({ liveMarkers: 1, lapsedMarkers: 2, through: 'tools[3]', ttl: '1h', liveBytes: toolBytes(), notSharedBytes: 0 });
    // with no idle time every marker is live, and the same change leaves the history after it unshared
    expect(prefixAt(reading, 0)).toMatchObject({ liveMarkers: 3, lapsedMarkers: 0, notSharedBytes: reading.beforeBytes - reading.sharedBytes });
    // a tool order that moves, under the hour's marker, leaves the tools' still-live prefix past the change unshared
    const moved = comparePrefix(before, request(after.messages, { toolMark: HOUR, tools: MOVED }));
    expect(prefixAt(moved, IDLE)).toMatchObject({ liveBytes: toolBytes(), notSharedBytes: toolBytes() - bytes(tool('Bash')) - bytes(tool('Read')) });
  });

  it('applies each marker at its own block: a message whose first block is kept an hour and second 5 min loses nothing at 15 min when only the second changes', () => {
    const turn = (second: string) => ({ role: 'user', content: [block('the long context', HOUR), block(second, FIVE)] });
    const reading = comparePrefix(request([turn('a note')]), request([turn('another note'), user('prompt 2')]));
    expect(reading.differences).toEqual(['messages[0].content[1]']);
    expect(prefixAt(reading, IDLE)).toMatchObject({ liveMarkers: 1, lapsedMarkers: 2, through: 'messages[0].content[0]', notSharedBytes: 0 });
  });

  it('claims nothing for a 1 h marker that appears only after the resume', () => {
    const before = request([...history, user('prompt 1', FIVE)]);
    const after = request([user('other'), user('prompt 2', HOUR)], { toolMark: HOUR, tools: ['Read', 'Bash', 'mcp__alpha__lookup', 'mcp__beta__annotate'] });
    expect(prefixAt(comparePrefix(before, after), IDLE)).toEqual({ liveMarkers: 0, lapsedMarkers: 2, through: null, ttl: null, liveBytes: 0, notSharedBytes: 0 });
  });

  it('is computed again from a reading kept as JSON, with no content in it', () => {
    const before = request([...history, user('the secret prompt', FIVE)], { toolMark: HOUR });
    const reading = comparePrefix(before, request([user('other')], { toolMark: HOUR }));
    const kept = JSON.parse(JSON.stringify(reading)) as PrefixReading;
    expect(JSON.stringify(kept)).not.toContain('secret');
    expect(JSON.stringify(kept)).not.toContain('first reply');
    expect(prefixAt(kept, IDLE)).toEqual(prefixAt(reading, IDLE));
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
  it('reads each tool as listed, deferred (marked so in the list, or named in the engine’s deferred-tools reminder), named elsewhere, or absent', () => {
    const body = {
      tools: [tool('Bash'), tool('DeferredToolPlaceholder'), tool('mcp__alpha__lookup'), tool('mcp__alpha__summarize', { defer_loading: true })],
      system: [block('You are the engine.')],
      messages: [
        { role: 'user', content: [block('<system-reminder>\nThe following deferred tools are now available via ToolSearch:\nmcp__beta__annotate\n</system-reminder>'), block('use mcp__gamma__ping please')] },
      ],
    };
    expect(toolVisibility(body, ['mcp__alpha__lookup', 'mcp__alpha__summarize', 'mcp__beta__annotate', 'mcp__gamma__ping', 'mcp__beta__search'])).toEqual({
      mcp__alpha__lookup: 'listed', mcp__alpha__summarize: 'deferred', mcp__beta__annotate: 'deferred', mcp__gamma__ping: 'named', mcp__beta__search: 'absent',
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

// Readings for the summaries. HOUR_TOOLS: the earlier request keeps its tools an hour and the rest 5 min; FIVE_ONLY:
// every marker 5 min, as the first mini run's requests were
const HOUR_TOOLS = request([...history, user('prompt 1', FIVE)], { toolMark: HOUR });
const FIVE_ONLY = request([...history, user('prompt 1', FIVE)], { toolMark: FIVE });
const NEXT = [...history, user('prompt 1'), assistant('reply'), user('prompt 2')];
const SAME = comparePrefix(HOUR_TOOLS, request(NEXT, { toolMark: HOUR }));
const SAME_5M = comparePrefix(FIVE_ONLY, request(NEXT, { toolMark: FIVE }));
const TOOLS_MOVED = comparePrefix(HOUR_TOOLS, request(NEXT, { toolMark: HOUR, tools: MOVED }));
const HISTORY_CHANGED = comparePrefix(HOUR_TOOLS, request([history[0], assistant('re-rendered'), ...NEXT.slice(2)], { toolMark: HOUR }));
const run = (k: number, ms: number | null, prefix: PrefixReading | null, over: Partial<ReleaseRun> = {}): ReleaseRun => ({ k, sendToPaintMs: ms, firstKeyToPaintMs: ms === null ? null : ms + 400, launchToInitializeMs: ms === null ? null : ms - 300, prefix, error: null, ...over });
const five = (prefix: PrefixReading, ms = 2_000) => [1, 2, 3, 4, 5].map((k) => run(k, ms, prefix));
const n = (value: number) => value.toLocaleString('en-US');
const movedLoss = prefixAt(TOOLS_MOVED, IDLE).notSharedBytes;

describe('a size’s summary', () => {
  it('takes the medians of the runs that painted, and reads each compared run on its own beside the control', () => {
    const s = summarizeSize('1 MB', 1 << 20, [run(1, 2_000, SAME), run(2, 2_400, TOOLS_MOVED), run(3, null, null, { error: 'no row' }), run(4, 2_200, HISTORY_CHANGED)], { control: HISTORY_CHANGED, idleMs: IDLE });
    expect(s).toMatchObject({ label: '1 MB', runs: 4, counted: 3, compared: 3, identical: 1, medianSendToPaintMs: 2_200, medianFirstKeyToPaintMs: 2_600, medianLaunchToInitializeMs: 1_900, lifetimes: ['1h', '5m'] });
    expect(s.readings.map((r) => [r.k, r.identical, r.firstDifference, r.liveMarkers, r.lapsedMarkers, r.notSharedBytes, r.earlierThanControl])).toEqual([
      [1, true, null, 1, 2, 0, null],
      [2, false, 'tools[2]', 1, 2, movedLoss, true],
      [4, false, 'messages[1].content[0]', 1, 2, 0, false],
    ]);
    expect(s.control).toMatchObject({ identical: false, firstDifference: 'messages[1].content[0]', liveMarkers: 3, lapsedMarkers: 0, notSharedBytes: HISTORY_CHANGED.beforeBytes - HISTORY_CHANGED.sharedBytes });
  });
});

// board 951 panel: a resumed follow-up that repeats the prefix but drops a boundary the live follow-up keeps reads less
// of a longer-lived cache, which equal content alone cannot show
const MARKER_DROPPED = comparePrefix(HOUR_TOOLS, request(NEXT)); // the same content; the tools' hour-long marker gone

describe('the follow-up’s cache markers, resumed against live', () => {
  it('are read at their places relative to the request, a message block by its distance from the newest message', () => {
    expect(followUpMarkers(SAME.after)).toEqual(['tools[3] 1h', 'system[1] 5m']);
    const longer = comparePrefix(FIVE_ONLY, request([...NEXT, assistant('more'), user('prompt 3', FIVE)], { toolMark: FIVE }));
    expect(followUpMarkers(longer.after)).toEqual(['tools[3] 5m', 'system[1] 5m', 'messages[-1].content[0] 5m']);
  });

  it('a run that repeats the whole still-live prefix but drops a marker the live follow-up keeps is not said to have lost nothing, and its markers are named', () => {
    const s = summarizeSize('1 MB', 1 << 20, [run(1, 2_000, SAME), run(2, 2_000, MARKER_DROPPED)], { control: SAME, idleMs: IDLE });
    expect(s.readings.map((r) => [r.k, r.identical, r.notSharedBytes, r.markersAsLive])).toEqual([[1, true, 0, true], [2, true, 0, false]]);
    expect(releaseCostVerdict([s], { idleMs: IDLE })).toEqual([
      'At 1 MB, in 1 of 2 runs the resume shared the whole still-live prefix (run 1 through tools[3], kept 1 h): no prefix the release lost was observed. Run 2 placed its cache markers otherwise than the live follow-up (resumed system[1] 5m; live tools[3] 1h, system[1] 5m), so its cache reads are not shown equal to a live turn\'s. Its live control shared the whole prefix.',
    ]);
  });
});

describe('the verdict the owner is shown', () => {
  it('on the first mini run’s data, every marker 5 min and every prefix whole: the 5 s statement and a lapsed cache', () => {
    const slow = summarizeSize('100 MB', 100 << 20, five(SAME_5M, 6_000), { control: SAME_5M, idleMs: IDLE });
    const fast = summarizeSize('1 MB', 1 << 20, five(SAME_5M), { control: SAME_5M, idleMs: IDLE });
    expect(releaseCostVerdict([fast, slow], { idleMs: IDLE })).toEqual([
      'The first reply on a released 100 MB session waits 6.0 s (median), over 5 s.',
      'At 1 MB, in 5 of 5 runs no marker of the request before the release outlives 15 min (the markers name 5 min): its cache would have lapsed before the release, which adds no cache write. Every resumed request placed its cache markers as the live follow-up did (tools[3] 5m, system[1] 5m). Its live control shared the whole prefix.',
      'At 100 MB, in 5 of 5 runs no marker of the request before the release outlives 15 min (the markers name 5 min): its cache would have lapsed before the release, which adds no cache write. Every resumed request placed its cache markers as the live follow-up did (tools[3] 5m, system[1] 5m). Its live control shared the whole prefix.',
    ]);
  });

  it('counts run by run: a run with only 5 min markers and a run losing a prefix kept an hour are each said once, of the runs', () => {
    const mixed = summarizeSize('1 MB', 1 << 20, [run(1, 2_000, SAME_5M), run(2, 2_000, TOOLS_MOVED)], { control: SAME, idleMs: IDLE });
    expect(releaseCostVerdict([mixed], { idleMs: IDLE })).toEqual([
      `At 1 MB, in 1 of 2 runs no marker of the request before the release outlives 15 min (the markers name 5 min): its cache would have lapsed before the release, which adds no cache write. In 1 of 2 runs the resume no longer shared part of the still-live prefix (run 2: ${n(movedLoss)} bytes of still-live prefix no longer shared from tools[2], 1 live and 2 lapsed markers). Run 2 stopped sharing earlier in the prefix than the live control did. Run 1 placed its cache markers otherwise than the live follow-up (resumed tools[3] 5m, system[1] 5m; live tools[3] 1h, system[1] 5m), so its cache reads are not shown equal to a live turn's. Its live control shared the whole prefix.`,
    ]);
  });

  it('says what a live turn cannot be told from, what was kept whole, and what is not known', () => {
    const shared = summarizeSize('1 MB', 1 << 20, [run(1, 1_000, TOOLS_MOVED), run(2, 1_000, SAME)], { control: TOOLS_MOVED, idleMs: IDLE });
    expect(releaseCostVerdict([shared], { idleMs: IDLE })).toEqual([
      `At 1 MB, in 1 of 2 runs the resume shared the whole still-live prefix (run 2 through tools[3], kept 1 h): no prefix the release lost was observed. In 1 of 2 runs the resume no longer shared part of the still-live prefix (run 1: ${n(movedLoss)} bytes of still-live prefix no longer shared from tools[2], 1 live and 2 lapsed markers). The live control stopped sharing at the same place or earlier than run 1, so these do not separate the release from a live turn. Every resumed request placed its cache markers as the live follow-up did (tools[3] 1h, system[1] 5m). Its live control stopped sharing at tools[2] (differences at tools[2], tools[3]; ${n(prefixAt(TOOLS_MOVED, 0).notSharedBytes)} bytes of marked prefix no longer shared, 3 markers).`,
    ]);
    expect(releaseCostVerdict([summarizeSize('1 MB', 1 << 20, [run(1, 1_000, TOOLS_MOVED)], { control: null, idleMs: IDLE })], { idleMs: IDLE })[0]).toContain('With no live control, run 1 cannot be told from a live turn. No live control was compared.');
    expect(releaseCostVerdict([summarizeSize('1 MB', 1 << 20, [run(1, null, null, { error: 'x' })], { control: null, idleMs: IDLE })], { idleMs: IDLE })).toEqual([
      'At 1 MB, no resume reached a comparison of its requests, so what a release re-sends is not known from this run. No live control was compared.',
    ]);
  });
});
