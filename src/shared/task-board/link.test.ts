// A web link's host (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md P14; acceptance B.e): the parser's
// ASCII host for an http or https link, and none for any other link.
import { describe, expect, it } from 'vitest';
import { linkHost } from './link';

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
