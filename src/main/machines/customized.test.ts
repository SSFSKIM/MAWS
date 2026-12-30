// Another machine's setup beside this Mac's (RW10 G11): what is asked of it and under which key, what of the two reaches the
// window, and what each way of not knowing is told as.
import { expect, it } from 'vitest';
import { MACHINE_CUSTOMIZED_CALL, MACHINE_CUSTOMIZED_CAPABILITY, type Customized, type Look, type LookInput } from '@shared/customized/contract';
import { connectorRow } from '@shared/customized/connector';
import { marksUnder } from '@shared/customized/marks';
import { validateCommandOutput } from '@shared/ipc/validate';
import { FakeLink, MINI } from '../../../test/lane-b/fake-link';
import { createCustomized } from './customized';

const EMPTY = { read: true, rows: [] };
const lookOf = (key: string, url: string, header: string): Look => ({
  folder: '/home/me/.claude',
  plugins: EMPTY, marketplaces: EMPTY, skills: EMPTY, instructions: EMPTY,
  connectors: { read: true, rows: [connectorRow('connector', 'linear', { type: 'http', url, headers: { 'X-Team': header } }, marksUnder(key)), connectorRow('connector', 'tiles', { command: 'uvx' }, marksUnder(key))] },
  settings: { read: true, values: [], entries: [], runs: [], variables: [] }, has: {},
});
const MAWS: Customized['maws'] = { read: true, rows: [], connectors: [] };

function lab() {
  const link = new FakeLink();
  link.peers = [MACHINE_CUSTOMIZED_CAPABILITY];
  const s = { bound: 'me.keys-1' as string | null, mine: [] as boolean[] /* what each question whether it is theirs is told; then yes */, link: link as FakeLink | null, here: true, logs: [] as string[], keys: [] as string[] };
  link.answers.set(MACHINE_CUSTOMIZED_CALL, (input) => ({ ok: true, output: { look: { ...lookOf((input as LookInput).key, 'https://mcp.linear.test/other', 'theirs'), later: 1 }, maws: MAWS } }) as never);
  const beside = createCustomized({
    remote: () => s.link, boundAt: () => s.bound, mine: () => Promise.resolve(s.mine.shift() ?? true), now: () => Date.parse('2026-12-30T10:00:00Z'), log: (line) => void s.logs.push(line),
    ask: (async (name: string, input: LookInput) => {
      if (name === 'machineSettings.get') return { ok: false, error: { code: 'internal', message: 'x' } };
      s.keys.push(input.key);
      return s.here ? { ok: true, value: lookOf(input.key, 'https://mcp.linear.test/mine', 'mine') } : { ok: false, error: { code: 'unknown_command', message: 'PLANTED' } };
    }) as never,
  });
  return { s, link, beside: () => beside.look(MINI), held: () => beside.held(MINI) };
}

it('asks both under one key, a new one for each look, and gives the window no mark of either', async () => {
  const { s, link, beside } = lab();
  const answer = await beside();
  expect(link.calls).toEqual([{ name: MACHINE_CUSTOMIZED_CALL, input: { key: s.keys[0], programs: ['uvx'] } }]);
  expect(answer).toMatchObject({ is: 'read', at: '2026-12-30T10:00:00.000Z', beside: { differs: 1, maws: { read: { here: false, there: true } }, connectors: { rows: [{ id: 'linear', is: 'different', address: true, names: ['X-Team'] }, { id: 'tiles', is: 'same' }] } } });
  expect(validateCommandOutput('customization.beside', answer).ok).toBe(true);
  const text = JSON.stringify(answer);
  for (const { mark, headers } of lookOf(s.keys[0]!, 'https://mcp.linear.test/other', 'theirs').connectors.rows) for (const each of [mark, ...headers.map((header) => header.mark)]) expect(text).not.toContain(each);
  expect(text).not.toContain(s.keys[0]);
  await Promise.all([beside(), beside()]); // two windows
  expect([link.calls.length, new Set(s.keys).size]).toEqual([2, 2]);
  expect(s.logs).toEqual([]);
});

it('tells why it doesn’t know, in words of its own', async () => {
  const why = async (change: (l: ReturnType<typeof lab>) => void) => { const l = lab(); change(l); const answer = await l.beside(); expect(JSON.stringify([answer, l.s.logs])).not.toContain('PLANTED'); return answer.is === 'unread' ? [answer.why, l.link.calls.length] : answer; };
  const fails = (code: string) => (l: ReturnType<typeof lab>) => l.link.answers.set(MACHINE_CUSTOMIZED_CALL, () => ({ ok: false, error: { code, message: 'PLANTED' } }));
  expect(await why((l) => (l.s.link = null))).toEqual(['offline', 0]);
  expect(await why((l) => (l.link.peers = []))).toEqual(['not-offered', 0]);
  expect(await why((l) => (l.s.bound = null))).toEqual(['gone', 0]);
  expect(await why((l) => (l.s.here = false))).toEqual(['here', 0]);
  // no owner of it: as it is asked for, once this Mac has been read, and by the time it answers
  expect(await why((l) => (l.s.mine = [false]))).toEqual(['gone', 0]);
  expect(await why((l) => (l.s.mine = [true, false]))).toEqual(['gone', 0]);
  expect(await why((l) => (l.s.mine = [true, true, false]))).toEqual(['gone', 1]);
  for (const [code, said] of [['owners-only', 'gone'], ['removed', 'gone'], ['not-offered', 'not-offered'], ['offline', 'offline'], ['unavailable', 'there'], ['too-large', 'there']] as const) expect(await why(fails(code))).toEqual([said, 1]);
  expect(await why((l) => l.link.answers.set(MACHINE_CUSTOMIZED_CALL, () => ({ ok: true, output: { look: 'PLANTED' } }) as never))).toEqual(['there', 1]);
});

it('a late answer from an earlier binding leaves the new owner’s held look alone', async () => {
  const { s, link, beside, held } = lab();
  const answer = link.answers.get(MACHINE_CUSTOMIZED_CALL)!;
  let release!: () => void;
  let sent!: () => void;
  const waiting = new Promise<void>((resolve) => void (sent = resolve));
  link.answers.set(MACHINE_CUSTOMIZED_CALL, async (input) => {
    sent();
    await new Promise<void>((resolve) => void (release = resolve));
    return answer(input);
  });
  const first = beside();
  await waiting;
  s.bound = 'me.keys-2';
  link.answers.set(MACHINE_CUSTOMIZED_CALL, answer);
  expect((await beside()).is).toBe('read');
  release();
  expect(await first).toEqual({ is: 'unread', why: 'gone' });
  expect(held()?.binding).toBe('me.keys-2');
});

it('tells nothing of a machine that is another’s, or another one, by the time it answers', async () => {
  const { s, link, beside } = lab();
  const answer = link.answers.get(MACHINE_CUSTOMIZED_CALL)!;
  link.answers.set(MACHINE_CUSTOMIZED_CALL, (input) => ((s.bound = 'me.keys-2'), answer(input)));
  expect(await beside()).toEqual({ is: 'unread', why: 'gone' });
});
