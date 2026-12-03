// test/support/load-trace.ts (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1's *switch* diagnostic): a
// switch's parts from a renderer's trace. The main thread's busy time is each event's own time (its span less its
// children's), by the part of its name or, for a name of no part, of its nearest ancestor's; script is split into the
// named phases by the sampled stacks; other threads and processes are left out; an incomplete set of switches is refused.
import { describe, expect, test } from 'vitest';
import { cacheReading, switchParts, switchSpans, switchSummary, topFunctionsOf, withMarkdown, type TraceEvent } from './load-trace';

const X = (name: string, ts: number, dur: number, tid = 1, pid = 7): TraceEvent => ({ name, ph: 'X', ts, dur, pid, tid });
const META: TraceEvent[] = [
  { name: 'thread_name', ph: 'M', ts: 0, pid: 7, tid: 1, args: { name: 'CrRendererMain' } },
  { name: 'thread_name', ph: 'M', ts: 0, pid: 7, tid: 2, args: { name: 'Compositor' } },
];

describe('switchParts: the main thread’s own time by part', () => {
  const events: TraceEvent[] = [
    ...META,
    X('RunTask', 1_000, 4_000), // a task wrapper: of no part itself
    X('EventDispatch', 1_000, 3_000), // the click, inside it: script
    X('FunctionCall', 1_500, 1_000), // nested in the click: counted once, as script
    X('RunTask', 10_000, 9_000),
    X('FunctionCall', 10_000, 5_000), // the answer handled
    X('UpdateLayoutTree', 15_000, 1_000),
    X('Layout', 16_000, 2_000),
    X('Paint', 18_000, 500),
    X('GPUTask', 18_500, 500), // of no part, under a task of no part: other
    X('FunctionCall', 10_000, 9_000, 2), // another thread
    X('FunctionCall', 10_000, 9_000, 1, 8), // another process
    X('FunctionCall', 30_000, 1_000), // after the switch
  ];

  test('each event’s own time once; a wrapper’s own time is other; the idle rest is the wait', () => {
    expect(switchParts(events, [{ from: 1_000, to: 20_000 }], 7)).toEqual([
      expect.objectContaining({ totalMs: 19, scriptMs: 8, layoutMs: 3, paintMs: 0.5, otherMs: 1.5, waitMs: 6 }),
    ]);
  });

  test('an event across the switch’s edge counts for its own time inside', () => {
    expect(switchParts(events, [{ from: 12_000, to: 17_000 }], 7)[0]).toEqual(expect.objectContaining({ totalMs: 5, scriptMs: 3, layoutMs: 2, paintMs: 0, otherMs: 0, waitMs: 0 }));
  });

  test('a trace without the renderer’s main thread is refused', () => {
    expect(() => switchParts(events, [{ from: 0, to: 1 }], 9)).toThrow(/no main thread for renderer 9/);
  });
});

describe('switchParts: script split by the sampled stacks', () => {
  // the profiler's own events: a Profile with its start, then chunks of nodes (each with its parent) and samples with
  // their time deltas, all on the profiled thread
  const node = (id: number, functionName: string, parent?: number) => ({ id, callFrame: { functionName, url: '' }, ...(parent === undefined ? {} : { parent }) });
  const events: TraceEvent[] = [
    ...META,
    X('FunctionCall', 1_000, 10_000),
    { name: 'Profile', ph: 'P', ts: 0, pid: 7, tid: 1, id: '0x1', args: { data: { startTime: 1_000 } } },
    {
      name: 'ProfileChunk',
      ph: 'P',
      ts: 0,
      pid: 7,
      tid: 1,
      id: '0x1',
      args: {
        data: {
          cpuProfile: {
            nodes: [node(1, '(root)'), node(2, 'invokeCommand', 1), node(3, 'validateCommandOutput', 2), node(4, '_parse', 3), node(5, 'applyEvents', 1), node(6, 'ComposerBody', 1), node(7, 'measureRows', 6), node(8, 'executeFetch', 1), node(9, 'somethingElse', 1)],
            samples: [4, 4, 5, 6, 7, 8, 9, 9],
          },
          timeDeltas: [0, 1_000, 1_000, 1_000, 1_000, 1_000, 1_000, 1_000],
        },
      },
    },
    // a second chunk of the same profile carries on its clock and its nodes
    { name: 'ProfileChunk', ph: 'P', ts: 0, pid: 7, tid: 1, id: '0x1', args: { data: { cpuProfile: { nodes: [node(10, 'foldMoments', 1)], samples: [10] }, timeDeltas: [1_000] } } },
    // another thread's profile is not the renderer's
    { name: 'Profile', ph: 'P', ts: 0, pid: 7, tid: 2, id: '0x2', args: { data: { startTime: 1_000 } } },
    { name: 'ProfileChunk', ph: 'P', ts: 0, pid: 7, tid: 2, id: '0x2', args: { data: { cpuProfile: { nodes: [node(1, '(root)'), node(2, 'applyEvents', 1)], samples: [2, 2, 2] }, timeDeltas: [0, 1_000, 1_000] } } },
  ];

  test('each sample’s time to its innermost named phase: validation and copy, reduce and derive, the composer, measurement, query', () => {
    const [parts] = switchParts(events, [{ from: 1_000, to: 11_000 }], 7);
    // samples at 1 and 2 ms validation (the zod frame under it), 3 reduce, 4 the composer, 5 its measure (innermost:
    // measurement), 6 query, 7 and 8 nothing named, 9 reduce (the second chunk); each sample runs to the next, the last
    // for one sampling interval; the samples cover 9 of the switch's 10 ms of script
    expect(parts).toEqual(expect.objectContaining({ scriptMs: 9, validationMs: 2, reduceMs: 2, composerMs: 1, queryMs: 1, scriptRestMs: 3, phaseCoverage: 0.9 }));
    expect(parts!.layoutMs).toBe(1); // measurement in script is measurement and layout's
  });

  test('a sample counts only for the script time it overlaps: an idle stretch under a sampled stack is no phase’s', () => {
    // script from 1 to 3 ms only (the two validation samples); the samples after it, reduce, the composer, measurement and
    // query, fall in idle time
    const sparse = [...events.filter((e) => e.ph !== 'X'), X('FunctionCall', 1_000, 2_000)];
    const [parts] = switchParts(sparse, [{ from: 1_000, to: 11_000 }], 7);
    expect(parts).toEqual(expect.objectContaining({ scriptMs: 2, validationMs: 2, reduceMs: 0, composerMs: 0, queryMs: 0, scriptRestMs: 0, layoutMs: 0, phaseCoverage: 1 }));
    expect(parts!.waitMs).toBe(8);
  });

  test('the chunks as Chrome writes them: the Profile on the main thread, its samples on the profiler’s own thread', () => {
    // Chrome's layout (a recorded trace of a renderer): the ProfileChunk events carry the Profile's id from the sampler's
    // thread (`v8:ProfEvntProc`), not the main thread, and the first delta runs from the profile's start
    const profilerThread: TraceEvent = { name: 'thread_name', ph: 'M', ts: 0, pid: 7, tid: 3, args: { name: 'v8:ProfEvntProc' } };
    const chrome = [...events.map((e) => (e.name === 'ProfileChunk' && e.tid === 1 ? { ...e, tid: 3 } : e)), profilerThread];
    expect(switchParts(chrome, [{ from: 1_000, to: 11_000 }], 7)[0]).toEqual(expect.objectContaining({ validationMs: 2, reduceMs: 2, composerMs: 1, queryMs: 1, phaseCoverage: 0.9 }));
    // another renderer's profile of the same id is not this one's
    const other = chrome.map((e) => (e.name === 'ProfileChunk' && e.tid === 3 ? { ...e, pid: 8 } : e));
    expect(switchParts(other, [{ from: 1_000, to: 11_000 }], 7)[0]).toEqual(expect.objectContaining({ validationMs: null, phaseCoverage: 0 }));
  });

  test('a profile of a whole replay, hundreds of thousands of samples, is read without overflowing the stack', () => {
    // a 40-minute diagnostics run samples every 125 µs: far more samples than a call's arguments can hold
    const count = 400_000;
    const big: TraceEvent[] = [
      ...META,
      X('FunctionCall', 1_000, 10_000),
      { name: 'Profile', ph: 'P', ts: 0, pid: 7, tid: 1, id: '0x1', args: { data: { startTime: 1_000 } } },
      { name: 'ProfileChunk', ph: 'P', ts: 0, pid: 7, tid: 1, id: '0x1', args: { data: { cpuProfile: { nodes: [node(1, '(root)'), node(5, 'applyEvents', 1)], samples: new Array<number>(count).fill(5) }, timeDeltas: new Array<number>(count).fill(0.025) } } },
    ];
    expect(() => switchParts(big, [{ from: 1_000, to: 11_000 }], 7)).not.toThrow();
  });

  test('phases are withheld where the samples cover too little of the switch’s script, or there are none', () => {
    const unsampled = events.filter((e) => e.ph !== 'P');
    expect(switchParts(unsampled, [{ from: 1_000, to: 11_000 }], 7)[0]).toEqual(expect.objectContaining({ scriptMs: 10, validationMs: null, reduceMs: null, composerMs: null, queryMs: null, scriptRestMs: null, phaseCoverage: 0 }));
    const late = [...events.filter((e) => e.ph !== 'X'), X('FunctionCall', 1_000, 10_000), X('FunctionCall', 11_000, 10_000)];
    expect(switchParts(late, [{ from: 1_000, to: 21_000 }], 7)[0]).toEqual(expect.objectContaining({ validationMs: null, phaseCoverage: 0.45 }));
  });
});

describe('switchParts: what the script is, by name', () => {
  // React's own frames as its built renderer keeps them (react-dom 19's client, unminified in the harness build): a render
  // pass under renderRootSync, a commit under commitRoot, the passive effects under flushPassiveEffects
  const frame = (id: number, functionName: string, parent?: number, url = '') => ({ id, callFrame: { functionName, url }, ...(parent === undefined ? {} : { parent }) });
  const ASSETS = 'file:///private/var/folders/x/T/maws-build/out/renderer/assets';
  const events: TraceEvent[] = [
    ...META,
    X('FunctionCall', 1_000, 10_000),
    { name: 'Profile', ph: 'P', ts: 0, pid: 7, tid: 1, id: '0x1', args: { data: { startTime: 1_000 } } },
    {
      name: 'ProfileChunk',
      ph: 'P',
      ts: 0,
      pid: 7,
      tid: 3,
      id: '0x1',
      args: {
        data: {
          cpuProfile: {
            nodes: [
              frame(1, '(root)'),
              frame(2, 'performWorkOnRoot', 1, `${ASSETS}/ui-abc.js`),
              frame(3, 'renderRootSync', 2, `${ASSETS}/ui-abc.js`),
              frame(4, 'TranscriptRow', 3, `${ASSETS}/index-def.js`), // a component's own render: React's render pass
              frame(5, 'ComposerBody', 3, `${ASSETS}/index-def.js`), // an inner phase names it: the composer, not React
              frame(6, 'commitRoot', 2, `${ASSETS}/ui-abc.js`),
              frame(7, 'commitMutationEffectsOnFiber', 6, `${ASSETS}/ui-abc.js`),
              frame(8, 'flushPassiveEffects', 1, `${ASSETS}/ui-abc.js`),
              frame(9, 'useLayoutRows', 8, `${ASSETS}/index-def.js`), // an effect's body: commit and effects
              frame(10, 'parseSomething', 1, `${ASSETS}/index-def.js`), // outside React: the rest of script
              frame(11, '(garbage collector)', 1),
            ],
            samples: [4, 4, 4, 5, 7, 9, 10, 10, 11, 4],
          },
          timeDeltas: [0, 1_000, 1_000, 1_000, 1_000, 1_000, 1_000, 1_000, 1_000, 1_000],
        },
      },
    },
  ];

  test('React’s render pass and its commit with the effects, each to its own phase; the composer still the composer', () => {
    const [parts] = switchParts(events, [{ from: 1_000, to: 11_000 }], 7);
    // samples 1 to 3 and 10 a row's render (4 ms), 4 the composer (1), 5 a mutation and 6 an effect (2), 7 and 8 script
    // outside React (2), 9 the collector (1)
    expect(parts).toEqual(expect.objectContaining({ scriptMs: 10, reactRenderMs: 4, reactCommitMs: 2, composerMs: 1, scriptRestMs: 3, phaseCoverage: 1 }));
  });

  test('the top functions by self time inside script: a name and a file’s basename, never a path, with each one’s share of the unnamed rest', () => {
    const [parts] = switchParts(events, [{ from: 1_000, to: 11_000 }], 7);
    expect(parts!.topFunctions).toEqual([
      { name: 'TranscriptRow', file: 'index-def.js', selfMs: 4, restMs: 0, restShare: 0 },
      { name: 'parseSomething', file: 'index-def.js', selfMs: 2, restMs: 2, restShare: 0.67 },
      { name: 'ComposerBody', file: 'index-def.js', selfMs: 1, restMs: 0, restShare: 0 },
      { name: 'commitMutationEffectsOnFiber', file: 'ui-abc.js', selfMs: 1, restMs: 0, restShare: 0 },
      { name: 'useLayoutRows', file: 'index-def.js', selfMs: 1, restMs: 0, restShare: 0 },
      { name: '(garbage collector)', file: '', selfMs: 1, restMs: 1, restShare: 0.33 },
    ]);
    expect(JSON.stringify(parts!.topFunctions)).not.toMatch(/\//);
  });

  test('per session: the switches’ top functions summed and averaged per switch, the largest first', () => {
    const [a] = switchParts(events, [{ from: 1_000, to: 11_000 }], 7);
    const top = topFunctionsOf([a!, a!], 2);
    expect(top).toEqual([
      { name: 'TranscriptRow', file: 'index-def.js', selfMs: 4, restMs: 0, restShare: 0 },
      { name: 'parseSomething', file: 'index-def.js', selfMs: 2, restMs: 2, restShare: 0.67 },
    ]);
  });
});

describe('switchSummary: the medians, and the largest of the parts a switch spends', () => {
  const part = (over: Partial<Record<string, number | null>>) => ({ totalMs: 50, validationMs: 1, reduceMs: 2, markdownMs: 3, layoutMs: 4, composerMs: 5, queryMs: 1, paintMs: 1, scriptRestMs: 2, otherMs: 1, waitMs: 30, ...over });
  test('the median of each part over the switches that have it; the largest among the spent parts, not the wait', () => {
    const out = switchSummary([part({ composerMs: 9 }), part({ composerMs: 1, layoutMs: 12 }), part({ composerMs: null })]);
    expect(out.medians).toMatchObject({ composerMs: 5, layoutMs: 4, waitMs: 30, totalMs: 50 });
    expect(out.largest).toBe('composerMs');
  });
  test('no largest while a phase is withheld from every switch', () => {
    expect(switchSummary([part({ composerMs: null })]).largest).toBeNull();
  });
  test('the parts that are not numbers (the top functions) stay out of the medians', () => {
    expect(switchSummary([{ ...part({}), topFunctions: [] } as never]).medians).not.toHaveProperty('topFunctions');
  });
});

describe('switchSpans: the switches the page marked', () => {
  const mark = (name: string, ts: number, pid = 7): TraceEvent => ({ name, ph: 'R', ts, pid, tid: 1 });
  test('each from mark with the to mark after it, exactly the number asked for', () => {
    const marks = [mark('load-switch-from', 10), mark('load-switch-to', 20), mark('load-switch-from', 30), mark('load-switch-to', 45), mark('load-switch-from', 50, 8)];
    expect(switchSpans(marks, 7, 2)).toEqual([{ from: 10, to: 20 }, { from: 30, to: 45 }]);
  });
  test('a set short of the number asked for, or with a switch that never painted, is refused', () => {
    expect(() => switchSpans([mark('load-switch-from', 10), mark('load-switch-to', 20)], 7, 2)).toThrow(/1 complete switches of 2/);
    expect(() => switchSpans([mark('load-switch-from', 10), mark('load-switch-from', 30), mark('load-switch-to', 45)], 7, 2)).toThrow(/1 complete switches of 2/);
  });
});

describe('switchParts: the long tasks a switch holds (perf-under-load M18)', () => {
  test('only a scheduler task counts: a top-level RunTask across the switch counts whole when over 50 ms', () => {
    const events: TraceEvent[] = [
      ...META,
      X('RunTask', 0, 60_000), // starts before the click, ends inside: 60 ms
      X('FunctionCall', 1_000, 55_000), // nested: not a task of its own
      X('RunTask', 70_000, 40_000), // 40 ms: not long
      X('RunTask', 120_000, 80_000), // 80 ms, inside
      X('EventDispatch', 205_000, 70_000), // a top-level event that is not a scheduler task: never a task
      X('RunTask', 300_000, 90_000), // after the switch
      X('RunTask', 0, 500_000, 2), // another thread
    ];
    expect(switchParts(events, [{ from: 10_000, to: 250_000 }], 7)[0]).toEqual(expect.objectContaining({ longTasks: 2, longestTaskMs: 80 }));
  });

  test('a trace with no RunTask reads the thread controller’s tasks; one with neither has no task reading', () => {
    const controller: TraceEvent[] = [...META, X('ThreadControllerImpl::RunTask', 1_000, 70_000), X('FunctionCall', 2_000, 60_000)];
    expect(switchParts(controller, [{ from: 0, to: 100_000 }], 7)[0]).toEqual(expect.objectContaining({ longTasks: 1, longestTaskMs: 70 }));
    const none: TraceEvent[] = [...META, X('FunctionCall', 1_000, 70_000)];
    expect(switchParts(none, [{ from: 0, to: 100_000 }], 7)[0]).toEqual(expect.objectContaining({ longTasks: null, longestTaskMs: null }));
  });
});

describe('switchParts: the parse inside the switch’s own span (perf-under-load M18)', () => {
  // `performance.measure` spans as Chrome writes them: a `b` and an `e` of the measure's name, paired by `id2.local`
  const measure = (id: string, from: number, to: number, pid = 7): TraceEvent[] => [
    { name: 'maws.markdown.parse', ph: 'b', ts: from, pid, tid: 1, id2: { local: id } },
    { name: 'maws.markdown.parse', ph: 'e', ts: to, pid, tid: 1, id2: { local: id } },
  ];
  const node = (id: number, functionName: string, parent?: number) => ({ id, callFrame: { functionName, url: '' }, ...(parent === undefined ? {} : { parent }) });
  // script from 1 to 11 ms; samples each 1 ms: 1 to 6 React's render pass, 7 to 10 no phase
  const events: TraceEvent[] = [
    ...META,
    X('RunTask', 1_000, 10_000),
    X('FunctionCall', 1_000, 10_000),
    { name: 'Profile', ph: 'P', ts: 0, pid: 7, tid: 1, id: '0x1', args: { data: { startTime: 1_000 } } },
    {
      name: 'ProfileChunk', ph: 'P', ts: 0, pid: 7, tid: 1, id: '0x1',
      args: { data: { cpuProfile: { nodes: [node(1, '(root)'), node(2, 'renderRootSync', 1), node(3, 'Streamdown', 2), node(4, 'other', 1)], samples: [3, 3, 3, 3, 3, 3, 4, 4, 4, 4] }, timeDeltas: [0, 1_000, 1_000, 1_000, 1_000, 1_000, 1_000, 1_000, 1_000, 1_000] } },
    },
    ...measure('0x1', 2_000, 4_000), // 2 ms of parse inside React's render
    ...measure('0x2', 8_000, 9_000), // 1 ms of parse outside any named phase
    ...measure('0x3', 20_000, 25_000), // after the switch: none of its time
    ...measure('0x4', 2_000, 4_000, 8), // another renderer's
  ];

  test('the parse is the measured spans clipped to the switch, and leaves the phase each part of it was sampled in', () => {
    const [parts] = switchParts(events, [{ from: 1_000, to: 11_000 }], 7);
    // React's render 6 ms, less its 2 ms of parse; the rest 4 ms, less its 1 ms
    expect(parts).toEqual(expect.objectContaining({ markdownParseMs: 3, reactRenderMs: 4, scriptRestMs: 3, phaseCoverage: 1 }));
  });

  test('a span across the switch’s edge counts only its time inside', () => {
    expect(switchParts(events, [{ from: 3_000, to: 11_000 }], 7)[0]).toEqual(expect.objectContaining({ markdownParseMs: 2 }));
  });

  test('a trace without spans has no parse; a switch whose phases are withheld keeps its parse and withholds the phases', () => {
    expect(switchParts(events.filter((e) => e.name !== 'maws.markdown.parse'), [{ from: 1_000, to: 11_000 }], 7)[0]).toEqual(expect.objectContaining({ markdownParseMs: 0, reactRenderMs: 6, scriptRestMs: 4 }));
    expect(switchParts(events.filter((e) => e.ph !== 'P'), [{ from: 1_000, to: 11_000 }], 7)[0]).toEqual(expect.objectContaining({ markdownParseMs: 3, reactRenderMs: null, scriptRestMs: null }));
  });
});

describe('switchParts: the parse in script the samples missed (perf-under-load M18, review round 2)', () => {
  const node = (id: number, functionName: string, parent?: number) => ({ id, callFrame: { functionName, url: '' }, ...(parent === undefined ? {} : { parent }) });
  // 10 ms of script; nine samples of React's render pass, 1 to 10 ms (90% coverage); 10 to 11 ms unsampled, half of it parse
  const events: TraceEvent[] = [
    ...META,
    X('RunTask', 1_000, 10_000),
    X('FunctionCall', 1_000, 10_000),
    { name: 'Profile', ph: 'P', ts: 0, pid: 7, tid: 1, id: '0x1', args: { data: { startTime: 1_000 } } },
    {
      name: 'ProfileChunk', ph: 'P', ts: 0, pid: 7, tid: 1, id: '0x1',
      args: { data: { cpuProfile: { nodes: [node(1, '(root)'), node(2, 'renderRootSync', 1)], samples: [2, 2, 2, 2, 2, 2, 2, 2, 2] }, timeDeltas: [0, 1_000, 1_000, 1_000, 1_000, 1_000, 1_000, 1_000, 1_000] } },
    },
    { name: 'maws.markdown.parse', ph: 'b', ts: 10_000, pid: 7, tid: 1, id2: { local: '0x9' } },
    { name: 'maws.markdown.parse', ph: 'e', ts: 10_500, pid: 7, tid: 1, id2: { local: '0x9' } },
  ];
  test('it leaves the rest of script, so the parse and the phases add up to script, counted once', () => {
    const [parts] = switchParts(events, [{ from: 1_000, to: 11_000 }], 7);
    expect(parts).toEqual(expect.objectContaining({ scriptMs: 10, reactRenderMs: 9, markdownParseMs: 0.5, scriptRestMs: 0.5, phaseCoverage: 0.9 }));
    const p = parts!;
    expect(p.validationMs! + p.reduceMs! + p.composerMs! + p.queryMs! + p.reactRenderMs! + p.reactCommitMs! + p.scriptRestMs! + p.markdownParseMs).toBeCloseTo(p.scriptMs, 6);
  });
  test('a parse span outside script time is no part of the parse (script holds every parse)', () => {
    const outside = [...events, { name: 'maws.markdown.parse', ph: 'b', ts: 11_000, pid: 7, tid: 1, id2: { local: '0xa' } }, { name: 'maws.markdown.parse', ph: 'e', ts: 12_000, pid: 7, tid: 1, id2: { local: '0xa' } }] as TraceEvent[];
    expect(switchParts(outside, [{ from: 1_000, to: 13_000 }], 7)[0]).toEqual(expect.objectContaining({ markdownParseMs: 0.5 }));
  });
});

describe('withMarkdown: the page’s markdown timers in a switch’s parts (perf-under-load M18)', () => {
  const parts = { reactRenderMs: 40, scriptRestMs: 10, markdownParseMs: 25 };
  test('markdown is the passes, the highlighting and the traced parse; the passes and the highlighting leave the rest of script', () => {
    expect(withMarkdown(parts, { passMs: 1, highlightMs: 3 })).toEqual({ reactRenderMs: 40, scriptRestMs: 6, markdownParseMs: 25, markdownMs: 29 });
  });
  test('the rest never goes below zero, and a withheld rest stays withheld', () => {
    expect(withMarkdown(parts, { passMs: 8, highlightMs: 8 })).toEqual({ reactRenderMs: 40, scriptRestMs: 0, markdownParseMs: 25, markdownMs: 41 });
    expect(withMarkdown({ reactRenderMs: null, scriptRestMs: null, markdownParseMs: 2 }, { passMs: 1, highlightMs: 0 })).toEqual({ reactRenderMs: null, scriptRestMs: null, markdownParseMs: 2, markdownMs: 3 });
  });
});

describe('cacheReading: what the parse cache left of a switch (perf-under-load M18)', () => {
  const part = (over: Record<string, number | null>) => ({ markdownMs: 5, reactRenderMs: 20, layoutMs: 12, paintMs: 3, longestTaskMs: 30, longTasks: 0, ...over });
  test('a long task remains when any switch holds one: k of n, the median beside it, and the largest part past markdown named', () => {
    const out = cacheReading([part({ longestTaskMs: 70, longTasks: 1, markdownMs: 40 }), part({ longestTaskMs: 60, longTasks: 1, markdownMs: 30 }), part({})]);
    // medians: markdown 30, React's render 20, layout 12, paint 3; the longest task's median 60 ms
    expect(out).toEqual({ switches: 3, withLongTask: 2, longTask: true, medianLongestTaskMs: 60, compared: 3, missing: [], ranked: [['markdownMs', 30], ['reactRenderMs', 20], ['layoutMs', 12], ['paintMs', 3]], largest: 'markdownMs', nextLargest: 'reactRenderMs' });
  });
  test('one switch in three over 50 ms is a long task remaining, though the median is under it', () => {
    expect(cacheReading([part({}), part({ longestTaskMs: 90, longTasks: 1 }), part({})])).toMatchObject({ withLongTask: 1, longTask: true, medianLongestTaskMs: 30 });
    expect(cacheReading([part({}), part({}), part({})])).toMatchObject({ withLongTask: 0, longTask: false });
  });
  test('the parts are compared over the switches that have every reading, and that coverage is reported', () => {
    // React's render missing in 1 of 3: compared over the other two, whose medians are markdown 30, React 25
    const out = cacheReading([part({ reactRenderMs: null, markdownMs: 99 }), part({ markdownMs: 40, reactRenderMs: 30 }), part({ markdownMs: 20, reactRenderMs: 20 })]);
    expect(out).toMatchObject({ compared: 2, missing: ['reactRenderMs'], ranked: [['markdownMs', 30], ['reactRenderMs', 25], ['layoutMs', 12], ['paintMs', 3]], largest: 'markdownMs', nextLargest: 'reactRenderMs' });
  });
  test('no verdict while fewer than half the switches have every reading: React missing in 2 of 3', () => {
    // over all three, layout (12) would look larger than React's one reading (5); missing readings could change that
    const out = cacheReading([part({ reactRenderMs: null }), part({ reactRenderMs: null }), part({ reactRenderMs: 5 })]);
    expect(out).toMatchObject({ switches: 3, compared: 1, missing: ['reactRenderMs'], largest: null, nextLargest: null });
  });
  test('no verdict when a part is unmeasured in every switch', () => {
    expect(cacheReading([part({ reactRenderMs: null }), part({ reactRenderMs: null })])).toMatchObject({ compared: 0, largest: null, nextLargest: null });
  });
  test('no task reading at all: neither a yes nor a no', () => {
    expect(cacheReading([part({ longTasks: null, longestTaskMs: null })])).toMatchObject({ withLongTask: null, longTask: null });
  });
});
