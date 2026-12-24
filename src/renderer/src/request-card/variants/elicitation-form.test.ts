import { describe, expect, it } from 'vitest';
import { elicitationForm, formContent } from './elicitation-form';

describe('elicitation form from requested_schema', () => {
  it('maps numbers, integers, booleans and enums, and leaves empty optional fields out', () => {
    const form = elicitationForm({
      type: 'object',
      properties: { n: { type: 'number' }, i: { type: 'integer', title: 'Count' }, b: { type: 'boolean', description: 'Tick it' }, e: { type: 'string', enum: ['a', 'b'] } },
      required: ['i'],
    });
    if (!form.ok) throw new Error('supported');
    expect(form.fields.map((f) => [f.name, f.kind, f.required])).toEqual([
      ['n', 'number', false],
      ['i', 'integer', true],
      ['b', 'boolean', false],
      ['e', 'enum', false],
    ]);
    expect(form.fields[3].options).toEqual(['a', 'b']);
    expect(formContent(form.fields, { i: '2.5' })).toEqual({ ok: false, field: 'Count', problem: 'must be a whole number' });
    expect(formContent(form.fields, { n: '1.5', i: '3', b: true, e: 'b' })).toEqual({ ok: true, content: { n: 1.5, i: 3, b: true, e: 'b' } });
    expect(formContent(form.fields, { i: '3' })).toEqual({ ok: true, content: { i: 3 } });
  });
});
