// Fleet View's package drawn from fixtures with a host made for the test (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-
// fleet-and-inbox-design.md, acceptance 8): the channel list and a channel, a thread opened in place with its acts and an
// act's states, the picker, Unchanneled, the inbox and a conversation with a reply's fates, a stub and a diagram's fence;
// one fixture holds a local part beside a store part, whose act goes to its door; and no module of the package imports
// from `apps/`.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { FleetPart, FleetPress } from '@shared/fleet/parts';
import { NOTHING_WAITS } from '@shared/fleet/parts';
import { answered, channelId, channelRecord, iso, localPart, messageRecord, NOW, press, replyRecord, sessionRecord, storePart, stubRecord, uuid } from '@shared/fleet/test-support/fixtures';
import { ChannelList, ChannelPage, FleetProvider, Inbox, Picker, UnchanneledPage, type Draft, type FleetData, type FleetHost, type Lead } from '.';

afterEach(cleanup);

const C = channelId(1);
const T = (n: number) => uuid(100 + n);
const S = (n: number) => uuid(200 + n);
const STUDIO = 'studioRef000000000';
const MINI = 'miniRef00000000000';
const HERE = 'hereRef00000000000';
const W = `studio/${S(1)}`;

function testHost() {
  const calls: string[] = [];
  const drafts = new Map<string, Draft>();
  const host: FleetHost = {
    press: async (machine, kind, line, record) => {
      calls.push(`press ${machine} ${kind} ${JSON.stringify(line)} ${record}`);
      return { sent: 'recorded', press: String(line.key) };
    },
    again: (machine, key) => void calls.push(`again ${machine} ${key}`),
    cancel: (machine, key) => void calls.push(`cancel ${machine} ${key}`),
    mark: async (machine, stream, seq) => {
      calls.push(`mark ${machine} ${stream.writer} ${seq}`);
      return true;
    },
    newKey: (() => {
      let n = 0;
      return () => uuid(700 + (n += 1));
    })(),
    href: (lead: Lead) => `/lead/${lead.to}`,
    go: (lead, from) => void calls.push(`go ${lead.to} from ${from?.label ?? '-'}`),
    setDraft: (machine, session, draft) => void (draft === null ? drafts.delete(`${machine}\n${session}`) : drafts.set(`${machine}\n${session}`, draft)),
    markdown: { diagrams: false },
  };
  return { host, calls, drafts };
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
      messages: [
        messageRecord({ project: 'MAWS', writer: W, seq: 1, session: S(1), text: 'U7’s rows are in', time: NOW - 5 * 86_400_000 }),
        messageRecord({ project: 'MAWS', writer: W, seq: 2, session: S(1), text: 'Say which: ***build groups or drop them***.\n\n```mermaid\nflowchart LR\n  A --> B\n```\n\nSee [the plan](notes/plan.md) and <b>bold</b> and $$x^2$$ and [the PR](https://example.test/pr/1).', time: NOW - 2 * 86_400_000 }),
        stubRecord({ project: 'MAWS', writer: W, seq: 3, session: S(1), title: 'A long report', time: NOW - 86_400_000 }),
        replyRecord({ project: 'MAWS', writer: `${W}~dd`, seq: NOW - 3 * 86_400_000, session: S(1), key: uuid(800), text: 'Good. Take U13a next.', time: NOW - 3 * 86_400_000 }),
      ],
      streams: [{ project: 'MAWS', writer: W, session: S(1), to: 3, mark: 1 }],
    }),
    // mini last called two hours ago
    storePart(MINI, 'mini', { sessions: [sessionRecord({ session: S(6), alias: 'visuals', thread: T(6), channels: [], machine: 'mini', project: 'manim' })] }, { heard: iso(NOW - 2 * 3_600_000), private: 2 }),
  ];
}

function draw(node: React.ReactNode, options: { parts?: FleetPart[]; presses?: FleetPress[] } = {}) {
  const made = testHost();
  const data: FleetData = {
    parts: options.parts ?? parts(),
    presses: options.presses ?? [],
    waiting: (machine, session) => (machine === STUDIO && session === S(2) ? { questions: 2, sheet: S(2), tasks: 1, task: 't-1', blocking: true } : NOTHING_WAITS),
    draft: (machine, session) => made.drafts.get(`${machine}\n${session}`) ?? null,
    now: NOW,
  };
  const view = render(
    <FleetProvider host={made.host} data={data}>
      {node}
    </FleetProvider>,
  );
  const again = (next: Partial<FleetData>) =>
    view.rerender(
      <FleetProvider host={made.host} data={{ ...data, draft: (m, s) => made.drafts.get(`${m}\n${s}`) ?? null, ...next }}>
        {node}
      </FleetProvider>,
    );
  return { ...made, again };
}

describe('the fleet', () => {
  it('lists each channel with its size and what waits in words, Unchanneled, and a Mac behind once', () => {
    draw(<ChannelList />);
    const maws = document.querySelector('[data-fleet-channel="MAWS"]')!;
    expect(maws.textContent).toContain('2 threads');
    expect(maws.textContent).toContain('2 questions');
    expect(maws.textContent).toContain('1 message');
    expect(maws.textContent).toContain('1 task');
    expect(maws.querySelector('[data-fleet-blocking]')).not.toBeNull();
    expect(screen.getByText('Unchanneled').parentElement!.textContent).toContain('2 threads');
    expect(screen.getByText(/^mini · copy from 2h ago$/)).toBeTruthy();
  });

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

  it('draws an act’s states where the acts were: waiting with Cancel, pending, refused in sminos’s words, aged out with the act again', () => {
    const line = { v: 1, key: uuid(900), act: 'remove', channel: C, thread: T(1), session: S(1) };
    const pending = { v: 1, key: uuid(900), act: 'remove', verdict: 'pending', channel: C, request: 'f'.repeat(32), words: 'written' };
    const cases: Array<[FleetPress['standing'], RegExp]> = [
      [{ state: 'waiting' }, /Drop from MAWS: Sent · waiting for studio/],
      [answered(uuid(900), pending), /No word from studio on this drop, and the request has aged out/],
      [answered(uuid(900), { v: 1, key: uuid(900), act: 'remove', verdict: 'refused', words: 'that thread has ended' }), /Not dropped\. studio says: “that thread has ended”/],
    ];
    for (const [standing, words] of cases) {
      const { calls } = draw(<ChannelPage id={C} />, { presses: [press(STUDIO, 'channel', line, standing)] });
      const ux = document.querySelector('[data-fleet-thread="ux-wave"]') as HTMLElement;
      expect(ux.textContent).toMatch(words);
      if (standing.state === 'waiting') {
        fireEvent.click(within(ux).getByRole('button', { name: 'Cancel' }));
        expect(calls).toContain(`cancel ${STUDIO} ${uuid(900)}`);
      }
      cleanup();
    }
  });

  it('says where a Mac’s sminos is too old for an act on a thread', () => {
    const old = parts();
    (old[0] as Extract<FleetPart, { sort: 'store' }>).copy.channel = { ...(old[0] as Extract<FleetPart, { sort: 'store' }>).copy.channel, set: 2 };
    draw(<ChannelPage id={C} />, { parts: old });
    const ux = document.querySelector('[data-fleet-thread="ux-wave"]') as HTMLElement;
    fireEvent.click(within(ux).getAllByRole('button')[0]!);
    expect(ux.textContent).toContain('studio’s sminos is too old for this.');
    expect(within(ux).queryByRole('button', { name: 'Drop from MAWS' })).toBeNull();
  });

  it('lists Unchanneled by project, a session MAWS runs listed with its reason and not offered, and the private count', () => {
    draw(<UnchanneledPage />);
    const notes = document.querySelector('[data-fleet-thread="Remote notes"]') as HTMLElement;
    fireEvent.click(within(notes).getAllByRole('button')[0]!);
    expect(notes.textContent).toContain('MAWS runs it, so it cannot join a channel.');
    expect(screen.getByText('2 more on mini, from private sessions')).toBeTruthy();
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

describe('the inbox', () => {
  it('lists conversations newest first, unread with “Needs you” where an unread message asks, and private messages as a count', () => {
    const withPrivate = parts();
    (withPrivate[1] as Extract<FleetPart, { sort: 'store' }>).copy.message = { ...(withPrivate[1] as Extract<FleetPart, { sort: 'store' }>).copy.message, private: 3 };
    draw(<Inbox channel={null} open={null} wide={false} />, { parts: withPrivate });
    const ux = document.querySelector('[data-fleet-conversation="ux-wave"]')!;
    expect(ux.hasAttribute('data-fleet-unread')).toBe(true);
    expect(ux.textContent).toContain('Needs you');
    expect(screen.getByText('3 messages on mini, from private sessions')).toBeTruthy();
  });

  it('marks every stream read with “Mark all read”', () => {
    const { calls } = draw(<Inbox channel={null} open={null} wide={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Messages menu' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Mark all read' }));
    expect(calls).toEqual([`mark ${STUDIO} ${W} 3`]);
  });

  it('opens a conversation: read messages folded, a diagram’s fence and HTML as text, math drawn, a file link as its name, a stub in its place, the kept reply', () => {
    draw(<Inbox channel={null} open={{ machine: STUDIO, session: S(1) }} wide={false} />);
    const first = document.querySelector('[data-fleet-message$="/1"]')!;
    expect(first.hasAttribute('data-fleet-read')).toBe(true);
    expect(first.querySelector('button')?.textContent).toBe('U7’s rows are in');
    const second = document.querySelector('[data-fleet-message$="/2"]')!;
    expect(second.hasAttribute('data-fleet-first-unread')).toBe(true);
    expect(second.querySelector('[data-streamdown="code-block"][data-language="mermaid"]')).not.toBeNull();
    expect(document.querySelector('.transcript-mermaid-diagram, svg[aria-roledescription]')).toBeNull();
    expect(second.querySelector('b')).toBeNull();
    expect(second.querySelector('.katex')).not.toBeNull(); // math is drawn: KaTeX's output reaches the page as elements, never as an HTML sink (G7)
    expect(second.textContent).toContain('<b>bold</b>');
    expect(second.querySelector('[data-fleet-file-link]')?.textContent).toBe('the plan');
    expect(second.querySelector('a[href="https://example.test/pr/1"]')).not.toBeNull();
    expect(document.querySelector('[data-fleet-stub]')!.textContent).toContain('not available here');
    expect(document.querySelector(`[data-fleet-reply="${uuid(800)}"]`)!.textContent).toContain('Good. Take U13a next.');
  });

  it('binds a draft to the conversation and its newest message, and sends MS10’s line with that message as its record', async () => {
    const { calls, again } = draw(<Inbox channel={null} open={{ machine: STUDIO, session: S(1) }} wide={false} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Reply to ux-wave' }), { target: { value: 'Drop the groups half.' } });
    again({});
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));
    expect(calls.at(-1)).toBe(`press ${STUDIO} message ${JSON.stringify({ v: 1, key: uuid(701), act: 'reply', session: S(1), text: 'Drop the groups half.' })} MAWS/${W}/3`);
  });

  it('says each reply’s fate in G9’s words, never “Delivered”', () => {
    const key = uuid(901);
    const line = { v: 1, key, act: 'reply', session: S(1), text: 'Go on.' };
    const verdict = (more: Record<string, unknown>) => answered(key, { v: 1, key, act: 'reply', words: 'held because MAWS stopped it', ...more });
    const cases: Array<[FleetPress['standing'], string]> = [
      [{ state: 'waiting' }, 'Sent · waiting for studio'],
      [verdict({ verdict: 'applied', delivery: 'running' }), 'studio took it. ux-wave was running.'],
      [verdict({ verdict: 'applied', delivery: 'waking' }), 'studio took it and is waking ux-wave.'],
      [verdict({ verdict: 'applied', delivery: 'held', hold: 'lane' }), 'studio took it and holds it: “held because MAWS stopped it”. ux-wave gets it when it next runs.'],
      [verdict({ verdict: 'refused' }), 'Not delivered: “held because MAWS stopped it”.'],
      [{ key, state: 'answered', at: iso(NOW), refusal: 'not-theirs' }, 'studio refused it: that session is gone from studio, or this account may not reply to it. Check the conversation before sending it again.'],
      [{ key, state: 'answered', at: iso(NOW), end: 'expired' }, 'studio did not confirm it: the hub kept it 30 days and let it go. Check the conversation before sending it again.'],
    ];
    for (const [standing, words] of cases) {
      draw(<Inbox channel={null} open={{ machine: STUDIO, session: S(1) }} wide={false} />, { presses: [press(STUDIO, 'message', line, standing, { recorded: iso(NOW - 60_000) })] });
      const reply = document.querySelector(`[data-fleet-reply="${key}"]`)!;
      expect(reply.textContent).toContain('Go on.');
      expect(reply.textContent).toContain(words);
      expect(reply.textContent).not.toContain('Delivered');
      cleanup();
    }
  });

  it('ages a waking line only with the copy fresh, the session’s record not running and no later message', () => {
    const key = uuid(902);
    const line = { v: 1, key, act: 'reply', session: S(1), text: 'Wake up.' };
    const waking = answered(key, { v: 1, key, act: 'reply', verdict: 'applied', delivery: 'waking', words: 'w' }, iso(NOW - 11 * 60_000));
    draw(<Inbox channel={null} open={{ machine: STUDIO, session: S(1) }} wide={false} />, { presses: [press(STUDIO, 'message', line, waking)] });
    expect(document.querySelector(`[data-fleet-reply="${key}"]`)!.textContent).toContain('No answer from ux-wave yet');
    cleanup();
    const behind = parts();
    const studio = behind[0] as Extract<FleetPart, { sort: 'store' }>;
    studio.copy = { ...studio.copy, session: { ...studio.copy.session, heard: iso(NOW - 3_600_000) } };
    draw(<Inbox channel={null} open={{ machine: STUDIO, session: S(1) }} wide={false} />, { parts: behind, presses: [press(STUDIO, 'message', line, waking)] });
    expect(document.querySelector(`[data-fleet-reply="${key}"]`)!.textContent).toContain('studio took it and is waking ux-wave.');
  });

  it('offers to send to the session a thread holds now only with the evidence G9 asks for', async () => {
    const key = uuid(903);
    const line = { v: 1, key, act: 'reply', session: S(1), text: 'Still there?' };
    const refused = press(STUDIO, 'message', line, { key, state: 'answered', at: iso(NOW), refusal: 'not-theirs' });
    const moved = parts();
    const studio = moved[0] as Extract<FleetPart, { sort: 'store' }>;
    studio.sessions = [...studio.sessions, sessionRecord({ session: S(8), alias: 'ux-wave', thread: T(1), channels: [C], project: 'MAWS' })];
    const { calls } = draw(<Inbox channel={null} open={{ machine: STUDIO, session: S(1) }} wide={false} />, { parts: moved, presses: [refused] });
    const reply = document.querySelector(`[data-fleet-reply="${key}"]`) as HTMLElement;
    await act(async () => fireEvent.click(within(reply).getByRole('button', { name: 'Send to the session ux-wave holds now' })));
    expect(calls.at(-1)).toBe(`press ${STUDIO} message ${JSON.stringify({ v: 1, key: uuid(701), act: 'reply', session: S(8), text: 'Still there?' })} null`);
    cleanup();
    // with no other session of the thread, nothing is offered
    draw(<Inbox channel={null} open={{ machine: STUDIO, session: S(1) }} wide={false} />, { presses: [refused] });
    expect(screen.queryByRole('button', { name: /Send to the session/ })).toBeNull();
  });
});

describe('the package', () => {
  it('imports nothing under `apps/`', () => {
    const dir = import.meta.dirname;
    for (const file of readdirSync(dir).filter((name) => /\.tsx?$/.test(name))) {
      expect(readFileSync(join(dir, file), 'utf8'), file).not.toMatch(/from\s+['"][^'"]*\/apps\//);
    }
  });
});
