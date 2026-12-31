// Preserve the two sides of a failed play before the isolated profiles go away.
// Only the scratch sessions, not either device's settings, login or keys.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type Page } from '@playwright/test';
import type { Ground } from '../remote-folder';
import type { TwoMachines } from './two-machines';

type Observed = Window & { busyLines?: { at: number; lines: string[] }[] };

// The line can disappear before a host-entry wait expires. Preserve each
// change seen in a frame, including an empty line after the last drawing.
export async function watchMessageLines(page: Page) {
  await page.evaluate(() => {
    const observed = window as Observed;
    if (observed.busyLines) return;
    const history = observed.busyLines = [] as NonNullable<Observed['busyLines']>;
    const tick = () => {
      const lines = Array.from(document.querySelectorAll<HTMLElement>('[data-intent]'))
        .filter(el => el.offsetHeight).map(el => el.innerText);
      if (JSON.stringify(history.at(-1)?.lines) !== JSON.stringify(lines)) {
        history.push({ at: Date.now(), lines });
        if (history.length > 100) history.shift();
      }
      requestAnimationFrame(tick);
    };
    tick();
  });
}

export async function keepBusyFailure(stage: TwoMachines, ground: Ground, display: unknown[]) {
  const dir = test.info().outputDir;
  mkdirSync(dir, { recursive: true });
  const save = (name: string, value: unknown) => writeFileSync(join(dir, name + '.json'), JSON.stringify(value, null, 2));
  save('display', display);
  const report = (e: unknown) => console.warn('RW_BUSY evidence', String(e));
  async function windowAt(name: string, page: Page | undefined) {
    if (!page || page.isClosed()) return;
    const shot = page.screenshot({ path: join(dir, name + '.png'), timeout: 5000 }).catch(report);
    const view = await page.locator('body').evaluate(body => ({
      history: (window as Observed).busyLines,
      messages: Array.from(body.querySelectorAll<HTMLElement>('[data-intent]'), el => ({
        visible: !!el.offsetHeight, id: el.dataset.intent, stands: el.dataset.stands, words: el.innerText,
      })),
      scrollers: Array.from(body.querySelectorAll<HTMLElement>('[data-transcript-scroller]')).filter(el => el.offsetHeight)
        .map(el => ({ top: el.scrollTop, height: el.scrollHeight, view: el.clientHeight, tail: el.innerText.slice(-500) })),
    }), undefined, { timeout: 5000 }).catch(report);
    if (view) {
      console.log('RW_BUSY', name, JSON.stringify(view));
      save(name, view);
    }
    await shot;
  }
  await Promise.all([windowAt('A', stage.a?.page), windowAt('C', stage.secondPage)].map(p => p.catch(report)));
  const sessions = stage.appSessions;
  save('sessions', sessions);
  for (const session of sessions) {
    try { save('B-' + session.ordinal, stage.trace(session)); } catch (e) { report(e); }
  }
  try {
    const declarations = ground.read(join(stage.b.userData, 'mawsd/endpoint/app-sessions.json'));
    save('B-standing', declarations ? JSON.parse(declarations) : null);
  } catch (e) { report(e); }
  // Resume can be refused on B before the engine host has a claim to log.
  for (const file of ['mawsd/mawsd.log', 'supervisor/host.log']) {
    try {
      const log = ground.read(join(stage.b.userData, file));
      const lines = log?.split('\n').filter(line => sessions.some(s => line.includes(s.id) || line.includes(s.engine)));
      save('B-' + file.split('/')[0], lines ?? null);
    } catch (e) { report(e); }
  }
  try {
    const ops = ground.read(join(stage.b.userData, 'supervisor/ops.jsonl'));
    const rows = ops?.split('\n').slice(0, -1).map(line => JSON.parse(line) as { opId: string; claim?: { target: string } });
    const ids = new Set(rows?.filter(row => sessions.some(s => row.claim?.target === s.id)).map(row => row.opId));
    save('B-ledger', rows?.filter(row => ids.has(row.opId)) ?? null);
  } catch (e) { report(e); }
}
