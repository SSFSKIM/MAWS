// W13 (charter D-1 as amended 2026-10-01): a Claude Code newer than MAWS's tested version is never refused; a session
// that meets a frame MAWS does not understand while running one says so once, after what raised it.
import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { JournalRow } from '@shared/wire/journal';
import { replayedSession } from './conformance/session-harness';
import { belowModFloor, compareVersions, ENGINE_COMPAT_NOTICE_KEY, ENGINE_MOD_FLOOR_NOTICE_KEY, engineCompatNotice, EngineCompatWatch, MOD_FLOOR_ENGINE_VERSION, ModFloorWatch, modFloorNotice, newerThanTested, sheetFloorNotice, TESTED_ENGINE_VERSION } from './engine-compat';

const event = (kind: 'frame.unknown' | 'error.raised' | 'turn.started', extra: Record<string, unknown> = {}) => ({ kind, ...extra }) as unknown as SessionEvent;

describe('versions against the tested one', () => {
  it('orders by the three numbers, ignoring a suffix, and reads anything else as no version', () => {
    expect(compareVersions('2.1.287', '2.1.283')).toBeGreaterThan(0);
    expect(compareVersions('2.1.283', '2.1.283')).toBe(0);
    expect(compareVersions('2.1.9', '2.1.283')).toBeLessThan(0);
    expect(compareVersions('2.10.0', '2.9.999')).toBeGreaterThan(0);
    expect(compareVersions('2.1.290-dev', '2.1.290')).toBe(0);
    expect(compareVersions('dev', '2.1.283')).toBeNull();
  });

  it('only a version above the tested one is newer; none, an older one and nonsense are not', () => {
    expect(TESTED_ENGINE_VERSION).toBe('2.1.337'); // P5-E337: the latest release (spikes/protocol-probe/findings-p5-e337-engine.txt, docs/doperpowers/evidence/p5-e337/)
    expect(newerThanTested('2.1.338')).toBe(true);
    expect(newerThanTested('3.0.0')).toBe(true);
    expect(newerThanTested('2.1.337')).toBe(false);
    expect(newerThanTested('2.1.312')).toBe(false); // P5-E312, the tested version before P5-E337
    expect(newerThanTested('2.1.296')).toBe(false); // P2-F's live re-runs R1 to R4, the tested version before P5-E312
    expect(newerThanTested('2.1.293')).toBe(false); // E11's sittings, the tested version before P2-F
    expect(newerThanTested('2.1.287')).toBe(false); // older than tested: the fixtures recorded before E11
    expect(newerThanTested('2.1.200')).toBe(false);
    expect(newerThanTested(null)).toBe(false);
    expect(newerThanTested('unknown')).toBe(false);
  });

  it('words the notice with both versions', () => {
    expect(engineCompatNotice('2.1.338')).toBe('Claude Code 2.1.338 is newer than the version MAWS was verified against (2.1.337); some events were not understood');
  });
});

describe('the watch', () => {
  it('answers once, for an unknown frame or an invalid one, only while the version is newer than tested', () => {
    const watch = new EngineCompatWatch();
    expect(watch.observe([event('turn.started')], '2.1.338')).toBeNull(); // understood
    expect(watch.observe([event('frame.unknown')], '2.1.337')).toBeNull(); // the tested version: no notice
    expect(watch.observe([event('frame.unknown')], null)).toBeNull();
    expect(watch.observe([event('error.raised', { code: 'exited' })], '2.1.338')).toBeNull(); // not a frame MAWS could not read
    expect(watch.observe([event('error.raised', { code: 'invalid_frame' })], '2.1.338')).toBe(engineCompatNotice('2.1.338'));
    expect(watch.observe([event('frame.unknown')], '2.1.338')).toBeNull(); // once per session
    expect(new EngineCompatWatch().observe([event('frame.unknown')], '2.1.339')).toBe(engineCompatNotice('2.1.339'));
  });
});

// The probe's pass2/rewind recording through a session, with two frames of a type no recording has, after the first
// system/init; and that init's `claude_code_version` set to a newer version, or left at the tested one.
describe('a fixture replay meeting a frame of an unknown type', () => {
  const UNKNOWN = { type: 'brand_new_frame_type', payload: 1 };
  const withUnknownFrames = (version: string | null) => (rows: JournalRow[]): JournalRow[] => {
    const init = rows.find((r) => r.direction === 'in' && (r.frame as { subtype?: string }).subtype === 'init')!;
    const out = rows.map((r) => (r === init && version !== null ? { ...r, frame: { ...(r.frame as object), claude_code_version: version } } : r));
    const at = out.findIndex((r) => r.seq === init.seq) + 1;
    const unknown = (seq: number): JournalRow => ({ seq, direction: 'in', at: init.at, frame: UNKNOWN });
    return [...out.slice(0, at), unknown(9_001), unknown(9_002), ...out.slice(at)];
  };
  const replay = (version: string | null) =>
    replayedSession('pass2', 'rewind', (row, { session, transport, ready, fixture }) => {
      const frame = row.frame as { type: string };
      if (frame.type === 'user') void ready().then(() => session.send((fixture.find((r) => r.seq === row.seq)!.frame as { message: { content: string } }).message.content));
      else transport.kill('SIGTERM'); // the rewind controls: this case ends at the first one
    }, { edit: withUnknownFrames(version) });
  const notices = (events: SessionEvent[]) => events.filter((e): e is Extract<SessionEvent, { kind: 'notice.posted' }> => e.kind === 'notice.posted' && e.key === ENGINE_COMPAT_NOTICE_KEY);

  it('under a newer version: one notice, journaled, after the first unknown frame, and nothing refused', async () => {
    const run = await replay('2.1.338');
    expect(run.events.filter((e) => e.kind === 'frame.unknown')).toHaveLength(2);
    expect(notices(run.events)).toMatchObject([{ level: 'warning', text: engineCompatNotice('2.1.338') }]);
    const firstUnknown = run.events.findIndex((e) => e.kind === 'frame.unknown');
    expect(run.events.findIndex((e) => e.kind === 'notice.posted' && e.key === ENGINE_COMPAT_NOTICE_KEY)).toBe(firstUnknown + 1);
    expect(run.journal.rows.filter((r) => r.direction === 'meta' && (r.frame as { key?: string }).key === ENGINE_COMPAT_NOTICE_KEY)).toHaveLength(1);
    expect(run.events.some((e) => e.kind === 'turn.ended')).toBe(true); // the turn went on
    expect(run.rebuilt()).toEqual(run.events); // the journal re-reads into the same events, the notice included
  });

  it('under the tested version: the same frames raise no notice', async () => {
    const run = await replay(null);
    expect(run.events.filter((e) => e.kind === 'frame.unknown')).toHaveLength(2);
    expect(notices(run.events)).toEqual([]);
  });
});

// Board ticket 1115, step 7: an engine older than the release MAWS's built-in mod needs refuses the mod in its debug log
// alone, so the session says so once, from init's version; nothing is refused.
describe('the built-in mod floor', () => {
  it('only a version below the floor is below it; none and nonsense are not', () => {
    expect(MOD_FLOOR_ENGINE_VERSION).toBe('2.1.328'); // maws-tell's `tool.offer` (spikes/protocol-probe/findings-p5-e337-engine.txt, "The mod floor")
    expect(belowModFloor('2.1.327')).toBe(true);
    expect(belowModFloor('2.1.312')).toBe(true);
    expect(belowModFloor('2.1.328')).toBe(false);
    expect(belowModFloor(TESTED_ENGINE_VERSION)).toBe(false);
    expect(belowModFloor(null)).toBe(false);
    expect(belowModFloor('unknown')).toBe(false);
  });

  it('words the notice with what does not work, the floor, the running version and the fix', () => {
    expect(modFloorNotice('2.1.327')).toBe('Messaging a subagent directly needs Claude Code 2.1.328 or later (this session runs 2.1.327); update Claude Code to turn it on');
    // board ticket 1114: the question sheet's, whose floor is the same (session-sheet.test.ts raises it)
    expect(sheetFloorNotice('2.1.312')).toBe('The question sheet needs Claude Code 2.1.328 or later (this session runs 2.1.312), so this session asks its questions in the conversation; update Claude Code to use the sheet');
  });

  it('the watch answers once, for an init that lists the built-in mod below the floor, and not after an adoption read its notice', () => {
    const tell = { name: 'maws-tell', source: 'maws-tell@inline' };
    const init = (engineVersion: string, plugins = [tell]) => ({ kind: 'session.init', engineVersion, plugins }) as unknown as SessionEvent;
    const watch = new ModFloorWatch();
    expect(watch.observe([init('2.1.328')])).toBeNull();
    expect(watch.observe([init('2.1.327', [{ name: 'other', source: 'other@inline' }])])).toBeNull(); // a build that ships no mod
    expect(watch.observe([init('dev')])).toBeNull();
    expect(watch.observe([init('2.1.327')])).toBe(modFloorNotice('2.1.327'));
    expect(watch.observe([init('2.1.327')])).toBeNull(); // once per session process
    const adopted = new ModFloorWatch();
    adopted.restore([{ kind: 'notice.posted', key: ENGINE_MOD_FLOOR_NOTICE_KEY } as unknown as SessionEvent]);
    expect(adopted.observe([init('2.1.327')])).toBeNull();
  });
});

// The probe's floor arm (findings-p5-e337-engine.txt, "Probe results"): maws-tell passed to 2.1.327, which refuses it, and
// to 2.1.337, which runs it, replayed through a session up to the probe's first read after the turn. The probe attached no
// surface, so neither does the replay: the engine's offer of one is taken out of its initialize answer and its init.
describe('a session on the floor arm\'s recordings', () => {
  const initOf = (rows: JournalRow[]) => rows.find((r) => r.direction === 'in' && (r.frame as { subtype?: string }).subtype === 'init')!;
  const noSurface = (rows: JournalRow[]): JournalRow[] => rows.map((r) => {
    const without = (o: { capabilities?: string[] }) => ({ ...o, capabilities: o.capabilities?.filter((c) => c !== 'ui_surface_v1') });
    const f = r.frame as { subtype?: string; response?: { response?: { capabilities?: string[] } } };
    if (r.direction !== 'in') return r;
    if (f.subtype === 'init') return { ...r, frame: without(f as { capabilities?: string[] }) };
    if (f.response?.response?.capabilities) return { ...r, frame: { ...f, response: { ...f.response, response: without(f.response.response) } } };
    return r;
  });
  const replay = (name: string, edit: (rows: JournalRow[]) => JournalRow[] = (rows) => rows) =>
    replayedSession('pass3', name, (row, { session, transport, ready, fixture }) => {
      const frame = row.frame as { type: string };
      if (frame.type === 'user') void ready().then(() => session.send((fixture.find((r) => r.seq === row.seq)!.frame as { message: { content: string } }).message.content));
      else transport.kill('SIGTERM'); // the probe's mcp_status reads: this case ends at the first one
    }, { edit: (rows) => edit(noSurface(rows)) });
  const noticesOf = (events: SessionEvent[], key: string) => events.filter((e): e is Extract<SessionEvent, { kind: 'notice.posted' }> => e.kind === 'notice.posted' && e.key === key);
  // every turn's init repeats it: the recording's one init, sent twice
  const initTwice = (rows: JournalRow[]): JournalRow[] => {
    const init = initOf(rows);
    const at = rows.indexOf(init) + 1;
    return [...rows.slice(0, at), { ...init, seq: 9_001 }, ...rows.slice(at)];
  };
  const initVersion = (version: string | undefined) => (rows: JournalRow[]): JournalRow[] => {
    const init = initOf(rows);
    return rows.map((r) => {
      if (r !== init) return r;
      const frame = { ...(r.frame as Record<string, unknown>) };
      if (version === undefined) delete frame.claude_code_version;
      else frame.claude_code_version = version;
      return { ...r, frame };
    });
  };

  it('2.1.327: one notice, journaled, after the init that names the mod, and the turn goes on', async () => {
    const run = await replay('p5-e337-floor-2-1-327', initTwice);
    expect(run.events.filter((e) => e.kind === 'session.init').map((e) => (e as { engineVersion: string }).engineVersion)).toEqual(['2.1.327', '2.1.327']);
    expect(noticesOf(run.events, ENGINE_MOD_FLOOR_NOTICE_KEY)).toMatchObject([{ level: 'warning', text: modFloorNotice('2.1.327') }]);
    const rows = run.journal.rows;
    const initRow = rows.findIndex((r) => r.direction === 'in' && (r.frame as { subtype?: string }).subtype === 'init');
    expect(rows[initRow + 1]).toMatchObject({ direction: 'meta', frame: { event: 'notice', key: ENGINE_MOD_FLOOR_NOTICE_KEY } });
    expect(rows.filter((r) => r.direction === 'meta' && (r.frame as { key?: string }).key === ENGINE_MOD_FLOOR_NOTICE_KEY)).toHaveLength(1);
    expect(noticesOf(run.events, ENGINE_COMPAT_NOTICE_KEY)).toEqual([]);
    expect(run.events.some((e) => e.kind === 'turn.ended')).toBe(true);
    expect(run.rebuilt()).toEqual(run.events);
  });

  it('2.1.337, which runs the mod: no notice', async () => {
    const run = await replay('p5-e337-floor');
    expect(run.events.some((e) => e.kind === 'session.init')).toBe(true);
    expect(noticesOf(run.events, ENGINE_MOD_FLOOR_NOTICE_KEY)).toEqual([]);
  });

  it('2.1.327\'s init with its version missing, or one that is not a version: no notice', async () => {
    for (const version of [undefined, 'dev']) {
      const run = await replay('p5-e337-floor-2-1-327', initVersion(version));
      expect(noticesOf(run.events, ENGINE_MOD_FLOOR_NOTICE_KEY)).toEqual([]);
      expect(run.events.some((e) => e.kind === 'turn.ended')).toBe(true);
    }
  });
});
