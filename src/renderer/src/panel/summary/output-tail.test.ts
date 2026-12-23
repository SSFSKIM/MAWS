import { expect, it } from 'vitest';
import { lastLines, tailOfView } from './output-tail';

it('the end of an output as a terminal would leave it: a line written over keeps its last writing', () => {
  expect(lastLines('one\ntwo\r\n10%\r50%\r100%\n\n')).toBe('one\ntwo\n100%');
  expect(lastLines(Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n'), 2)).toBe('line 28\nline 29');
  expect(lastLines('\u001b[32mok\u001b[0m\n')).toBe('ok');
});

it('each answer of another machine has its own words', () => {
  expect(tailOfView(undefined)).toEqual({ phase: 'reading' });
  expect(tailOfView({ phase: 'missing', path: null })).toEqual({ phase: 'unnamed' });
  expect(tailOfView({ phase: 'missing', path: '/tmp/x' })).toEqual({ phase: 'gone' });
  expect(tailOfView({ phase: 'refused', path: '/tmp/x', reason: 'not a task file' })).toEqual({ phase: 'failed', reason: 'not a task file' });
});
