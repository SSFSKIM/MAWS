// UX wave U6b-5b (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5b-zoom.md, M2; S3; decisions 23 to 29 and 34): the
// window's zoom in main. The command's order and the stored key's reading, a write that fails on the real layout store,
// the factor a window is made at, and decision 27's rectangle.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { WebContents } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { atomicWriteFileSync } from '@shared/fs/atomic-write';
import { LayoutFileStore } from './layout/store';
import { openAt, readFactor, startZoom, toPoints, trafficLightsAt, zoomOf, type ZoomWindow } from './zoom';

vi.mock('./ipc/router', () => ({ registerMainHandler: () => {} })); // the store module's own handlers, unused here

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maws-zoom-'));
  file = join(dir, 'layout.json');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

// Decision 27: each edge times the factor and rounded to a point, the size the difference, so two rectangles that touch
// in CSS pixels touch in points
describe('toPoints', () => {
  // the pane's rectangle in CSS pixels as main received it on the Mac, and the view's bounds that should have followed
  it('at 1.25 places the Mac’s pane edge by edge', () => {
    expect(toPoints({ x: 415, y: 158, width: 602, height: 491 }, 1.25)).toEqual({ x: 519, y: 198, width: 752, height: 613 });
  });
});

// ---- the command ---------------------------------------------------------------------------------------------------------

type Calls = string[];
class FakeWindow implements ZoomWindow {
  destroyed = false;
  readonly page: { setZoomFactor(factor: number): void; isDestroyed(): boolean };
  readonly webContents: ZoomWindow['webContents'];
  readonly contentView: { children: { webContents?: unknown }[] } = { children: [] };
  lights: { x: number; y: number } | null = null;
  constructor(
    readonly name: string,
    private readonly calls: Calls,
  ) {
    this.page = { setZoomFactor: (factor) => void calls.push(`${name} zoom ${factor}`), isDestroyed: () => false };
    this.webContents = this.page as unknown as ZoomWindow['webContents'];
  }
  isDestroyed = () => this.destroyed;
  setWindowButtonPosition(position: { x: number; y: number }) {
    this.lights = position;
    this.calls.push(`${this.name} lights ${position.y}`);
  }
}

function harness({ layout = new LayoutFileStore(file) }: { layout?: LayoutFileStore } = {}) {
  const calls: Calls = [];
  const windows = [new FakeWindow('w1', calls), new FakeWindow('w2', calls)];
  const handlers = new Map<string, (input: unknown) => unknown>();
  startZoom({
    layout,
    windows: () => windows,
    placeAgain: (win) => void calls.push(`${(win as FakeWindow).name} placed`),
    emit: (name, payload) => void calls.push(`emit ${name} ${payload.factor}`),
    register: ((name: string, handler: (input: unknown) => unknown) => void handlers.set(name, handler)) as never,
  });
  const zoom = (to: 'in' | 'out' | 'actual' | 'current') => handlers.get('layout.zoom')!({ to }) as { factor: number };
  return { layout, windows, calls, zoom };
}

// A layout store whose writer fails the next `fails` writes (finding 7: the real store, a writer the test gives it).
function failingStore() {
  const writer = { fails: 0 };
  const layout = new LayoutFileStore(file, (target, text) => {
    if (writer.fails > 0) {
      writer.fails--;
      throw Object.assign(new Error('EIO: i/o error, write'), { code: 'EIO' });
    }
    atomicWriteFileSync(target, text);
  });
  return { writer, layout };
}
const onDisk = () => JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;

describe('layout.zoom (S3)', () => {
  it('publishes a change and removes the key at 100 %', () => {
    const h = harness();
    expect(h.zoom('in')).toEqual({ factor: 1.1 });
    expect(h.zoom('in')).toEqual({ factor: 1.25 });
    expect(onDisk()['window.zoom']).toEqual({ version: 1, factor: 1.25 }); // the control: the same read finds the key
    expect(h.zoom('actual')).toEqual({ factor: 1 });
    expect(h.layout.get('window.zoom')).toBeNull();
    expect('window.zoom' in onDisk()).toBe(false);
  });

  it('applies a change in S3’s order to every window, and a press that changes nothing does nothing', () => {
    const h = harness();
    h.zoom('out');
    expect(h.calls).toEqual(['w1 zoom 0.9', 'w2 zoom 0.9', 'w1 lights 13', 'w1 placed', 'w2 lights 13', 'w2 placed', 'emit layout.zoomChanged 0.9']);
    expect(h.windows.map((w) => w.lights)).toEqual([trafficLightsAt(0.9), trafficLightsAt(0.9)]);
    h.calls.length = 0;
    expect(h.zoom('current')).toEqual({ factor: 0.9 });
    expect(h.zoom('actual')).toEqual({ factor: 1 });
    expect(h.zoom('actual')).toEqual({ factor: 1 });
    expect(h.calls.filter((call) => call.startsWith('emit'))).toEqual(['emit layout.zoomChanged 1']);
  });

  it('takes two presses in order, and holds the factor to its bounds', () => {
    const h = harness();
    for (let i = 0; i < 12; i++) h.zoom('in');
    expect(h.zoom('in')).toEqual({ factor: 2 });
    expect(h.calls.filter((call) => call.startsWith('emit')).map((call) => Number(call.split(' ')[2]))).toEqual([1.1, 1.25, 1.5, 1.75, 2]);
  });

  it('reads an invalid stored value as 100 %, and leaves it as found until a change', () => {
    writeFileSync(file, JSON.stringify({ 'window.zoom': { version: 1, factor: 9 }, regions: { width: 240 } }));
    const h = harness();
    expect(h.zoom('current')).toEqual({ factor: 1 });
    expect(h.zoom('actual')).toEqual({ factor: 1 });
    expect(onDisk()['window.zoom']).toEqual({ version: 1, factor: 9 });
    expect(h.calls).toEqual([]);
    expect(h.zoom('in')).toEqual({ factor: 1.1 });
    expect(onDisk()).toEqual({ 'window.zoom': { version: 1, factor: 1.1 }, regions: { width: 240 } });
  });
});

// Finding 7: after a failed write the store, the file, the next window and the next press all have the factor from before
describe('layout.zoom when the key cannot be written', () => {
  it('Zoom In from 125 %: answers the error, and changes nothing anywhere', () => {
    writeFileSync(file, JSON.stringify({ 'window.zoom': { version: 1, factor: 1.25 } }));
    const { writer, layout } = failingStore();
    const h = harness({ layout });
    writer.fails = 1;
    expect(() => h.zoom('in')).toThrow(/EIO/);
    expect(h.calls).toEqual([]); // steps 3 to 5: no window zoomed, nothing placed, no event
    expect(readFactor(layout.get('window.zoom'))).toBe(1.25);
    layout.set('regions', { width: 260 }); // an unrelated write afterwards
    expect(readFactor(onDisk()['window.zoom'])).toBe(1.25);
    expect(openAt()).toEqual({ zoomMode: 'isolated', zoomFactor: 1.25 }); // a window made afterwards
    expect(h.zoom('in')).toEqual({ factor: 1.5 }); // the next press steps from the old factor, and not past it
    expect(readFactor(onDisk()['window.zoom'])).toBe(1.5); // the control: a write that succeeds is read back
  });
});

describe('zoomOf', () => {
  it('is the app window’s factor for its own page and for a view attached to it, and 1 for any other contents', () => {
    const h = harness();
    const view = { webContents: { id: 'a tab' } };
    h.windows[0]!.contentView.children.push(view);
    h.zoom('in');
    h.zoom('in');
    expect(zoomOf(h.windows[0]!.webContents as unknown as WebContents)).toBe(1.25);
    expect(zoomOf(view.webContents as unknown as WebContents)).toBe(1.25);
    expect(zoomOf({ id: 'a capture window' } as unknown as WebContents)).toBe(1);
  });
});
