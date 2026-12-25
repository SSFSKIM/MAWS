// The link surface (P5 O6 M3, "The link surface"): what one machine's services answer for another app, the same for the
// stand-in, O3's mawsd and O7's channels.
import { describe, expect, it } from 'vitest';
import { REGISTRY } from '@shared/ipc/registry';
import { commands as messages } from '@shared/ipc/names/messages';
import { commands as triage } from '@shared/ipc/names/triage';
import { CLIENT_EVENTS, LINK_EVENTS, LINK_REGISTRY, onLink } from './link-surface';

describe('the link surface', () => {
  it('keeps LINK_EVENTS and CLIENT_EVENTS a partition of the registry’s events', () => {
    const events = Object.keys(REGISTRY.events).sort();
    const link: string[] = [...LINK_EVENTS].sort();
    const client: string[] = [...CLIENT_EVENTS].sort();
    expect(link.filter((name) => client.includes(name)), 'an event on both sides').toEqual([]);
    expect(events.filter((name) => !link.includes(name) && !client.includes(name)), 'an event on neither side: say whether its payload is a machine’s').toEqual([]);
    expect([...link, ...client].sort()).toEqual(events);
  });

  it('presents a machine’s commands as owner machine, and none that is the client’s, internal or the person’s own view', () => {
    expect(Object.keys(LINK_REGISTRY.commands)).toEqual(expect.arrayContaining(['session.list', 'session.drafts.get', 'machine.identity', 'engine.sessions', 'pty.spawn', 'git.status']));
    for (const name of ['machines.list', 'browser.tabs.list', 'attention.viewing', 'engine.configure', 'host.configure', ...triage, ...messages]) expect(onLink(name), name).toBe(false);
    for (const [name, spec] of Object.entries(LINK_REGISTRY.commands)) expect(spec.owner, name).toBe('machine');
  });
});
