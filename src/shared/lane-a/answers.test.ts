// Lane A's answer mapping (P5 O9 Interfaces §D), past what src/services/lane-a/decisions.test.ts drives through it.
import { expect, it } from 'vitest';
import { answerIntent } from './answers';

// UX wave U1a §F: the bridge carries allow and deny, never a mode
it('refuses a plan’s answer that chooses a mode, which would be lost on the way', () => {
  const raised = { request: 'toolu_p', tool: 'ExitPlanMode', input: { plan: 'do it' } };
  expect(answerIntent({ raised, answer: { kind: 'plan', outcome: 'implement', feedback: null, mode: 'acceptEdits' }, controls: {} })).toMatchObject({ ok: false, code: 'unsupported' });
});
