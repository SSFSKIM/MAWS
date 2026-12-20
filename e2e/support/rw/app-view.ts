import { setTimeout as wait } from 'node:timers/promises';
import type { Locator, Page } from '@playwright/test';
import { record, streamText } from '../../../test/support/rw/app';
import { streamMarkers } from '../../../test/support/rw/scenarios';
import { expectCurrentInView, findBar, findField, pickTranscriptRow } from '../find';
import { arm, card, create, delivered, executor, hostOf, issue, main, message, primary, row, state, synchronized, tape, until, type Subject } from './app-session';
import { activeMainTab } from '../shell';
import { painted, type Native } from './native';
import { auditWindow } from './terminal';

const scroller = (page: Page) => main(page).locator('[data-transcript-scroller]:visible').first();

// A visible parent with a clipped match is not a presented marker. Price
// only matches intersecting the scrollport in two successive frames.
async function visibleText(scope: Locator, needle: string, content: string) {
  await scope.evaluate(async (root, { needle, content }) => {
    const deadline = performance.now() + 30_000;
    function seen() {
      const viewport = root.getBoundingClientRect();
      for (const node of Array.from(root.querySelectorAll('.transcript-answer, .transcript-commentary'))) {
        if (!(node.textContent ?? '').replace(/\s/g, '').includes(content)) continue;
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        for (let child = walker.nextNode(); child; child = walker.nextNode()) {
          const offset = child.textContent?.indexOf(needle) ?? -1;
          if (offset < 0) continue;
          const range = new Range();
          range.setStart(child, offset);
          range.setEnd(child, offset + needle.length);
          for (const r of Array.from(range.getClientRects())) {
            const x = (r.left + r.right) / 2;
            const y = (r.top + r.bottom) / 2;
            if (y >= viewport.top && y <= viewport.bottom && r.width && node.contains(document.elementFromPoint(x, y))) return true;
          }
        }
      }
      return false;
    }
    let frames = 0;
    while (root.isConnected && performance.now() < deadline) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      frames = seen() ? frames + 1 : 0;
      if (frames >= 2) return;
    }
    throw new Error('matching text not presented');
  }, { needle, content: content.replace(/\s/g, '') });
}

function windowText(s: Subject, start: number, length = 32) {
  return Array.from({length}, (_, i) => record(s.ordinal, start + i)).join('');
}

async function windowAt(page: Page, s: Subject, start = s.size - 32) {
  const last = record(s.ordinal, start + 31).trim();
  await visibleText(scroller(page), last.slice(0, 16), last);
}

export async function select(n: Native, s: Subject, page = n.app.page) {
  await (await row(n, s, page)).click();
  await painted(main(page).locator(`[data-composer="${s.address}"]:visible`));
  await windowAt(page, s);
}

export async function openApp(n: Native) {
  const s = await create(n);
  await select(n, s);
  return s.id;
}

const tab = (page: Page, s: Subject) => page.locator(`[role="tab"][data-tab-id="session:${s.address}"]`);

export async function closeViewer(page: Page, s: Subject) {
  await tab(page, s).click({button:'middle'});
  await tab(page, s).waitFor({state:'detached'});
}

async function older(page: Page, s: Subject) {
  const list = scroller(page);
  await list.hover();
  const height = await list.evaluate(el => el.clientHeight);
  for (let scroll = 0; scroll < 80; scroll++) {
    await page.mouse.wheel(0, -Math.floor(height * 0.6));
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
    const available = await list.evaluate((root, needle) => {
      const node = Array.from(root.querySelectorAll('.transcript-answer, .transcript-commentary')).find(el => el.textContent?.includes(needle));
      if (!node) return false;
      const box = node.getBoundingClientRect();
      const clip = root.getBoundingClientRect();
      return box.bottom >= clip.top && box.bottom < clip.bottom;
    }, record(s.ordinal, s.size - 33).slice(0, 16));
    if (available) break;
  }
  await windowAt(page, s, s.size - 64);
}

async function place(page:Page) {
  const panel = page.locator('[data-region="panel"]:visible [role="tab"][aria-selected="true"]').first();
  const tool = (await panel.count()) ? await panel.getAttribute('data-tab-id') : null;
  const anchor = await scroller(page).evaluate(node => {
    const top = node.getBoundingClientRect().top;
    const row = Array.from(node.querySelectorAll('[data-row-id]')).find(item => item.getBoundingClientRect().bottom > top);
    return row && {id:row.getAttribute('data-row-id'), offset:row.getBoundingClientRect().top-top};
  });
  return {tool,anchor};
}

async function current(page: Page, s: Subject) {
  if (await activeMainTab(page).getAttribute('data-tab-id') !== 'session:'+s.address) throw new Error('wrong selected session');
  await painted(main(page).locator(`[data-composer="${s.address}"]:visible`));
  await main(page).locator('[data-link-phase]:visible').waitFor({ state: 'hidden' });
  await painted(message(page));
  if (!await message(page).isEditable() || await card(page).isVisible() || (await primary(page).getAttribute('data-submit-state')) !== 'send') {
    throw new Error('view is not controllable');
  }
}

export async function views(n: Native, kind: string, s: Subject) {
  let page = n.app.page;
  const o = n.observe;
  const cold = kind.startsWith('cold-');
  let saved: Awaited<ReturnType<typeof place>> | undefined;
  const start = async () => { await arm(n, s); o.start(); };
  if (cold) {
    const target = await row(n, s);
    await start();
    await target.click();
  } else {
    await select(n, s);
    if (['switch','reattach','launch','reopen'].includes(kind)) {
      await message(page).click();
      await page.keyboard.insertText('RW draft');
      saved = await place(page);
    }
    if (kind === 'launch' || kind === 'reopen') {
      await arm(n,s);
      page = (await n.restart(() => o.start())).page;
      await painted(main(page));
      o.mark('window');
    } else if (kind === 'switch') {
      const other = await create(n, 32, n.ordinal + 100);
      await (await row(n, other)).click({modifiers:['Meta']});
      await windowAt(page, other);
      const target = tab(page, s);
      await start();
      await target.click();
    } else if (kind === 'reattach') {
      await closeViewer(page, s);
      const target = await row(n, s);
      await start();
      await target.click();
    } else if (kind === 'older') {
      await start();
      await older(page, s);
    } else if (kind === 'search') {
      await pickTranscriptRow(n.app.app, 'transcript.find');
      const field = findField(findBar(main(page)));
      const query = record(s.ordinal, 7).slice(0, 16);
      await field.focus();
      await start();
      await page.keyboard.insertText(query);
      await page.keyboard.press('Enter');
      await expectCurrentInView(page, query, 'the earlier match is in view');
      await painted(scroller(page).locator('[data-kind="assistant_text"]').filter({hasText:record(s.ordinal, 7).trim()}).first());
    } else if (kind === 'child') {
      await issue(n, s, 'rw child ' + n.ordinal);
      const open = main(page).locator('[data-kind="subagent"]').getByRole('button', { name: /^Open Read and report one/ });
      if (!await open.isVisible()) {
        const line = scroller(page).locator('.transcript-disclosure[aria-expanded="false"]').last();
        if (await line.isVisible()) await line.click();
      }
      await open.waitFor();
      await start();
      await open.click();
      const child = page.locator('[data-transcript-scroller]:visible').filter({hasText:record(n.ordinal, 3).trim()})
        .filter({hasNotText:record(n.ordinal, 31).trim()}).last();
      await visibleText(child, record(n.ordinal, 3).slice(0, 16), windowText(s, 0, 4));
    } else {
      const long = kind === 'long-drop';
      if (n.scene) n.cut();
      else await closeViewer(page, s);
      const down = performance.now();
      if (long) {
        await issue(n, s, 'rw gap ' + n.ordinal);
        await until(async () => (await tape(n, s)).some(t => t.kind === 'overflow') && !(await state(n, s)).turn);
      }
      // The pre-loss window cannot satisfy the post-restore observation.
      await issue(n, s, `rw seed ${s.ordinal} 32 ${s.size}`);
      s.size += 32;
      await until(async () => (await tape(n, s)).filter(t => t.kind === 'seeded').length >= 2 && !(await state(n, s)).turn);
      if (kind === 'upgrade' || kind === 'rollback') await n.transition();
      else await wait(Math.max(0, (long ? 120_000 : 2_000) - (performance.now() - down)));
      if (long) await n.recalibrate?.();
      const target = n.scene ? null : await row(n, s);
      await start();
      if (target) await target.click();
      else n.restore();
      page = n.app.page;
    }
  }
  const proof = synchronized(n, s).catch(() => executor(n, [], 'unknown'));
  if (['older','search','child'].includes(kind)) {
    await proof;
    o.mark(n.cell.scene.marks[0]!);
  } else {
    await windowAt(page, s);
    // Keep the earlier useful bytes if a subsequent control or page never arrives.
    o.effect('unknown', n.cell.scene.bytes);
    if (!cold && ['launch','reopen','switch','reattach','long-drop'].includes(kind)) {
      o.mark(kind === 'switch' ? 'warm' : kind === 'reopen' ? 'recent' : 'readable');
    }
    await current(page, s);
    await proof;
    o.mark(cold ? 'cold' : kind === 'short-drop' ? 'controllable' : 'current');
    if (saved) {
      const now = await place(page);
      if (!(await message(page).textContent())?.includes('RW draft')) o.violate('lost-draft');
      if (!now.anchor || !saved.anchor || saved.anchor.id !== now.anchor.id ||
        Math.abs(saved.anchor.offset-now.anchor.offset) > 2 || saved.tool !== now.tool) o.violate('jump');
    }
    if (!await auditWindow(page,s.ordinal,s.size-1)) o.violate('gap');
    if (kind === 'long-drop') {
      await older(page, s);
      o.mark('page');
    }
  }
  if (['long-drop','older'].includes(kind) && !await auditWindow(page,s.ordinal,s.size-33)) o.violate('gap');
  const host = await proof;
  o.effect('observed', n.cell.scene.bytes);
  return executor(n, host.marks, host.result);
}

export async function stream(n: Native, s: Subject) {
  await select(n, s);
  const page = n.app.page;
  if (n.stream.length !== streamMarkers.length) throw new Error('expected one complete stream cluster');
  const start = Math.floor(n.ordinal / streamMarkers.length);
  const markers = Object.fromEntries(streamMarkers.map((m, i) => [m, n.stream[i]!.barrier]));
  await arm(n, s, markers);
  await issue(n, s, 'rw stream ' + start);
  await until(async () => (await tape(n, s)).some(t => t.kind === 'stream-ready'));
  const host = hostOf(n);
  const paints: Promise<void>[] = [];
  const text = Array.from({length:5360}, (_, i) => streamText(start,i)).join('');
  // One trigger releases the fixed train, not one SSH exchange per delta.
  // Include the trigger transit and producer lag in every marker observation.
  const clock = performance.now();
  let failed = await host.emit(s.engine).then(() => false, () => true);
  for (const [i, index] of streamMarkers.entries()) {
    const observer = n.stream[i]!;
    const release = clock + index * 10;
    await wait(Math.max(0, Math.ceil(release - performance.now())));
    observer.startAt(release);
    if (failed) continue;
    paints.push(visibleText(scroller(page), streamText(start,index), text.slice(0,(index+1)*16)).then(() => {
      observer.mark('latest');
      observer.effect('observed', 16);
    }).catch(() => { observer.violate('gap'); }));
  }
  await Promise.all(paints);
  if (!failed) {
    try {
      await until(async () => !(await state(n, s)).turn);
      await visibleText(scroller(page), streamText(start,5359), text);
      failed = await scroller(page).locator('.transcript-answer').last().evaluate((node, expected) => node.textContent !== expected, text);
    } catch { failed = true; }
  }
  if (failed) for (const observer of n.stream) observer.violate('text-loss');
  return Promise.all(n.stream.map(o => delivered(n, s, s.launch, o)));
}
