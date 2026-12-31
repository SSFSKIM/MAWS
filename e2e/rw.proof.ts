// RW8: one journey through a session on another machine, as a person has it, with the faults of real use at chosen
// points (docs/doperpowers/specs/2026-12-20-remote-workstation-design.md, "Delivery order", item 2). A tool run by hand
// (`pnpm e2e:rw-proof`), no gate: it takes the real sminos daemon from a doperpowers checkout, and its product is what it
// says, not its colour.
//
// Every step is judged twice. What came of it is read from the machine that ran it: how often a message stands in B's
// conversation, how often its engine was stopped or answered. What it was like is read from the window, frame by frame
// (e2e/support/rw/saw.ts): how long a session showed nothing, which words stood, what moved by itself. A step that comes
// out right after ten seconds of an empty pane says both. A step that breaks is written down and the journey goes on.
//
// RW_PROOF_SETTING names the network, the other machine's build and the load beside it (SETTINGS). Each step is one
// `RWPROOF {json}` line of the log; the whole account, with pictures, goes to the output directory.
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { expect, test, type Page } from '@playwright/test';
import { accountOf, firstWhen, tell, type Frame } from '../test/support/rw/saw';
import { beginTransfers } from '../test/support/rw/route-transfer';
import { hideSideColumn, openSurface } from './support/shell';
import { waitingRow } from './support/sidebar';
import { approve, card, commandGate, main, message, primary } from './support/rw/app-session';
import { drain, watch } from './support/rw/saw';
import { isolated } from './support/rw/source';
import { TwoMachines, type Lane, type Session, type Setting } from './support/rw/two-machines';

const SETTINGS: Record<string, Setting> = {
  relay: { name: 'relay', path: 'macos/relay/quick' },
  direct: { name: 'direct', path: 'macos/direct/quick' },
  slow: { name: 'slow', path: 'macos/relay/impaired' },
  load: { name: 'load', path: 'macos/relay/quick', load: 3 },
  old: { name: 'old', path: 'macos/relay/quick', oldMachine: true },
};
const B = 'B';
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

test('RW8: the journey', async () => {
  test.setTimeout(50 * 60_000);
  const setting = SETTINGS[process.env.RW_PROOF_SETTING ?? 'relay'];
  if (setting === undefined) throw new Error(`RW_PROOF_SETTING is one of ${Object.keys(SETTINGS).join(', ')}`);
  const only = process.env.RW_PROOF_ONLY ? new RegExp(process.env.RW_PROOF_ONLY) : null;
  const dir = join(test.info().project.outputDir, `rw-proof-${setting.name}`);
  mkdirSync(dir, { recursive: true });
  const wrong: string[] = [];
  let played = 0;

  await isolated(async (scratch, input) => {
    const stage = await TwoMachines.start(scratch, setting, input);
    const { route } = stage;
    let frames: Frame[] = [];
    let shot = 0;
    const read = async () => { frames.push(...(await drain(stage.page).catch(() => []))); };
    const picture = async (name: string, page = stage.page) => { await page.screenshot({ path: join(dir, `${String((shot += 1)).padStart(2, '0')}-${name}.png`) }).catch(() => undefined); };

    // ---- a step -----------------------------------------------------------------------------------------------------

    /** What a step says of itself: `did` starts its clock at the person's act; `is` holds a fact to what it should be. */
    interface Step { did(): void; since(): number; is(what: string, found: unknown, should: unknown): void; when(what: string, key: string, is: (value: unknown) => boolean): Promise<number | null>; note(what: string, value: unknown): void }
    const step = async (name: string, lane: Lane | 'both', body: (s: Step) => Promise<void>) => {
      if (only !== null && !only.test(name)) return;
      played++;
      await read();
      frames = frames.slice(-400);
      let from = Date.now();
      const facts: { what: string; found: unknown; should: unknown; ok: boolean }[] = [];
      const times: Record<string, number | null> = {};
      const notes: Record<string, unknown> = {};
      let broke: string | null = null;
      const began = Date.now();
      try {
        await body({
          did: () => { from = Date.now(); },
          since: () => Date.now() - from,
          is: (what, found, should) => { facts.push({ what, found, should, ok: JSON.stringify(found) === JSON.stringify(should) }); },
          when: async (what, key, is) => {
            await read();
            const at = firstWhen(frames, key, from, is);
            times[what] = at === null ? null : Math.round(at);
            if (at === null) throw new Error(`no observed frame: ${what}`);
            return times[what];
          },
          note: (what, value) => { notes[what] = value; },
        });
      } catch (error) {
        broke = stripVTControlCharacters(error instanceof Error ? error.message : String(error)).slice(0, 900);
      }
      const to = Date.now();
      await read();
      await picture(`${lane}-${name}`.replace(/[^\w]+/g, '-'));
      const account = accountOf(frames, from, to);
      const line = { setting: setting.name, step: name, lane, ok: broke === null && facts.every((f) => f.ok), took: to - began, times, ...(broke && { broke }), wrong: facts.filter((f) => !f.ok), facts: facts.filter((f) => f.ok).map((f) => f.what), notes, account, load: Math.round(loadavg()[0]! * 10) / 10 };
      console.log(`RWPROOF ${JSON.stringify(line)}`);
      appendFileSync(join(dir, 'journey.jsonl'), `${JSON.stringify(line)}\n`);
      appendFileSync(join(dir, 'journey.md'), [
        `## ${name} (${lane})${line.ok ? '' : ': NOT RIGHT'}`, ...Object.entries(times).map(([what, at]) => `- ${what}: ${at === null ? 'never' : `${at} ms`}`),
        ...(broke ? [`- broke: ${broke}`] : []), ...facts.map((f) => `- ${f.ok ? '' : 'WRONG: '}${f.what}: ${JSON.stringify(f.found)}${f.ok ? '' : `, should be ${JSON.stringify(f.should)}`}`),
        ...tell(account).map((l) => `- saw: ${l}`), '', ''].join('\n'));
      if (!line.ok) wrong.push(`${name} (${lane}): ${broke ?? line.wrong.map((f) => `${f.what}: ${JSON.stringify(f.found)}`).join('; ')}`);
      if (broke !== null) {
        // the next step starts from a link that works and a window that stands
        route.cut();
        route.restore();
        if (stage.page.isClosed()) await launch();
        await stage.linkUp().catch(() => undefined);
        await stage.clear().catch(() => undefined);
      }
    };

    // ---- what a person does -----------------------------------------------------------------------------------------

    const launch = async () => {
      const launched = await stage.launch('first', false);
      await watch(launched.page);
      return launched;
    };
    const open = async (s: Session, act: () => void = () => undefined) => {
      for (let left = 5; ; left -= 1) { // a row found by its name leaves the search as the session is named
        const row = await stage.row(s);
        act();
        if (await row.click({ timeout: left > 0 ? 5_000 : 60_000 }).then(() => true, (error) => { if (left === 0) throw error; return false; })) break;
      }
      await stage.rest();
    };
    /** The parked view in the transfer step must not scroll to its end until its place is checked. */
    const controls = async (s: Session, page: Page = stage.page) => {
      await expect(main(page).locator(`[data-composer="${s.address}"]:visible`)).toBeVisible();
      await expect(main(page).locator('[data-link-phase]:visible')).toHaveCount(0);
      await expect(message(page)).toBeEditable();
      await expect(primary(page)).toHaveAttribute('data-submit-state', /send|stop/);
    };
    /** Match the newest text-bearing record by identity too: a terminal's input
     * repeats an old row's words, and the replay engine often repeats its reply. */
    const current = async (s: Session, page: Page = stage.page) => {
      await controls(s, page);
      const list = main(page).locator('[data-transcript-scroller]:visible').first();
      await expect(main(page).locator('.transcript-saved:visible')).toHaveCount(0);
      const newest = stage.history(s).reverse().flatMap(row => {
        const content = row.message?.content;
        if (row.type === 'user' && typeof content === 'string') return [{ id: 'user:' + row.uuid, text: content }];
        if (row.type !== 'assistant' || !Array.isArray(content) || content[0]?.type !== 'text') return [];
        return [{ id: 'text:' + row.message?.id + ':0', text: String(content[0].text) }];
      })[0];
      if (!newest) throw new Error('B has no text in its conversation');
      const row = list.locator(`[data-row-id="${newest.id}"]`);
      await expect(row).toContainText(newest.text.trim(), { timeout: 30_000 });
      await expect(row).toBeVisible();
    };
    /** The conversation on screen, read down to its end. */
    const toEnd = async () => {
      const scroller = main(stage.page).locator('[data-transcript-scroller]:visible').first();
      await scroller.hover();
      for (let i = 0; i < 12; i += 1) { await stage.page.mouse.wheel(0, 900); await sleep(80); }
    };
    const write = async (s: Session, text: string) => {
      stage.expects(s, stage.words(s, text));
      await message(stage.page).click();
      await stage.page.keyboard.insertText(stage.words(s, text));
    };
    const line = () => main(stage.page).locator('[data-intent]:visible');
    const status = () => line().getByRole('status').first();
    const onHost = (s: Session, text: string, more: number, before: number, ms = 30_000) => expect.poll(() => stage.entered(s, stage.words(s, text)) - before, { timeout: ms, message: 'the message in B’s conversation' }).toBe(more);
    /** The way to B lost for `ms` and back; `wait` first for the machine's own word that it has the act. */
    const lose = async (ms: number, until?: () => Promise<unknown>) => {
      if (until) await until();
      route.cut();
      await sleep(ms);
      route.restore();
    };
    const inConversation = (text: string) => main(stage.page).locator('[data-kind="user"]:visible').filter({ hasText: text });
    /** The rows of it the list has drawn, by their ids: it draws only what is near the screen, so a count could stand still
     * as an earlier row of the same words leaves. */
    const rowsOf = async (text: string) => new Set(await inConversation(text).evaluateAll((found) => found.map((el) => el.closest('[data-row-id]')?.getAttribute('data-row-id'))));

    try {
      // ---- B's day before A looks -----------------------------------------------------------------------------------
      await launch(); // the app sees every session listed as it is made
      await stage.linkUp();
      const app = await stage.appSession(1, 6);
      const other = await stage.appSession(2);
      const busy = await stage.appSession(3);
      const terminal = await stage.terminal(4);
      const unopened = await stage.terminal(5);
      const both = [app, terminal];

      // ---- 1. start the app -----------------------------------------------------------------------------------------
      await step('start the app', 'both', async (s) => {
        await stage.endApp('quit');
        frames = [];
        s.did();
        const launched = await launch();
        s.note('window after ms', Date.now() - launched.launchedAt);
        await stage.linkUp();
        s.note('link up after ms', s.since());
        await stage.row(terminal);
        s.note('B’s sessions listed after ms', s.since());
        await stage.tidy();
        await sleep(12_000); // a machine has ten seconds to report before it is named
        s.is('the silent machine is named where the person looks for what needs them', (await stage.page.locator('[data-region="sidebar"]').innerText()).includes(stage.silentName), true);
        // Optional: this is precisely the view where the silent machine can prevent an all-clear.
        await read();
        s.note('all-clear shown', firstWhen(frames, 'side', Date.now() - s.since(), (v) => (v as string[]).some((t) => /Nothing needs you/.test(t))) !== null);
      });

      for (const one of both) {
        const { lane } = one;
        // ---- 2. open, 3. read ---------------------------------------------------------------------------------------
        await step('open it for the first time', lane, async (s) => {
          await open(one, s.did);
          await expect(main(stage.page).getByText(stage.lastRow(one)).last()).toBeVisible();
          await current(one);
          await s.when('its newest work', 'tail', (v) => String(v).includes(stage.lastRow(one).slice(-60)));
          await s.when('a row', 'rows', Boolean);
          await s.when('controls', 'button', (v) => /^send/.test(String(v)));
          await stage.tidy();
        });
        await step('read back and return to the end', lane, async (s) => {
          const scroller = main(stage.page).locator('[data-transcript-scroller]:visible').first();
          await scroller.hover();
          s.did();
          for (let i = 0; i < 6; i += 1) { await stage.page.mouse.wheel(0, -500); await sleep(120); }
          await sleep(1_500);
          s.is('it stayed where the wheel left it', await scroller.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight > 200), true);
          await toEnd();
          await expect(main(stage.page).getByText(stage.lastRow(one)).last()).toBeVisible();
        });

        // ---- 4. send ------------------------------------------------------------------------------------------------
        const send = async (s: Step, text: string, before = stage.entered(one, stage.words(one, text))) => {
          await write(one, text);
          s.did();
          await stage.page.keyboard.press('Enter');
          return before;
        };
        await step('send', lane, async (s) => {
          const text = 'Is the queue empty now?';
          const had = await send(s, text);
          await onHost(one, text, 1, had);
          await expect(line()).toHaveCount(0);
          await expect(message(stage.page)).toHaveText('');
          await expect(inConversation(stage.words(one, text).slice(0, 60)).last()).toBeVisible();
          await s.when('the box empties', 'box', (v) => v === '');
          await stage.atRest(one);
          await sleep(1_000);
          s.is('in B’s conversation', stage.entered(one, stage.words(one, text)) - had, 1);
        });
        await step('send, and type on at once, with an input method', lane, async (s) => {
          const text = 'And one thing more?';
          const cdp = await stage.page.context().newCDPSession(stage.page);
          const compose = (words: string) => cdp.send('Input.imeSetComposition', { text: words, selectionStart: words.length, selectionEnd: words.length });
          const had = await send(s, text);
          for (const [parts, whole] of [[['ㄱ', '그', '글'], '글'], [['ㅇ', '이', '입'], '입'], [['ㄴ', '니', '닏'], '니'], [['ㄷ', '다'], '다']] as const) {
            for (const part of parts) { await compose(part); await sleep(45); }
            await cdp.send('Input.insertText', { text: whole });
          }
          await stage.page.keyboard.insertText(' ok');
          s.note('typed until ms', s.since());
          await onHost(one, text, 1, had);
          await expect(line()).toHaveCount(0);
          await sleep(1_500);
          s.is('what was typed on is in the box', await message(stage.page).innerText(), '글입니다 ok');
          s.is('in B’s conversation', stage.entered(one, stage.words(one, text)) - had, 1);
          await cdp.detach();
          await message(stage.page).click();
          await stage.page.keyboard.press('ControlOrMeta+A');
          await stage.page.keyboard.press('Backspace');
          await stage.atRest(one);
        });
        await step('send as the link is lost, which is back in 2 s', lane, async (s) => {
          const text = 'And the retry list?';
          const had = stage.entered(one, stage.words(one, text));
          await write(one, text);
          route.cut();
          s.did();
          await stage.page.keyboard.press('Enter');
          await sleep(2_000);
          route.restore();
          await onHost(one, text, 1, had);
          await expect(line()).toHaveCount(0);
          await current(one);
          await stage.atRest(one);
          await sleep(6_000);
          s.is('in B’s conversation', stage.entered(one, stage.words(one, text)) - had, 1);
        });
        await step('send as the link is lost, for 9 s; then Send again', lane, async (s) => {
          const text = 'Which of them failed?';
          const had = stage.entered(one, stage.words(one, text));
          await write(one, text);
          route.cut();
          s.did();
          await stage.page.keyboard.press('Enter');
          await expect(status()).toHaveText(`Not sent: ${B} doesn’t answer`, { timeout: 15_000 });
          await picture(`${lane}-not-sent`);
          await sleep(Math.max(0, 9_000 - s.since()));
          route.restore();
          await stage.linkUp();
          await current(one);
          await sleep(4_000);
          s.is('nothing went by itself', stage.entered(one, stage.words(one, text)) - had, 0);
          await line().getByRole('button', { name: 'Send again' }).click();
          await onHost(one, text, 1, had);
          await expect(line()).toHaveCount(0);
          await stage.atRest(one);
          s.is('in B’s conversation', stage.entered(one, stage.words(one, text)) - had, 1);
        });
        // ---- 5. lose the connection, 6. recover the outcome -----------------------------------------------------------
        await step('send, and the link is lost before B’s answer comes', lane, async (s) => {
          const text = 'Start the export again.';
          const start = stage.words(one, text).slice(0, 60);
          const drawn = await rowsOf(start); // a terminal session is sent the same words each time
          route.dropReplies();
          const had = await send(s, text);
          await lose(2_000, () => onHost(one, text, 1, had));
          await stage.linkUp();
          await expect(line()).toHaveCount(0);
          await current(one);
          await expect(message(stage.page)).toHaveText('');
          await stage.atRest(one);
          await sleep(6_000);
          s.is('in B’s conversation', stage.entered(one, stage.words(one, text)) - had, 1);
          s.is('and once on screen', [...await rowsOf(start)].filter((id) => !drawn.has(id)).length, 1);
        });
        // a terminal session shows Stop only once its turn runs: it has no such moment
        if (lane === 'app') await step('Stop in the first frame that offers it, right after Send', lane, async (s) => {
          const text = 'rw work 1'; // a turn that runs until it is stopped
          const stops = stage.reached(one, 'stop');
          await expect(primary(stage.page)).toHaveAttribute('data-submit-state', 'send');
          await message(stage.page).click();
          await stage.page.keyboard.insertText(text);
          const had = stage.entered(one, text);
          const pressed = primary(stage.page).evaluate((first) => new Promise<number | null>((done) => {
            const from = performance.now();
            const w = window as Window & { __rwLetGo?: () => void };
            let over = false;
            w.__rwLetGo = () => { over = true; done(null); };
            const region = first.closest('[data-region="main"]')!;
            const look = () => {
              if (over || performance.now() - from > 30_000) return done(null);
              const button = Array.from(region.querySelectorAll<HTMLElement>('[data-submit-state="stop"]')).find((b) => b.offsetParent !== null && b.innerText.trim() === 'Stop');
              if (button === undefined) return void requestAnimationFrame(look);
              button.click();
              done(Math.round(performance.now() - from));
            };
            look();
          }));
          pressed.catch(() => undefined); // read below, unless Enter throws first
          try {
            s.did();
            await stage.page.keyboard.press('Enter');
            const at = await pressed;
            if (at === null) throw new Error('no Stop was offered in 30 s');
            s.note('pressed after ms', at);
          } finally {
            await stage.page.evaluate(() => (window as Window & { __rwLetGo?: () => void }).__rwLetGo?.()).catch(() => undefined);
          }
          await expect.poll(() => stage.reached(one, 'stop') - stops, { timeout: 10_000, intervals: [50], message: 'the Stop at B’s engine' }).toBe(1);
          s.note('B stopped after ms', s.since());
          await stage.atRest(one);
          await sleep(2_000);
          await expect(primary(stage.page)).toHaveAttribute('data-submit-state', 'send');
          s.is('in B’s conversation', stage.entered(one, text) - had, 1);
          s.is('Stops that reached B’s engine', stage.reached(one, 'stop') - stops, 1);
          s.is('B’s turn runs', await stage.running(one), false);
          await current(one);
        });
        await step('Stop, and the link is lost before B’s answer comes', lane, async (s) => {
          await stage.work(one);
          await expect(primary(stage.page)).toHaveText('Stop');
          await sleep(1_500);
          const stops = await stage.observeAction(one, 'stop');
          route.dropReplies();
          s.did();
          await primary(stage.page).click();
          await lose(2_000, () => expect.poll(() => stage.running(one), { timeout: 30_000, message: 'B’s turn ended' }).toBe(false));
          await stage.linkUp();
          await expect(primary(stage.page)).toHaveAttribute('data-submit-state', 'send');
          await current(one);
          await sleep(3_000);
          await s.when('the button changes', 'button', (v) => /^send/.test(String(v)));
          s.is('Stops that reached B’s turn', await stops(), 1);
          s.is('B’s turn runs', await stage.running(one), false);
        });
        await step('answer a request, and the link is lost before B’s answer comes', lane, async (s) => {
          await stage.ask(one);
          await expect(approve(stage.page)).toBeVisible();
          await sleep(500);
          const answers = await stage.observeAction(one, 'answer');
          // Only an old app-session host requires a read before answering.
          // Hold back every reply on the current pair, not a timer's worth.
          const old = setting.oldMachine && lane === 'app' ? await commandGate(stage.native, one, 'answer', 'observe') : null;
          const dropped = route.droppedBytes;
          if (old) route.slowReplies(400);
          else route.dropReplies();
          s.did();
          await approve(stage.page).click();
          await lose(2_000, async () => {
            await expect.poll(() => stage.waits(one), { timeout: 30_000, intervals: [20], message: 'the request settled on B' }).toBe(0);
            if (old) expect(await old.read()).toMatchObject({ seen: true, returned: false });
            else await expect.poll(() => route.droppedBytes).toBeGreaterThan(dropped);
          });
          s.note('B had it after ms', s.since() - 2_000);
          await stage.linkUp();
          await expect(card(stage.page)).toHaveCount(0);
          await stage.atRest(one);
          await current(one);
          await sleep(3_000);
          await s.when('the card goes', 'cards', (v) => v === 0);
          s.is('answers consumed on B', await answers(), 1);
          s.is('requests waiting on B', await stage.waits(one), 0);
        });

        // ---- 7. away and back during a large transfer -----------------------------------------------------------------
        await step('away and back while 16 MB moves', lane, async (s) => {
          const scroller = main(stage.page).locator('[data-transcript-scroller]:visible').first();
          await message(stage.page).click();
          await stage.page.keyboard.insertText('half a thought');
          await sleep(1_500);
          await scroller.hover();
          for (let i = 0; i < 4; i += 1) { await stage.page.mouse.wheel(0, -400); await sleep(120); }
          await sleep(800);
          const place = () => scroller.evaluate((el) => { const top = el.getBoundingClientRect().top; const row = Array.from(el.querySelectorAll('[data-row-id]')).find((r) => r.getBoundingClientRect().bottom > top)!; return [row.getAttribute('data-row-id'), Math.round(row.getBoundingClientRect().top - top)] as const; });
          const was = await place();
          const finish = await beginTransfers({
            machine: stage.b.ref, session: busy.id, ordinal: 7, directory: stage.producer.cwd,
            invoke: async (name, body) => {
              const target = name === 'git.diff' ? { machine: stage.b.ref, session: busy.id } : name === 'files.upload' ? stage.b.ref : undefined;
              const result = await stage.page.evaluate(([name, body, target]) => window.maws.invoke(name as never, body as never, target as never), [name, body, target] as const);
              if (!result.ok) throw new Error(`${name}: ${JSON.stringify((result as { error: unknown }).error)}`);
              return (result as { value: unknown }).value;
            },
          }, route);
          try {
            finish.trigger();
            await open(other);
            await expect(main(stage.page).getByText(stage.lastRow(other)).last()).toBeVisible();
            await sleep(1_000);
            await open(one, s.did);
            // B keeps the draft, so it can come after the rows
            const draft = expect.poll(() => message(stage.page).textContent().catch(() => ''), { timeout: 30_000, intervals: [30] }).toBe('half a thought').then(() => s.note('the draft in the box after ms', s.since()), () => undefined);
            await controls(one);
            await s.when('rows', 'session', (v) => v === one.address);
            await draft;
            s.note('controls after ms', s.since());
            await sleep(1_500);
            const now = await place();
            s.is('the row the person was on', now[0], was[0]);
            s.is('moved by at most 4 px', Math.abs(now[1] - was[1]) <= 4, true);
            await expect(message(stage.page)).toHaveText('half a thought');
          } finally {
            await finish();
          }
          s.note('transfer over after ms', s.since());
          await toEnd();
          await current(one);
          await stage.tidy();
          await message(stage.page).click();
          await stage.page.keyboard.press('ControlOrMeta+A');
          await stage.page.keyboard.press('Backspace');
          await sleep(1_500);
        });
      }

      // ---- 8. supervising beside it -----------------------------------------------------------------------------------
      await step('a terminal session nobody opened asks, and another device answers', 'both', async (s) => {
        await open(app);
        await current(app);
        await stage.tidy();
        const c = await stage.second();
        s.is('A holds the terminal session open', await stage.openInA(unopened), false);
        const notice = waitingRow(stage.page, unopened.address);
        s.is('it waits before it asks', await notice.count(), 0);
        s.did();
        await stage.ask(unopened);
        await expect(notice).toBeVisible();
        await s.when('A lists it', 'waiting', (v) => (v as string[]).includes(unopened.address));
        await picture('asks');
        s.is('listed once', await notice.count(), 1);
        s.is('A’s own session is still the one on screen', await main(stage.page).locator('[data-composer]:visible').getAttribute('data-composer'), app.address);
        await (await stage.row(unopened, c.page)).click();
        const allow = main(c.page).getByRole('button', { name: 'Allow once', exact: true });
        await expect(allow).toBeVisible();
        s.did();
        await allow.click();
        await expect(notice).toHaveCount(0);
        await s.when('it leaves A’s list', 'waiting', (v) => !(v as string[]).includes(unopened.address));
        s.is('requests waiting on B', await stage.waits(unopened), 0);
        s.is('A opened the terminal session on the way', await stage.openInA(unopened), false);
        s.is('the machine that never answered is named beside “nothing needs you”', (await stage.page.locator('[data-region="sidebar"]').innerText()).includes(stage.silentName), true);
      });
      await step('the same while A’s link is lost', 'both', async (s) => {
        const c = await stage.second();
        s.did();
        route.cut();
        await sleep(3_500);
        await stage.ask(unopened);
        await sleep(2_000);
        await picture('asks-while-lost');
        const back = Date.now();
        route.restore();
        await expect(waitingRow(stage.page, unopened.address)).toBeVisible();
        s.note('listed after the link’s return, ms', Date.now() - back);
        const allow = main(c.page).getByRole('button', { name: 'Allow once', exact: true });
        if ((await allow.count()) === 0) await (await stage.row(unopened, c.page)).click();
        await allow.click();
        await expect(waitingRow(stage.page, unopened.address)).toHaveCount(0);
      });

      // ---- 9. B's MAWS restarted, 10. the app killed ---------------------------------------------------------------------
      await step('B’s MAWS restarts while its turn runs', 'app', async (s) => {
        await open(app);
        await current(app);
        await toEnd(); // an earlier step left it where it had read back to
        await stage.tidy();
        await stage.work(app);
        await expect(primary(stage.page)).toHaveText('Stop');
        await sleep(1_000);
        s.did();
        const restarting = stage.b.restart();
        await sleep(1_500);
        await picture('b-restarting');
        await restarting;
        s.note('B serves again after ms', s.since());
        await stage.linkUp();
        await current(app);
        s.note('current after ms', s.since());
        const tail = () => main(stage.page).locator('[data-transcript-scroller]:visible').first().evaluate((el) => el.textContent!.length);
        const length = await tail();
        await sleep(1_500);
        s.is('its text goes on', (await tail()) > length, true);
        await primary(stage.page).click();
        await expect(primary(stage.page)).toHaveAttribute('data-submit-state', 'send');
        s.is('B’s turn runs', await stage.running(app), false);
        s.is('engines started for it', stage.reached(app, 'launch'), 1);
      });
      await step('B’s MAWS restarts, a terminal session open', 'terminal', async (s) => {
        await open(terminal);
        await current(terminal);
        await stage.tidy();
        s.did();
        await stage.b.restart();
        s.note('B serves again after ms', s.since());
        await stage.linkUp();
        await current(terminal);
        s.note('current after ms', s.since());
        const said = () => stage.page.locator('body').innerText();
        // a machine before RW8 says "not yours" where it means "not yet": there the branch waits for the next lost link
        const branch = await expect.poll(async () => /B\s*·\s*master/.test(await said()), { timeout: setting.oldMachine ? 30_000 : 90_000, message: 'its branch' }).toBe(true).then(() => true, () => false);
        s.note('its branch after ms', branch ? s.since() : 'never'); // held by B for up to 5 s, then asked for again after 1, 2, 4 s and so on: a slow machine is asked late
        if (!setting.oldMachine) s.is('its branch is there again', branch, true);
        await sleep(3_000);
        s.is('it is still this person’s to see', !/can’t see this session/i.test(await said()), true);
      });
      for (const one of [other, terminal]) await step('B’s MAWS restarts, the session’s files on screen', one.lane, async (s) => {
        // the terminal's Files are opened while B is away, the app session's stood before; each asks once as B is back
        const files = stage.page.locator('[data-region="panel"]:not([inert]) [data-surface="files"]');
        const row = (name: string) => files.locator(`[role="treeitem"][data-kind][data-path$="/${name}"]`);
        const made = `made-while-away-${one.lane}.txt`;
        await open(one);
        await current(one);
        await stage.tidy();
        if (one === other) {
          await openSurface(stage.page, 'Files');
          await expect(files.locator('[role="treeitem"][data-kind]').nth(1), 'its folder’s files').toBeVisible();
        }
        await stage.b.restart({ between: async () => {
          writeFileSync(join(stage.producer.cwd, made), 'made while B’s MAWS was away\n');
          if (one === terminal) await openSurface(stage.page, 'Files');
          await sleep(1_500);
          await picture(`${one.lane}-files-away`);
        } });
        await stage.linkUp();
        s.did();
        const shown = await expect(row(made)).toBeVisible({ timeout: 45_000 }).then(() => true, () => false);
        s.note('the new file listed after the link’s return, ms', shown ? s.since() : 'never');
        s.is('the file made while B was away is listed', shown, true);
        await picture(`${one.lane}-files-back`);
        await current(one);
        await hideSideColumn(stage.page);
      });
      for (const one of both) {
        await step('after B’s restart, send', one.lane, async (s) => {
          await open(one);
          // A was killed in the app lane just below. Its terminal copy can restore the earlier reading position
          // from the transfer, so return to the tail before checking the newest row by id.
          if (one.lane === 'terminal') {
            await controls(one);
            await toEnd();
          }
          await current(one);
          await stage.tidy();
          const text = 'Still there?';
          const had = stage.entered(one, stage.words(one, text));
          await write(one, text);
          s.did();
          await stage.page.keyboard.press('Enter');
          await onHost(one, text, 1, had);
          await expect(line()).toHaveCount(0);
          await stage.atRest(one);
          s.is('in B’s conversation', stage.entered(one, stage.words(one, text)) - had, 1);
        });
        await step('the app is killed after a message left, before B’s answer', one.lane, async (s) => {
          await open(one);
          await current(one);
          await stage.tidy();
          const text = 'Write the summary.';
          const had = stage.entered(one, stage.words(one, text));
          const original = stage.history(one);
          const untouched = both.find(other => other !== one)!;
          const otherHistory = stage.history(untouched);
          const claims = new Set(stage.claims(one));
          const claimed = () => stage.claims(one).filter(id => !claims.has(id));
          const launches = stage.reached(app, 'launch');
          const dropped = route.droppedBytes;
          await write(one, text);
          await expect(message(stage.page)).toHaveText(stage.words(one, text));
          // Start losing replies only as the pressed message enters main. An
          // earlier cut can instead starve a prerequisite read on a cold pane.
          const gate = await commandGate(stage.native, one, one.lane === 'app' ? 'send' : 'laneA.send', 'hold');
          await stage.page.keyboard.press('Enter');
          await expect.poll(async () => (await gate.read()).seen, { intervals: [10, 20] }).toBe(true);
          route.dropReplies();
          await gate.release();
          await onHost(one, text, 1, had);
          const op = stage.pendingSend(one);
          expect(claimed(), 'the same operation arrived on B').toEqual([op]);
          await expect.poll(() => route.droppedBytes).toBeGreaterThan(dropped);
          await read();
          await stage.endApp('kill');
          route.cut();
          await sleep(500);
          route.restore();
          s.did();
          await launch();
          await stage.linkUp();
          s.note('link up after ms', s.since());
          await open(one);
          await controls(one);
          await expect(line()).toHaveCount(0);
          await expect(message(stage.page)).toHaveText('');
          await stage.atRest(one);
          await sleep(3_000);
          await stage.tidy();
          s.is('in B’s conversation', stage.entered(one, stage.words(one, text)) - had, 1);
          const after = stage.history(one);
          expect(after.slice(0, original.length)).toEqual(original);
          expect(after.slice(original.length).filter(row => row.type === 'user').map(row => row.message?.content)).toEqual([stage.words(one, text)]);
          expect(stage.history(untouched)).toEqual(otherHistory);
          s.is('one claim under the original id', JSON.stringify(claimed()) === JSON.stringify([op]), true);
          s.is('no extra engine launch', stage.reached(app, 'launch'), launches);
          await toEnd(); // a kept copy brings back the place of its last writing, up to a minute before the end
          await current(one);
          await expect(inConversation(stage.words(one, text).slice(0, 60)).last()).toBeVisible();
        });
      }

      // ---- 11. a message that waits -------------------------------------------------------------------------------------
      const waits = async (one: Session, text: string) => {
        await open(one);
        await current(one);
        await stage.tidy();
        await stage.atRest(one);
        await sleep(2_000);
        const had = stage.entered(one, stage.words(one, text));
        route.cut();
        await expect(main(stage.page).locator('[data-link-phase]:visible')).toHaveCount(1);
        await write(one, text);
        await stage.page.keyboard.press('Enter');
        await line().getByRole('button', { name: `Send when ${B} is back` }).click({ timeout: 30_000 });
        await expect(status()).toHaveText(new RegExp(`^Waits for ${B} until `));
        await picture(`${one.lane}-waits`);
        return had;
      };
      const quitAndBack = async () => {
        await stage.endApp('quit');
        await launch();
        await sleep(2_000);
      };
      if (setting.oldMachine) await step('a message for a machine that can’t take one that waits', 'app', async (s) => {
        const text = 'Then tag the release.';
        await open(app);
        await current(app);
        await stage.tidy();
        await stage.atRest(app);
        const had = stage.entered(app, text);
        route.cut();
        await expect(main(stage.page).locator('[data-link-phase]:visible')).toHaveCount(1);
        await write(app, text);
        await stage.page.keyboard.press('Enter');
        await expect(status()).toHaveText(`Not sent: ${B} doesn’t answer`, { timeout: 30_000 });
        s.is('waiting is offered', await line().getByRole('button', { name: `Send when ${B} is back` }).count(), 0);
        route.restore();
        await stage.linkUp();
        await current(app);
        await sleep(3_000);
        s.is('nothing went by itself', stage.entered(app, text) - had, 0);
        stage.expects(app, text);
        await line().getByRole('button', { name: 'Send again' }).click();
        await onHost(app, text, 1, had);
      });
      else {
      await step('a message waits for B, the app restarts, B is back', 'app', async (s) => {
        const text = 'Then tag the release.';
        const had = await waits(app, text);
        await quitAndBack();
        await picture('app-waits-after-restart');
        s.is('the words are on screen with B away', (await main(stage.page).innerText()).includes(text), true);
        s.did();
        route.restore();
        await onHost(app, text, 1, had, 60_000);
        s.note('in B’s conversation after the link’s return, ms', s.since());
        await open(app);
        await current(app);
        await expect(line()).toHaveCount(0);
        await stage.tidy();
        await sleep(5_000);
        s.is('in B’s conversation', stage.entered(app, text) - had, 1);
      });
      await step('a message waits for B, and a turn comes in between', 'app', async (s) => {
        const text = 'Then close the milestone.';
        const had = await waits(app, text);
        await quitAndBack();
        await stage.onB(app, 'rw seed 1 32 192');
        s.did();
        route.restore();
        await stage.linkUp();
        await open(app);
        await current(app);
        await expect(status()).toHaveText('The conversation may have moved on since you wrote this', { timeout: 30_000 });
        await picture('app-asks');
        await sleep(3_000);
        s.is('nothing went by itself', stage.entered(app, text) - had, 0);
        stage.expects(app, text);
        await line().getByRole('button', { name: 'Send', exact: true }).click();
        await onHost(app, text, 1, had);
        await expect(line()).toHaveCount(0);
        await stage.tidy();
        await stage.atRest(app);
        s.is('in B’s conversation', stage.entered(app, text) - had, 1);
      });
      await step('a message waits for a terminal on B, the app restarts, B is back', 'terminal', async (s) => {
        const had = await waits(terminal, '');
        await quitAndBack();
        s.did();
        route.restore();
        await stage.linkUp();
        await open(terminal);
        await current(terminal);
        await expect(status()).toHaveText(`${B} is back. Send this now?`, { timeout: 30_000 });
        s.is('nothing went by itself', stage.entered(terminal, stage.words(terminal, '')) - had, 0);
        await line().getByRole('button', { name: 'Send', exact: true }).click();
        await onHost(terminal, '', 1, had);
        await expect(line()).toHaveCount(0);
        await stage.tidy();
        s.is('in B’s conversation', stage.entered(terminal, stage.words(terminal, '')) - had, 1);
      });
      }

      // ---- 12. back to a session past what the window keeps ----------------------------------------------------------------
      const many: Session[] = [];
      await step('eighteen other sessions are looked at', 'both', async () => {
        for (let i = 0; i < 18; i += 1) many.push(await stage.appSession(20 + i));
        for (const s of many) {
          await open(s);
          await expect(main(stage.page).getByText(stage.lastRow(s)).last()).toBeVisible();
        }
      });
      for (const one of both) {
        await step('back to a session left eighteen sessions ago', one.lane, async (s) => {
          await open(one, s.did);
          await current(one);
          await s.when('its composer', 'session', (v) => v === one.address);
          s.note('current after ms', s.since());
          await sleep(1_000);
          s.is('a request or a message is claimed to wait', (await card(stage.page).count()) + (await line().count()), 0);
          await stage.tidy();
        });
      }

      // ---- 13. the saved copy ----------------------------------------------------------------------------------------------
      for (const one of both) {
        await step('the app starts with B away: the copy it kept', one.lane, async (s) => {
          await open(one);
          await current(one);
          await stage.tidy();
          await toEnd();
          await sleep(1_000);
          const scroller = () => main(stage.page).locator('[data-transcript-scroller]:visible').first();
          const end = () => scroller().evaluate((el) => { const rows = Array.from(el.querySelectorAll<HTMLElement>('[data-row-id]')).filter((r) => r.innerText.trim() !== ''); const row = rows.at(-1)!; return { words: row.innerText.replace(/\s+/g, ' ').replace(/ Copy\b.*$/, '').trim().slice(-60) /* without what acts on it */, top: Math.round(row.getBoundingClientRect().top) }; });
          const was = await end();
          await stage.endApp('quit');
          route.cut();
          s.did();
          await launch();
          const copy = main(stage.page).locator('.transcript-saved:visible');
          if (setting.oldMachine) {
            // it says nothing of whose the session is, so no copy was kept
            await expect(main(stage.page).getByText('B doesn’t answer').first()).toBeVisible();
            await sleep(3_000);
            s.is('a copy of a session of an older machine', await copy.count(), 0);
            route.restore();
            await stage.linkUp();
            await current(one);
            await expect(main(stage.page).locator('[data-row-id]:visible').first()).toBeVisible();
            return;
          }
          await expect(copy.locator('[data-row-id]').first()).toBeVisible();
          s.note('the kept conversation on screen after ms', s.since());
          await expect(main(stage.page).getByText(/as of/).first()).toBeVisible();
          await sleep(6_000);
          s.note('the pane says', (await main(stage.page).innerText()).replace(/\s+/g, ' ').slice(0, 300));
          s.is('the conversation’s last row, as it was left', (await end()).words, was.words);
          s.is('nothing on screen pretends to be live', await primary(stage.page).count() === 0 || !(await primary(stage.page).innerText()).startsWith('Stop'), true);
          s.is('a request or a message is claimed to wait', (await card(stage.page).count()) + (await line().count()), 0);
          const kept = await end();
          const back = Date.now();
          route.restore();
          await stage.linkUp();
          await expect(copy).toHaveCount(0);
          s.note('B’s own rows after the link’s return, ms', Date.now() - back);
          await current(one);
          s.note('current after the link’s return, ms', Date.now() - back);
          await sleep(1_500);
          // the engine's own word at each start, a line above the box, isn't the change being looked at
          const notice = main(stage.page).getByRole('button', { name: /dismiss/i }).first();
          if (await notice.isVisible()) { await notice.click(); await stage.rest(); await sleep(500); }
          const now = await end();
          s.is('the row the person was on', now.words, kept.words);
          s.is('moved by at most 4 px', Math.abs(now.top - kept.top) <= 4, true);
          s.is('an age is still said', await main(stage.page).getByText(/^This is the conversation as of/).count(), 0);
        });
      }
    } finally {
      await read();
      stage.keepLogs(dir);
      await stage.stop();
    }
  });
  expect(wrong, 'what was not right on the way').toEqual([]);
  if (process.env.RW_CUTS_INPUT) expect(played, 'open, Stop, answer and lose a Send reply on each lane').toBe(8);
  else expect(played).toBeGreaterThan(0);
});
