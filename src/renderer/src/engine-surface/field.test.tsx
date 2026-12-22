// U1 of the mod client repair, over the DOM: a masked field (probe-mods/g-mask) keeps every letter against an engine that
// is slow, runs one handler at a time, and may answer an ordinary ask from the drawing before.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { status } from '../../../../test/support/builders';
import { fakeClient } from '../../../../test/support/fake-client';
import { useSessions } from '../stores/sessions';
import { invalidateSession, resetSurfaceRegistry } from './registry';
import { SurfaceSite } from './SurfaceSite';

const engine = vi.hoisted(() => ({ input: vi.fn<(kind: string, value: string) => Promise<boolean>>(), press: vi.fn<() => Promise<boolean>>() }));
vi.mock('./actions', async (original) => ({ ...(await original<typeof import('./actions')>()), input: (_site: unknown, _element: unknown, _key: string, kind: string, value: string) => engine.input(kind, value), press: () => engine.press() }));

const ID = 'u1-field' as AppSessionId;
const DOT = '•';
let secret = ''; // what the mod holds
let settled = ''; // what an ordinary ask may still be answered with
let submitted: string[] = [];

// g-mask's own `take`: the leading dots stand for what it holds, and the rest is new.
const unmask = (value: string): string => {
  const dots = /^•*/.exec(value)![0].length;
  return secret.slice(0, dots) + value.slice(dots).replaceAll(DOT, '');
};
const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function mask({ handler, asks }: { handler: number; asks: number }) {
  const fake = fakeClient();
  let queue: Promise<unknown> = Promise.resolve();
  engine.input.mockImplementation((kind, value) => {
    const run = queue.then(async () => {
      await later(handler);
      secret = unmask(value);
      if (kind === 'submit') submitted.push(secret);
      setTimeout(() => { settled = secret; invalidateSession(ID); }, 100); // the engine tells of a state change late
      return true;
    });
    queue = run;
    return run;
  });
  const client = {
    ...fake.client,
    invoke: (async (method: string, input: { viewport?: { columns: number } }) => {
      if (method !== 'session.ui.render') return { ok: true, value: { offset: null, followEnd: false } }; // the place's scroll
      const fresh = input.viewport !== undefined;
      await later(asks);
      const value = DOT.repeat((fresh ? secret : settled).length);
      return { ok: true, value: { tree: { type: 'Box', children: [{ type: 'Input', props: { key: 'pass', label: 'Pass', value }, press: { plugin: 'g-mask', handle: 1 } }, { type: 'Button', props: { key: 'save', label: 'Save' }, press: { plugin: 'g-mask', handle: 2 } }] }, props: {}, hooked: true, rewritten: false } };
    }) as never,
  };
  return render(<SurfaceSite appSessionId={ID} component="Pane" instanceId="mask" props={{}} client={client} />);
}

const pass = () => screen.getByRole('textbox', { name: 'Pass' }) as HTMLInputElement;
const type = (char: string) => {
  const field = pass();
  const at = field.selectionStart ?? field.value.length;
  fireEvent(field, new Event('beforeinput', { bubbles: true }));
  fireEvent.input(field, { target: { value: field.value.slice(0, at) + char + field.value.slice(field.selectionEnd ?? at), selectionStart: at + 1, selectionEnd: at + 1 } });
};

beforeEach(() => {
  engine.input.mockReset();
  vi.useFakeTimers();
  resetSurfaceRegistry();
  [secret, settled, submitted] = ['', '', []];
  useSessions.setState({ engine: new Map([[ID, { ...status(ID), uiSurface: { clientId: 'maws-main' } }]]) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const run = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('a masked field typed into without waiting', () => {
  it.each([0, 30, 60, 90, 120])('keeps the thirteen letters of a word at %i ms a key, and submits them', async (gap) => {
    mask({ handler: 40, asks: 70 });
    await run(200);
    pass().focus();
    for (const char of 'correct-horse') {
      act(() => type(char));
      if (gap > 0) await run(gap);
    }
    fireEvent.keyDown(pass(), { key: 'Enter' });
    await run(5000);
    expect(submitted).toEqual(['correct-horse']);
    expect(pass().value).toBe(DOT.repeat(13));
    expect(pass().selectionStart).toBe(13);
  });

  it('a Save clicked at once saves every letter typed before it', async () => {
    mask({ handler: 40, asks: 70 });
    // the engine runs a press after the inputs that reached it before
    const input = engine.input.getMockImplementation()!;
    let last: Promise<unknown> = Promise.resolve();
    engine.input.mockImplementation((kind, value) => (last = input(kind, value)) as Promise<boolean>);
    engine.press.mockImplementation(async () => {
      await last;
      submitted.push(secret);
      return true;
    });
    await run(200);
    pass().focus();
    for (const char of 'horse') act(() => type(char));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await run(3000);
    expect(submitted).toEqual(['horse']);
  });

  it('sends nothing while an input method composes, and the whole syllable after it', async () => {
    mask({ handler: 10, asks: 10 });
    await run(200);
    pass().focus();
    fireEvent.compositionStart(pass());
    fireEvent.input(pass(), { target: { value: 'ㅎ' } });
    fireEvent.input(pass(), { target: { value: '하' } });
    fireEvent.input(pass(), { target: { value: '한' } });
    await run(500);
    expect(engine.input).not.toHaveBeenCalled();
    expect(pass().value).toBe('한');
    fireEvent.compositionEnd(pass());
    await run(500);
    expect(engine.input.mock.calls).toEqual([['change', '한']]);
    expect(secret).toBe('한');
  });
});
