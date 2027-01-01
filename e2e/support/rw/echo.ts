// RW9 F5 and RW12 use the same clock and the same proof of echo, under load or not.
import { expect, type Locator } from '@playwright/test';
import { frameProof } from '../../../test/support/rw/paint';
import type { MawsLaunch } from '../launch';
import { shownTerminal, terminalRows, typeInTerminal } from '../remote-page';
import type { RemoteScene } from '../remote-scene';
import { openSurface, surface } from '../shell';

export async function echoProbe(a: MawsLaunch, b: RemoteScene['b'], checkout: string, session: string | null,
  capture: (screen: Locator) => Promise<Buffer> = screen => screen.screenshot()) {
  const { page } = a;
  await openSurface(page, 'Terminal');
  const terminal = await shownTerminal(page);
  const screen = surface(page, 'terminal').locator(`[data-terminal-id="${terminal}"] .xterm-screen`);
  await expect.poll(async () => (await terminalRows(page, terminal)).some((row) => row.trim() !== ''), { timeout: 60_000, message: 'the remote shell draws its prompt' }).toBe(true);
  // Nothing writes after READY: except the tty's own echo. Hide the cursor so its motion cannot pass the pixel check.
  await typeInTerminal(page, terminal, "stty echo && printf '\\033[2J\\033[H\\033[?25lREADY:' && cat > /dev/null");
  let expected = 'READY:';
  await expect.poll(async () => (await terminalRows(page, terminal)).join('').endsWith(expected), { timeout: 30_000, message: 'the tty is echoing' }).toBe(true);
  expect(await screen.evaluate(frameProof), 'the terminal is in view').toBe(true);
  type Pty = { ptyId: string; appSessionId: string | null; cwd: string; alive: boolean; cols: number; rows: number };
  const shells = (await b.request<{ ptys: Pty[] }>('pty.all')).ptys.filter((pty) => pty.alive && pty.appSessionId === session && pty.cwd === checkout);
  expect(shells, 'the one matching shell on B').toHaveLength(1);
  const { ptyId, cols, rows } = shells[0]!;

  // Observe the real input path. The renderer bridge is frozen, so tap its unmodified handler in main, as in plugins-live.
  const writes = await a.app.evaluateHandle(({ ipcMain }, [ref, id]) => {
    type Handler = (event: unknown, input: { ptyId: string; data: string }, machine: string) => Promise<{ ok: boolean; error?: { code: string } }>;
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers;
    const channel = 'maws:cmd:pty.write';
    const write = handlers.get(channel);
    if (!write) throw new Error('missing pty.write handler');
    const answers: Promise<string>[] = [];
    handlers.set(channel, (event, input, machine) => {
      const answer = write(event, input, machine);
      if (machine === ref && input.ptyId === id) answers.push(answer.then((result) => result.ok ? input.data : `refused: ${result.error?.code}`));
      return answer;
    });
    return { take: () => Promise.all(answers.splice(0)), close: () => void handlers.set(channel, write) };
  }, [b.ref, ptyId] as const);

  const keys = async (count: number) => {
    const took: number[] = [];
    await screen.locator('textarea').focus();
    let previous = await capture(screen);
    for (let i = 0; i < count; i++) {
      const key = String.fromCharCode(97 + (i % 26));
      expected += key;
      // Both timestamps are in the renderer. xterm's buffer is ahead of its drawing; watch the draw itself,
      // not a future frame of an unchanged element. Neither the IPC answer nor the screenshot stops the clock.
      const echo = await screen.evaluateHandle((el, [ref, id, tid, key, text, cols, rows]) => {
        const { __maws_terminals } = window as unknown as { __maws_terminals: { lines(id: string): string[] | null } };
        let start: number | null = null;
        let echoed = false;
        let elapsed: number | null = null;
        const press = (event: KeyboardEvent) => {
          if (event.key === key && event.target === el.querySelector('textarea')) start = performance.now();
        };
        document.addEventListener('keydown', press, true);
        const off = window.maws.on('pty.data', (event, from) => {
          if (start !== null && from === ref && event.ptyId === id && event.data.includes(key.charCodeAt(0))) echoed = true;
        });
        const gl = Array.from(el.querySelectorAll('canvas'), (canvas) => canvas.getContext('webgl2')).find((context) => context !== null);
        const dom = el.querySelector('.xterm-rows');
        const drawn = () => {
          if (!echoed || start === null || elapsed !== null || !__maws_terminals.lines(tid)?.join('').endsWith(text)) return;
          const box = el.getBoundingClientRect();
          if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) || !el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))) return;
          if (gl) {
            // xterm's WebGL buffer is discarded on presentation. Read the newly occupied cell in the
            // draw's microtask, after the glyph pass and before compositing. The keys are all single-cell ASCII.
            const w = Math.round(gl.drawingBufferWidth / cols);
            const h = Math.round(gl.drawingBufferHeight / rows);
            const n = text.length - 1;
            const pixels = new Uint8Array(w * h * 4);
            gl.readPixels(n % cols * w, gl.drawingBufferHeight - (Math.floor(n / cols) + 1) * h, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
            if (!pixels.some((v, i) => Math.abs(v - pixels[i % 4]!) > 32)) return;
          } else if (!dom?.textContent?.replace(/\s/g, '').endsWith(text)) return;
          elapsed = performance.now() - start;
        };
        const draw = gl?.drawElementsInstanced;
        if (gl && draw) gl.drawElementsInstanced = (...args) => {
          draw.apply(gl, args);
          if (echoed) queueMicrotask(drawn);
        };
        const changes = new MutationObserver(drawn);
        if (dom) changes.observe(dom, { childList: true, subtree: true });
        return {
          async time() {
            const until = performance.now() + 30_000;
            while (elapsed === null) {
              if (performance.now() > until) throw new Error(`missing ${start === null ? 'keydown' : !echoed ? 'PTY echo' : gl ? 'WebGL draw' : 'DOM draw'} for key ${key}`);
              await new Promise((done) => setTimeout(done, 10));
            }
            return elapsed;
          },
          close() {
            document.removeEventListener('keydown', press, true);
            off();
            changes.disconnect();
            if (gl && draw) gl.drawElementsInstanced = draw;
          },
        };
      }, [b.ref, ptyId, terminal, key, expected, cols, rows] as const);
      try {
        await page.keyboard.press(key);
        took.push(await echo.evaluate((probe) => probe.time()));
        expect(await writes.evaluate((tap) => tap.take()), 'one successful write of the pressed key').toEqual([key]);
      } finally {
        await echo.evaluate((probe) => probe.close());
        await echo.dispose();
      }
      // Check the presented pixels off the clock as well, including on xterm's DOM fallback.
      const drawn = await capture(screen);
      expect(drawn.equals(previous), `key ${i + 1} changed the screen`).toBe(false);
      previous = drawn;
      await page.waitForTimeout(20);
    }
    return took;
  };
  return {
    keys,
    async close() {
      await writes.evaluate((tap) => tap.close());
      await writes.dispose();
    },
  };
}
