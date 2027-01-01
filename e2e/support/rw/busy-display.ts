// A page that stops painting may stop answering CDP too. Keep its last word
// and the machine's load outside both Electrons, including through a timeout.
import { cpus, loadavg } from 'node:os';
import type { Locator, Page } from '@playwright/test';
import { frameProof } from '../../../test/support/rw/paint';
import { applicationOf } from '../launch';

type Side = 'A' | 'C';
type Pulse = { at: number; visibility: string; focused: boolean; frames1s: number; lastFrame: number | null };

function cpu() {
  const cores = cpus();
  let idle = 0, total = 0;
  for (const { times } of cores) {
    idle += times.idle;
    total += times.user + times.sys + times.irq + times.nice + times.idle;
  }
  return { idle, total, cores: cores.length };
}

export class BusyDisplay {
  private readonly pulses: Partial<Record<Side, Pulse>> = {};
  private prior = cpu();
  private busy: number | null = null;
  readonly history: unknown[] = [];
  private readonly timer = setInterval(() => {
    const next = cpu();
    const elapsed = next.total - this.prior.total;
    this.busy = elapsed ? Math.round(100 * (1 - (next.idle - this.prior.idle) / elapsed)) : null;
    this.prior = next;
    this.history.push(this.snapshot());
  }, 1000);

  stop() { clearInterval(this.timer); }

  snapshot() {
    const at = Date.now();
    const view = (p?: Pulse) => p && ({
      visibility: p.visibility, focused: p.focused, frames1s: p.frames1s,
      sampleAgeMs: at - p.at, lastFrameMs: p.lastFrame === null ? null : at - p.lastFrame,
    });
    return { at, cores: this.prior.cores, busyPct: this.busy, load1: loadavg()[0], A: view(this.pulses.A), C: view(this.pulses.C) };
  }

  async watch(page: Page, side: Side) {
    delete this.pulses[side];
    await page.exposeFunction('__rwPulse', (pulse: Pulse) => { this.pulses[side] = pulse; });
    await page.evaluate(() => {
      const frames: number[] = [];
      let lastFrame: number | null = null;
      const tick = () => {
        frames.push(lastFrame = Date.now());
        requestAnimationFrame(tick);
      };
      const report = () => {
        const at = Date.now();
        while (frames.length && frames[0]! <= at - 1000) frames.shift();
        void (window as unknown as { __rwPulse(p: Pulse): Promise<void> }).__rwPulse({
          at, visibility: document.visibilityState, focused: document.hasFocus(), frames1s: frames.length, lastFrame,
        });
      };
      document.addEventListener('visibilitychange', report);
      window.addEventListener('focus', report);
      window.addEventListener('blur', report);
      requestAnimationFrame(tick);
      setInterval(report, 250);
      report();
    });
  }
}

// Playwright crops an element screenshot in CSS pixels even when the native
// window is zoomed. At 75% that crop missed the whole first row of the tty.
export async function terminalPixels(screen: Locator) {
  if (!await screen.evaluate(frameProof)) throw new Error('terminal not visible and stable');
  const rect = await screen.evaluate(el => {
    const { x, y, width, height } = el.getBoundingClientRect();
    return { x, y, width, height };
  });
  const page = screen.page();
  const win = await applicationOf(page).browserWindow(page);
  try {
    const image = await win.evaluate(async (w, box) => {
      const scale = w.webContents.getZoomFactor();
      const dip = (pixels: number) => Math.round(pixels * scale);
      const image = await w.webContents.capturePage({ x: dip(box.x), y: dip(box.y), width: dip(box.width), height: dip(box.height) });
      return image.toPNG().toString('base64');
    }, rect);
    return Buffer.from(image, 'base64');
  } finally { await win.dispose(); }
}

// Only the isolated pool display or hosted Mac. CDP's focus emulation alone
// doesn't make a covered native window visible to the compositor.
export async function front(page: Page, tile?: Side) {
  if (process.platform !== 'linux' && process.env.RUNNER_ENVIRONMENT !== 'github-hosted') throw new Error('RW12 requires an isolated display');
  const electron = applicationOf(page);
  const win = await electron.browserWindow(page);
  try {
    if (tile) {
      const area = await electron.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea);
      const width = Math.floor(area.width / 2);
      const bounds = { x: area.x + (tile === 'A' ? 0 : width), y: area.y, width, height: Math.min(area.height, 820) };
      // Keep the play's 1280 CSS pixels across, including the live terminal.
      const placed = await win.evaluate((w, bounds) => {
        w.setBounds(bounds);
        w.webContents.setZoomFactor(Math.min(1, bounds.width / 1280));
        return w.getBounds();
      }, bounds);
      console.log('RW_BUSY window', tile, placed, 'work area', area);
    }
    await electron.evaluate(({ app }) => app.focus({ steal: true }));
    await win.evaluate(w => { w.show(); w.moveTop(); w.focus(); });
    await page.bringToFront();
  } finally { await win.dispose(); }
}
