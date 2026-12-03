// @vitest-environment happy-dom
// Older rows are paged in until a page adds a drawn row or none remain: an empty list cannot scroll, and a page of
// records that draw nothing (attachments, progress) must not leave the reader stuck at the top.
import { act, cleanup, renderHook } from '@testing-library/react';
import type { RefObject } from 'react';
import type { JsonObject } from 'desk-hub/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { useStore } from 'zustand';
import { useTranscriptStore } from '../../stores/transcript';
import type { Row } from '../../transcript/model/rows';
import type { TranscriptListHandle } from '../../transcript/view/Transcript';
import { FakePlane, mount, settle } from '../test-support/fake-plane';
import { readRecording, rowsBefore, scriptOf } from '../test-support/session-stream';
import { PlaneTranscript } from '../plane-transcript';
import { drawnRows, useDrawnRowCount } from './drawn-rows';
import { useOlderPages } from './older-pages';

const recorded = readRecording().session;
// The recording's prompt, nine of its attachments (which draw nothing), and a second prompt after them.
const prompt = recorded[0];
const attachments = Array.from({ length: 9 }, (_, i) => ({ ...recorded.filter((row) => row.type === 'attachment')[i % 3], uuid: `attachment-${i}` }));
const second = { ...prompt, uuid: 'second-prompt', message: { role: 'user', content: 'And one more thing.' } };
// One turn as the to-human view folds it: its prompt, nine responses of unmarked text (one stretch, hidden while its
// record is closed), and a marked answer.
const textRow = recorded.find((row) => row.type === 'assistant' && JSON.stringify(row.message).includes('"type":"text"'))!;
const said = (uuid: string, parent: string, text: string) => ({ ...textRow, uuid, parentUuid: parent, message: { ...(textRow.message as JsonObject), id: `msg_${uuid}`, content: [{ type: 'text', text }] } });
const workRows = Array.from({ length: 9 }, (_, i) => said(`work-${i}`, i === 0 ? String(prompt.uuid) : `work-${i - 1}`, `Working on step ${i}.`));
const markedTurn = [prompt, ...workRows, said('answer', 'work-8', '<message>All nine steps are done.</message>')];

/** A scroller of the given geometry, as MAWS's list hands it out. */
function scroller(geometry: { scrollHeight: number; clientHeight: number; scrollTop: number }): RefObject<TranscriptListHandle | null> {
  const element = document.createElement('div');
  for (const key of ['scrollHeight', 'clientHeight', 'scrollTop'] as const) Object.defineProperty(element, key, { get: () => geometry[key], configurable: true });
  return { current: { scrollElement: element, following: true, scrollToEnd: () => {}, scrollToIndex: () => {} } as unknown as TranscriptListHandle };
}

/** A transcript of a session of its own on the shared store, so no two suites' rows meet under one key. */
function openOn(plane: FakePlane): PlaneTranscript {
  const session = `s-${Math.random()}`;
  return new PlaneTranscript({ plane, sessionKey: `mini/${session}`, target: { machine: 'mini', session, agentId: null }, store: useTranscriptStore });
}

afterEach(cleanup);

describe('paging older rows in', () => {
  const opened: Array<() => void> = [];
  afterEach(() => opened.splice(0).forEach((close) => close()));

  function open(rows: JsonObject[], limit: number, geometry: { scrollHeight: number; clientHeight: number; scrollTop: number }, options: { report?: boolean } = {}) {
    const plane = new FakePlane('proj');
    const controller = openOn(plane);
    controller.open();
    const unmount = mount(controller, useTranscriptStore);
    // The session view's owner lane, told to the store again whenever its key's state starts over, as MAWS's view does.
    const lane = options.report ? useTranscriptStore.keyed.subscribe(controller.key, () => { const s = useTranscriptStore.getState(); if (s.entries[controller.key] && s.entries[controller.key].state.ui.ownerLane !== true) s.setToHumanView(controller.key, { lane: true, tailMessage: false }); }) : () => {};
    const list = scroller(geometry);
    renderHook(() => useOlderPages(controller, list, useStore(controller.state)));
    opened.push(() => (lane(), unmount(), controller.close(), useTranscriptStore.getState().drop(controller.key)));
    const script = scriptOf(rows, null);
    const answer = async () => {
      const { before } = plane.current.asked.at(-1)!;
      await act(async () => {
        plane.send('rows', rowsBefore(script, script.length, before, limit));
        await settle();
        await settle();
      });
    };
    return { plane, controller, list, script, answer };
  }

  it('a snapshot of rows that draw nothing pages on until one is drawn, though the empty list cannot scroll', async () => {
    expect(attachments).toHaveLength(9);
    const { plane, controller, script, answer } = open([prompt, ...attachments], 3, { scrollHeight: 1000, clientHeight: 300, scrollTop: 700 });
    await act(async () => {
      plane.snapshot(script, script.length, 3); // the newest three: attachments
      await settle();
      await settle();
    });
    expect(useTranscriptStore.getState().entries[controller.key].rows).toEqual([]); // nothing drawn, so nothing to scroll
    expect(plane.current.asked).toHaveLength(1);
    await answer(); // three more attachments
    expect(plane.current.asked).toHaveLength(2);
    await answer(); // the last three
    expect(plane.current.asked).toHaveLength(3);
    await answer(); // the prompt: drawn, and no older rows remain
    expect(plane.current.asked).toHaveLength(3);
  });

  // P5 O9 M9 (fix wave 1): a page the plane could not carry (another machine's link down) is not asked again on the
  // spot, which would spin while the link is down; the plane's next message asks it (`PlaneTranscript`), or the reader.
  it('does not ask again on its own for a page the plane could not carry; the next delivery does', async () => {
    expect(attachments).toHaveLength(9);
    const { plane, script, answer } = open([prompt, ...attachments], 3, { scrollHeight: 1000, clientHeight: 300, scrollTop: 700 });
    await act(async () => {
      plane.snapshot(script, script.length, 3); // nothing drawn: the pane asks at once
      await settle();
    });
    expect(plane.current.asked).toHaveLength(1);
    await act(async () => {
      plane.current.listener.unanswered!({ kind: 'rows' }, 'mini isn’t reachable');
      await settle();
      await settle();
    });
    expect(plane.current.asked).toHaveLength(1);
    await act(async () => {
      plane.current.send('subagents', { subagents: [] }); // the plane delivers again
      await settle();
    });
    expect(plane.current.asked).toHaveLength(2);
    await answer();
    expect(plane.current.asked).toHaveLength(3); // paging goes on as before
  });

  // Fix wave 2: an idle session's link pauses and resumes with no DX4 data after it; the resume asks the page again.
  it('asks a page the plane could not carry again when the link resumes, with no further delivery', async () => {
    const { plane, script, answer } = open([prompt, ...attachments], 3, { scrollHeight: 1000, clientHeight: 300, scrollTop: 700 });
    await act(async () => {
      plane.snapshot(script, script.length, 3); // nothing drawn: the pane is underfilled and asks at once
      await settle();
    });
    expect(plane.current.asked).toHaveLength(1);
    await act(async () => {
      plane.current.listener.unanswered!({ kind: 'rows' }, 'mini isn’t reachable');
      await settle();
    });
    expect(plane.current.asked).toHaveLength(1);
    await act(async () => {
      plane.current.listener.resumed!();
      await settle();
    });
    expect(plane.current.asked).toHaveLength(2);
    await answer();
    expect(plane.current.asked).toHaveLength(3); // paging goes on as before
  });

  it('a page that draws nothing new while the reader is at the top asks for the next', async () => {
    const geometry = { scrollHeight: 1000, clientHeight: 300, scrollTop: 700 };
    const { plane, list, script, answer } = open([prompt, ...attachments, second], 3, geometry);
    await act(async () => {
      plane.snapshot(script, script.length, 1); // the second prompt alone: drawn, filling the pane, the reader at its end
      await settle();
      await settle();
    });
    expect(plane.current.asked).toHaveLength(0); // nothing asked while the reader reads the end
    geometry.scrollTop = 0; // the reader scrolls to the top
    await act(async () => void list.current!.scrollElement!.dispatchEvent(new Event('scroll')));
    expect(plane.current.asked).toHaveLength(1);
    await answer(); // attachments: nothing new drawn, the reader still at the top
    expect(plane.current.asked).toHaveLength(2);
    await answer();
    expect(plane.current.asked).toHaveLength(3);
    await answer();
    expect(plane.current.asked).toHaveLength(4);
    await answer(); // the first prompt, and nothing older
    expect(plane.current.asked).toHaveLength(4);
  });

  // UX wave U2b (the architect's ruling of 2026-11-15): the property the fold puts at risk. In the to-human view a page
  // of rows folds to fewer rows than the pane holds, so one answer does not fill it, though the list grew: the pager asks
  // again, and again, until the pane is filled, and then no more while older rows remain.
  it('in the to-human view, a page that folds to fewer rows than the pane holds is followed by the next until the pane is filled', async () => {
    // Four marked turns, each its prompt, three unmarked responses and a marked answer: folded, three rows a turn.
    const turns = Array.from({ length: 4 }, (_, t) => {
      const asked = { ...prompt, uuid: `prompt-${t}`, message: { role: 'user', content: `Question ${t}.` } };
      const work = Array.from({ length: 3 }, (_, i) => said(`turn-${t}-work-${i}`, i === 0 ? `prompt-${t}` : `turn-${t}-work-${i - 1}`, `Turn ${t}, step ${i}.`));
      return [asked, ...work, said(`turn-${t}-answer`, `turn-${t}-work-2`, `<message>Turn ${t} is done.</message>`)];
    }).flat();
    let key = '';
    const drawnCount = () => drawnRows(key, []).length;
    // A pane of 100 px whose rows are 40 px each: filled (past `TOP`, 160 px) from seven drawn rows on.
    const geometry = { get scrollHeight() { return drawnCount() * 40; }, clientHeight: 100, scrollTop: 0 };
    const { plane, controller, script, answer } = open(turns, 3, geometry, { report: true });
    key = controller.key;
    await act(async () => {
      plane.snapshot(script, script.length, 3); // the last turn's last two responses and its answer: a record line and the answer
      await settle();
      await settle();
    });
    expect(drawnCount()).toBeLessThan(7);
    expect(plane.current.asked).toHaveLength(1); // not filled: asked at once
    const drawnBefore = drawnCount();
    await answer(); // the turn's first response and its prompt, and the turn before's answer: the list grows, not filled
    expect(drawnCount()).toBeGreaterThan(drawnBefore);
    expect(drawnCount()).toBeLessThan(7);
    expect(plane.current.asked).toHaveLength(2); // one answer did not fill the pane: the next is asked for
    for (let pages = 0; pages < 10 && drawnCount() < 7; pages += 1) await answer();
    expect(drawnCount()).toBeGreaterThanOrEqual(7); // filled before the first row
    expect(drawnRows(key, []).some((row) => row.id.includes('prompt-0'))).toBe(false);
    const asked = plane.current.asked.length;
    await act(async () => { await settle(); await settle(); });
    expect(plane.current.asked).toHaveLength(asked); // filled: no more, though older rows remain
    expect(controller.state.getState().more).toBe(true);
  });

  it('in the to-human view, a page whose rows all fold into a closed record draws nothing new, and the next is asked for', async () => {
    const geometry = { scrollHeight: 1000, clientHeight: 300, scrollTop: 700 };
    const { plane, controller, list, script, answer } = open(markedTurn, 3, geometry, { report: true });
    await act(async () => {
      plane.snapshot(script, script.length, 2); // the last unmarked response and the marked answer: a record and its mark
      await settle();
      await settle();
    });
    const drawn = () => drawnRows(controller.key, []).map((row) => row.id);
    const before = drawn();
    expect(before.some((id) => id.startsWith('record-fold:'))).toBe(true);
    expect(plane.current.asked).toHaveLength(0);
    geometry.scrollTop = 0; // the reader scrolls to the top
    await act(async () => void list.current!.scrollElement!.dispatchEvent(new Event('scroll')));
    expect(plane.current.asked).toHaveLength(1);
    const held = useTranscriptStore.getState().entries[controller.key].rows.length;
    await answer(); // three more unmarked responses: rows held, none drawn
    expect(useTranscriptStore.getState().entries[controller.key].rows.length).toBeGreaterThan(held);
    expect(drawn()).toHaveLength(before.length); // the turn's time row renamed for its new first event, nothing added
    expect(plane.current.asked).toHaveLength(2);
    await answer();
    expect(plane.current.asked).toHaveLength(3);
    await answer(); // the last two responses and the prompt, drawn above the record; nothing older
    expect(drawn().some((id) => id.startsWith('user:'))).toBe(true);
    expect(plane.current.asked).toHaveLength(3);
  });
});

describe('the drawn row count, which a page is measured against', () => {
  it('in the to-human view, follows a record opened and closed again', async () => {
    const plane = new FakePlane('proj');
    const controller = openOn(plane);
    controller.open();
    const unmount = mount(controller, useTranscriptStore);
    const lane = useTranscriptStore.keyed.subscribe(controller.key, () => { const s = useTranscriptStore.getState(); if (s.entries[controller.key] && s.entries[controller.key].state.ui.ownerLane !== true) s.setToHumanView(controller.key, { lane: true, tailMessage: false }); });
    try {
      const script = scriptOf(markedTurn, null);
      await act(async () => {
        plane.snapshot(script, script.length);
        await settle();
        await settle();
      });
      const count = renderHook(() => useDrawnRowCount(controller.key));
      const drawn = () => drawnRows(controller.key, []);
      const record = drawn().find((row): row is Extract<Row, { kind: 'record_fold' }> => row.kind === 'record_fold')!;
      const folded = count.result.current;
      expect(folded).toBe(drawn().length);
      act(() => useTranscriptStore.getState().toggleStretch(controller.key, record.stretch));
      expect(drawn().length).toBeGreaterThan(folded); // the record's work drawn
      expect(count.result.current).toBe(drawn().length);
      act(() => useTranscriptStore.getState().toggleStretch(controller.key, record.stretch));
      expect(count.result.current).toBe(folded);
    } finally {
      lane();
      unmount();
      controller.close();
      useTranscriptStore.getState().drop(controller.key);
    }
  });
});
