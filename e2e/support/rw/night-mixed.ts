// One window, one checkout, one app session and its shell throughout. A fresh terminal conversation
// per review: X2's bridge takes one fixed piece of text, identical to its first row of history.
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { newEntry, record } from '../../../test/support/rw/observation';
import { terminalRows } from '../remote-page';
import { openSurface, surface } from '../shell';
import { showView, sidebarOf, waitingRow } from '../sidebar';
import { approve, card, create, issue, main, message, sessionRow, state, until } from './app-session';
import { gone, painted, type Native } from './native';
import { target } from './terminal';

const notes = [
  'Collect the changes', 'Review the summary', 'Check the examples', 'Verify the links',
  'Update the checklist', 'Review the wording', 'Confirm the revision', 'Prepare the handoff',
];
const file = 'night.txt';
const words = (ordinal: number, index = 0) => record(ordinal, index).trimEnd();
type Pty = { appSessionId: string; ptyId: string; alive: boolean; cwd: string };

function requireProof(ok: unknown): asserts ok {
  if (!ok) throw new Error('mixed work not confirmed');
}

export async function mixed(n: Native, rehearsal: boolean) {
  const { app: { page }, cwd, appHost, scene } = n;
  const carrier = n.cell.path.split('/')[1] === 'direct' ? 'direct' : 'relay';
  const planned = rehearsal ? 2 : notes.length; // cross a cycle boundary in rehearsal too
  const counts = { cycles: 0, opens: 0, appChats: 0, terminalChats: 0, shellCommands: 0, savesReadBack: 0, approvals: 0 };
  const stalls: { cycle: number; step: string; ms: number }[] = [];
  let extraSearches = 0;
  let cycle = 0;
  let step = 'stage the pair';
  let visible = false;
  let failure: { cycle: number; step: string; blocked: boolean } | null = null;
  let start = performance.now();

  // As in X1, count a second without visible progress once per gap. Don't price reading time,
  // fixture production or the independent audit on the other Mac as a person's wait.
  async function ui<T>(name: string, act: () => Promise<T>) {
    step = name;
    visible = true;
    const from = performance.now();
    try {
      const result = await act();
      visible = false;
      return result;
    } finally {
      const ms = Math.ceil(performance.now() - from);
      // A timed-out action is one block, not both a block and a recovered stall.
      if (!visible && ms >= 1000) stalls.push({ cycle, step, ms });
    }
  }

  try {
    requireProof(scene && appHost && n.cell.key === 'B/send:macos/' + carrier + '/quick');
    const app = await create(n);
    const chat = message(page);
    const transcript = main(page).locator('[data-transcript-scroller]:visible').first();
    const reply = transcript.locator('.transcript-answer:visible').last();
    const composer = (address: string) => main(page).locator('[data-composer=' + JSON.stringify(address) + ']:visible');
    const barrier = (lane: 'A' | 'B', index: number) => n.barrier.split(':')[0] + ':' + lane + '/send:' + n.cell.path + '#' + index;

    async function open(seat: { id: string; address: string }, ordinal: number, lane: 'A' | 'B') {
      const kind = lane === 'A' ? 'terminal' : 'app';
      // sessionRow can reformulate a search when a hydrating listing changes title. Every fill
      // after the first is an extra action, even if the person ultimately gets to the right row.
      const watch = await sidebarOf(page).evaluateHandle(sidebar => {
        let queries = 0;
        const count = (e: Event) => { if (e.target instanceof HTMLInputElement && e.target.type === 'search' && e.target.value) queries++; };
        sidebar.addEventListener('input', count);
        return () => {
          sidebar.removeEventListener('input', count);
          return Math.max(0, queries - 1);
        };
      });
      const row = await ui('find ' + kind + ' chat', () => sessionRow(n, seat, lane)).finally(async () => {
        extraSearches += await watch.evaluate(stop => stop());
        await watch.dispose();
      });
      await ui('open ' + kind + ' chat', async () => {
        await row.click();
        await page.mouse.move(700, 20); // the sidebar holds its order under the pointer
        await composer(seat.address).waitFor();
        await painted(transcript.locator('[data-row-id]').filter({ hasText: words(ordinal, 31) }).last());
        await until(() => chat.isEditable());
        await gone(main(page).locator('[data-link-phase]:visible').first());
      });
      counts.opens++;
      await ui('return to Attention', () => showView(page, 'Attention'));
    }

    async function send(kind: string, address: string, ordinal: number) {
      await ui('compose in ' + kind, async () => {
        requireProof(await composer(address).isVisible() && await chat.textContent() === '');
        await chat.click();
        // Type the 255 characters the fixtures accept, not a trailing line break the composer trims.
        await page.keyboard.insertText(words(ordinal));
        requireProof(await chat.textContent() === words(ordinal));
      });
      await ui('send in ' + kind, async () => {
        await page.keyboard.press('Enter');
        await until(async () => await chat.textContent() === '');
      });
    }

    const term = surface(page, 'terminal').locator('[data-terminal-id]:visible');
    const screen = term.locator('.xterm-screen');
    let shell: string | undefined;
    async function command(text: string, expected: string[]) {
      const id = await ui('show the shell', async () => {
        await openSurface(page, 'Terminal');
        await painted(screen);
        const id = await term.getAttribute('data-terminal-id');
        requireProof(id);
        await until(async () => (await terminalRows(page, id)).some(line => line.trim() !== ''));
        return id;
      });
      step = 'audit the shell on the host';
      const { ptys } = await n.host.request<{ ptys: Pty[] }>('pty.list');
      const mine = ptys.filter(p => p.alive && p.appSessionId === app.id);
      requireProof(mine.length === 1 && mine[0].cwd === cwd);
      shell ??= mine[0].ptyId;
      requireProof(shell && mine[0].ptyId === shell);
      await ui('type a shell command', async () => {
        await term.locator('textarea').focus();
        await page.keyboard.type(text);
      });
      await ui('read shell output', async () => {
        await page.keyboard.press('Enter');
        await until(async () => {
          const rows = await terminalRows(page, id);
          return rows.some((line, i) => line === expected[0] && expected.every((s, j) => rows[i + j] === s));
        });
        await painted(screen);
      });
      counts.shellCommands++;
    }

    const path = join(cwd, file);
    const viewer = page.locator('[data-file-viewer][data-path=' + JSON.stringify(path) + ']');
    const first = viewer.locator('.cm-content .cm-line').first();
    const lines = ['Review notes'];
    const tree = (at: string) => surface(page, 'files').locator('[role="treeitem"][data-kind][data-path=' + JSON.stringify(at) + ']');
    start = performance.now();
    await open(app, app.ordinal, 'B');
    // The shell creates this scratch file only once. The editor has to find it, and later the
    // shell has to read each saved version; neither the command echo nor Save's badge can prove it.
    await command(`(set -C; echo 'Review notes' > ${file}) && cat ${file}`, lines);

    for (const [i, note] of notes.slice(0, planned).entries()) {
      cycle = i + 1;
      const at = async (second: number) => {
        const left = start + (60 * i + second) * 1000 - performance.now();
        if (!rehearsal && left > 0) await wait(left);
      };
      step = 'arm the app turn';
      const key = barrier('B', i);
      await appHost.arm(app.id, app.engine, key, i, false);
      await at(4);
      await send('app chat', app.address, i);
      await ui('read the app reply', () => painted(reply.filter({ hasText: 'RW entered' })));
      step = 'check app entry';
      const trace = async () => (await appHost.trace(app.engine)).filter(t => t.barrier === key);
      const entered = await trace();
      requireProof(entered.filter(t => t.kind === 'receive').length === 1 &&
        entered.filter(t => t.kind === 'entered').length === 1 && entered.every(t => t.launch === app.launch));
      counts.appChats++;

      await at(10);
      await ui('show Files', async () => {
        await openSurface(page, 'Files');
        if (i === 0) {
          const root = tree(cwd);
          if (await root.getAttribute('aria-expanded') !== 'true') await root.click();
          await tree(path).waitFor();
        }
      });
      await ui('open the notes', async () => {
        if (i === 0) await tree(path).click();
        await painted(first.filter({ hasText: lines[0] }));
      });
      await at(15);
      await ui('edit the notes', async () => {
        await first.click({ position: { x: 3, y: 4 } });
        await page.keyboard.press('Home');
        await page.keyboard.type(note);
        await page.keyboard.press('Enter');
        await painted(first.filter({ hasText: note }));
        requireProof(await viewer.getAttribute('data-dirty') === 'true');
      });
      await at(21);
      await ui('save the notes', async () => {
        await viewer.locator('[data-editor-controls]').getByRole('button', { name: 'Save', exact: true }).click();
        await painted(viewer.and(page.locator('[data-dirty="false"]')));
      });
      lines.unshift(note);
      await at(26);
      await command(`cat ${file} && echo checked ${cycle}`, [...lines, 'checked ' + cycle]);
      counts.savesReadBack++;

      step = 'stage the terminal conversation';
      const ordinal = notes.length + i;
      const seat = await target(n, await n.producer.terminal(ordinal, 'small'), 32);
      await at(32);
      await open(seat, ordinal, 'A');
      const rows = transcript.locator('[data-row-id]');
      const before = await rows.evaluateAll(nodes => nodes.map(el => el.getAttribute('data-row-id')!));
      await at(39);
      step = 'arm terminal delivery';
      const witness = await n.producer.arm(barrier('A', ordinal), seat.engine, null);
      try {
        await send('terminal chat', seat.address, ordinal);
        await ui('read the new terminal turn', async () => {
          await until(async () => newEntry(await rows.evaluateAll(nodes => nodes.flatMap(el => {
            const text = el.textContent?.match(/\d{16}[A-Z]{239}/)?.[0];
            return text ? [{ id: el.getAttribute('data-row-id')!, text }] : [];
          })), ordinal, before));
          await painted(rows.filter({ hasText: words(ordinal) }).last());
        });
        step = 'check terminal entry';
      } finally {
        const { final, executor } = await witness.finish();
        requireProof(!final.fault && final.entered === 1 && executor.result === 'entered');
      }
      counts.terminalChats++;

      await at(45);
      const request = 100 + i;
      step = 'raise an approval on the host';
      await issue(n, app, 'rw ask ' + request);
      const notice = waitingRow(page, app.address, 'Needs approval');
      await ui('see approval from the other chat', async () => {
        await painted(notice);
        requireProof(await composer(seat.address).isVisible());
      });
      await at(51);
      await ui('open the approval', async () => {
        await notice.click();
        await page.mouse.move(700, 20);
        await composer(app.address).waitFor();
        await painted(card(page).filter({ hasText: words(request) }));
        await painted(approve(page));
      });
      counts.opens++;
      await at(58);
      await ui('allow once', async () => {
        await approve(page).click();
        await gone(approve(page));
      });
      await ui('see the approval settled', async () => {
        await painted(reply.filter({ hasText: 'RW settled' }));
        await gone(notice);
      });
      step = 'check the answer on the host';
      await until(async () => (await state(n, app)).turn === null);
      const events = await trace();
      const answers = events.filter(t => t.kind === 'answer');
      requireProof(answers.length === 1 && answers[0].decision === 'allow' &&
        events.filter(t => t.kind === 'settled').length === 1 &&
        events.filter(t => t.kind === 'entered').length === 1 &&
        events.every(t => t.launch === app.launch && !['misdirected', 'unexpected'].includes(t.kind)));
      counts.approvals++;
      counts.cycles++;
    }
  } catch {
    // No Playwright error text, transcript, address, path or private machine metadata in evidence.
    failure = { cycle, step, blocked: visible };
  }
  const blocked = Number(failure?.blocked === true);
  // A slow action that completes without help is a stall, not another press.
  const interventions = extraSearches + blocked;
  const pass = !failure && counts.cycles === planned;
  return { carrier, rehearsal, planned, elapsedMs: Math.ceil(performance.now() - start), pass,
    verdict: pass ? 'PASS' : 'FAIL', counts, interventions, stalls, extraSearches, blocked, failure };
}

export function mixedReport(data: Awaited<ReturnType<typeof mixed>>): string {
  const { carrier, rehearsal, verdict, counts: c, failure, stalls } = data;
  return [
    `**${carrier}: ${rehearsal ? 'rehearsal, ' : ''}${verdict}.** ${c.cycles}/${data.planned} mixed cycles in ${(data.elapsedMs / 1000).toFixed(1)} s, one window and checkout.`,
    `${c.opens} chat opens, ${c.appChats} app sends and replies, ${c.terminalChats} terminal sends, ${c.shellCommands} shell commands, ${c.savesReadBack} edits and saves read back in that shell, ${c.approvals} approvals answered across Macs.`,
    `Interventions: ${data.interventions} (${data.extraSearches} extra searches, ${data.blocked} blocked actions). Separately, ${stalls.length} waits of at least 1 s completed without help. No retry of a send, save or approval.`,
    ...stalls.map(s => `- ${s.cycle ? 'Cycle ' + s.cycle : 'Opening'}: ${s.step}, ${s.ms} ms.`),
    ...(failure ? [`Stopped at ${failure.step} (${failure.blocked ? 'blocked action' : 'unverified setup or result'}).`] : []),
    'Pass means the work completed and was verified, not that it was uninterrupted. Scripted chat fixtures, real shell; device confirmation simulated. Reading pauses and host audits excluded from stall counts.',
  ].join('\n\n');
}
