// The project channel drawn by the real renderer (P5 O8 M7a and M7b, docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md).
// A project's Channel tab, opened from its row's menu, over a seeded channel with real-world variety: long member names,
// aliases, titles and machine names; an exchange of 40 messages, opened in place; an earlier question from the log; a
// refused word and a not-sent one; the channel offline; under "Waiting on you", a permission and a question of the
// project's own sessions; and the sessions' to-human entries from three machines. The case asserts what only a laid-out
// page can say: under classic scrollbars the footer and a stream row share both edges, nothing in the tab is wider than
// its box, every action is drawn whole inside its entry, and, in a 420 px column (a split pane's) too, every row's names give
// way in one order (the title, the labels, the chip, then the alias, never under twelve characters; UX wave U11a M3,
// board 505). What each entry says is `src/renderer/src/channel`'s unit tests'.
//
// The channel is seeded where no real log can hold it at once: under MAWS_E2E=1 a harness build's main answers
// `org.status` and the project's `org.channel.open` from a file the `org.*` schemas admit (src/main/org/channel-fixture.ts),
// so the real renderer draws what main would send. The waiting cards are attention's: C5's stub scenario holds the
// project (its sminos id the channel's) and two of its sessions, the permission's and the question's of the shell's own
// scenario (test/fixtures/shell/nine-sessions.json). `pnpm e2e:settings` builds the harness; under any other build the
// case skips.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Locator } from '@playwright/test';
import { sheetSrc } from '../src/shared/ipc/schema/channel';
import type { ChannelAnswer, ChannelEvent, ChannelHost, ChannelMachine, ChannelSession, OrgMember, OrgStatus } from '../src/shared/ipc/schema/org';
import { readOrMintMachineRef } from '../src/shared/machine/identity-file';
import type { MachineRef } from '../src/shared/machine/ref';
import { memberNames } from '../src/shared/org/member-name';
import { CHANNEL } from '../src/renderer/src/channel/copy';
import { addressed } from './support/address';
import { actionsNotWhole, type ActionEntry } from './support/actions-whole';
import { launchMaws, REPO_ROOT } from './support/launch';
import { showProjectList } from './support/sidebar';

// A packaged app is built without the harness (`pnpm build:app`), whatever `out/` holds now; a plain build's main lacks the seam.
const HARNESS_BUILT = !process.env.MAWS_E2E_EXECUTABLE && existsSync(join(REPO_ROOT, 'out/renderer/harness.html'));
const FIXTURE_ENV = 'MAWS_E2E_CHANNEL'; // channel-fixture.ts's CHANNEL_FIXTURE_ENV

const PROJECT = '5d2c7e1a-9b3f-4c8d-a6e5-0f1b2c3d4e5f';
const PROJECT_ID = 'proj-northwind-clinical'; // the local project the scenario files the sessions under
const PROJECT_NAME = 'northwind-clinical-research-operations-platform-migration';
const S1 = 'e0ad139c-18bc-45bd-9489-be8653145f80';
const S2 = 'f1be24ad-29cd-46ce-a59a-cf9764256091';
const S3 = 'a2cf35be-3ade-46ce-a59a-df0875367102';
const S4 = 'b3d046cf-4bef-47df-b6ab-e01986478213';
// The question sheet's C5 (§Z): a MAWS-run session's sheet question on this Mac, told by lane B, and its outcome told by
// lane A (sminos's projection), both under the sheet's src (`sheetSrc`); drawn as one question with its answer.
const SHEET_ENGINE = 'c4e157d0-5cf0-48e0-87bc-f12a97589324';
const SHEET_QUESTION = 'Which reviewers should sign off the shard migration?';
const SHEET_ANSWER = '"Which reviewers should sign off the shard migration?" → The clinical leads.';
const WAITING = ['app-3eb04b84', 'app-d095dc75']; // the scenario's permission and question sessions
const TITLES = ['Approve the shard rerun on the clinical research operations cluster before the nightly window', 'Choose the colours for the migration dashboard']; // theirs, in that order
const EXCHANGE = 40;

/** Two other machines, as their refs are minted (22 base64url characters). */
const STUDIO = randomBytes(16).toString('base64url') as MachineRef;
const RENDER = randomBytes(16).toString('base64url') as MachineRef;
const RENDER_NAME = 'render-farm-03.clinical-research-operations.northwind-health';
/** The MAWS ask of this Mac's question session: two questions, each answered. */
const ASK = 'toolu_01AskNorthwind';

const memberId = () => randomBytes(16).toString('hex');
const nonce = () => randomBytes(16).toString('base64url');

/**
 * The machines' to-human entries as main merges them (oldest first) and the machines themselves: this Mac live, `studio-mini`
 * offline as of `asOf.studio`, `render-farm-03…` unavailable (an older MAWS) with an entry from its cache. Lane A's are
 * keyed by `<project>/<writer>/<seq>` as the endpoint keys sminos's host events, lane B's by the spine's `lane-b` srcs.
 */
function seededHosts(local: MachineRef, at: (minutesAgo: number) => string): { hosts: ChannelHost[]; machines: ChannelMachine[] } {
  const asOf = { studio: at(25), render: at(3 * 60) };
  const hosts: ChannelHost[] = [];
  const add = (machine: MachineRef, host: Omit<ChannelHost, 'key' | 'machine' | 'id' | 'order'>) => {
    const id = String(hosts.length + 1);
    hosts.push({ key: `${machine} ${id}`, machine, id, ...host, order: hosts.length }); // main's place: the seed's order
  };
  const laneA = (session: string, machine: string, seq: number) => `${PROJECT}/${encodeURIComponent(`${machine}/${session}`)}/${seq}`;
  const laneB = (session: string, ...rest: string[]) => [PROJECT, 'lane-b', session, ...rest].join('/');
  const [permission, question] = WAITING;
  add(STUDIO, {
    lane: 'A',
    session: S1,
    kind: 'question',
    text: 'Which shards should tonight’s rerun take?\n\nAnd should the merge wait for it, given the retry budget is at two of three?',
    choices: ['All eight shards', 'Only the three that failed last night', 'None: skip the rerun and merge with the flaky shards marked as known failures in the clinical research suite'],
    at: at(70),
    src: laneA(S1, 'studio-mini', 41),
  });
  add(STUDIO, { lane: 'A', session: S1, kind: 'answered', text: 'Only the three that failed last night', at: at(68), src: laneA(S1, 'studio-mini', 42) });
  add(local, {
    lane: 'B',
    session: permission,
    kind: 'message',
    text: 'The shard rerun needs the cluster’s write permission before the nightly window. The plan is at https://docs.northwind-health.example/clinical-research-operations/runbooks/2026-11/nightly-shard-rerun-with-the-cache-bound-fix-applied.md.',
    at: at(60),
    src: laneB(permission, 'call', 'toolu_01MsgNorthwind'),
  });
  add(local, { lane: 'B', session: question, kind: 'question', text: 'Which palette should the migration dashboard use?', choices: ['Northwind brand', 'High contrast', 'The clinical research operations palette from the 2025 style guide'], at: at(45), src: laneB(question, 'ask', ASK, 'q1') });
  add(local, { lane: 'B', session: question, kind: 'question', text: 'Should the dashboard show retried shards?', choices: ['Yes', 'No'], at: at(45), src: laneB(question, 'ask', ASK, 'q2') });
  add(local, { lane: 'B', session: question, kind: 'answered', text: 'High contrast', at: at(43), src: laneB(question, 'ask', ASK, 'q1', 'answered') });
  add(local, { lane: 'B', session: question, kind: 'answered', text: 'Yes', at: at(43), src: laneB(question, 'ask', ASK, 'q2', 'answered') });
  add(local, { lane: 'B', session: question, kind: 'question', text: SHEET_QUESTION, choices: ['The clinical leads', 'The platform team'], at: at(40), src: sheetSrc(PROJECT, SHEET_ENGINE, 'q1', 'question') });
  add(local, { lane: 'A', session: SHEET_ENGINE, kind: 'answered', text: SHEET_ANSWER, at: at(38), src: sheetSrc(PROJECT, SHEET_ENGINE, 'q1', 'answered') });
  add(RENDER, { lane: 'A', session: S2, kind: 'message', text: 'Shards 1 to 8 are queued on the render farm; the first finishes in about twenty minutes.', at: at(30), src: laneA(S2, RENDER_NAME, 7) });
  add(STUDIO, { lane: 'A', session: S4, kind: 'message', text: 'Migration notes are in docs/migrations/channel-cache-bound.md, with the eviction table.', at: at(12), src: laneA(S4, 'studio-mini', 9) });
  const machines: ChannelMachine[] = [
    { machine: local, name: 'MacBook', state: 'live', asOf: at(1) },
    { machine: RENDER, name: RENDER_NAME, state: 'unavailable', asOf: asOf.render },
    { machine: STUDIO, name: 'studio-mini', state: 'offline', asOf: asOf.studio },
  ];
  return { hosts, machines };
}

/** The channel as main would answer it, offline, `now` the clock the times read from; `local` this Mac's ref. */
function seededChannel(now: number, local: MachineRef): { status: Extract<OrgStatus, { state: 'registered' }>; answer: ChannelAnswer & { ok: true } } {
  const ana = { id: memberId(), email: 'ana.lopez@northwind.example' };
  const long = { id: memberId(), email: 'maximiliana.featherstonehaugh-villanueva-oyelaran@clinical-research-operations.northwind-health.example' };
  const names = memberNames([ana, long]);
  const member = (m: { id: string; email: string }): OrgMember => ({ ...m, name: names.get(m.id)! });

  const sessions: ChannelSession[] = [
    { session: S1, alias: 'maws-45', machine: 'studio-mini', title: 'Refactor the channel cache bound so a phase-one writer larger than both bounds still verifies once', member: true, authenticated: true },
    { session: S2, alias: 'ci-optimization-coordinator-for-the-clinical-research-shards', machine: 'render-farm-03.clinical-research-operations.northwind-health', title: 'Rerun the flaky shards of the clinical research operations suite', member: true, authenticated: true },
    { session: S3, alias: 'oldmini', machine: 'oldmini', title: null, member: false, authenticated: false },
    { session: S4, alias: 'docs-writer', machine: 'studio-mini', title: 'Write the migration notes', member: true, authenticated: true },
  ];
  const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();
  const events: ChannelEvent[] = [];
  const add = (writer: string, body: Record<string, unknown>, rest: Pick<ChannelEvent, 'label'> & Partial<Pick<ChannelEvent, 'session' | 'by' | 'author' | 'owners'>>) => {
    const seq = events.filter((e) => e.writer === writer).length + 1;
    events.push({ offset: events.length, writer, seq, event: { writer, seq, ...body }, ...rest });
  };
  // A phase-1 writer: three events a machine attested at migration, and one past its attestation.
  for (const [i, text] of ['Starting the nightly import of the clinical shards.', 'Shard 3 of 8 is slow again.', 'Import done; 2 shards retried.', 'Leaving the old queue in place until the move.'].entries()) {
    add(`oldmini/${S3}`, { kind: 'say', from: 'oldmini', to: '*', text, ts: at(6 * 1440 - i) }, { session: S3, ...(i < 3 ? ({ label: 'migrated', by: 'studio-mini' } as const) : ({ label: 'legacy' } as const)) });
  }
  add(
    `oldmini/${S3}`,
    { kind: 'question', from: 'oldmini', text: ['Ship the migration tonight, or wait for the second review of the clinical research shards?'], choices: ['Ship tonight', 'Wait for the review'], ts: at(6 * 1440 - 5) },
    { session: S3, label: 'migrated', by: 'studio-mini' },
  );
  add(
    `hub/${long.id}`,
    { kind: 'human', from: 'human', member: long.id, to: '*', text: 'The review notes are at https://docs.northwind-health.example/clinical-research-operations/migrations/2026-11/channel-cache-bound-review-notes-final-final-v3.md — please read them before rerunning anything.', ts: at(95), created: at(95), nonce: nonce() },
    { label: 'verified', author: member(long) },
  );
  const lines = ['The cache bound evicts the prefix of the phase-one writer.', 'Rerunning shard 3 of 8 now.', 'Can you hold the merge until it lands?', 'Holding. The retry budget is at two of three.'];
  for (let i = 0; i < EXCHANGE; i++) {
    const [from, to] = i % 2 === 0 ? [sessions[0], sessions[1]] : [sessions[1], sessions[0]];
    add(
      `${from.machine}/${from.session}`,
      { kind: 'say', from: from.machine, to: [{ session: to.session, alias: to.alias }], text: `${lines[i % lines.length]} (${i + 1})`, ts: at(90 - i * 2), created: at(90 - i * 2) },
      { session: from.session, label: 'verified', owners: [member(ana), member(long)] },
    );
  }
  add(`studio-mini/${S4}`, { kind: 'say', from: 'studio-mini', to: '*', text: 'Migration notes drafted: docs/migrations/channel-cache-bound.md, with the eviction table and the checkpoint format.', ts: at(10), created: at(10) }, { session: S4, label: 'verified', owners: [member(ana)] });
  add(`hub/${ana.id}`, { kind: 'human', from: 'human', member: ana.id, to: '*', text: 'Thanks all. I will merge once shard 3 is green.', ts: at(8), created: at(8), nonce: nonce() }, { label: 'verified', author: member(ana) });

  const asOf = at(7);
  const seeded = seededHosts(local, at);
  const answer: ChannelAnswer & { ok: true } = {
    ok: true,
    rev: 1,
    events,
    sessions,
    pending: [
      { nonce: nonce(), text: `@${sessions[1].alias} please keep the clinical shards out of tonight's rerun`, to: [{ session: S2, alias: sessions[1].alias }], state: { refused: 'not-reachable' } },
      { nonce: nonce(), text: 'Back in ten minutes; leave the merge to me.', to: '*', state: 'not-sent' },
    ],
    unverified: 2,
    asOf,
    live: false,
    hosts: seeded.hosts,
    machines: seeded.machines,
  };
  const status: Extract<OrgStatus, { state: 'registered' }> = {
    state: 'registered',
    org: 'northwind-health',
    hub: 'https://desk.northwind-health.example',
    member: { id: ana.id, email: ana.email },
    device: randomBytes(16).toString('base64url'),
    session: 'signed-in',
    hubAccess: 'unreachable',
    head: { version: 41, issued: at(3 * 1440) },
    problem: null,
    signer: null,
    pairing: null,
    enrolling: null,
    hubRowsLeft: [],
    delegations: { creating: false, rev: 0 },
  };
  return { status, answer };
}

/** C5's stub scenario: the project the channel's sminos id joins, holding the shell scenario's permission and question sessions. */
function scenario(): unknown {
  const shell = JSON.parse(readFileSync(join(REPO_ROOT, 'test/fixtures/shell/nine-sessions.json'), 'utf8')) as Record<string, Array<Record<string, unknown>>>;
  const ours = (entry: Record<string, unknown>) => WAITING.includes((entry.appId ?? entry.appSessionId) as string);
  return {
    version: 1,
    projects: [
      {
        id: PROJECT_ID,
        name: PROJECT_NAME,
        directory: `/Users/ana/Developer/${PROJECT_NAME}`,
        order: 0,
        createdAt: '2026-09-01T09:00:00.000Z',
        org: { key: `smns:${PROJECT}`, name: PROJECT_NAME, source: 'smns', smnsId: PROJECT },
      },
    ],
    sessions: shell.sessions.filter(ours).map((s, i) => ({ ...s, projectId: PROJECT_ID, title: { text: TITLES[i], source: 'user' } })),
    digests: shell.digests.filter(ours),
    engine: shell.engine.filter(ours),
    attention: shell.attention.filter(ours),
    timeline: [],
  };
}

// What is wider than its box under `root`: the root and every block that text lands in (an entry, its header, a bubble,
// a list, a card's own blocks, a party: its alias, which never gives way, past a party squeezed narrower). A text item
// too wide for its block shows as that block's overflow; a run truncated on purpose (a `truncate` span) is no fault. Each offender as `<tag> "<text>" scrollWidth > clientWidth`.
function overflowing(root: Element): string[] {
  return [root, ...Array.from(root.querySelectorAll('article, section, header, div, p, ol, ul, li, h2, button, [data-channel-party]'))]
    .filter((el) => el.scrollWidth > el.clientWidth)
    .map((el) => `${el.tagName.toLowerCase()}${el.hasAttribute('data-channel-entry') ? `[${el.getAttribute('data-channel-entry')}]` : ''} "${(el.textContent ?? '').slice(0, 60)}" ${el.scrollWidth} > ${el.clientWidth}`);
}

// board 505 (UX wave U11a M3; the execution document's Interfaces §E): a Channel row's names, measured in the page. A
// part's whole width is its text's, under its own ceiling where it has one (the chip's 24 characters), so a chip cut at
// that ceiling holds its whole width and has not given way; its least width is twelve characters for an alias (or its
// whole, where less), the recipients' floor for a label, and nothing for the others. The rows §E's order governs are the
// rows that name a session (say rows, exchange rows and their lines, host rows, to-human headers): each holds an alias.
// A person's words (a `words` row) name a member, not a session: its header is no row of names, though its recipients
// are drawn as the same label, so it is left out, and a row that names a session without its `Names` group is a fault.
function measureNames(root: Element) {
  const RANK: Record<string, number> = { title: 0, label: 1, chip: 2, alias: 3 };
  const ROW = 'header, button, li > div';
  const rows = new Set(Array.from(root.querySelectorAll('[data-name-part="alias"]')).map((part) => part.closest(ROW)).filter((row): row is Element => row !== null));
  const text = (el: HTMLElement) => el.querySelector<HTMLElement>('[data-machine-chip]') ?? el;
  const width = (el: Element) => el.getBoundingClientRect().width;
  const ceiling = (el: HTMLElement) => {
    const max = getComputedStyle(text(el)).maxWidth;
    return max.endsWith('px') ? Number.parseFloat(max) : Infinity;
  };
  const whole = (el: HTMLElement) => Math.min(text(el).scrollWidth, ceiling(el));
  const twelve = (el: HTMLElement) => {
    const probe = document.createElement('span');
    probe.style.cssText = 'position: absolute; visibility: hidden; display: block; width: 12ch';
    el.append(probe);
    const px = probe.getBoundingClientRect().width;
    probe.remove();
    return px;
  };
  const least = (el: HTMLElement) => {
    const kind = el.getAttribute('data-name-part');
    if (kind === 'alias') return Math.min(twelve(el), whole(el));
    if (kind === 'label') return Math.min(Number.parseFloat(getComputedStyle(el).minWidth) || 0, whole(el));
    return 0;
  };
  const gaveWay = (el: HTMLElement) => width(el) + 1 < whole(el);
  /** Two boxes on one line of a row: their boxes overlap in height. */
  const sameLine = (a: Element, b: Element) => {
    const [x, y] = [a.getBoundingClientRect(), b.getBoundingClientRect()];
    return x.top < y.bottom && y.top < x.bottom;
  };
  const order: string[] = [];
  const lines: string[] = [];
  for (const row of rows) {
    const name = `${row.tagName.toLowerCase()} "${(row.textContent ?? '').slice(0, 40)}"`;
    const parts = Array.from(row.querySelectorAll<HTMLElement>('[data-name-part]')).filter((part) => part.closest(ROW) === row);
    for (const part of parts) {
      const kind = part.getAttribute('data-name-part')!;
      if (kind === 'alias' && width(part) + 1 < least(part)) order.push(`${name} alias: ${width(part)} px, under its ${least(part)}`);
      if (!gaveWay(part)) continue;
      for (const before of parts) {
        if (RANK[before.getAttribute('data-name-part')!]! < RANK[kind]! && width(before) > least(before) + 1) order.push(`${name} ${kind} gave way while its ${before.getAttribute('data-name-part')} holds ${width(before)} px`);
      }
    }
    // The names never split between lines; whatever the row moves to another line is a fixed part, never a name.
    const names = row.querySelector(':scope > [data-names]');
    if (names === null) {
      lines.push(`${name}: its names are not one group`);
      continue;
    }
    const visible = parts.filter((part) => width(part) > 0);
    for (const part of visible) if (!sameLine(part, visible[0]!)) lines.push(`${name}: its ${part.getAttribute('data-name-part')} is on another line than its ${visible[0]!.getAttribute('data-name-part')}`);
    const moved = Array.from(row.children).filter((child) => child !== names && width(child) > 0 && !sameLine(child, names));
    for (const child of moved) if (child.querySelector('[data-name-part]') !== null) lines.push(`${name}: a name is outside its group`);
  }
  return { order, lines };
}

/** A box's left and right edges, in CSS pixels. */
const edgesOf = (locator: Locator) =>
  locator.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return { left: box.left, right: box.right };
  });
/** Two boxes share both edges, to within half a pixel. */
async function expectSameEdges(a: Locator, b: Locator, message: string): Promise<void> {
  const [x, y] = [await edgesOf(a), await edgesOf(b)];
  expect(Math.max(Math.abs(x.left - y.left), Math.abs(x.right - y.right)), `${message}: ${JSON.stringify(x)} against ${JSON.stringify(y)}`).toBeLessThan(0.5);
}

/** An action lies inside its entry, or its card. */
const ENTRY: ActionEntry = { selector: '[data-channel-entry], [data-channel-card]', name: 'its entry', probe: 'data-channel-entry="probe"' };

test.skip(!HARNESS_BUILT, "the seeded channel needs a harness build's main (pnpm e2e:settings)");

test('channel: a seeded project channel offline, its exchange of 40 opened: the footer lines up with the stream, nothing overflows, every action is whole, and the names give way in one order, in a 420 px column too', async () => {
  test.setTimeout(120_000);
  const userData = realpathSync(mkdtempSync(join(tmpdir(), 'maws-channel-')));
  try {
    const local = readOrMintMachineRef(userData); // the machine the app will be, which this Mac's entries name
    const { status, answer } = seededChannel(Date.now(), local);
    const fixture = join(userData, 'channel.json');
    writeFileSync(fixture, JSON.stringify({ status, project: PROJECT, answer }));
    const stub = join(userData, 'channel-scenario.json');
    writeFileSync(stub, JSON.stringify(scenario()));
    // Classic scrollbars, which take width from the view, as on any Mac with a mouse attached (org-page.spec.ts's reason).
    const maws = await launchMaws({ userData, env: { [FIXTURE_ENV]: fixture, MAWS_SESSION_SOURCE: `stub:${stub}` }, appKitDefaults: { AppleShowScrollBars: 'Always' } });
    try {
      const { page } = maws;
      // Opened as a person opens it: the project row's menu, Channel.
      await showProjectList(page);
      const row = page.locator(`[data-menu="project:${await addressed(page, PROJECT_ID)}"]`).first();
      await expect(row).toBeVisible({ timeout: 15_000 });
      await row.click({ button: 'right' });
      await page.getByRole('menuitem', { name: CHANNEL.menuItem, exact: true }).click();
      const channel = page.locator(`[data-channel="${PROJECT}"]`);
      const log = channel.getByRole('log');
      const footer = channel.locator('[data-channel-offline]');
      const say = channel.locator('[data-channel-entry="say"]').first();

      // The whole seed drawn, before anything is measured: the exchange, the words' states, the machines' to-human entries
      // (one ask's two questions and one sheet question among them), the footer and the project's waiting cards.
      const exchange = channel.locator(`[data-channel-entry="exchange"][data-channel-label="verified"][data-count="${EXCHANGE}"]`);
      await expect(exchange).toHaveCount(1);
      await expect(channel.locator('[data-word-state="refused"]')).toHaveCount(1);
      await expect(channel.locator('[data-word-state="not-sent"]')).toHaveCount(1);
      await expect(channel.locator('[data-channel-entry="to-human"]')).toHaveCount(7);
      await expect(footer).toBeVisible();
      await expect(channel.locator('[data-channel-waiting] [data-channel-card]')).toHaveCount(2);

      // board 505: the footer reserves the stream's gutter too, so its column is the rows'.
      await expect.poll(() => log.evaluate((el) => (el as HTMLElement).offsetWidth - el.clientWidth), { message: "the stream's scrollbar takes width (classic scrollbars)" }).toBeGreaterThan(0);
      await expectSameEdges(footer, say, 'the footer and a stream row share both edges under classic scrollbars');

      // The exchange opened in place: its 40 messages, each under its sender.
      await exchange.getByRole('button').first().click();
      await expect(exchange.locator('[data-channel-exchange-messages] > li')).toHaveCount(EXCHANGE);
      expect(await channel.evaluate(overflowing), 'nothing in the Channel tab is wider than its box').toEqual([]);
      const atDefault = await channel.evaluate(measureNames); // the titles still drawn, so a name that gives way before them shows
      expect(atDefault.order, "every row's names give way in §E's order").toEqual([]);
      expect(atDefault.lines, "every row's names stay on one line").toEqual([]);
      expect(await channel.getByRole('button').count(), 'the seeded channel offers its actions').toBeGreaterThan(0);
      expect(await channel.evaluate(actionsNotWhole, ENTRY), 'every action is drawn whole inside its entry').toEqual([]);

      // board 505: in a column about 420 px wide (a split pane's) no row overflows and the names give way in the one order:
      // the long alias, title and machine of the seed's second session meet there, the exchange opened. A row too narrow
      // for its names' minimums and its fixed parts moves the fixed parts after the names under them; the names never split.
      await channel.evaluate((el) => void ((el as HTMLElement).style.width = '420px'));
      await expect.poll(() => channel.evaluate((el) => Math.round(el.getBoundingClientRect().width))).toBe(420);
      expect(await channel.evaluate(overflowing), 'nothing in a 420 px Channel is wider than its box').toEqual([]);
      const narrow = await channel.evaluate(measureNames);
      expect(narrow.order, "in a 420 px Channel every row's names give way in §E's order").toEqual([]);
      expect(narrow.lines, 'in a 420 px Channel no row splits its names, and only fixed parts leave the names’ line').toEqual([]);
    } finally {
      await maws.cleanup();
    }
  } finally {
    rmSync(userData, { recursive: true, force: true });
  }
});
