// Fleet View's package drawn from fixtures with a host made for the test (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-
// fleet-and-inbox-design.md, acceptance 8): a thread opened in place with its acts, and the picker; one fixture holds a
// local part beside a store part, whose act goes to its door. The numbers, the order and where an act stands are the readings'
// (src/shared/fleet/readings.test.ts).
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { FleetPart } from '@shared/fleet/parts';
import { NOTHING_WAITS } from '@shared/fleet/parts';
import { channelId, channelRecord, iso, localPart, NOW, sessionRecord, storePart, uuid } from '@shared/fleet/test-support/fixtures';
import { ChannelPage, FleetProvider, Picker, type FleetData, type FleetHost, type Lead } from '.';

afterEach(cleanup);

const C = channelId(1);
const T = (n: number) => uuid(100 + n);
const S = (n: number) => uuid(200 + n);
const STUDIO = 'studioRef000000000';
const MINI = 'miniRef00000000000';
const HERE = 'hereRef00000000000';

function testHost() {
  const calls: string[] = [];
  const host: FleetHost = {
    press: async (machine, kind, line, record) => {
      calls.push(`press ${machine} ${kind} ${JSON.stringify(line)} ${record}`);
      return { sent: 'recorded', press: String(line.key) };
    },
    again: (machine, key) => void calls.push(`again ${machine} ${key}`),
    cancel: (machine, key) => void calls.push(`cancel ${machine} ${key}`),
    newKey: (() => {
      let n = 0;
      return () => uuid(700 + (n += 1));
    })(),
    href: (lead: Lead) => `/lead/${lead.to}`,
    go: (lead, from) => void calls.push(`go ${lead.to} from ${from?.label ?? '-'}`),
  };
  return { host, calls };
}

function parts(): FleetPart[] {
  return [
    storePart(STUDIO, 'studio', {
      sessions: [
        sessionRecord({ session: S(1), alias: 'ux-wave', thread: T(1), channels: [C], project: 'MAWS', charge: 'The tab strip', state: 'stopped', state_age: 7200, summary: { doing: 'Waiting on an answer', next: 'U13a' }, summary_age: 600 }),
        sessionRecord({ session: S(2), alias: 'channel-dev', thread: T(2), channels: [C], project: 'MAWS', state: 'busy' }),
        sessionRecord({ session: S(5), alias: 'Remote notes', thread: null, project: 'MAWS' }, { lane: 'B', appSessionId: 'app-1' }),
      ],
      channels: [channelRecord({ id: C, name: 'MAWS', lead: { thread: T(2), cut: false, ts: '2026-12-06T10:00:00Z', seq: 1 } })],
    }),
    // mini last called two hours ago
    storePart(MINI, 'mini', { sessions: [sessionRecord({ session: S(6), alias: 'visuals', thread: T(6), channels: [], machine: 'mini', project: 'manim' })] }, { heard: iso(NOW - 2 * 3_600_000) }),
  ];
}

function draw(node: React.ReactNode, options: { parts?: FleetPart[] } = {}) {
  const made = testHost();
  const data: FleetData = {
    parts: options.parts ?? parts(),
    presses: [],
    waiting: (machine, session) => (machine === STUDIO && session === S(2) ? { questions: 2, sheet: S(2), tasks: 1, task: 't-1', blocking: true } : NOTHING_WAITS),
    now: NOW,
  };
  render(
    <FleetProvider host={made.host} data={data}>
      {node}
    </FleetProvider>,
  );
  return made;
}

describe('the fleet', () => {
  it('opens a thread in place: its summary, where it runs, and its acts; Retire only once it is stopped', () => {
    const { calls } = draw(<ChannelPage id={C} />);
    const dev = document.querySelector('[data-fleet-thread="channel-dev"]')!;
    expect(dev.textContent).toContain('lead');
    fireEvent.click(within(dev as HTMLElement).getAllByRole('button')[0]!);
    expect(dev.textContent).toContain('The lead is set at a terminal');
    expect(dev.textContent).toContain('Retire is offered once it is stopped.');
    const ux = document.querySelector('[data-fleet-thread="ux-wave"]') as HTMLElement;
    fireEvent.click(within(ux).getAllByRole('button')[0]!);
    expect(ux.textContent).toContain('doing');
    expect(ux.textContent).toContain('A message wakes it.');
    fireEvent.click(within(ux).getByRole('button', { name: 'Retire' }));
    fireEvent.click(within(ux.querySelector('[data-fleet-retire-confirm]') as HTMLElement).getByRole('button', { name: 'Retire' }));
    return Promise.resolve().then(() => {
      expect(calls.at(-1)).toBe(`press ${STUDIO} channel ${JSON.stringify({ v: 1, key: uuid(701), act: 'retire', thread: T(1), session: S(1) })} null`);
    });
  });

  it('finds a session by its alias, project or works-on line, and adds it; a local part’s act goes to its door and is drawn as it answered', async () => {
    const doors: string[] = [];
    const here = localPart(HERE, 'here', { sessions: [sessionRecord({ session: S(7), alias: 'endpoint-readers', thread: T(7), channels: [], machine: 'here', charge: 'the per-reader index' })] }, async (kind, line) => {
      doors.push(`${kind} ${JSON.stringify(line)}`);
      return { verdict: { v: 1, key: line.key, act: 'add', verdict: 'applied', channel: C, request: 'e'.repeat(32), words: 'added' } };
    });
    const { calls } = draw(<Picker channel={C} />, { parts: [...parts(), here] });
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'per-reader' } });
    const row = document.querySelector('[data-fleet-pick="endpoint-readers"]') as HTMLElement;
    expect(document.querySelectorAll('[data-fleet-pick]')).toHaveLength(1);
    expect(row.querySelector('mark')?.textContent).toBe('per-reader');
    await act(async () => fireEvent.click(within(row).getByRole('button', { name: 'Add' })));
    expect(doors).toEqual([`channel ${JSON.stringify({ v: 1, key: uuid(701), act: 'add', channel: C, thread: T(7), session: S(7) })}`]);
    expect(calls.filter((c) => c.startsWith('press'))).toEqual([]);
    expect(row.textContent).toContain('Added to MAWS.');
  });
});
