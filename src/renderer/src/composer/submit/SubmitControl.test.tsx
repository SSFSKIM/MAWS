// The submit button of a driven session (P5 O9 M5): Send and Stop each drawn from the port's own capability, an
// unavailable one disabled in place with its reason, as the composer passes them (`Composer.tsx`'s `driven`).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { fakeClient } from '../../../../../test/support/fake-client';
import { at } from '../../../../../test/support/machine';
import { laneAState, LIVE_OPS } from '../../lane-a/test-support/lane-a-state';
import { laneAControls } from '../../session/controls/lane-a';
import { accessibleDescription } from '../../test-support/accessible-text';
import { SubmitControl } from './SubmitControl';
import { submitState } from './submit-state';

const A = at('app-a') as AppSessionId;

afterEach(() => cleanup());

// What the tooltip says once the button holds focus (ticket 815: a Tip, which focus opens)
function tooltipOf(button: HTMLButtonElement): string | null {
  act(() => button.focus());
  const text = screen.queryByRole('tooltip')?.textContent ?? null;
  act(() => button.blur());
  return text;
}

describe('the submit button of a driven session', () => {
  it('is Stop, greyed with its reason, while a turn runs on a bridge that can’t interrupt; it keeps Tab and its press does nothing', () => {
    const onPrimary = vi.fn();
    const controls = laneAControls(laneAState(A, { ops: LIVE_OPS.filter((op) => op !== 'interrupt'), turn: { running: true, unknown: false } }), null, { appSessionId: A, client: fakeClient().client });
    const decision = submitState({ status: null, intent: null, queue: { entries: [], paused: false }, empty: true, mode: 'send', availability: 'foreign_held', heldBy: 'terminal · 42', driven: { running: true, send: controls.capability('send'), stop: controls.capability('interrupt') } });
    render(<SubmitControl decision={decision} onPrimary={onPrimary} />);
    const stop = screen.getByRole('button') as HTMLButtonElement;
    expect([stop.textContent, stop.disabled, stop.getAttribute('aria-disabled'), accessibleDescription(stop)]).toEqual(['Stop', false, 'true', 'Not in this session’s sminos (1.25.0)']);
    expect(tooltipOf(stop)).toBe('Not in this session’s sminos (1.25.0)');
    fireEvent.click(stop);
    expect(onPrimary).not.toHaveBeenCalled();
  });
});
