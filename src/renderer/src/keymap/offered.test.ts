// Which actions a window offers: a packaged app's page leaves out the developer's own.
import { describe, expect, it } from 'vitest';
import { developerPage, offered } from './offered';

describe('the actions a window offers', () => {
  it('is a developer’s in a development build, and where main’s address says so', () => {
    expect([developerPage(true, ''), developerPage(false, '?e2e=1&developer=1'), developerPage(false, ''), developerPage(false, '?developer=0')]).toEqual([true, true, false, false]);
  });

  it('leaves Diagnostics out of a packaged app, and nothing else', () => {
    expect([offered('diagnostics.open', true), offered('diagnostics.open', false), offered('shortcuts.open', false)]).toEqual([true, false, true]);
  });
});
