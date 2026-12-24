// The terminal's "Attach selection to chat" (UX wave U6b-5a, M2; decisions 6, 10 and 11, P8; card K4 as answered): what
// it attaches (the selection unchanged; with nothing selected, from the chord only, what the screen shows), the one line
// an outcome says, and the action's handler, registered exactly while a terminal holds the keyboard. The hand-over
// itself is `composer/attach-pasted.test.tsx`'s.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import { at, OTHER_MACHINE } from '../../../../../test/support/machine';
import { isActionEnabled, runAction } from '../../keymap/actions-runtime';
import { useMachines } from '../../stores/machines';
import { useNotices } from '../../stores/notices';
import { useSessions } from '../../stores/sessions';
import type { AttachOutcome } from '../../composer/attach-pasted';

const attached = vi.hoisted(() => ({ answer: { kind: 'added' } as unknown, calls: [] as [string, string][] }));
vi.mock('../../composer/attach-pasted', () => ({
  attachPasted: vi.fn(async (session: string, text: string) => {
    attached.calls.push([session, text]);
    return attached.answer;
  }),
}));
const terminal = vi.hoisted(() => ({ selection: '', screen: '', focused: null as string | null, container: null as HTMLElement | null, session: '' }));
vi.mock('../../terminal/registry', () => ({
  terminals: {
    get: (id: string) => ({
      info: { id, appSessionId: terminal.session },
      container: terminal.container,
      renderer: { hasSelection: () => terminal.selection !== '', getSelection: () => terminal.selection, screenText: () => terminal.screen },
    }),
    focused: () => (terminal.focused === null ? null : { info: { id: terminal.focused, appSessionId: terminal.session }, container: terminal.container }),
  },
}));

const { attachFromTerminal, attachText, connectTerminalAttach } = await import('./attach');

const HERE = at('app-here' as AppSessionId);
const THERE = addressOf(OTHER_MACHINE, 'app-there' as AppSessionId);
const lines = () => useNotices.getState().notices.map((notice) => ({ level: notice.level, text: notice.text }));
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  useNotices.setState({ notices: [] });
  attached.calls = [];
  attached.answer = { kind: 'added' };
  Object.assign(terminal, { selection: '', screen: '', focused: null, container: null, session: HERE });
  useSessions.setState({ records: new Map([[HERE, { appId: HERE, title: { text: 'Fix the importer' } } as never], [THERE, { appId: THERE, title: { text: 'Quarterly numbers' } } as never]]) });
  useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'studio', local: false, state: 'up', since: '2026-11-17T10:00:00.000Z', generation: 1, carrier: 'relay' }]);
});
afterEach(() => {
  useSessions.setState({ records: new Map() });
  document.body.replaceChildren();
});

describe('what is attached', () => {
  it('is the selection as the terminal gives it, unchanged, from the menu and from the chord', async () => {
    terminal.selection = '  $ npm test\n  3 failed  ';
    terminal.screen = 'the whole screen';
    await attachFromTerminal('t1' as never, 'menu');
    await attachFromTerminal('t1' as never, 'chord');
    expect(attached.calls).toEqual([[HERE, '  $ npm test\n  3 failed  '], [HERE, '  $ npm test\n  3 failed  ']]);
  });

  it('with nothing selected is what the screen shows, from the chord only; a blank screen attaches nothing and says so', async () => {
    terminal.screen = 'prompt $ ls\nREADME.md';
    await attachFromTerminal('t1' as never, 'chord');
    expect(attached.calls).toEqual([[HERE, 'prompt $ ls\nREADME.md']]);
    attached.calls = [];
    useNotices.setState({ notices: [] });
    await attachFromTerminal('t1' as never, 'menu'); // the menu's item is disabled with no selection: nothing to read
    terminal.screen = '   ';
    await attachFromTerminal('t1' as never, 'chord');
    expect(attached.calls).toEqual([]);
    expect(lines()).toEqual([
      { level: 'warning', text: 'Nothing on this terminal\'s screen to attach.' },
      { level: 'warning', text: 'Nothing on this terminal\'s screen to attach.' },
    ]);
  });
});

// The terminal's menu reads the selection and its session at the press and hands them over (Decision Log 20).
describe('text the menu read at the press', () => {
  it('goes to the session it names, as given, whatever that terminal now shows; blank text attaches nothing and says so', async () => {
    terminal.selection = 'selected since';
    terminal.screen = 'the screen since';
    await attachText(THERE, ' 3 failed\n');
    await attachText(HERE, '  ');
    expect(attached.calls).toEqual([[THERE, ' 3 failed\n']]);
    expect(lines()).toEqual([
      { level: 'info', text: 'Added to Quarterly numbers' },
      { level: 'warning', text: 'Nothing on this terminal\'s screen to attach.' },
    ]);
  });
});

describe('the line an outcome says', () => {
  it('says it could not confirm, and never "Not added"', async () => {
    attached.answer = { kind: 'unconfirmed' } satisfies AttachOutcome;
    terminal.selection = 'picked';
    await attachFromTerminal('t1' as never, 'menu');
    const said = lines();
    expect(said).toEqual([{ level: 'warning', text: 'MAWS could not confirm that the selection was added to Fix the importer. Open it to look before attaching again.' }]);
    expect(said[0]!.text).not.toContain('Not added');
  });
});

// P8: the action has a handler exactly while a terminal holds the keyboard, so the palette never lists it to do nothing.
describe('the handler of terminal.attachSelection', () => {
  it('is registered while a terminal holds the keyboard and at no other time, and attaches that terminal’s screen', async () => {
    const container = document.createElement('div');
    const helper = document.createElement('textarea'); // where xterm puts focus
    container.append(helper);
    const field = document.createElement('input');
    document.body.append(container, field);
    terminal.container = container;
    const disconnect = connectTerminalAttach();
    expect(isActionEnabled('terminal.attachSelection')).toBe(false);

    terminal.focused = 't7';
    helper.focus();
    await settled();
    expect(isActionEnabled('terminal.attachSelection')).toBe(true);
    terminal.screen = 'on the screen';
    runAction('terminal.attachSelection');
    await settled();
    expect(attached.calls).toEqual([[HERE, 'on the screen']]);

    terminal.focused = null;
    field.focus();
    await settled();
    expect(isActionEnabled('terminal.attachSelection')).toBe(false);

    terminal.focused = 't7';
    helper.focus();
    await settled();
    expect(isActionEnabled('terminal.attachSelection')).toBe(true);
    disconnect();
    expect(isActionEnabled('terminal.attachSelection')).toBe(false);
  });
});
