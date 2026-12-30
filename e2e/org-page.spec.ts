// The Org page's layout (P5 O8 M4a Task 8, docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md). Settings › Org over
// a seeded org with real-world variety: members whose names and emails are long enough to wrap, machines with several
// grants, missing ones and stale ones, a running pairing and a running enrollment (which main excludes, so no one session
// holds them at once), and delegations in every state. The case asserts what only a drawn window shows: nothing in the
// section or a sheet scrolls sideways, and every action is drawn whole inside its row. What each row and sheet says is the
// unit suites' (src/renderer/src/settings-tab/org/).
//
// The org is seeded where no real session can hold it at once (a key file refused at load leaves this Mac nothing to
// pair with): under MAWS_E2E=1 a harness build's main answers `org.status` and `org.view` from a file the `org.*`
// schemas admit (src/main/org/page-fixture.ts), so the real renderer draws what main would send. `pnpm e2e:settings`
// builds the harness; under any other build the case skips.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Locator } from '@playwright/test';
import type { GrantsView, OrgStatus, OrgView, ProvisioningSecret } from '../src/shared/ipc/schema/org';
import { readOrMintMachineRef } from '../src/shared/machine/identity-file';
import { memberNames } from '../src/shared/org/member-name';
import { ORG, SECTIONS } from '../src/renderer/src/settings-tab/copy';
import { actionsNotWhole, type ActionEntry } from './support/actions-whole';
import { launchMaws, REPO_ROOT } from './support/launch';
import { startLocalOrg } from './support/local-org';
import { settingsDialog } from './support/shell';

// A packaged app is built without the harness (`pnpm build:app`), whatever `out/` holds now; a plain build's main lacks the seam.
const HARNESS_BUILT = !process.env.MAWS_E2E_EXECUTABLE && existsSync(join(REPO_ROOT, 'out/renderer/harness.html'));
const FIXTURE_ENV = 'MAWS_E2E_ORG_PAGE'; // page-fixture.ts's ORG_PAGE_FIXTURE_ENV
const GROUPS = ['you', 'people', 'machines', 'org'] as const;

async function menu(app: ElectronApplication, id: string): Promise<void> {
  const click = () =>
    app.evaluate(({ Menu }, id) => {
      const item = Menu.getApplicationMenu()?.getMenuItemById(id);
      if (!item?.enabled) return false;
      item.click();
      return true;
    }, id);
  await expect.poll(click, { message: `menu item ${id} exists and is enabled` }).toBe(true);
}

// The ids' shapes as the org state carries them: a key id is 16 bytes of base64url, a member id 16 bytes of hex (edits.ts),
// a machine ref 22 base64url characters, a fingerprint two runs of five base32 letters.
const kid = () => randomBytes(16).toString('base64url');
const memberId = () => randomBytes(16).toString('hex');
const ref = () => randomBytes(16).toString('base64url');
const fingerprint = () => {
  const letters = Array.from(randomBytes(10), (b) => 'abcdefghijklmnopqrstuvwxyz234567'[b & 31]).join('');
  return `${letters.slice(0, 5)}-${letters.slice(5)}`;
};

type Device = OrgView['members'][number]['devices'][number];
type Registered = Extract<OrgStatus, { state: 'registered' }>;
const device = (over: Partial<Device> & Pick<Device, 'class'>): Device => ({
  id: kid(),
  keyStorage: over.class === 'web-cards' ? 'webcrypto' : 'software',
  root: false,
  thisMac: false,
  fingerprint: fingerprint(),
  ...over,
});

const DAY_MS = 86_400_000;
// A delegation's id is its hub key's: 16 bytes of lowercase hex.
const delegationId = () => randomBytes(16).toString('hex');
/** Production's destination (M4c's *The destination*). */
const DESTINATION: ProvisioningSecret = { project: 'maws-example-prod', secret: 'desk-provisioning-v2', account: 'cli-owner@maws-example-prod.iam.gserviceaccount.com' };

/** The org: what main's session and view would send for it, `now` the clock the ages and the pairing's end read. */
function seededOrg(local: string, userData: string, now: number): { status: Registered; view: OrgView; grants: Record<string, GrantsView>; names: Map<string, string> } {
  type Seed = Pick<OrgView['members'][number], 'id' | 'email' | 'role'>;
  const ana: Seed = { id: memberId(), email: 'ana.lopez@northwind.example', role: 'admin' };
  const long: Seed = { id: memberId(), email: 'maximiliana.featherstonehaugh-villanueva-oyelaran@clinical-research-operations.northwind-health.example', role: 'member' };
  const ortiz: Seed = { id: memberId(), email: 'maximiliana.ortiz@northwind.example', role: 'admin' };
  const ben: Seed = { id: memberId(), email: 'ben@northwind.example', role: 'member' };
  const chen: Seed = { id: memberId(), email: 'chen.wei@northwind.example', role: 'member' };
  const names = memberNames([ana, long, ortiz, ben, chen]);

  const thisMac = device({ class: 'native-mac', root: true, thisMac: true });
  const anaWeb = device({ class: 'web-cards' });
  const ortizDevices = [device({ class: 'native-mac', root: true }), device({ class: 'native-mac', keyStorage: 'enclave', root: true }), device({ class: 'native-mac' }), device({ class: 'web-cards' })];
  const benMac = device({ class: 'native-mac' });
  const member = (m: Seed, devices: Device[]) => ({ ...m, name: names.get(m.id)!, you: m === ana, devices });

  const issued = new Date(now - 6 * 86_400_000).toISOString();
  const studio = ref();
  const farm = ref();
  const lab = ref();
  const runner = ref();
  const runners = delegationId();
  const at = (days: number) => new Date(now + days * DAY_MS).toISOString();
  const view: OrgView = {
    version: 41,
    issued,
    maySign: true,
    recoveryKid: kid(),
    members: [member(ana, [thisMac, anaWeb]), member(long, []), member(ortiz, ortizDevices), member(ben, [benMac]), member(chen, [])],
    machines: [
      { name: 'ana-mbp', ref: local, owners: [ana.id], keyId: kid(), certified: false, delegation: null, mayGrant: true },
      { name: 'studio-mini', ref: studio, owners: 'org', keyId: kid(), certified: false, delegation: null, mayGrant: true }, // Ana an admin: hers to grant on
      { name: 'render-farm-03.clinical-research-operations', ref: farm, owners: [long.id, ortiz.id, memberId()], keyId: kid(), certified: false, delegation: null, mayGrant: false }, // the last a former member
      { name: 'lab-mini-02', ref: lab, owners: [ana.id], keyId: kid(), certified: false, delegation: null, mayGrant: true },
      { name: 'ci-runner-7', ref: runner, owners: [ortiz.id], keyId: kid(), certified: true, delegation: runners, mayGrant: false },
    ],
    roots: [
      { kid: kid(), member: ana.id, device: thisMac.id },
      { kid: kid(), member: ortiz.id, device: ortizDevices[0]!.id },
      { kid: kid(), member: ortiz.id, device: ortizDevices[1]!.id },
      { kid: kid(), unlisted: true },
    ],
    // M4c: the Delegations section's rows in each state, and the hub's key list behind them
    delegations: [
      {
        id: runners,
        prefix: 'ci-runner-',
        owners: [ortiz.id],
        expires: at(23.05),
        maxUses: 25,
        machines: [
          { ref: runner, name: 'ci-runner-7', live: true },
          { ref: ref(), name: 'ci-runner-3', live: false },
        ],
        hub: { expires: at(23.05), uses: 4, revoked: false },
        state: 'in-effect',
        unsent: null,
        hubBehind: null,
        hubProblem: null,
      },
      {
        id: delegationId(),
        prefix: 'render-farm.clinical-research-operations-',
        owners: 'org',
        expires: at(180.05),
        maxUses: null,
        machines: [],
        hub: { expires: at(12.05), uses: 2, revoked: false },
        state: 'in-effect',
        unsent: null,
        hubBehind: 'renew',
        hubProblem: { reason: 'not-renewed', detail: "the hub's org state doesn't hold the renewal yet" },
      },
      {
        id: delegationId(),
        prefix: 'devcloud-vm-',
        owners: [ana.id],
        expires: at(90),
        maxUses: null,
        machines: [],
        hub: { expires: at(90), uses: 0, revoked: false },
        state: 'unsent',
        unsent: {
          rewrite: true,
          writing: false,
          problem: 'gcloud secrets versions add failed: PERMISSION_DENIED: Permission denied on secret projects/maws-example-prod/secrets/desk-provisioning-v2 for cli-owner@maws-example-prod.iam.gserviceaccount.com',
          generation: 1,
        },
        hubBehind: null,
        hubProblem: null,
      },
      {
        id: delegationId(),
        prefix: 'old-render-',
        owners: [],
        expires: at(40),
        maxUses: 50,
        machines: [],
        hub: { expires: at(40), uses: 9, revoked: false },
        state: 'dropped',
        unsent: null,
        hubBehind: 'revoke',
        hubProblem: { reason: 'hub', detail: 'the hub was not reached (timeout): Retry' },
      },
    ],
    strayKeys: [
      { id: delegationId(), prefix: 'tmp-', label: 'delegation create from a laptop, abandoned mid-way', created: at(-3), expires: at(87), young: false },
      { id: delegationId(), prefix: 'gpu-box-', label: 'gpu boxes', created: at(-4 / 1440), expires: at(30), young: true },
    ],
    hubKeys: { at: new Date(now - 20_000).toISOString(), failed: false },
  };
  const status: Registered = {
    state: 'registered',
    org: 'northwind-health',
    hub: 'https://desk.northwind-health.example',
    member: { id: ana.id, email: ana.email },
    device: thisMac.id,
    session: 'signed-in',
    hubAccess: 'connected',
    head: { version: view.version, issued },
    problem: null,
    refused: { code: 'keys', detail: `${join(userData, 'device', 'keys.json')} is gone` }, // org-session.ts's words at load
    signer: {
      root: true,
      maySign: true,
      fingerprint: thisMac.fingerprint,
      stepUpKid: view.roots[0]!.kid,
      due: true,
      ageDays: 6,
      warning: null,
      pending: null,
      offer: null,
      owing: [{ version: view.version, machines: [studio, farm], tooLarge: [farm] }], // each named by the org state's name, never its ref
      abandoned: [{ hash: randomBytes(32).toString('base64url'), version: view.version - 1, hub: true, machines: [farm] }],
      rekey: null,
      rekeying: null,
      oldDevice: null,
    },
    pairing: {
      generation: 3,
      member: long.id,
      class: 'native-mac',
      expires: new Date(now + 8 * 60_000).toISOString(),
      entry: { id: kid(), class: 'native-mac', keyStorage: 'software', fingerprint: fingerprint(), digest: randomBytes(32).toString('hex') },
      problem: null,
    },
    enrolling: { generation: 2, name: 'gpu-box-02', replace: null, expires: new Date(now + 50 * 60_000).toISOString(), candidate: null, problem: null, owner: 'sheet', beside: true, ended: null, ender: null, holder: null }, // awaiting its key
    hubRowsLeft: [{ name: 'old-render-01', ref: ref() }],
    delegations: { creating: false, rev: 0 },
  };
  // Each machine's rights as `org.grants.view` answers them: the machine's own word, this Mac's issued record beside it.
  const read = new Date(now).toISOString();
  const shown = (machine: string, patch: Partial<Extract<GrantsView, { ok: true }>>): GrantsView => ({ ok: true, ref: machine, live: true, asOf: read, grants: [], missing: [], digest: null, ...patch });
  const grants: Record<string, GrantsView> = {
    [local]: shown(local, { grants: [{ member: chen.id, rights: ['spawn'], version: 1, state: 'on-machine' }] }),
    [studio]: shown(studio, {
      grants: [
        { member: long.id, rights: ['machine-admin'], version: 4, state: 'refused', reason: 'not-newer' },
        { member: ben.id, rights: ['spawn', 'shell'], version: 3, state: 'on-machine' },
        { member: chen.id, rights: ['spawn'], version: 2, state: 'pending' },
      ],
    }),
    [farm]: shown(farm, { live: false, asOf: new Date(now - 3 * 3_600_000).toISOString() }), // not Ana's: her own entry, none
    [lab]: shown(lab, {
      missing: [
        { member: ben.id, rights: ['spawn'], version: 3 },
        { member: chen.id, rights: ['spawn', 'shell'], version: 2 },
      ],
      digest: randomBytes(32).toString('base64url'),
    }),
    [runner]: shown(runner, {}),
  };
  return { status, view, grants, names };
}

// What is wider than its box under `root`: the root, each row and each of its cells (a label past its grid column
// overlaps the value without widening the row, so the cells are looked at, not only the rows), and every block that text
// lands in. A text item too wide for its cell shows as its cell's overflow. Each offender as `<what> "<text>" scrollWidth >
// clientWidth`.
function overflowing(root: Element): string[] {
  return [root, ...Array.from(root.querySelectorAll('[role="group"], [role="group"] > *, div, p, h1, h2, h3, h4, h5, h6'))]
    .filter((el) => el.scrollWidth > el.clientWidth)
    .map((el) => `${el.getAttribute('role') ?? el.tagName.toLowerCase()} "${(el.textContent ?? '').slice(0, 60)}" ${el.scrollWidth} > ${el.clientWidth}`);
}

/** An action lies inside its Setting row. */
const ROW: ActionEntry = { selector: '[role="group"]', name: 'its row' };

test.skip(!HARNESS_BUILT, "the seeded Org page needs a harness build's main (pnpm e2e:settings)");

// No code in a trace or recording. Only an empty field and the public comparison may be pictured.
test.use({ trace: 'off', video: 'off' });
test.describe('Enroll this Mac', () => {
  test('a Mac with no membership compares its own key, ends one attempt and follows approval of the next', async () => {
    const info = test.info();
    test.setTimeout(150_000);
    const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'maws-receive-')));
    try {
      const hub = await startLocalOrg(scratch);
      try {
        const maws = await launchMaws();
        try {
          const { app, page } = maws;
          const picture = async (name: string) => {
            for (const theme of ['light', 'dark'] as const) {
              await page.evaluate((theme) => window.maws.invoke('settings.set', { theme }), theme);
              await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
              await page.screenshot({ path: info.outputPath(`entry-${name}-${theme}.png`), animations: 'disabled' });
            }
          };
          await menu(app, 'settings.open');
          const panel = settingsDialog(page);
          await panel.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: SECTIONS.org, exact: true }).click();
          const open = panel.getByRole('button', { name: ORG.here.open, exact: true });
          const sheet = page.getByRole('dialog', { name: ORG.here.title, exact: true });
          const close = sheet.getByRole('button', { name: ORG.close, exact: true });
          const enter = async (value: string) => {
            // Unlike fill, evaluate doesn't put the argument in a Playwright step's title.
            await sheet.getByLabel(ORG.here.code).evaluate((input, text) => {
              Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
              input.dispatchEvent(new Event('input', { bubbles: true }));
            }, value);
            await sheet.getByRole('button', { name: ORG.here.next }).click();
          };
          await expect(open).toBeVisible();
          await expect(panel.getByText(ORG.here.note, { exact: true })).toBeVisible();
          await picture('org');
          await open.click();
          await expect(sheet).toBeVisible();
          await picture('empty');
          await enter('invalid');
          await expect(sheet.getByRole('alert')).toBeVisible();
          await picture('refused');
          for (const outcome of ['ended', 'approved']) {
            const attempt = await hub.attempt('studio');
            await enter(attempt.code);
            const identity = await attempt.compare();
            await expect(sheet.getByText(ORG.here.org, { exact: true })).toBeVisible();
            for (const value of Object.values(identity)) await expect(sheet.getByText(value, { exact: true })).toBeVisible();
            await close.click();
            const show = panel.getByRole('button', { name: ORG.here.show, exact: true });
            await expect(show).toBeVisible();
            if (outcome === 'ended') await picture('resume');
            await show.click();
            await expect(sheet.getByText(identity.keyId)).toBeVisible();
            if (outcome === 'ended') {
              await picture('compare');
              await sheet.getByRole('button', { name: ORG.here.end }).click();
              await expect(sheet.getByText(ORG.here.ended)).toBeVisible({ timeout: 30_000 });
              expect(await attempt.end()).toBe('ended');
              await picture('ended');
              await close.click();
              await open.click();
            } else {
              await attempt.approve();
              await expect(sheet.getByText(ORG.here.approved('studio'))).toBeVisible({ timeout: 30_000 });
              await picture('approved');
              await close.click();
              await expect(open).toHaveCount(0);
              await expect(show).toHaveCount(0);
            }
          }
        } finally {
          await maws.cleanup();
        }
      } finally {
        await hub.stop();
      }
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});

test('the adding Mac offers the command for this build beside the code', async () => {
  const userData = realpathSync(mkdtempSync(join(tmpdir(), 'maws-command-')));
  try {
    const { status, view } = seededOrg(readOrMintMachineRef(userData), userData, Date.now());
    const fixture = join(userData, 'org-page.json');
    writeFileSync(fixture, JSON.stringify({ status: { ...status, enrolling: null, pairing: null }, view, showInstallLine: true }));
    const maws = await launchMaws({ userData, env: { [FIXTURE_ENV]: fixture } });
    try {
      const { app, page } = maws;
      await menu(app, 'settings.open');
      const panel = settingsDialog(page);
      await panel.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: SECTIONS.org, exact: true }).click();
      await panel.getByRole('button', { name: ORG.enrollAction, exact: true }).click();
      await page.getByRole('option', { name: 'Enroll with a code…' }).click();
      const sheet = page.getByRole('dialog', { name: ORG.enrollTitle, exact: true });
      await sheet.getByLabel(ORG.machineName, { exact: true }).fill('studio');
      await sheet.getByRole('button', { name: ORG.makeCode }).click();
      await expect(sheet.getByText(ORG.enrollMac)).toBeVisible();
      const line = sheet.getByText(/^curl -fsSL /);
      await expect(line).toHaveText(/\/([0-9a-f]{40})\/scripts\/install-mawsd\.sh \| sh -s -- \1 \d{4}-\d{2}-\d{2}$/);
      await expect(sheet.getByRole('button', { name: ORG.copyLinux })).toBeInViewport();
      for (const theme of ['light', 'dark'] as const) {
        await page.evaluate((theme) => window.maws.invoke('settings.set', { theme }), theme);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await page.screenshot({ path: test.info().outputPath(`entry-line-${theme}.png`), animations: 'disabled' });
      }
      await app.evaluate(({ BrowserWindow }) => {
        const window = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed())!;
        window.setContentSize(1024, 600);
        window.webContents.setZoomFactor(2);
      });
      const copy = sheet.getByRole('button', { name: ORG.copyLinux });
      await copy.scrollIntoViewIfNeeded({ timeout: 5000 });
      await expect(copy).toBeInViewport();
      await expect(sheet.getByRole('button', { name: ORG.cancelEnrollment })).toBeInViewport();
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
      await app.evaluate(({ BrowserWindow }) => {
        for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.setZoomFactor(1);
      });
    } finally {
      await maws.cleanup();
    }
  } finally {
    rmSync(userData, { recursive: true, force: true });
  }
});

test('org page: over a seeded org nothing in the section or its sheets scrolls sideways, and every action is drawn whole', async () => {
  test.setTimeout(120_000);
  const userData = realpathSync(mkdtempSync(join(tmpdir(), 'maws-org-page-')));
  try {
    const local = readOrMintMachineRef(userData); // the machine the app will be, so the view can list it up
    const { status, view, grants, names } = seededOrg(local, userData, Date.now());
    const fixture = join(userData, 'org-page.json');
    writeFileSync(fixture, JSON.stringify({ status, view, grants, holdGrantSave: true, provisioningSecret: DESTINATION })); // a grant saved stays saving, so its sheet can be measured
    // Classic scrollbars, which take width from the view, as on any Mac with a mouse attached, whatever the desktop's own
    // setting (the hosted lane selects overlay ones for every group).
    const maws = await launchMaws({ userData, env: { [FIXTURE_ENV]: fixture }, appKitDefaults: { AppleShowScrollBars: 'Always' } });
    try {
      const { app, page } = maws;
      // UX wave U7b (O-40): Settings is a modal dialog over the window, no longer the main pane's tab
      await menu(app, 'settings.open');
      const panel = settingsDialog(page);
      await expect(panel).toBeVisible();
      await panel.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: SECTIONS.org, exact: true }).click();
      const section = panel.getByRole('region', { name: SECTIONS.org });
      const body = panel.locator('[data-settings-body]');
      await expect.poll(() => body.evaluate((el) => (el as HTMLElement).offsetWidth - el.clientWidth), { message: "the settings body's scrollbar takes width (classic scrollbars)" }).toBeGreaterThan(0);
      const group = (id: (typeof GROUPS)[number]) => section.locator(`[data-org-group="${id}"]`);

      // Ready: every group, each member's row, the machines' rights read, the delegations and the hub's keys drawn, and the
      // destination's fields opened, so the measures below see the page whole.
      for (const id of GROUPS) await expect(group(id)).toBeVisible();
      for (const member of view.members) await expect(group('people').getByRole('group', { name: names.get(member.id)!, exact: true })).toBeVisible();
      const machineRow = (name: string) => group('machines').getByRole('group', { name, exact: true });
      await expect(machineRow('studio-mini')).toContainText(ORG.notNewer);
      const regrant = machineRow('lab-mini-02').getByRole('button', { name: ORG.regrant, exact: true });
      await expect(regrant).toBeVisible();
      const delegations = group('org').locator('[data-org-section="delegations"]');
      await expect(delegations.getByRole('group', { name: ORG.strayKeys, exact: true })).toBeVisible();
      await delegations.getByRole('button', { name: ORG.destination, exact: true }).click();
      await expect(delegations.getByRole('group', { name: ORG.destination, exact: true }).getByRole('textbox', { name: ORG.destinationFields.account })).toHaveValue(DESTINATION.account);
      const create = delegations.locator('[data-org-new-delegation]').getByRole('button', { name: ORG.createAction, exact: true });
      await expect(create).toBeEnabled();

      // A machine reads by its name wherever the page names one (Machines, Deliveries, Discarded), never by its ref.
      const text = (await section.textContent()) ?? '';
      expect(view.machines.filter((m) => text.includes(m.ref)).map((m) => `${m.name} (${m.ref})`), 'no machine shows by its raw ref').toEqual([]);

      expect(await section.evaluate(overflowing), 'nothing in the Org section is wider than its box').toEqual([]);
      expect(await section.getByRole('button').count(), 'the seeded page offers its actions').toBeGreaterThan(0);
      expect(await section.evaluate(actionsNotWhole, ROW), 'every action is drawn whole inside its row').toEqual([]);

      // Each sheet is read by its name: the Settings dialog under it is a dialog too (UX wave U7b). A sheet is a layer over
      // Settings, so Esc closes the sheet alone and Settings stays (Interfaces §H, row 2).
      const measured = async (title: string, open: (sheet: Locator) => Promise<void>, ready: string) => {
        const sheet = page.getByRole('dialog', { name: title, exact: true });
        await open(sheet);
        await expect(sheet.getByText(ready, { exact: true })).toBeVisible();
        expect(await sheet.evaluate(overflowing), `nothing in the sheet ${title} is wider than its box`).toEqual([]);
        expect(await sheet.evaluate(actionsNotWhole, ROW), `every action is drawn whole inside the sheet ${title}`).toEqual([]);
        await page.keyboard.press('Escape');
        await expect(sheet).toHaveCount(0);
        await expect(panel).toBeVisible();
      };
      // the running pairing taken up: the new device's fingerprint to compare
      const pairing = view.members.find((m) => m.id === status.pairing!.member)!;
      await measured(
        ORG.pairTitle(pairing.email, pairing.you),
        () => group('people').getByRole('group', { name: names.get(pairing.id)!, exact: true }).getByRole('button', { name: ORG.pairingShow, exact: true }).click(),
        status.pairing!.entry!.fingerprint,
      );
      // the enrollment awaiting its key, taken up without its code
      await measured(ORG.enrollTitle, () => group('machines').locator('[data-org-enroll]').getByRole('button', { name: ORG.enrollShow, exact: true }).click(), ORG.enrollWaiting('gpu-box-02'));
      // lab-mini-02's missing grants, each shown
      await measured(ORG.regrantTitle('lab-mini-02'), () => regrant.click(), ORG.regrantIntro('lab-mini-02'));
      // Ben's grant on studio-mini saved, machine-admin added: studio-mini brought up to date before Touch ID (held there)
      await measured(
        ORG.grantTitle('studio-mini'),
        async (sheet) => {
          await machineRow('studio-mini').getByRole('button', { name: ORG.machineActions('studio-mini'), exact: true }).click();
          await page.getByRole('menu').getByRole('menuitem', { name: ORG.grant, exact: true }).click();
          await sheet.getByRole('combobox', { name: ORG.grantPerson }).selectOption({ label: `${names.get(view.members[3]!.id)!} (${view.members[3]!.email})` });
          await sheet.getByRole('checkbox', { name: /^machine-admin / }).check();
          await sheet.getByRole('button', { name: ORG.grantSave, exact: true }).click();
        },
        ORG.grantSaving('studio-mini'),
      );
      // M4c: the create sheet, its fields filled, where its code goes said
      await measured(
        ORG.createTitle,
        async (sheet) => {
          await create.click();
          await sheet.getByRole('textbox', { name: ORG.createFields.label, exact: true }).fill('devcloud VMs for the clinical research operations render farm');
          await sheet.getByRole('textbox', { name: ORG.createFields.prefix, exact: true }).fill('crops-render-');
          await sheet.getByRole('radiogroup', { name: ORG.createFields.uses, exact: true }).getByText(ORG.createUsesKinds.cap, { exact: true }).click();
          await sheet.getByRole('spinbutton', { name: ORG.createUseCap, exact: true }).fill('40');
          await expect(sheet.getByRole('button', { name: ORG.createConfirm, exact: true })).toBeEnabled();
        },
        ORG.createDestination(DESTINATION.project, DESTINATION.secret),
      );
    } finally {
      await maws.cleanup();
    }
  } finally {
    rmSync(userData, { recursive: true, force: true });
  }
});
