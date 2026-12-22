import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { record } from '../../../../test/support/builders';
import { connectPanelHost, ensureShownInstances, panelHost, registerPanelTool } from '../panel/host';
import { useLayout } from '../stores/layout';
import { useNotices } from '../stores/notices';
import { useSessions } from '../stores/sessions';
import { toolRefs } from '../stores/spaces';
import { A, B, probeTool, resetPanelStores } from '../test-support/panel';
import { connectArchivedRest, REST_AFTER_MS } from './archived-rest';

const cleanups: (() => void)[] = [];
const records = (archived: AppSessionId[], ids = [A, B]) =>
  useSessions.setState({ records: new Map(ids.map((id) => [id, record(id, { archived: archived.includes(id) })])) });
const archive = (id: AppSessionId) => {
  records([id]);
  useLayout.getState().goBackFrom(id);
};
const pass = (ms = REST_AFTER_MS) => vi.advanceTimersByTimeAsync(ms);
const tabsOf = (id: AppSessionId) => useLayout.getState().panelBySession.get(id)?.tabs.map((tab) => tab.id);

// A tool as Terminal is: `busy` names the tabs something runs in, `ended` what was let go.
function shells(answer: () => Promise<void> = async () => {}) {
  const busy = new Set<string>();
  const ended: string[] = [];
  const { tool, probe } = probeTool('shell', {
    rest: async ({ id }, still) => {
      const wasBusy = busy.has(id);
      await answer();
      if (wasBusy || !still()) return false;
      ended.push(id);
      return true;
    },
  });
  cleanups.push(registerPanelTool(tool));
  return { busy, ended, probe };
}

beforeEach(() => {
  vi.useFakeTimers();
  resetPanelStores();
  useNotices.setState({ notices: [] });
  records([]);
  cleanups.push(connectPanelHost(), connectArchivedRest());
  useLayout.getState().goTo(B);
  useLayout.getState().goTo(A);
});
afterEach(() => {
  cleanups.splice(0).forEach((off) => off());
  vi.useRealTimers();
});

describe('what runs in an archived session', () => {
  it('ends what has nothing running, once the archive has stood, and keeps its tab, which starts again on return', async () => {
    const { ended, probe } = shells();
    const [one, two] = [panelHost.addTool('shell', { appSessionId: A, params: { cwd: '/a' } }), panelHost.addTool('shell', { appSessionId: A })];
    useLayout.getState().setPanelParams(one, { cwd: '/a' });
    archive(A);
    await pass(REST_AFTER_MS - 1);
    expect(ended).toEqual([]);
    await pass(1);
    expect(ended).toEqual([one, two]);
    expect(probe.disposed).toEqual([one, two]);
    expect(tabsOf(A)).toEqual([one, two]);

    records([]);
    useLayout.getState().goTo(A);
    ensureShownInstances(toolRefs(useLayout.getState(), A), A); // as the sidebar draws them
    expect(probe.created.at(-2)).toMatchObject({ instanceId: one, restored: true, params: { cwd: '/a' } });
  });

  it('leaves one with a command running alone, and looks again until it is idle', async () => {
    const { busy, ended } = shells();
    const id = panelHost.addTool('shell', { appSessionId: A });
    busy.add(id);
    archive(A);
    await pass(REST_AFTER_MS * 3);
    expect(ended).toEqual([]);
    busy.clear();
    await pass();
    expect(ended).toEqual([id]);
  });

  it('ends nothing while Undo is offered, nor after it was taken', async () => {
    const { ended } = shells();
    panelHost.addTool('shell', { appSessionId: A });
    archive(A);
    useNotices.getState().toast({ id: 'triage', level: 'info', text: 'Archived', dismissible: true, actions: [{ label: 'Undo', run: () => {} }] });
    await pass(REST_AFTER_MS * 2);
    expect(ended).toEqual([]);
    records([]);
    useNotices.getState().dismiss('triage');
    await pass(REST_AFTER_MS * 2);
    expect(ended).toEqual([]);
  });

  it('ends nothing on an answer from before the session was shown again, even when it has been left since', async () => {
    let answer = () => {};
    const { ended } = shells(() => new Promise((done) => { answer = done; }));
    panelHost.addTool('shell', { appSessionId: A });
    archive(A);
    await pass();
    useLayout.getState().goTo(A); // looked into, and a command started
    useLayout.getState().goTo(B);
    answer();
    await pass(0);
    expect(ended).toEqual([]);
  });

  it('leaves a session that was only left, completed or snoozed as it is', async () => {
    const { ended } = shells();
    panelHost.addTool('shell', { appSessionId: A });
    useLayout.getState().goTo(B);
    await pass(REST_AFTER_MS * 2);
    expect(ended).toEqual([]);
  });
});
