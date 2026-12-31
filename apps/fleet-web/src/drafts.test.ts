// The owner's unsent words over a reload (docs/doperpowers/specs/2026-12-31-hosted-page-whole-design.md, acceptance 5): the
// places made anew over the same browser find them, another identity's never do, and a picture the hub has let go is left out.
import { describe, expect, it } from 'vitest';
import type { LiveCopy } from '@shared/store-client/copy';
import { taskMemory } from '../../../src/renderer/src/task-board/memory';
import { browserDrafts } from './drafts';
import { answerOf, keptAnswer, withAnswer } from './places/kept';
import { PlacesState } from './places/state';

class Kept {
  readonly held = new Map<string, string>();
  get length() { return this.held.size; }
  key = (i: number) => [...this.held.keys()][i] ?? null;
  getItem = (key: string) => this.held.get(key) ?? null;
  setItem = (key: string, value: string) => void this.held.set(key, value);
  removeItem = (key: string) => void this.held.delete(key);
}

const M = 'm-0123456789abcdef';
const S = '5eed0000-0000-4000-8000-000000000001';
const DRAFT = { revision: 1, picks: ['Pier 2'], text: 'nearer', images: ['uploads/store-a.png'] };

function browser() {
  const storage = new Kept();
  const clock = { now: Date.now() };
  const drafts = browserDrafts(() => storage as unknown as Storage, () => clock.now);
  const page = (owner: string) => {
    const listeners = new Set<() => void>();
    let live = true;
    const copy = { machines: () => [], rostered: () => true, feedDown: () => false, read: () => false, pressed: () => false, ask: () => {}, records: () => [], presses: () => [], bytesUrl: () => '', live: () => live, subscribe: (l: () => void) => (listeners.add(l), () => void listeners.delete(l)) } as unknown as LiveCopy;
    const places = new PlacesState({ copy, acts: { press: async () => ({ sent: 'no', message: '' }), again: () => {}, cancelPress: async () => ({}) as never, upload: async () => '' as never }, client: { fileBytes: async () => new Uint8Array() }, frameOrigin: 'https://frames.test', drafts: drafts.of(owner) });
    const end = () => {
      live = false;
      for (const listener of [...listeners]) listener();
    };
    return { places, end };
  };
  return { storage, clock, drafts, page };
}

describe('an unsent draft', () => {
  it('of an answer and of a comment is found again after a reload, by the one who wrote it alone, and by nobody once dropped', () => {
    const at = browser();
    const { places, end } = at.page('org/one');
    places.rememberSheet(M, S, (memory) => ({ ...memory, drafts: new Map([['q1', DRAFT]]) }));
    places.rememberBoard((memory) => ({ ...memory, tasks: { [`${M}/t1`]: { ...taskMemory(memory, `${M}/t1`), note: 'Half a sen' } } }));
    end(); // the session ended: the memory goes, what the browser keeps stays
    expect(places.sheetMemory(M, S).drafts.size).toBe(0);
    expect(at.page('org/two').places.sheetMemory(M, S).drafts.size).toBe(0);
    const again = at.page('org/one').places;
    expect(again.sheetMemory(M, S).drafts.get('q1')).toEqual(DRAFT);
    expect(taskMemory(again.boardMemory(), `${M}/t1`).note).toBe('Half a sen');
    at.drafts.drop('org/two'); // another account in front: the words are not its
    again.rememberSheet(M, S, (memory) => ({ ...memory, drafts: new Map([['q1', { ...DRAFT, text: 'nearer still' }]]) })); // a tab of before
    expect(at.page('org/one').places.sheetMemory(M, S).drafts.size).toBe(0);
  });

  it('is let go once it is sent, and once it is emptied', () => {
    const at = browser();
    const { places } = at.page('org/one');
    places.rememberSheet(M, S, (memory) => ({ ...memory, drafts: new Map([['q1', DRAFT]]) }));
    expect(at.storage.length).toBe(1);
    // the hub has the press, and the Mac sleeps: the page still holds the draft beside its act
    places.rememberSheet(M, S, (memory) => ({ ...memory, acts: [{ key: 'page-00000001', kind: 'answer', id: 'q1', draft: DRAFT, sentAt: 1, state: 'sending', note: null, stored: true }] }));
    expect(at.storage.length).toBe(0);
  });

  it('comes back without a picture the hub has let go, a day after it was pasted, whatever was typed since', () => {
    const memory = { drafts: new Map([['q1', { ...DRAFT, images: ['uploads/store-b.png'] }]]), seen: new Map(), marked: new Set<string>(), headers: new Map(), acts: [], sending: null };
    const [HOUR, start] = [3_600_000, 1_000_000];
    answerOf(memory, 'q1', start);
    const typed = keptAnswer(JSON.parse(JSON.stringify(answerOf(memory, 'q1', start + 20 * HOUR))))!;
    expect(withAnswer(undefined, 'q1', typed, start + 22 * HOUR).drafts.get('q1')!.images).toEqual(['uploads/store-b.png']);
    expect(withAnswer(undefined, 'q1', typed, start + 24 * HOUR).drafts.get('q1')).toEqual({ ...DRAFT, images: [] });
  });

  it('is left alone by another tab on the same sheet and task, and no tab writes one again after a sign-out', () => {
    const at = browser();
    const [one, two] = [at.page('org/one').places, at.page('org/one').places];
    const task = `${M}/t1`;
    one.rememberSheet(M, S, (memory) => ({ ...memory, drafts: new Map([['q1', DRAFT]]) }));
    one.rememberBoard((memory) => ({ ...memory, tasks: { [task]: { ...taskMemory(memory, task), note: 'Half a sen' } } }));
    // the second tab, open since before: it marks what it saw, and answers another question
    two.rememberBoard((memory) => ({ ...memory, tasks: { [task]: taskMemory(memory, task) } }));
    one.rememberSheet(M, S, (memory) => ({ ...memory, seen: new Map([['q1', 1]]) }));
    const three = at.page('org/one').places; // open since the first words, when the question is revised
    one.rememberSheet(M, S, (memory) => ({ ...memory, drafts: new Map([['q1', { ...DRAFT, text: 'nearer, and calmer' }]]) }));
    three.rememberSheet(M, S, (memory) => ({ ...memory, seen: new Map([['q1', 1]]), marked: new Set(['q1']) }));
    two.rememberSheet(M, S, (memory) => ({ ...memory, seen: new Map([['q1', 1], ['q2', 1]]) }));
    two.rememberSheet(M, S, (memory) => ({ ...memory, drafts: new Map([['q2', { ...DRAFT, text: 'further' }]]) }));
    const again = at.page('org/one').places;
    expect([...again.sheetMemory(M, S).drafts].map(([id, { text }]) => [id, text]).sort()).toEqual([['q1', 'nearer, and calmer'], ['q2', 'further']]);
    expect(taskMemory(again.boardMemory(), task).note).toBe('Half a sen');
    at.drafts.drop();
    two.rememberSheet(M, S, (memory) => ({ ...memory, drafts: new Map([['q2', { ...DRAFT, text: 'further still' }]]) }));
    expect(at.page('org/one').places.sheetMemory(M, S).drafts.size).toBe(0);
  });
});
