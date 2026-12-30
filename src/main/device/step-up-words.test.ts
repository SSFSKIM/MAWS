// The step-up sheet's words (the UX wave, U9 S-13; docs/doperpowers/plans/2026-11-12-ux-wave-U9-other-machines.md, M2's
// Decisions, "The sheet's name is org data"): the message is a person's sentence for the action, naming the machine by
// its name as the held org view gives it (the head's machine entry, else its certificate, else the ref); the detail keeps
// every signed field, the machine as `<name> (<ref>)`. A name two machines share is followed by its ref in the message
// too, and a name is escaped as every shown value is: a member wrote it. With no view the message names the ref.
import { describe, expect, it, vi } from 'vitest';
import type { Action, OrgView, SignedOrgState } from '../../../apps/org-protocol/src/index.ts';

vi.mock('electron', () => ({ systemPreferences: { promptTouchID: () => Promise.reject(new Error('no Touch ID in these tests')) } }));

import { renderAction } from './step-up';

const STUDIO = 'mref-studio-00000001';
const LOFT = 'mref-loft-0000000001';
const LOFT_TWO = 'mref-loft-0000000002';
const CERTIFIED = 'mref-certified-00001';

/** A held view naming Studio, two machines called Loft, and one machine only its certificate names. */
const view = (machines: Array<{ ref: string; name: string }> = [{ ref: STUDIO, name: 'Studio' }, { ref: LOFT, name: 'Loft' }, { ref: LOFT_TWO, name: 'Loft' }]): Pick<OrgView, 'head' | 'certificates'> => ({
  head: () => ({ state: { machines } }) as unknown as SignedOrgState,
  certificates: () => ({ certs: [{ body: { machine: CERTIFIED, name: 'Attic' } }] as never, retirements: [] }),
});

const action = (name: string, machine = STUDIO, args: Record<string, unknown> = {}): Action => ({
  v: 1, org: 'org-words', machine, device: 'dev-mac', opId: 'op-0123456789abcdef', opCreated: '2026-11-12T10:00:00.000Z', action: name, args, nonce: 'AAAAAAAAAAAAAAAAAAAAAA', created: '2026-11-12T10:00:00.000Z',
});

describe('the sheet’s message', () => {
  it('follows a name two machines share with its ref, and takes a certificate’s name where the head names none', () => {
    const change = renderAction(action('machine.customize', LOFT, { key: 'c'.repeat(64), folder: '/home/me/.claude', items: [{ do: 'plugin-add', id: 'maps@tools', was: 'absent', from: 'acme/tools', values: { region: 'PLANTED-1', key: 'PLANTED-2' } }, { do: 'plugin-off', id: 'loud@tools', was: 'w'.repeat(22) }, { do: 'skill-put', id: 'labels', was: 'absent', files: [{ path: 'SKILL.md', size: 9 }, { path: 'place.py', size: 3, program: true }], bundle: { sha256: 'c'.repeat(64), from: 0 } }] }), view());
    expect(change.summary).toBe(`Change the setup of Loft (${LOFT})`);
    expect(change.text.split('\n').slice(-3)).toEqual(['1: "plugin-add" "maps@tools", from "acme/tools", its "region", "key"', '2: "plugin-off" "loud@tools"', '3: "skill-put" "labels", files "SKILL.md", "place.py" (a program)']);
    expect(change.text).not.toMatch(/PLANTED|cccc/);
    const connectors = renderAction(action('machine.customize', LOFT, { key: 'c'.repeat(64), folder: '/home/me/.claude', items: [
      { do: 'connector-add', id: 'linear', was: 'absent', entry: { type: 'http', url: 'https://mcp.linear.app/mcp', headers: [{ name: 'Authorization', value: 'PLANTED-3' }] } },
      { do: 'connector-put', id: 'db', was: 'w'.repeat(22), home: '/Users/ann', keep: ['PATH'], entry: { type: 'stdio', command: 'npx', args: ['--token', 'sk-PLANTED-1234567890'], env: [{ name: 'K', value: 'PLANTED-4' }] } },
      { do: 'connector-add', id: 'maps', was: 'absent', entry: { type: 'http', url: 'https://maps.example/mcp?key=PLANTED-5', headers: [] } },
      { do: 'connector-set', id: 'other', was: 'w'.repeat(22), values: [{ name: 'X-Key', value: 'PLANTED-6' }] },
      { do: 'connector-add', id: 'tiles', was: 'absent', entry: { type: 'stdio', command: 'tiles', args: ['--url=https://tiles.example/mcp?k=PLANTED-7', '--key', 'PLANTED-8=='], env: [] } },
    ] }), view()).text;
    expect(connectors.split('\n').slice(-5)).toEqual([
      '1: "connector-add" "linear", "https://mcp.linear.app/mcp", its "Authorization"', '2: "connector-put" "db", keep ["PATH"], starts "npx" with more than is shown, its "K"',
      '3: "connector-add" "maps", an address at "maps.example" with more in it than is shown', '4: "connector-set" "other", its "X-Key"', '5: "connector-add" "tiles", starts "tiles" with more than is shown',
    ]);
    expect(connectors).not.toMatch(/PLANTED|ann/);
    const settings = renderAction(action('machine.customize', LOFT, { items: [
      { do: 'variable-put', id: 'API_KEY', json: '"PLANTED-9"' },
      { do: 'run-put', id: 'hooks', on: 'Stop', json: '{"command":"PLANTED-hook"}', script: { path: 'hooks/end', was: 'not-shown' } },
      { do: 'maws-set', id: 'agentModel', value: 'PLANTED-model' },
    ] }), view()).text;
    expect(settings).toMatch(/API_KEY[\s\S]*Stop[\s\S]*hooks\/end[\s\S]*agentModel/);
    expect(settings).not.toMatch(/PLANTED|not-shown/);
    expect(renderAction(action('machine.restart', LOFT), view()).summary).toBe(`Restart a part of MAWS on Loft (${LOFT})`);
    expect(renderAction(action('session.fork', LOFT), view()).summary).toBe(`Fork a session on Loft (${LOFT})`);
    expect(renderAction(action('session.fork', CERTIFIED), view()).summary).toBe('Fork a session on Attic');
  });

  it('escapes a name a member wrote, so a control or bidi character in it cannot forge a line', () => {
    const forged = view([{ ref: STUDIO, name: 'Studio\nMachine: elsewhere‮' }]);
    const { summary, text } = renderAction(action('session.fork'), forged);
    expect(summary).toBe('Fork a session on "Studio\\nMachine: elsewhere\\u202e"');
    expect(text.split('\n').filter((line) => line.startsWith('Machine:'))).toEqual([`Machine: "Studio\\nMachine: elsewhere\\u202e" (${STUDIO})`]);
    expect(text).not.toMatch(/[‪-‮⁦-⁩]/);
  });
});
