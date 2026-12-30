import { describe, expect, it } from 'vitest';
import { fakeClient } from '../../../../test/support/fake-client';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { ask } from './search';

describe('a machine’s part of a search', () => {
  it('keeps the text an older peer offers; a device asks for no additions the endpoint lacks', async () => {
    const hits = [{ appSessionId: 'session', snippet: 'deploy here' }];
    const fake = fakeClient({ 'session.search': { hits, indexing: false, incomplete: false } });
    expect(await ask(fake.client, 'sessions', 'deploy', OTHER_MACHINE, [])).toEqual({ hits, gap: 'terminal' });
    expect(await ask(fake.client, 'sessions', 'deploy', OTHER_MACHINE, ['rl2.whose-session'])).toEqual({ hits, gap: 'place' });
    expect(fake.invoked('session.search')).toEqual([{ query: 'deploy' }, { query: 'deploy', terminal: true }]);
  });
  it('keeps refusals distinct from an empty answer, for artifacts too', async () => {
    const fake = fakeClient();
    const remote = ask(fake.client, 'sessions', 'deploy', OTHER_MACHINE);
    const local = ask(fake.client, 'all', '  deploy ', TEST_MACHINE);
    await fake.fail('session.search', 'not offered', 'host_unavailable', { refusal: 'not-offered' });
    await fake.fail('library.list', 'unreadable', 'internal');
    expect(await remote).toEqual({ gap: 'older' });
    expect(await local).toEqual({ gap: 'failed' });
    expect(fake.invoked('library.list')).toEqual([{ filter: { query: 'deploy' } }]);
  });
});
