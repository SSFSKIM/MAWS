// sminos's declared channels and threads, the shared vectors (vectors/channel-rule.json; Interfaces §B of
// docs/doperpowers/plans/2026-11-18-mw-sminos-channels.md): every `ids` entry answers through `isChannelId` as its
// `channel` says. The `retired` cases are run by the app's reader and its kept lifecycle (src/main/org/channel/
// address.test.ts, cache.test.ts); sminos's suite runs both halves from its own copy.
import { describe, expect, it } from 'vitest';
import { isChannelId } from '../src/index.ts';
import { CHANNEL_RULE } from '../vectors/index.ts';

describe('the channel rule vectors', () => {
  it('answer every id through isChannelId as its channel says', () => {
    for (const { id, channel, why } of CHANNEL_RULE.ids) expect(isChannelId(id), `${JSON.stringify(id)}: ${why}`).toBe(channel);
  });
});
