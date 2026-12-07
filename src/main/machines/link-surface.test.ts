// The link surface (P5 O6 M3, "The link surface"): what one machine's services answer for another app, the same for the
// stand-in, O3's mawsd and O7's channels.
import { describe, expect, it } from 'vitest';
import { REGISTRY } from '@shared/ipc/registry';
import { CLIENT_EVENTS, LINK_EVENTS } from './link-surface';

describe('the link surface', () => {
  it('keeps LINK_EVENTS and CLIENT_EVENTS a partition of the registry’s events', () => {
    const events = Object.keys(REGISTRY.events).sort();
    const link: string[] = [...LINK_EVENTS].sort();
    const client: string[] = [...CLIENT_EVENTS].sort();
    expect(link.filter((name) => client.includes(name)), 'an event on both sides').toEqual([]);
    expect(events.filter((name) => !link.includes(name) && !client.includes(name)), 'an event on neither side: say whether its payload is a machine’s').toEqual([]);
    expect([...link, ...client].sort()).toEqual(events);
  });
});
