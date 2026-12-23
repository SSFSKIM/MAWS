// The toolbar's Mode chip names no mode at all where nothing reports one (a terminal session driven through its bridge: the O9 sitting, where a
// session the owner had switched to Manual read Auto).
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { MODE_OPTIONS, type ModeBinding } from '../../statusline';
import { resetComposerStore } from '../../stores/composer';
import { accessibleDescription } from '../../test-support/accessible-text';
import { ModeChip } from './ModeChip';

afterEach(() => {
  cleanup();
  resetComposerStore();
});

const A = 'app-a' as AppSessionId;

const binding = (over: Partial<ModeBinding> = {}): ModeBinding => ({
  value: null, options: MODE_OPTIONS.map((o) => o.mode), disabled: null, refusal: null, autoUnavailable: null, set: async () => ({ ok: true }), ...over,
});
const chip = () => screen.getByRole('button', { name: /^Permission mode/ });

describe('the Mode chip', () => {
  it('names no mode where none is reported, its reason on the chip', () => {
    render(<ModeChip appSessionId={A} binding={binding({ unreported: true, disabled: 'Not reported by the terminal session: its mode is changed in the terminal' })} />);
    expect(chip().getAttribute('aria-label')).toBe('Permission mode not reported');
    expect(chip().textContent).not.toMatch(/Auto|Manual|Plan|Accept|Bypass|Don/);
    expect(chip().textContent).toContain('Mode');
    expect(accessibleDescription(chip())).toBe('Not reported by the terminal session: its mode is changed in the terminal');
  });
});
