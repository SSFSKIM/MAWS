// The Log tool (C8b execution document, M3; Interfaces *Log paging*): pages over a fake `fs.readSpill` that ends each
// page on a UTF-8 character boundary as C4 does, so the offset chain follows the answered `length`; the four-page
// window; Refresh; the refusal; `openLog`'s one tab per session and path; and `openFullLog`'s routes by the cell's kind,
// including results held only in the transcript.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, SessionId, TaskId, ToolUseId } from '@shared/graph/ids';
import type { FsReadSpillInput, FsReadSpillOutput } from '@shared/ipc/schema/fs';
import type { MachineRef } from '@shared/machine/ref';
import { addressOf } from '@shared/machine/address';
import { ipcError } from '@shared/ipc/errors';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../../test/support/machine';
import { LAYOUT_DEFAULTS } from '@shared/ipc/schema/layout';
import { instanceOf, panelHost, setTitle, usePanelHost } from '../../../panel/host';
import type { PanelToolContext } from '../../../panel/tool';
import { useLayout } from '../../../stores/layout';
import { A, B, panelOf, resetPanelStores } from '../../../test-support/panel';
import { createState, registerTranscriptActions, useTranscriptStore, type Cell, type CellDetail, type CellId } from '../../../transcript';
import { setAgentWorkClient } from '../client';
import { fakeAgentWorkClient } from '../fake-work-client';
import { agentTranscriptActions, registerAgentTools } from '../index';
import { LOG_PAGE_BYTES, LOG_WINDOW_PAGES } from './log-model';
import { logTool, openLog, type LogHandle, type LogParams } from './LogTool';
import { showing } from '../../../test-support/spaces';

const PATH = '/private/tmp/claude-501/proj/sess/tasks/b53no4rmo.output';

// A file of numbered lines written in three-byte characters only (fullwidth digits, arrows, an ideographic space between
// lines), so every page boundary at a multiple of LOG_PAGE_BYTES (≡ 1 mod 3 from an offset ≡ 0) cuts a character: C4's
// page gives the byte back, and each page consumes one byte fewer than it asked.
const DIGITS = '０１２３４５６７８９';
function numberedLines(bytes: number): string {
  const count = Math.floor(bytes / 3);
  const chars: string[] = [];
  for (let i = 1; chars.length < count; i += 1) {
    chars.push(...String(i).padStart(6, '0').split('').map((d) => DIGITS[Number(d)]), ...'→'.repeat(33), '　');
  }
  return chars.slice(0, count).join('');
}

// C4's readSpill over an in-memory file: the page ends on a character boundary unless it reaches the end (it gives back
// the bytes of a cut character, so `length` falls short of the request), and `truncated` says whether more remains.
function spillOver(text: string) {
  const file = new TextEncoder().encode(text);
  const reads: FsReadSpillInput[] = [];
  const readSpill = vi.fn(async (_machine: MachineRef, input: FsReadSpillInput): Promise<FsReadSpillOutput> => {
    reads.push(input);
    const offset = input.offset ?? 0;
    let end = Math.min(file.length, offset + (input.length ?? 1024 * 1024));
    if (end < file.length) while (end > offset && (file[end] & 0xc0) === 0x80) end -= 1;
    return { content: new TextDecoder().decode(file.subarray(offset, end)), bytes: file.length, offset, length: end - offset, truncated: end < file.length };
  });
  return { readSpill, reads, file };
}

let spill: ReturnType<typeof spillOver>;
function installSpill(text: string): void {
  spill = spillOver(text);
  setAgentWorkClient({ ...fakeAgentWorkClient().client, readSpill: spill.readSpill });
}

const handles: LogHandle[] = [];
function create(params: LogParams | undefined, appSessionId: AppSessionId = A, instanceId = 'log:test', restored = false): LogHandle {
  const handle = logTool.createState({ appSessionId, session: null, instanceId, params: params as LogParams, ...(restored ? { restored: true as const } : {}) });
  handles.push(handle);
  return handle;
}

function Mounted({ state }: { state: LogHandle }) {
  const ctx: PanelToolContext = {
    appSessionId: A, session: null, status: null, pinned: false, visible: true, focusRequest: 0, setTitle: () => {}, close: () => {},
    openTool: panelHost.addTool, editorHost: { surface: 'panel', tabId: 'log:test' },
  };
  const Body = logTool.render;
  return <Body state={state} ctx={ctx} />;
}

async function mount(params: LogParams | undefined, restored = false) {
  const handle = create(params, A, 'log:test', restored);
  const view = render(<Mounted state={handle} />);
  await act(async () => {}); // the first page's read settles
  return { handle, ...view };
}

const pages = () => Array.from(document.querySelectorAll<HTMLElement>('[data-log-page]'));
const offsets = () => pages().map((p) => Number(p.dataset.offset));
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const click = async (name: string) => {
  await act(async () => void fireEvent.click(button(name)));
};

beforeEach(() => {
  installSpill('short output\n');
});

afterEach(() => {
  cleanup();
  handles.splice(0).forEach((handle) => logTool.dispose(handle));
  setAgentWorkClient(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const remote = addressOf(OTHER_MACHINE, 'tab' as AppSessionId);
const job = { of: { conversation: 'before-clear' as SessionId }, item: { is: 'job' as const, taskId: 'build' as TaskId, toolUseId: 'shell' as ToolUseId } };
const part = (content: string, offset: number, length: number, bytes: number, version = 'one') =>
  ({ ok: true, value: { is: 'part', content, offset, length, bytes, version, truncated: offset + length < bytes } });

describe('another machine’s Log', () => {
  it('resumes a failed page by version and byte offset without re-reading its prefix or touching a path', async () => {
    const invoke = vi.fn().mockResolvedValueOnce(part('字', 0, 3, 7))
      .mockResolvedValueOnce({ ok: false, error: ipcError('host_unavailable', 'away') })
      .mockResolvedValueOnce(part('done', 3, 4, 7));
    vi.stubGlobal('maws', { localMachine: TEST_MACHINE, invoke });
    const state = create({ path: null, title: 'Build', ref: job }, remote);
    render(<Mounted state={state} />);
    await act(async () => {});
    expect(invoke).toHaveBeenCalledWith('history.result', { ...job, offset: 0, length: LOG_PAGE_BYTES }, OTHER_MACHINE);
    await click('Load more');
    expect(screen.getByText(/doesn’t answer/)).toBeTruthy();
    await click('Try again');
    const next = ['history.result', { ...job, offset: 3, version: 'one', length: LOG_PAGE_BYTES }, OTHER_MACHINE];
    expect(invoke.mock.calls.slice(1)).toEqual([next, next]);
    expect(pages().map(page => page.textContent).join('')).toBe('字done');
    expect(screen.getByText('End of file')).toBeTruthy();
    expect(spill.reads).toEqual([]);
  });

  it('does not join another version to the displayed pages or offer to retry a refusal', async () => {
    const invoke = vi.fn().mockResolvedValueOnce(part('abc', 0, 3, 4)).mockResolvedValueOnce(part('X', 3, 1, 4, 'two'));
    vi.stubGlobal('maws', { localMachine: TEST_MACHINE, invoke });
    const state = create({ path: PATH, title: 'Build', ref: job }, remote);
    render(<Mounted state={state} />);
    await act(async () => {});
    await click('Load more');
    expect(screen.getByText('This result changed. Open it again.')).toBeTruthy();
    expect(pages().map(page => page.textContent)).toEqual(['abc']);
    expect(screen.queryByRole('button', { name: /Try again|Load more|Refresh/ })).toBeNull();
    expect(spill.reads).toEqual([]);
  });

  it('a remote path without the reported identity cannot be read, on either machine', async () => {
    const invoke = vi.fn();
    vi.stubGlobal('maws', { localMachine: TEST_MACHINE, invoke });
    render(<Mounted state={create({ path: PATH, title: 'unbound' }, remote)} />);
    await act(async () => {});
    expect(spill.reads).toEqual([]);
    expect(invoke).not.toHaveBeenCalled();
    expect(screen.getByText('This result isn’t available.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});

describe('log tool', () => {
  it('reads the first page at 0 and shows the size; Load more reads at offset + length, not offset + LOG_PAGE_BYTES', async () => {
    installSpill(numberedLines(1.5 * 1024 * 1024));
    await mount({ path: PATH, title: 'Wait 45 seconds' });
    expect(spill.reads[0]).toEqual({ path: PATH, offset: 0, length: LOG_PAGE_BYTES });
    expect(screen.getByText('1.5 MB')).toBeTruthy();
    expect(screen.getByText(PATH)).toBeTruthy();
    const first = spill.readSpill.mock.results[0];
    const firstLength = (await first.value).length;
    expect(firstLength).toBeLessThan(LOG_PAGE_BYTES); // the page ended mid-character and gave the character back
    await click('Load more');
    expect(spill.reads[1].offset).toBe(firstLength);
    expect(spill.reads[1].offset).not.toBe(LOG_PAGE_BYTES);
    expect(offsets()).toEqual([0, firstLength]);
    // adjacent pages decode independently: no replacement character where a boundary cut a character
    expect(pages().map((p) => p.textContent).join('')).not.toContain('�');
  });

  it('keeps four pages in the window: the fifth drops the first, and Show earlier re-reads it at its recorded offset', async () => {
    installSpill(numberedLines(1.5 * 1024 * 1024));
    await mount({ path: PATH, title: 'shell' });
    for (let i = 0; i < 3; i += 1) await click('Load more');
    expect(pages()).toHaveLength(LOG_WINDOW_PAGES);
    const chain = offsets();
    await click('Load more');
    expect(pages()).toHaveLength(LOG_WINDOW_PAGES);
    expect(offsets()[0]).toBe(chain[1]); // the first page left the window
    expect(chain.every((offset, i) => i === 0 || offset !== i * LOG_PAGE_BYTES)).toBe(true);
    await click('Show earlier');
    expect(spill.reads.at(-1)?.offset).toBe(0);
    expect(offsets()).toEqual(chain); // the first page is back and the fifth left
    expect(screen.queryByRole('button', { name: 'Show earlier' })).toBeNull();
  });

  it('Refresh re-reads the last page in the window and updates the size', async () => {
    installSpill(numberedLines(1.5 * 1024 * 1024));
    const { handle } = await mount({ path: PATH, title: 'shell' });
    await click('Load more');
    const last = offsets()[1];
    installSpill(numberedLines(2 * 1024 * 1024)); // the output file grew
    await act(async () => void (await handle.refresh()));
    expect(spill.reads).toEqual([{ path: PATH, offset: last, length: LOG_PAGE_BYTES }]);
    expect(screen.getByText('2 MB')).toBeTruthy();
  });

  it('a refusal says the log could not be read, with the reason, the path and Try again, and reads once', async () => {
    const readSpill = vi.fn(async () => {
      throw new Error('path outside the engine store');
    });
    setAgentWorkClient({ ...fakeAgentWorkClient().client, readSpill });
    await mount({ path: '/etc/passwd', title: 'x' });
    expect(screen.getByRole('alert').textContent).toBe('Could not read this logpath outside the engine storeTry again');
    expect(screen.getByText('/etc/passwd')).toBeTruthy();
    expect(readSpill).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('renders End of file and disables Load more when the last page is not truncated', async () => {
    await mount({ path: PATH, title: 'x' });
    expect(screen.getByText('End of file')).toBeTruthy();
    expect(button('Load more').disabled).toBe(true);
  });

  it('a restored tab (the host’s restored flag) says so and reads nothing', async () => {
    await mount(undefined, true);
    expect(screen.getByText('This log was not restored. Reopen it from its row')).toBeTruthy();
    expect(spill.readSpill).not.toHaveBeenCalled();
  });
});

describe('Go to the end', () => {
  const toEnd = () => press(screen.getAllByRole('button', { name: 'Go to the end' }).at(-1)!);
  const press = (what: HTMLElement) => act(async () => void fireEvent.click(what));
  const text = () => pages().map((page) => page.textContent).join('');
  /** Up to the start and down to the end again: every piece meets the next, with no more of them held than ever. */
  async function readsWhole(whole: string) {
    const above = [text()];
    while (screen.queryByRole('button', { name: 'Show earlier' })) {
      const before = pages()[0]!.textContent!;
      await click('Show earlier');
      expect(pages().length).toBeLessThanOrEqual(LOG_WINDOW_PAGES);
      expect(text().split(before)).toHaveLength(2);
      above.push(pages()[0]!.textContent!);
    }
    expect(above.reverse().join('') === whole, 'every piece from the start to the end, once').toBe(true);
    while (!button('Load more').disabled) await click('Load more');
    expect(whole.endsWith(text())).toBe(true);
  }

  it('reads the last piece of a long file alone, in view, and what is scrolled back to from there', async () => {
    const whole = numberedLines(4 * 1024 * 1024) + 'the last line';
    installSpill(whole);
    await mount({ path: PATH, title: 'Build' });
    expect(screen.getAllByRole('button', { name: 'Go to the end' }), 'at the foot of the page, and in the head').toHaveLength(2);
    await toEnd();
    expect(spill.reads.slice(1)).toEqual([{ path: PATH, offset: spill.file.length - LOG_PAGE_BYTES, length: LOG_PAGE_BYTES * 2 }]);
    expect(pages()).toHaveLength(1);
    expect(text().endsWith('the last line')).toBe(true);
    expect(text()).not.toContain('\uFFFD');
    expect(pages()[0]!.parentElement!.parentElement!.scrollTop, 'as far down as there is').toBeGreaterThan(1e8);
    expect(screen.getByText('End of file')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Go to the end' })).toBeNull();
    await readsWhole(whole);
  });

  it('reads the last piece of what a job has written by then', async () => {
    installSpill(numberedLines(LOG_PAGE_BYTES * 3));
    await mount({ path: PATH, title: 'Build' });
    installSpill(numberedLines(LOG_PAGE_BYTES * 6) + 'newest');
    await toEnd();
    expect(text().endsWith('newest')).toBe(true);
    expect(spill.reads).toHaveLength(2);
    expect(screen.getByText('End of file')).toBeTruthy();
  });

  it('is at the end also where the tab was not in front as it came', async () => {
    installSpill(numberedLines(LOG_PAGE_BYTES * 3));
    const { handle, unmount } = await mount({ path: PATH, title: 'Build' });
    unmount();
    await act(() => handle.goToEnd());
    render(<Mounted state={handle} />);
    expect(pages()[0]!.parentElement!.parentElement!.scrollTop).toBeGreaterThan(1e8);
  });

  it('leaves a file’s own replacement characters where they are', async () => {
    const whole = 'a'.repeat(LOG_PAGE_BYTES) + '\uFFFD'.repeat(2) + 'b'.repeat(LOG_PAGE_BYTES - 6);
    installSpill(whole);
    await mount({ path: PATH, title: 'Build' });
    await toEnd();
    expect(text().startsWith('\uFFFD\uFFFDb')).toBe(true);
    await readsWhole(whole);
    cleanup();
    const mixed = 'a'.repeat(LOG_PAGE_BYTES) + 'é\uFFFD' + 'b'.repeat(LOG_PAGE_BYTES - 4); // the piece begins inside the é
    installSpill(mixed);
    await mount({ path: PATH, title: 'Build' });
    await toEnd();
    expect(text().startsWith('\uFFFDb')).toBe(true);
    await readsWhole(mixed);
  });

  it('asks another machine for the end alone, and for the piece before it of the same version', async () => {
    const PAGE = LOG_PAGE_BYTES;
    const invoke = vi.fn().mockResolvedValueOnce(part('a', 0, PAGE, 9 * PAGE))
      .mockResolvedValueOnce({ ok: false, error: ipcError('host_unavailable', 'away') })
      .mockResolvedValueOnce(part('\uFFFD' + 'z'.repeat(PAGE - 1), 8 * PAGE, PAGE, 9 * PAGE, 'two')).mockResolvedValueOnce(part('y', 7 * PAGE + 1, PAGE, 9 * PAGE, 'two'));
    vi.stubGlobal('maws', { localMachine: TEST_MACHINE, invoke });
    render(<Mounted state={create({ path: null, title: 'Build', ref: job }, remote)} />);
    await act(async () => {});
    await toEnd();
    await click('Try again');
    const last = ['history.result', { ...job, offset: 0, length: PAGE, tail: true }, OTHER_MACHINE];
    expect(invoke.mock.calls.slice(1)).toEqual([last, last]);
    await click('Show earlier');
    expect(invoke.mock.lastCall).toEqual(['history.result', { ...job, offset: 7 * PAGE + 1, length: PAGE, version: 'two' }, OTHER_MACHINE]);
    expect(text()).toBe('y' + 'z'.repeat(PAGE - 1));
  });

  it('goes to the end of a result that is here whole, and back up through it', async () => {
    const inline = Array.from({ length: LOG_PAGE_BYTES / 6 }, (_, i) => `${i}𐀀字`).join('') + '!the end';
    await mount({ path: null, title: 'Ran it', inline });
    await toEnd();
    expect(text().endsWith('!the end')).toBe(true);
    expect(text().length).toBeLessThan(LOG_PAGE_BYTES);
    await readsWhole(inline);
  });
});

describe('log tool: openLog and openFullLog', () => {
  beforeEach(() => {
    resetPanelStores();
    registerAgentTools();
  });

  const logTabs = (id: AppSessionId) => (panelOf(id)?.tabs ?? []).filter((t) => t.toolId === 'log');
  const logOf = (tabId: string) => (instanceOf(tabId)?.state as LogHandle).snapshot();

  it('opens one tab per session and path: a second openLog brings it back into view, the panel closed since, and another session gets its own', () => {
    let first = '';
    act(() => void (first = openLog(A, PATH, 'shell')));
    act(() => useLayout.getState().setPanel({ collapsed: true }));
    let again = '';
    act(() => void (again = openLog(A, PATH, 'shell')));
    expect(again).toBe(first);
    expect(logTabs(A)).toHaveLength(1);
    expect(useLayout.getState().regions.panel.collapsed).toBe(false);
    expect(panelOf(A)?.activeTabId).toBe(first);
    act(() => void openLog(B, PATH, 'shell'));
    expect(logTabs(B)).toHaveLength(1);
    expect(logTabs(A)).toHaveLength(1);
  });

  it('closing the tab forgets it: the next openLog opens a new one', async () => {
    let first = '';
    act(() => void (first = openLog(A, PATH, 'x')));
    await act(async () => void (await panelHost.closeTab(first)));
    let next = '';
    act(() => void (next = openLog(A, PATH, 'x')));
    expect(next).not.toBe(first);
    expect(logTabs(A)).toHaveLength(1);
  });

  const cell = (detail: CellDetail, label = 'Ran npm test'): Cell => ({
    id: 'cell-1' as CellId, toolUseId: 'toolu_1' as ToolUseId, toolName: 'Bash', category: 'shell' as Cell['category'], classification: {} as Cell['classification'], status: 'done', label, paths: [],
    startedAt: '2026-09-29T10:00:00.000Z', endedAt: null, detail, expanded: true, agent: null, background: false,
  });
  const spillOf = (path: string) => ({ path, bytes: 3_000_000, state: 'partial' as const, content: null });
  const shell = (over: Partial<Extract<CellDetail, { kind: 'shell' }>> = {}): CellDetail => ({
    kind: 'shell', command: 'npm test', description: null, cwd: null, stdout: '', stderr: '', exitCode: 0, interrupted: false, backgroundTaskId: null, truncated: null, spill: null, ...over,
  });

  it('the same spill path in a different conversation or machine never selects the earlier log', async () => {
    const invoke = vi.fn().mockResolvedValue(part('abc', 0, 3, 3));
    vi.stubGlobal('maws', { localMachine: TEST_MACHINE, invoke });
    const item = { is: 'spill' as const, toolUseId: 'toolu_1' as ToolUseId };
    const clickSpill = (conversation: string) => {
      const ref = { of: { conversation: conversation as SessionId }, item };
      agentTranscriptActions.openFullLog(cell(shell({ spill: { ...spillOf(PATH), ref } })), remote);
    };
    await act(async () => { clickSpill('before'); clickSpill('after'); clickSpill('before'); });
    expect(logTabs(remote)).toHaveLength(2);
    expect(logTabs(A)).toHaveLength(0);
    expect(invoke.mock.calls).toEqual(['before', 'after'].map(conversation => ['history.result', { of: { conversation }, item, offset: 0, length: LOG_PAGE_BYTES }, OTHER_MACHINE]));
    expect(spill.reads).toEqual([]);
  });

  it('openFullLog opens a Log on a shell cell’s spill and on an MCP cell’s spill, titled by the file', () => {
    act(() => agentTranscriptActions.openFullLog(cell(shell({ spill: spillOf('/Users/me/.claude/projects/p/s/tool-results/a.txt') }))));
    expect(logTabs(A).map((t) => logOf(t.id).path)).toEqual(['/Users/me/.claude/projects/p/s/tool-results/a.txt']);
    const mcp: CellDetail = { kind: 'mcp', server: 'docs', tool: 'search', input: {}, result: '', structured: null, spill: spillOf('/Users/me/.claude/projects/p/s/tool-results/b.txt') };
    act(() => agentTranscriptActions.openFullLog(cell(mcp, 'docs · search')));
    expect(logTabs(A).map((t) => logOf(t.id).path)).toEqual(['/Users/me/.claude/projects/p/s/tool-results/a.txt', '/Users/me/.claude/projects/p/s/tool-results/b.txt']);
    expect(usePanelHost.getState().titles[logTabs(A)[1].id] ?? null).toBeNull(); // the body sets the title when it renders
    for (const tab of logTabs(A)) render(<HostedBody tabId={tab.id} />);
    expect(logTabs(A).map((t) => usePanelHost.getState().titles[t.id])).toEqual(['a.txt', 'b.txt']);
  });

  it('openFullLog pages a live inline result independent of its source, including the middle and stderr', async () => {
    const stdout = 'a'.repeat(LOG_PAGE_BYTES - 1) + '𐀀\nmiddle of build\n' + 'b'.repeat(LOG_PAGE_BYTES * 4);
    const stderr = 'build failed';
    const result = cell(shell({ stdout, stderr }), 'Ran a long build');
    act(() => agentTranscriptActions.openFullLog(result, remote));
    render(<HostedBody tabId={logTabs(remote)[0]!.id} />);
    await act(async () => {});
    expect(pages()).toHaveLength(1);
    expect(pages()[0]!.textContent!.length).toBeLessThan(stdout.length);
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
    const text = () => pages().map(page => page.textContent).join('');
    const first = text();
    await click('Load more');
    expect(text()).toContain('𐀀\nmiddle of build\n');
    for (let n = 0; n < 12 && !button('Load more').disabled; n++) await click('Load more');
    expect(button('Load more').disabled).toBe(true);
    expect(text().endsWith('\n' + stderr)).toBe(true);
    expect(pages().length).toBeLessThanOrEqual(LOG_WINDOW_PAGES);
    await click('Show earlier');
    if (screen.queryByRole('button', { name: 'Show earlier' })) await click('Show earlier');
    expect(pages()[0]!.textContent).toBe(first);
    expect(spill.readSpill).not.toHaveBeenCalled();
  });

  it('openFullLog on an Edit cell calls the registered openFile at the first hunk and opens no Log', () => {
    const openFile = vi.fn();
    const off = registerTranscriptActions({ openFile });
    const edit: CellDetail = { kind: 'edit', filePath: '/work/app-a/src/a.ts', change: 'update', hunks: [{ oldStart: 12, oldLines: 1, newStart: 14, newLines: 2, lines: [] }], added: 1, removed: 0 };
    act(() => agentTranscriptActions.openFullLog(cell(edit, 'Edited a.ts')));
    expect(openFile).toHaveBeenCalledWith('/work/app-a/src/a.ts', 14);
    expect(logTabs(A)).toEqual([]);
    off();
  });

  // No focused pane: the session is the one whose transcript indexes the cell's tool use; a child's key names its parent.
  function unfocusWithTranscript(key: string): void {
    act(() => useLayout.setState({ ...showing(LAYOUT_DEFAULTS.main) })); // nothing open
    const state = createState(null, null);
    state.index.toolUses.set('toolu_1' as ToolUseId, 'turn-1' as never);
    useTranscriptStore.setState({ entries: { [key]: { state } as never } });
  }
  afterEach(() => useTranscriptStore.setState({ entries: {} }));

  // Session tabs (2026-12-22, Binding 6): a guest's tools act on the guest's session, and what they open is in its space
  it('openFullLog on a cell of a guest conversation opens in that session’s space, and its Edit cell names that session', () => {
    act(() => useLayout.getState().openSession(B, { here: { place: 'side' } }));
    const state = createState(null, null);
    state.index.toolUses.set('toolu_1' as ToolUseId, 'turn-1' as never);
    useTranscriptStore.setState({ entries: { [A]: { state: createState(null, null) }, [B]: { state } } as never });
    act(() => agentTranscriptActions.openFullLog(cell(shell({ spill: spillOf(PATH) }))));
    expect(logTabs(B).map((t) => logOf(t.id).path)).toEqual([PATH]);
    expect(logTabs(A)).toEqual([]);
    expect(useLayout.getState().shown).toBe(A);
    const openFile = vi.fn();
    const off = registerTranscriptActions({ openFile });
    act(() => agentTranscriptActions.openFullLog(cell({ kind: 'edit', filePath: '/work/app-b/src/b.ts', change: 'update', hunks: [], added: 1, removed: 0 }, 'Edited b.ts')));
    expect(openFile).toHaveBeenCalledWith('/work/app-b/src/b.ts', undefined, B);
    off();
  });

  it('openFullLog falls back to a child transcript’s key, which names its parent session', () => {
    unfocusWithTranscript(`${B}:a425e926e506edeb1`);
    act(() => agentTranscriptActions.openFullLog(cell(shell({ spill: spillOf(PATH) }))));
    expect(logTabs(B).map((t) => logOf(t.id).path)).toEqual([PATH]);
    expect(logTabs(A)).toEqual([]);
  });
});

// The body of a hosted Log tab, its title going to the host as ToolBody sends it.
function HostedBody({ tabId }: { tabId: string }) {
  const ctx: PanelToolContext = {
    appSessionId: A, session: null, status: null, pinned: false, visible: true, focusRequest: 0, setTitle: (suffix) => setTitle(tabId, suffix), close: () => {},
    openTool: panelHost.addTool, editorHost: { surface: 'panel', tabId: 'log:test' },
  };
  const Body = logTool.render;
  return <Body state={instanceOf(tabId)!.state as LogHandle} ctx={ctx} />;
}
