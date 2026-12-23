// Ticket 733a (docs/doperpowers/plans/2026-11-17-ticket-733a-composed-forms.md, Design 4; acceptance 7): a session named
// by its first prompt names a plan prompt by the plan's first words, its segment's opening tag line taken out, also where
// the summary's cap of 200 characters cut the segment.
import { describe, expect, it } from 'vitest';
import { planPrompt } from '@shared/engine/host-prompts';
import { pinPlanPrompt } from '../../../test/support/pin-forms';
import { cutPrompt, promptTitle } from './sessions';

const title = (prompt: string) => cutPrompt(promptTitle(prompt)!);

describe('a composed form’s title', () => {
  const plan = 'Rename the export column, then update every caller and run the tests.\n'.repeat(5);

  it('a plan prompt reads the plan’s first words, whole and cut at 200 characters, as the pin’s plan prompt did', () => {
    const sent = planPrompt(plan, 'a1b2');
    expect(title(sent)).toBe('Implement this plan: Rename the export');
    expect(title(sent.slice(0, 200))).toBe('Implement this plan: Rename the export');
    expect(title(sent)).toBe(title(pinPlanPrompt(plan)));
    // the control: a pasted block in a person's prompt still titles as its placeholder
    expect(title(`Review this\n\n<pasted_content id="ab12">\nline one\n</pasted_content id="ab12">\n`)).toBe('Review this [Pasted text #1 +1 lines]');
  });
});
