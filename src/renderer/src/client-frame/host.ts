// A code frame as the page holds it (the mod client repair's U5; @shared/client-frame/protocol): main is asked for the
// address that serves the modules, a hidden sandboxed frame loads it, and messages go over a port. Whose modules they are
// is what this side was told, never what the frame says. A frame that does not load in time, says what is off the
// protocol, says too much, or leaves a message unhandled for TURN_MS is ended: its element and address go, and `onEnd`
// says why, once. It knows nothing of a mod or of drawing.
import { CHARS_PER_SECOND, FRAME_HELLO, fileName, MESSAGES_PER_SECOND, readFromFrame, type FrameModules, type InstanceMessage, type ToFrame } from '@shared/client-frame/protocol';
import type { MawsBridge } from '@shared/ipc/schema';

export const LOAD_MS = 10_000;
// How long the frame may take over what it was last sent. The engine tells a mod's author one second a call; a frame that
// runs over costs its own thread alone, so a loaded machine is given more.
export const TURN_MS = 5_000;
const LATE_MS = 1_000; // a timer this late says the page itself was held (a sleep, a busy machine), not the frame

export interface FrameEnd {
  during: 'load' | 'run';
  reason: string;
}
export interface FrameHandlers {
  onMessage(message: InstanceMessage): void;
  onLog?(text: string): void;
  onEnd(end: FrameEnd): void;
}

export class CodeFrame {
  private element: HTMLIFrameElement | null = null;
  private port: MessagePort | null = null;
  private token: string | null = null;
  private queue: ToFrame[] = []; // sent before it loaded
  private state: 'loading' | 'loaded' | 'ended' = 'loading';
  private timer: ReturnType<typeof setTimeout> | undefined;
  // Every message is answered for by the first ping after it: `turn` is the ping it falls under, `heard` the last answered.
  private turn = 1;
  private heard = 0;
  private waiting = false; // a ping is out
  private unheard = false; // something was sent after it
  private settles: { turn: number; go: () => void }[] = [];
  private second = 0;
  private count = 0;
  private chars = 0;

  constructor(
    private readonly client: MawsBridge,
    modules: FrameModules,
    private readonly handlers: FrameHandlers,
  ) {
    this.arm(LOAD_MS, () => this.end({ during: 'load', reason: `its code did not load in ${LOAD_MS / 1000} seconds` }));
    void this.open(modules);
  }

  get ended(): boolean {
    return this.state === 'ended';
  }

  // With visibility:hidden Chromium backgrounds this frame's renderer even in a focused window. On macOS a
  // message can then wait seconds to reach the relay. While needed, give it a place in the viewport, still
  // transparent and inert. The frame can first be needed once it has loaded and answered.
  setForeground(on: boolean): void {
    if (this.element) this.element.style.visibility = on ? 'visible' : 'hidden';
  }

  /** Sends it; answers the turn it falls under (`handled`). */
  send(message: ToFrame): number {
    if (this.state === 'ended') return this.turn;
    if (this.state === 'loading') {
      this.queue.push(message);
      return this.turn;
    }
    this.port!.postMessage(JSON.stringify(message));
    this.unheard = true;
    const { turn } = this;
    this.ping();
    return turn;
  }

  /** Whether the frame has done with all that fell under `turn`. */
  handled = (turn: number): boolean => this.heard >= turn;

  /** Once it has, or is ended. */
  settled(turn: number): Promise<void> {
    if (this.handled(turn) || this.ended) return Promise.resolve();
    return new Promise((go) => this.settles.push({ turn, go }));
  }

  /** Ends it. Without `end` nobody needs it any more and nothing is said. */
  end(end?: FrameEnd): void {
    if (this.state === 'ended') return;
    this.state = 'ended';
    clearTimeout(this.timer);
    this.queue = [];
    this.port?.close();
    this.element?.remove(); // the worker, looping or not, ends with its document
    this.element = null;
    this.release();
    for (const { go } of this.settles.splice(0)) go();
    if (end) this.handlers.onEnd(end);
  }

  private async open(modules: FrameModules): Promise<void> {
    const { files, runtime, limits } = modules;
    const answer = await this.client.invoke('layout.codeFrame', { files: files.map(({ key, source }) => ({ key, source })) });
    if (!answer.ok) return this.end({ during: 'load', reason: answer.error.message });
    this.token = answer.value.token;
    if (this.ended) return this.release();
    const names = new Map(files.map(({ key }, index) => [key, fileName(index)]));
    const element = document.createElement('iframe');
    element.setAttribute('sandbox', 'allow-scripts');
    element.setAttribute('allow', '');
    element.setAttribute('referrerpolicy', 'no-referrer');
    element.setAttribute('aria-hidden', 'true');
    element.inert = true;
    element.tabIndex = -1;
    element.dataset.codeFrame = '';
    // Two CSS pixels still span a pixel at the window's smallest zoom.
    element.style.cssText = 'position:fixed;top:0;left:0;width:2px;height:2px;border:0;opacity:0;visibility:hidden;pointer-events:none';
    element.src = answer.value.url;
    element.addEventListener('load', () => {
      if (this.ended) return;
      if (this.port) return this.end({ during: 'run', reason: 'it left the page it was given' });
      const { port1, port2 } = new MessageChannel();
      this.port = port1;
      port1.onmessage = ({ data }) => this.read(data);
      element.contentWindow!.postMessage(FRAME_HELLO, '*', [port2]);
      port1.postMessage(JSON.stringify({ type: 'load', runtime: names.get(runtime) ?? '', limits, modules: modules.modules.map(({ module, entry, component }) => ({ module, file: names.get(entry) ?? '', component })) } satisfies ToFrame));
    });
    this.element = element;
    document.body.append(element);
  }

  private read(data: unknown): void {
    if (this.ended) return;
    const now = performance.now();
    if (now - this.second > 1000) {
      this.second = now;
      this.count = 0;
      this.chars = 0;
    }
    this.count += 1;
    this.chars += typeof data === 'string' ? data.length : 0;
    // the frame's own document counts first; its second may start at another moment
    if (this.count > MESSAGES_PER_SECOND * 2 || this.chars > CHARS_PER_SECOND * 2) return this.end({ during: 'run', reason: 'it sent more than MAWS reads' });
    const message = readFromFrame(data);
    if (message === null) return this.end({ during: 'run', reason: 'it sent what MAWS does not read' });
    switch (message.type) {
      case 'loaded':
        if (this.state !== 'loading') return;
        clearTimeout(this.timer);
        this.state = 'loaded';
        for (const queued of this.queue.splice(0)) this.send(queued);
        return;
      case 'failed':
        return this.end({ during: 'load', reason: message.message });
      case 'over':
        return this.end({ during: 'run', reason: message.message });
      case 'pong':
        return this.pong(message.turn);
      case 'log':
        return this.handlers.onLog?.(message.text);
      default:
        this.handlers.onMessage(message);
    }
  }

  private ping(): void {
    if (this.waiting || !this.unheard) return;
    this.waiting = true;
    this.unheard = false;
    this.port!.postMessage(JSON.stringify({ type: 'ping', turn: this.turn } satisfies ToFrame));
    this.turn += 1;
    this.arm(TURN_MS, () => this.end({ during: 'run', reason: 'it stopped answering' }));
  }

  private pong(turn: number): void {
    if (!this.waiting || turn !== this.turn - 1) return;
    clearTimeout(this.timer);
    this.waiting = false;
    this.heard = turn;
    const [ready, rest] = [this.settles.filter((settle) => settle.turn <= turn), this.settles.filter((settle) => settle.turn > turn)];
    this.settles = rest;
    for (const { go } of ready) go();
    this.ping();
  }

  // A bound the frame is held to, begun again when the page's own clock was held meanwhile.
  private arm(ms: number, over: () => void): void {
    clearTimeout(this.timer);
    const due = Date.now() + ms;
    this.timer = setTimeout(() => (Date.now() - due > LATE_MS ? this.arm(ms, over) : over()), ms);
  }

  private release(): void {
    const { token } = this;
    this.token = null;
    if (token !== null) void this.client.invoke('layout.releaseFrame', { token });
  }
}
