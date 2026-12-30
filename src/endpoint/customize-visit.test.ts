// A connector's sign-in in a list from another machine (RW10 G11, P3): where it waits for its person is told to nobody
// else, and what their browser came back with is brought to it only while the list is theirs.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { CustomizeArgs, End } from '@shared/customized/act';
import type { Visit } from '@shared/customized/act-connectors';
import { ENGINE_CUSTOMIZE_CAPABILITY, ENGINE_CUSTOMIZE_CONNECTORS_CAPABILITY } from '@shared/host/socket-protocol';
import type { SessionRanks } from './authorize';
import { Customizer } from './customize';

let dir: string;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'maws-visit-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const VISIT: Visit = { url: 'https://sign.example/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A4321%2Fcallback&state=PLANTED', back: 'http://localhost:4321/callback' };
const CAME = 'http://localhost:4321/callback?code=PLANTED&state=PLANTED';
const args: CustomizeArgs = { key: 'b'.repeat(64), folder: '/home/me/.claude', items: [{ do: 'connector-signin', id: 'linear', was: 'a'.repeat(22) }] };

function machine(offers: string[] = [ENGINE_CUSTOMIZE_CAPABILITY, ENGINE_CUSTOMIZE_CONNECTORS_CAPABILITY]) {
  let end: (end: End) => void = () => {};
  const is = { owner: true, visit: VISIT as Visit | null };
  const visits: unknown[] = [];
  const lines: string[] = [];
  const ranks = (): SessionRanks => ({ current: () => true, ownsItself: () => is.owner, holdsRight: () => true, holds: () => false, ownsMachine: () => false });
  const customizer = new Customizer({
    dir: () => dir, engineHostOffers: (capability) => offers.includes(capability), ranks: () => Promise.resolve(ranks()), closed: () => null, now: () => 1_000, log: (line) => void lines.push(line), watchMs: 5,
    dispatch: ((_owner: string, name: string, input: { came?: string }) => {
      if (name === 'customization.applyConnector') return new Promise((resolve) => (end = (value) => resolve({ ok: true, value })));
      if (name === 'customization.applyVisit') {
        visits.push(input);
        if (input.came !== undefined) is.visit = null;
        return Promise.resolve({ ok: true, value: { visit: is.visit } });
      }
      return Promise.resolve({ ok: true });
    }) as never,
  });
  const told = async (member: string, came?: string) => {
    let step = await customizer.customizing(member, { op: 'op-1', ...(came !== undefined && { came }) });
    for (;;) {
      const made = await step();
      if (typeof made !== 'function') return made;
      step = made;
    }
  };
  return { customizer, is, visits, lines, told, end: (value: End) => end(value) };
}

it('says where it waits, takes what came back once, and keeps neither', async () => {
  const { customizer, visits, lines, told, end } = machine();
  const running = customizer.run('op-1', 'me', args);
  await expect.poll(async () => (await told('me')).ok).toBe(true);
  await expect.poll(() => told('me')).toEqual({ ok: true, output: { known: true, ends: [], at: 0, visit: VISIT } });
  const asked = visits.length;
  expect(await told('another', CAME)).toEqual({ ok: true, output: { known: false, ends: [], at: null } });
  expect(visits).toHaveLength(asked);
  expect(await told('me', CAME)).toEqual({ ok: true, output: { known: true, ends: [], at: 0 } });
  expect(visits.filter((each) => (each as { came?: string }).came === CAME)).toEqual([{ op: 'op-1', at: 0, came: CAME }]);
  end({ is: 'done' });
  expect(await running).toEqual({ ok: true, value: { ends: [{ is: 'done' }] } });
  const kept = readdirSync(join(dir, 'customize')).map((name) => readFileSync(join(dir, 'customize', name), 'utf8'));
  expect([...kept, ...lines].join('\n')).not.toMatch(/PLANTED|linear|sign\.example/);
});

it('tells it nobody whose right is gone, and takes no connector where the part that runs Claude Code is older', async () => {
  const { customizer, is, visits, told } = machine();
  void customizer.run('op-1', 'me', args);
  await expect.poll(() => told('me')).toMatchObject({ output: { visit: VISIT } });
  is.owner = false;
  const asked = visits.length;
  expect(await told('me', CAME)).toEqual({ ok: false, code: 'owners-only' });
  expect(visits).toHaveLength(asked);
  expect(await machine([ENGINE_CUSTOMIZE_CAPABILITY]).customizer.run('op-2', 'me', args)).toEqual({ ok: false, error: { code: 'not-offered' } });
});
