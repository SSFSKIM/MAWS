import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { TabDebugger } from './debugger';
import { attachInputSeams, FROM_DEBUGGER, TabInputSeam } from './input';
import { permissionGranted } from './permissions';
import { decideWindowOpen } from './window-open';
import type { TabEntry } from './tabs';

// E4-0's recordings (`spikes/browser-probe/results/pass2/input.json`, `input2.json`; findings-pass2.txt:72-170): every
// hook's events as main saw them, with the CDP commands' send and reply times, on one relative clock per phase.
const pass2 = (name: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`../../../spikes/browser-probe/results/pass2/${name}`, import.meta.url)), 'utf8'));
const run1 = pass2('input.json') as { meta: { electron: string }; input: { phases: Phase[] } };
const run2 = pass2('input2.json') as { meta: { electron: string }; input2: { phases: (Phase & { attributedEvents: { type: string; attributed: 'agent' | 'human' }[] })[] } };

interface Recorded {
  at: number;
  type: string;
  _modifiers?: number;
}
interface Phase {
  label: string;
  commands?: { method?: string; type: string; sendRel: number; replyRel: number }[];
  inputEvents?: Recorded[];
  beforeInputEvents?: Recorded[];
  beforeMouseEvents?: Recorded[];
}

const phase = (phases: Phase[], label: string) => phases.find((p) => p.label.startsWith(label))!;

// webContents.debugger, attached, whose every command waits for the replay to reply.
function fakeDebugger() {
  const dbg = Object.assign(new EventEmitter(), {
    attached: false,
    pending: [] as { params: { type?: string }; resolve(value: unknown): void }[],
    attach() {
      dbg.attached = true;
    },
    detach() {
      dbg.attached = false;
    },
    isAttached: () => dbg.attached,
    sendCommand(method: string, params: { type?: string }) {
      if (method === 'Page.getFrameTree') return Promise.resolve({ frameTree: { frame: { id: 'F' } } });
      return new Promise((resolve) => dbg.pending.push({ params, resolve }));
    },
  });
  return dbg;
}

// A tab entry as the seams see it: its view's webContents (the three hooks), its debugger and its input seam.
async function tabWithSeams(now = () => 0) {
  const webContents = Object.assign(new EventEmitter(), { debugger: fakeDebugger(), isDestroyed: () => false });
  const tabDebugger = new TabDebugger(webContents as never);
  await tabDebugger.attach();
  const entry = { view: { webContents }, debugger: tabDebugger, input: new TabInputSeam() } as unknown as TabEntry;
  attachInputSeams(entry, now);
  return { entry, webContents, tabDebugger };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

// Replays one recorded phase in its own time order: each command sent through the TabDebugger (so it enters the
// in-flight table) and replied to, each event raised on its hook. On a tie the send goes first and the reply last.
// Answers each attribution as `kind/source`, or with `typed` as `<the event's type> kind/source`.
async function replay(recorded: Phase, typed = false): Promise<string[]> {
  const tab = await tabWithSeams();
  let raised = '';
  const attributed: string[] = [];
  tab.entry.input.on((emission) => attributed.push(`${typed ? `${raised} ` : ''}${emission.kind}/${emission.source}`));
  type Step = { at: number; rank: number; run(): void | Promise<void> };
  const steps: Step[] = [];
  const replies = new Map<number, () => void>();
  (recorded.commands ?? []).forEach((command, index) => {
    steps.push({
      at: command.sendRel,
      rank: 0,
      run: () => {
        void tab.tabDebugger.send(command.method ?? 'Input.dispatchMouseEvent', { type: command.type });
        // the command waits in the fake until its reply step
        const pending = (tab.webContents.debugger as ReturnType<typeof fakeDebugger>).pending.at(-1)!;
        replies.set(index, () => pending.resolve({}));
      },
    });
    steps.push({
      at: command.replyRel,
      rank: 2,
      run: async () => {
        replies.get(index)!();
        await settle();
      },
    });
  });
  const raise = (hook: string, events: Recorded[] | undefined) => {
    for (const event of events ?? []) {
      steps.push({
        at: event.at,
        rank: 1,
        run: () => {
          raised = event.type;
          tab.webContents.emit(hook, {}, event);
        },
      });
    }
  };
  raise('input-event', recorded.inputEvents);
  raise('before-input-event', recorded.beforeInputEvents);
  raise('before-mouse-event', recorded.beforeMouseEvents);
  steps.sort((a, b) => a.at - b.at || a.rank - b.rank);
  for (const step of steps) await step.run();
  return attributed;
}

describe('the input seams over E4-0\'s recordings (findings-pass2.txt:72-170)', () => {
  const phases = run1.input.phases;

  it('a native key on both hooks counts once, as the human\'s', async () => {
    expect(await replay(phase(phases, 'sendInputEvent key d'))).toEqual(['key/human']);
  });

  it('CDP keys carry bit 23 and are the agent\'s, one per key press', async () => {
    expect(await replay(phase(phases, 'playwright keyboard.press a'))).toEqual(['key/agent']);
    expect(await replay(phase(phases, 'playwright keyboard.type bc'))).toEqual(['key/agent', 'key/agent']);
    expect(await replay(phase(phases, 'playwright locator.fill'))).toEqual([]); // Input.insertText raises no input event
  });

  it('a CDP wheel is the agent\'s and a human wheel the human\'s; derived gestures are nothing', async () => {
    expect(await replay(phase(phases, 'playwright mouse.wheel'))).toEqual(['wheel/agent', 'wheel/agent']);
    expect(await replay(phase(phases, 'sendInputEvent mouseWheel'))).toEqual(['wheel/human', 'wheel/human']);
  });

  // E4-0 classified with a 0.05 ms tolerance on each window over two clocks up to 0.25 ms apart, so where two events of
  // one type fall inside one window, which of them takes the slot can differ from a replay in recorded order; what the
  // rule promises, and what is compared, is how many events of each type go to each side (so exactly one human press in
  // each collision).
  it('mouse buttons go to each side as E4-0 attributed them, in every run-two phase: agent, human, iframe, zoom, both collisions', async () => {
    for (const recorded of run2.input2.phases) {
      const buttons = recorded.attributedEvents.filter((e) => e.type === 'mouseDown' || e.type === 'mouseUp').map((e) => `${e.type} mouse/${e.attributed}`);
      const keys = (recorded.beforeInputEvents ?? []).filter((e) => e.type === 'keyDown').map(() => 'keyDown key/human');
      const emitted = await replay(recorded, true);
      expect({ label: recorded.label, emitted: emitted.sort() }).toEqual({ label: recorded.label, emitted: [...buttons, ...keys].sort() });
    }
  });

  it('the bit is pinned to the Electron the recordings were made on: an upgrade fails here until E4-0\'s probe is re-run', () => {
    const installed = JSON.parse(readFileSync(fileURLToPath(new URL('../../../node_modules/electron/package.json', import.meta.url)), 'utf8')) as { version: string };
    expect(run1.meta.electron).toBe(installed.version);
    expect(run2.meta.electron).toBe(installed.version);
    expect(FROM_DEBUGGER).toBe(8388608); // WebInputEvent::kFromDebugger, 1 << 23, at Chromium 152.0.7977.130
    const agentKey = phase(run1.input.phases, 'playwright keyboard.press a').inputEvents![0]!;
    expect(agentKey._modifiers! & FROM_DEBUGGER).toBe(FROM_DEBUGGER);
  });
});

describe('TabInputSeam and attachInputSeams', () => {
  it('a human wheel opens neither gate; a human press opens both, an agent press only window.open (Decision Log 45)', async () => {
    let clock = 1000;
    const tab = await tabWithSeams(() => clock);
    const gates = () => ({
      clipboard: permissionGranted('clipboard-sanitized-write', { control: 'idle' }, tab.entry.input, clock),
      windowOpen: decideWindowOpen({ url: 'https://a.test/', disposition: 'foreground-tab', now: clock, lastActivationAt: tab.entry.input.lastActivationAt, recentOpens: [], linkTarget: 'in-app', hasRoom: true }).action,
    });
    tab.webContents.emit('input-event', {}, { type: 'mouseWheel', _modifiers: 0 });
    expect(gates()).toEqual({ clipboard: false, windowOpen: 'deny' });
    tab.webContents.emit('input-event', {}, { type: 'keyDown', _modifiers: FROM_DEBUGGER });
    expect(gates()).toEqual({ clipboard: false, windowOpen: 'adopt' });
    clock += 10_000;
    tab.webContents.emit('before-input-event', {}, { type: 'keyDown' });
    expect(gates()).toEqual({ clipboard: true, windowOpen: 'adopt' });
  });

  // E11 (tracker row E4a "activation gates count taken chords and Esc")
  it('⌘F or Esc in a page is input for the hand-back but opens neither gate', async () => {
    const clock = 1000;
    const tab = await tabWithSeams(() => clock);
    const gates = () => ({
      clipboard: permissionGranted('clipboard-sanitized-write', { control: 'idle' }, tab.entry.input, clock),
      windowOpen: decideWindowOpen({ url: 'https://a.test/', disposition: 'foreground-tab', now: clock, lastActivationAt: tab.entry.input.lastActivationAt, recentOpens: [], linkTarget: 'in-app', hasRoom: true }).action,
    });
    tab.webContents.emit('before-input-event', {}, { type: 'keyDown', key: 'f', meta: true, control: false, alt: false, shift: false });
    tab.webContents.emit('before-input-event', {}, { type: 'keyDown', key: 'Escape', meta: false, control: false, alt: false, shift: false });
    expect(tab.entry.input).toMatchObject({ lastHumanAt: 1000, lastHumanActivationAt: null, lastActivationAt: null });
    expect(gates()).toEqual({ clipboard: false, windowOpen: 'deny' });
    tab.webContents.emit('before-input-event', {}, { type: 'keyDown', key: 'v', meta: true, control: false, alt: false, shift: false });
    expect(gates()).toEqual({ clipboard: true, windowOpen: 'adopt' });
  });
});
