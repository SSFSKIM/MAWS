// A web link's host (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md P14; acceptance B.e): the parser's
// ASCII host for an http or https link, and none for any other link.
import { describe, expect, it } from 'vitest';
import { linkedPath, linkHost, linkOf } from './link';
import type { BoardLink } from './model';

describe('linkHost', () => {
  it('gives a web link’s host, its port with it', () => {
    expect(linkHost('https://console.example.com/sign-in?next=1#top')).toBe('console.example.com');
    expect(linkHost('http://example.org:8080/a')).toBe('example.org:8080');
    expect(linkHost('HTTPS://Example.COM/')).toBe('example.com');
  });

  it('gives a name with letters outside ASCII in its punycode', () => {
    expect(linkHost('https://bücher.example/')).toBe('xn--bcher-kva.example');
    expect(linkHost('https://аррӏе.com/')).toBe('xn--80ak6aa92e.com'); // Cyrillic letters that look like "apple"
  });

  it('never takes a user@ prefix for the host', () => {
    expect(linkHost('https://bank.example.com@evil.example/')).toBe('evil.example');
    expect(linkHost('https://user:secret@example.net/')).toBe('example.net');
  });

  it('gives none for a link the parser refuses', () => {
    expect(linkHost('https://')).toBeNull();
    expect(linkHost('https://exa mple.com/')).toBeNull();
    expect(linkHost('not a url')).toBeNull();
    expect(linkHost('/relative/path')).toBeNull();
  });

  it('gives none for every other scheme', () => {
    for (const url of ['mailto:someone@example.com', 'javascript:alert(1)', 'file:///etc/hosts', 'ftp://example.com/', 'data:text/html,hi', 'sminos:task/t1']) expect(linkHost(url), url).toBeNull();
  });
});

// B9's §52, N21: a link's path as the window's click reads it, and the record found by it exactly
describe('linkedPath', () => {
  it('reads a path link’s or an image chip’s href as the click does: percent-decoded, its line suffix off once', () => {
    expect(linkedPath('maws-path:docs/report.md')).toBe('docs/report.md');
    expect(linkedPath('maws-image:shots/console.png')).toBe('shots/console.png');
    expect(linkedPath('docs/my%20report.md')).toBe('docs/my report.md');
    expect(linkedPath('maws-path:docs/%EB%B3%B4%EA%B3%A0%EC%84%9C.md')).toBe('docs/보고서.md');
    for (const suffix of ['#L42', '#L42-L50', '#L42-50', '#L42C3', ':42', ':42:3', ':42-50']) expect(linkedPath(`maws-path:src/x.ts${suffix}`), suffix).toBe('src/x.ts');
    expect(linkedPath('maws-path:src/x.ts:42:7'), 'one suffix, the column with it').toBe('src/x.ts');
    expect(linkedPath('maws-path:src/x:٣'), 'a digit of another script names no line').toBe('src/x:٣');
  });

  it('uses an href decodeURI cannot read as written, its suffix still taken off', () => {
    expect(linkedPath('maws-path:docs/100%.md')).toBe('docs/100%.md');
    expect(linkedPath('maws-path:docs/100%.md#L3')).toBe('docs/100%.md');
  });
});

describe('linkOf', () => {
  const record = (path: string, id: string): BoardLink => ({ path, id: id.repeat(64), kind: 'text/plain', bytes: 12, at: '2026-12-06T14:02:00.000Z' });
  const LINKS = [record('docs/a.md', 'a'), record('alias/../report.md', 'b'), record('report.md', 'c'), record('before/view.png', 'd'), record('after/view.png', 'e')];

  it('finds the record whose path is the link’s, character for character', () => {
    expect(linkOf('docs/a.md', LINKS)?.id).toBe('a'.repeat(64));
    expect(linkOf('./docs/a.md', LINKS), 'the writer records what was written').toBeNull();
    expect(linkOf('alias/../report.md', LINKS)?.id).toBe('b'.repeat(64));
    expect(linkOf('report.md', LINKS)?.id).toBe('c'.repeat(64));
    expect(linkOf('before/view.png', LINKS)?.id).toBe('d'.repeat(64));
    expect(linkOf('after/view.png', LINKS)?.id).toBe('e'.repeat(64));
    expect(linkOf('view.png', LINKS), 'a last name alone is no path a record holds').toBeNull();
    expect(linkOf('docs/b.md', LINKS)).toBeNull();
    expect(linkOf('docs/a.md', [])).toBeNull();
  });
});
