// What a happy-dom suite leaves in its worker (dom-environment.ts): the next suite there starts as if it were the first.
import 'happy-dom'; // loaded here, not within the first case's time
import { afterEach, expect, it, vi } from 'vitest';
import environment from './dom-environment';

type Page = Record<string, never> & { HTMLElement: { prototype: Record<string, unknown> }; Element: { prototype: Record<string, unknown> }; document: { body: { childElementCount: number } }; setTimeout(run: () => void, ms: number): unknown; Uint8Array: unknown; MessageChannel: unknown };
const open = async () => {
  const vm = await environment.setupVM!({});
  return { page: vm.getVmContext() as unknown as Page, close: () => vm.teardown() };
};

afterEach(() => vi.unstubAllEnvs());

it('a stub left on a class every window shares, a variable left in the environment and a timer left running end with the file’s window', async () => {
  vi.stubEnv('MAWS_DOM_KEPT', 'before');
  const first = await open();
  const width = Object.getOwnPropertyDescriptor(first.page.HTMLElement.prototype, 'offsetWidth');
  const scroll = first.page.Element.prototype.scrollIntoView;
  Object.defineProperty(first.page.HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 640 });
  first.page.Element.prototype.scrollIntoView = () => undefined;
  first.page.Element.prototype.leftBehind = true;
  process.env.MAWS_DOM_KEPT = 'after';
  process.env.MAWS_DOM_LEFT = 'x';
  const cleared = vi.spyOn(globalThis, 'clearTimeout');
  const left = first.page.setTimeout(() => undefined, 60_000);
  await first.close();
  expect(cleared.mock.calls.some(([handle]) => handle === left)).toBe(true); // not by waiting for a short one, which closing can outlast
  cleared.mockRestore();

  const second = await open();
  expect(Object.getOwnPropertyDescriptor(second.page.HTMLElement.prototype, 'offsetWidth')).toEqual(width);
  expect(second.page.Element.prototype.scrollIntoView).toBe(scroll);
  expect('leftBehind' in second.page.Element.prototype).toBe(false);
  expect([process.env.MAWS_DOM_KEPT, process.env.MAWS_DOM_LEFT]).toEqual(['before', undefined]);
  expect(second.page.document.body.childElementCount).toBe(0);
  await second.close();
});

it('a window has Node’s bytes and the globals happy-dom lacks', async () => {
  const { page, close } = await open();
  expect(page.Uint8Array).toBe(Uint8Array);
  expect(page.MessageChannel).toBe(MessageChannel);
  await close();
});
