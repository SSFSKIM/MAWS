// The import's one logger (E4b Design §16; Decision Log 17): typed events formatted without a value, messages redacted.
// That nothing else under src/main/browser/import/ calls console is eslint.config.js's rule.
import { describe, expect, it } from 'vitest';
import { formatImportLog, redactMessage, type ImportLogEvent } from './log';

const SECRET = 'e4b-sentinel-cookie-0123456789abcdef';

describe('formatImportLog', () => {
  it('cannot print a value through a field meant for a code, a host or an id', () => {
    const events: ImportLogEvent[] = [
      { kind: 'skip', category: 'cookies', reason: `wrongKey ${SECRET}` as 'wrongKey', host: `example.test/${SECRET}` },
      { kind: 'extension', id: SECRET, status: 'loaded' },
      { kind: 'error', where: `x ${SECRET}`, code: `E ${SECRET}`, message: `failed https://example.test/${SECRET}?value=${SECRET}` },
      { kind: 'phase', importId: SECRET, phase: 'history', done: 1, total: 2 },
      { kind: 'popupRefused', id: SECRET, reason: `scheme ${SECRET}` as 'scheme', scheme: `https://example.test/${SECRET}` }, // cua #90
    ];
    for (const event of events) {
      const line = formatImportLog(event);
      expect(line, line).not.toContain('sentinel');
      expect(line.split('\n')).toHaveLength(1);
    }
  });
});

describe('redactMessage', () => {
  it('keeps no part of a URL without a host', () => {
    expect(redactMessage(`opened file:///Users/someone/${SECRET}.txt and data:text/plain,${SECRET} and javascript:alert(1)`)).toBe('opened <file: URL> and <data: URL> and <javascript: URL>');
  });

  it('strips value= and password= fragments and keeps one line of at most 200 characters', () => {
    expect(redactMessage(`set failed: value=${SECRET}; password=${SECRET}&Value=${SECRET}`)).toBe('set failed: value=<redacted>; password=<redacted>&Value=<redacted>');
    expect(redactMessage('first line\n  second line')).toBe('first line second line');
    expect(redactMessage('x'.repeat(500))).toHaveLength(200);
  });
});
