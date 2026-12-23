// @vitest-environment happy-dom
// An admin removes a machine from the list, past a confirmation that says what removal means, and the list then lists it
// no more.
//
// Provisioning keys (the provisioning-keys spec, §5): an admin holding the org key creates one — checked in the browser,
// confirmed with one of the org key's methods, its code shown once — and revokes one past a confirmation naming the
// machines that stay. At a cheap Argon2id cost.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { base64urlEncode, decodeCode, type MemberRecord } from 'desk-hub/protocol';
import { MachinesDouble } from '../../../test/double/machines';
import { OrgKeysDouble } from '../../../test/double/org-keys';
import { ME } from '../../../test/me';
import { VECTOR_KEY } from '../../../test/vectors';
import { BOOT_COMMAND } from '../../enroll/enrollment';
import type { Me } from '../../hub/me';
import { unlock, useKeyHolder } from '../../key/holder';
import { memoryKeyStore } from '../../key/org-key';
import { prepareMethod } from '../../key/unlock';
import { MachinesDialog } from './MachinesDialog';

vi.mock('../../key/derive', async (original) => ({ ...(await original<typeof import('../../key/derive')>()), PASSPHRASE_COST: { t: 1, m: 64, p: 1 } }));

/** A gate a test can hold: `reached` settles once something waits at it, `open` lets it through. */
function gate() {
  let reach!: () => void;
  let open!: () => void;
  const reached = new Promise<void>((resolve) => (reach = resolve));
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { reached, opened, reach, open };
}
type Gate = ReturnType<typeof gate>;

// The org key's bytes, each time they are opened (to see them wiped), and held at the moment they open when a test asks.
const opening = vi.hoisted(() => ({ gate: null as { reach: () => void; opened: Promise<void> } | null, bytes: [] as Uint8Array[] }));
vi.mock('../../key/wrap', async (original) => {
  const actual = await original<typeof import('../../key/wrap')>();
  return {
    ...actual,
    unwrapKeyBytes: async (...args: Parameters<typeof actual.unwrapKeyBytes>) => {
      const raw = await actual.unwrapKeyBytes(...args);
      opening.bytes.push(raw);
      if (opening.gate) {
        opening.gate.reach();
        await opening.gate.opened;
      }
      return raw;
    },
  };
});

let hub: MachinesDouble;
let orgKeys: OrgKeysDouble;
/** Every request the dialog made, as `METHOD path`. */
let calls: string[];
/** Holds the hub's answer to requests of `METHOD path` until the test opens it. */
let held: Map<string, Gate>;
/** The machines' endpoints and the org key's, as `member`. */
const serve =
  (member: MemberRecord): typeof fetch =>
  async (input, init) => {
    const path = new URL(String(input), 'http://double').pathname;
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${path}`);
    const hold = held.get(`${method} ${path}`);
    if (hold) {
      hold.reach();
      await hold.opened;
    }
    const answer = (await orgKeys.handle(member, method, path, body)) ?? hub.handle(member, method, path, body) ?? { status: 404, body: { error: 'not-found' } };
    return Response.json(answer.body, { status: answer.status });
  };
beforeEach(() => {
  hub = new MachinesDouble();
  orgKeys = new OrgKeysDouble();
  calls = [];
  held = new Map();
  opening.gate = null;
  opening.bytes = [];
  vi.stubGlobal('fetch', serve(ME.member));
  useKeyHolder.setState({ state: 'locked', key: null, kept: null, fingerprint: null, forgetError: null });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function open(me: Me = ME) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MachinesDialog me={me} onClose={() => {}} />
    </QueryClientProvider>,
  );
}

const row = (container: HTMLElement, name: string) => container.querySelector(`[data-machine="${name}"]`);

describe('MachinesDialog', () => {
  it('removes a machine only once the admin confirms what removal means, then lists it no more', async () => {
    hub.add('mini');
    hub.add('studio');
    const { container } = open();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove mini' }));
    const confirm = screen.getByTestId('remove-confirm');
    expect(within(confirm).getByTestId('remove-machine').textContent).toBe('mini');
    const meaning = within(confirm).getByTestId('remove-meaning').textContent;
    expect(meaning).toContain('disconnects it at once');
    expect(meaning).toContain('deletes its credential');
    expect(meaning).toContain('enroll it again');
    expect(hub.removals).toEqual([]);

    // Cancel keeps it.
    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    await screen.findByRole('button', { name: 'Remove mini' });
    expect(hub.removals).toEqual([]);
    expect(row(container, 'mini')).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Remove mini' }));
    fireEvent.click(within(screen.getByTestId('remove-confirm')).getByRole('button', { name: 'Remove mini' }));
    expect((await screen.findByTestId('machines-notice')).textContent).toBe('Removed mini. To use it with the desk again, enroll it again.');
    expect(hub.removals).toEqual(['mini']);
    await waitFor(() => expect(row(container, 'mini')).toBeNull());
    expect(row(container, 'studio')).not.toBeNull();
  });

  // The desk's one display locale (P4 Decision Log 4): this project runs under a Korean system locale
  // (vitest.config.ts), where a formatter on the default locale writes the deadline "PM 02:05" (a Korean browser, "오후 02:05").
  it("says by when the one machine's code must be pasted, as an English clock time", async () => {
    await unlocked();
    const expires = new Date(2026, 9, 6, 14, 5).toISOString();
    const doubles = serve(ME.member);
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) =>
      new URL(String(input), 'http://double').pathname === '/api/enrollments' ? Response.json({ enrollment: { id: 'e1', expires }, token: 'tok' }, { status: 201 }) : doubles(input, init),
    );
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Enroll a machine' }));
    fireEvent.change(within(screen.getByRole('form', { name: 'Machine name' })).getByRole('textbox'), { target: { value: 'studio' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const confirm = screen.getByTestId('enroll-confirm');
    fireEvent.change(await within(confirm).findByLabelText('The passphrase'), { target: { value: PASSPHRASE } });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Confirm' }));
    const shown = await screen.findByTestId('enroll-code', {}, { timeout: 5000 });
    expect(shown.textContent!.replace(/\s/g, ' ')).toContain('paste this code when it asks, before 2:05 PM:');
  });
});

const PASSPHRASE = 'correct horse battery staple';
const keyRow = (container: HTMLElement, label: string) => container.querySelector(`[data-key-label="${label}"]`) as HTMLElement | null;

/** The org key set up elsewhere with a passphrase copy, and held unlocked in this tab: the vector key's bytes. */
async function unlocked() {
  await orgKeys.seedPassphraseCopy(ME.member, ME.org.id, Uint8Array.from(VECTOR_KEY), await prepareMethod(ME.org.id, { kind: 'passphrase', passphrase: PASSPHRASE }), 'Passphrase');
  await unlock(ME.org.id, Uint8Array.from(VECTOR_KEY), 'session', memoryKeyStore());
}

describe('MachinesDialog: provisioning keys', () => {
  it('creates a key confirmed with the org key, shows its code once with the boot line, and lists it after Done', async () => {
    await unlocked();
    const { container } = open();
    fireEvent.click(await screen.findByRole('button', { name: 'Create a key' }));

    // Checked in the browser, the grammar in words, before anything goes to the hub.
    const form = screen.getByTestId('key-form');
    fireEvent.change(within(form).getByLabelText('Label'), { target: { value: 'devcloud' } });
    fireEvent.change(within(form).getByLabelText('Prefix'), { target: { value: 'dc/' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Continue' }));
    expect(within(form).getByRole('alert').textContent).toContain('letters, digits, dots, dashes, and underscores');
    fireEvent.change(within(form).getByLabelText('Prefix'), { target: { value: 'dc-' } });
    fireEvent.change(within(form).getByLabelText(/Max uses/), { target: { value: '0' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Continue' }));
    expect(within(form).getByRole('alert').textContent).toContain('a whole number from 1 to 10000');
    fireEvent.change(within(form).getByLabelText(/Max uses/), { target: { value: '' } });
    expect((within(form).getByLabelText('Expires in') as HTMLSelectElement).value).toBe('7776000'); // 90 days, the hub's default
    fireEvent.change(within(form).getByLabelText('Revoke a machine offline for'), { target: { value: '21600' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Continue' }));
    expect(hub.keyRequests).toEqual([]);

    const confirm = screen.getByTestId('enroll-confirm');
    expect(within(confirm).getByTestId('confirm-key').textContent).toBe('devcloud');
    fireEvent.change(await within(confirm).findByLabelText('The passphrase'), { target: { value: PASSPHRASE } });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Confirm' }));

    const shown = await screen.findByTestId('enroll-code', {}, { timeout: 5000 });
    expect(hub.keyRequests).toEqual([{ label: 'devcloud', prefix: 'dc-', ttl_s: 7_776_000, max_uses: null, offline_revoke_s: 21_600 }]);
    const code = within(shown).getByTestId('enrollment-code').textContent!;
    expect(decodeCode(code)).toEqual({ kind: 'provision', hub: location.origin, org: ME.org.id, token: expect.any(String), prefix: 'dc-', key: base64urlEncode(VECTOR_KEY) });
    expect(within(shown).getByTestId('boot-command').textContent).toBe(BOOT_COMMAND('dc-'));
    expect(shown.textContent).toContain('secret store');
    expect(shown.textContent).toContain('org key');

    fireEvent.click(within(shown).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(keyRow(container, 'devcloud')).not.toBeNull());
    expect(keyRow(container, 'devcloud')!.textContent).toContain('devcloud · dc- · 0 / ∞');
    expect(screen.queryByTestId('enrollment-code')).toBeNull();
    expect(screen.getByRole('dialog').textContent).not.toContain('smns-provision-v1.');
  });

  it('revokes a key once the admin confirms what it does, naming the machines that stay, and lists it as revoked', async () => {
    const devcloud = hub.addKey('devcloud', 'dc-');
    hub.enrollThrough(devcloud.id, 'dc-a-0001', 'active');
    hub.enrollThrough(devcloud.id, 'dc-a-0002', 'active');
    const { container } = open();
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke devcloud' }));

    const confirm = screen.getByTestId('revoke-key-confirm');
    const meaning = within(confirm).getByTestId('revoke-key-meaning').textContent!;
    expect(meaning).toContain('No new machine enrolls through it');
    expect(meaning).toContain('The 2 machines enrolled through it stay');
    expect(meaning).toContain('dc-a-0001');
    expect(meaning).toContain('dc-a-0002');
    expect(hub.keyRevocations).toEqual([]);

    fireEvent.click(within(confirm).getByRole('button', { name: 'Revoke devcloud' }));
    expect((await screen.findByTestId('machines-notice')).textContent).toContain('Revoked devcloud');
    expect(hub.keyRevocations).toEqual([devcloud.id]);
    await waitFor(() => expect(keyRow(container, 'devcloud')!.textContent).toContain('revoked'));
    expect(within(keyRow(container, 'devcloud')!).queryByRole('button')).toBeNull();
    expect(container.querySelector('[data-machine="dc-a-0001"]')).not.toBeNull();
    expect(container.querySelector('[data-machine="dc-a-0002"]')).not.toBeNull();
  });
});

/** From the list to a key's confirmation, the passphrase typed: the form filled with `devcloud`, `dc-`. */
async function toKeyConfirm(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: 'Create a key' }));
  const form = screen.getByTestId('key-form');
  fireEvent.change(within(form).getByLabelText('Label'), { target: { value: 'devcloud' } });
  fireEvent.change(within(form).getByLabelText('Prefix'), { target: { value: 'dc-' } });
  fireEvent.click(within(form).getByRole('button', { name: 'Continue' }));
  const confirm = screen.getByTestId('enroll-confirm');
  fireEvent.change(await within(confirm).findByLabelText('The passphrase'), { target: { value: PASSPHRASE } });
  return confirm;
}

const wiped = () => opening.bytes.length > 0 && opening.bytes.every((bytes) => bytes.every((b) => b === 0));
const posts = () => calls.filter((call) => call.startsWith('POST '));

describe('MachinesDialog: a confirmation left before its code arrives', () => {
  it('cancelled while the org key opens, asks the hub for nothing and draws no code; the bytes are wiped', async () => {
    await unlocked();
    open();
    const confirm = await toKeyConfirm();
    const opened = gate();
    opening.gate = opened;
    fireEvent.click(within(confirm).getByRole('button', { name: 'Confirm' }));
    await opened.reached;
    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    await screen.findByTestId('provisioning-keys'); // back on the list
    opened.open();

    // The bytes are wiped as the abandoned confirmation ends, after anything it would have asked the hub.
    await waitFor(() => expect(wiped()).toBe(true));
    expect(posts()).toEqual([]);
    expect(screen.queryByTestId('enroll-code')).toBeNull();
    expect(screen.getByTestId('provisioning-keys')).toBeTruthy();
  });

  it('once the hub is asked for the key, Cancel is off — a made key cannot be unmade — and the code it answers is shown', async () => {
    await unlocked();
    open();
    const confirm = await toKeyConfirm();
    const answered = gate();
    held.set('POST /api/provisioning-keys', answered);
    fireEvent.click(within(confirm).getByRole('button', { name: 'Confirm' }));
    await answered.reached;

    const cancel = within(confirm).getByRole('button', { name: 'Cancel' });
    await waitFor(() => expect(cancel).toHaveProperty('disabled', true));
    expect(within(confirm).getByTestId('code-coming').textContent).toContain('shown once');
    fireEvent.click(cancel);
    expect(screen.getByTestId('enroll-confirm')).toBe(confirm);

    answered.open();
    const shown = await screen.findByTestId('enroll-code');
    expect(decodeCode(within(shown).getByTestId('enrollment-code').textContent!)).toMatchObject({ kind: 'provision', prefix: 'dc-' });
    expect(wiped()).toBe(true);
  });
});
