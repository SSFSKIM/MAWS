// The step-up sheet (P5 O7 M2, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, Interfaces §P; P5 Decision Log
// 126): before Touch ID, a sheet on the window shows the action's full text, one field per line, with Continue and
// Cancel; Cancel resolves `cancelled` and never prompts; Continue prompts with the summary. The harness's
// confirmation (MAWS_E2E_STEP_UP=accept) stands in for the person in an unpackaged e2e run only. Electron's dialog and
// Touch ID are fakes here: nothing raises a sheet or a system prompt.
import type { BrowserWindow, MessageBoxOptions, MessageBoxReturnValue } from 'electron';
import { describe, expect, it, vi } from 'vitest';

// step-up.ts reads Electron's systemPreferences at its top; no test here reaches it (every confirmation is injected).
vi.mock('electron', () => ({ systemPreferences: { promptTouchID: () => Promise.reject(new Error('the real Touch ID in a test')) } }));

import { harnessConfirmation, sheetConfirmation } from './step-up-sheet';
import type { Confirm, StepUpPrompt } from './step-up';

const WINDOW = { id: 7 } as unknown as BrowserWindow;
const PROMPT: StepUpPrompt = { summary: 'Start a terminal session on mini', text: 'Action: sminos.spawn\nMachine: mini (mref-test-0000001)\nbrief: "fix the tests"' };

/** A sheet answered with `response` (0 Continue, 1 Cancel), and Touch ID answered `touchID`; every step in `seen`. */
function harness(response: number, options: { touchID?: Awaited<ReturnType<Confirm>> } = {}) {
  const seen: Array<['sheet', BrowserWindow | null, MessageBoxOptions] | ['touch-id', StepUpPrompt]> = [];
  const showMessageBox = ((...args: [BrowserWindow, MessageBoxOptions] | [MessageBoxOptions]) => {
    const [window, box] = args.length === 2 ? args : [null, args[0]];
    seen.push(['sheet', window, box]);
    return Promise.resolve({ response, checkboxChecked: false } satisfies MessageBoxReturnValue);
  }) as Parameters<typeof sheetConfirmation>[0]['dialog']['showMessageBox'];
  const prompt: Confirm = async (shown) => {
    seen.push(['touch-id', shown]);
    return options.touchID ?? { ok: true };
  };
  const confirm = sheetConfirmation({ window: () => WINDOW, dialog: { showMessageBox }, prompt });
  return { confirm, seen };
}

describe('the step-up sheet', () => {
  it('shows the full text on the window, with Continue and Cancel, before any Touch ID', async () => {
    const h = harness(0);
    expect(await h.confirm(PROMPT)).toEqual({ ok: true });
    expect(h.seen).toEqual([
      ['sheet', WINDOW, { type: 'question', message: PROMPT.summary, detail: PROMPT.text, buttons: ['Continue', 'Cancel'], defaultId: 0, cancelId: 1 }],
      ['touch-id', PROMPT],
    ]);
  });

  it('never prompts Touch ID when the person cancels at the sheet', async () => {
    const h = harness(1);
    expect(await h.confirm(PROMPT)).toEqual({ ok: false, reason: 'cancelled' });
    expect(h.seen.map(([step]) => step)).toEqual(['sheet']);
  });

  it('takes Touch ID’s refusal after Continue as the answer', async () => {
    const h = harness(0, { touchID: { ok: false, reason: 'cancelled' } });
    expect(await h.confirm(PROMPT)).toEqual({ ok: false, reason: 'cancelled' });
    expect(h.seen.map(([step]) => step)).toEqual(['sheet', 'touch-id']);
  });
});

describe('the harness’s confirmation', () => {
  const E2E = { MAWS_E2E: '1', MAWS_E2E_STEP_UP: 'accept' };

  it('is refused outside MAWS_E2E, in a packaged build, and without MAWS_E2E_STEP_UP=accept', () => {
    expect(harnessConfirmation({ MAWS_E2E_STEP_UP: 'accept' }, false)).toBeNull();
    expect(harnessConfirmation({ ...E2E, MAWS_E2E: 'true' }, false)).toBeNull();
    expect(harnessConfirmation(E2E, true)).toBeNull();
    expect(harnessConfirmation({ MAWS_E2E: '1' }, false)).toBeNull();
    expect(harnessConfirmation({ ...E2E, MAWS_E2E_STEP_UP: 'cancel' }, false)).toBeNull();
  });
});
