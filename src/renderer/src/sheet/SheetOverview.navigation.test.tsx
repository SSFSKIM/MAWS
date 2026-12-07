// The overview across machines, whole through its navigation (the hosted store's H7, clause 11's last two sentences: docs/
// doperpowers/plans/2026-12-06-hosted-store-h7-components.md; S18). Two machines' records of one session id, and a
// record too large to send, read as a host reads them (`sheetOfRecord`, `summaryOf`), are listed by the overview; a row
// opens its machine's address, which a surface resolves by `sheetsAt` into the record to draw, and the sheet or the
// stub's view drawn there is that machine's. The surface here is the test's, as Fleet Web's is its own.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { StoreEnvelope, StoreRead } from 'org-protocol';
import type { SheetModel } from '@shared/sheet/model';
import { questionBody, sheetOfRecord, sheetsAt, summaryOf, type CopiedSheet } from '@shared/sheet/store';
import type { PartCopy, StoreMachine } from '@shared/store-host/host';
import type { SheetPart } from './host';
import { EMPTY_MEMORY } from './memory';
import { SessionSheet } from './SessionSheet';
import { SheetOverview } from './SheetOverview';
import { SheetStubView } from './SheetStubView';
import { pinModel } from './test-support/pin';
import { storeSheetHost } from './test-support/store-host';

afterEach(cleanup);

const STUDIO: StoreMachine = { ref: 'studio-0000000000a1', name: 'studio' };
const LOFT: StoreMachine = { ref: 'loft-00000000000000b2', name: 'loft' };
const SESSION = '5eed0000-0000-4000-8000-0000000000d1'; // on both machines
const STUB = '5eed0000-0000-4000-8000-0000000000d2';
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
const copy = (): PartCopy => ({ listed: minutesAgo(1), heard: minutesAgo(1), gone: false, on: true, readOnly: false, set: 4, private: 0 });

const envelope = (session: string): StoreEnvelope => ({ v: 1, kind: 'question', id: session, whose: { of: 'session', session, project: null, owners: [] }, lapses: null, bytes: [] });
/** A machine's record of `model` under `session`, as H4's `questionBody` makes it. */
function recordOf(model: SheetModel, session: string): Pick<StoreRead, 'envelope' | 'body'> {
  const moved = { ...model, session };
  const digests = Object.fromEntries(moved.open.map((question, i) => [question.id, (i + 1).toString(16).padStart(64, '0')]));
  return { envelope: envelope(session), body: questionBody(moved, session, digests) as unknown as Record<string, unknown> };
}
const stubOf = (session: string, title: string): Pick<StoreRead, 'envelope' | 'body'> => ({ envelope: envelope(session), body: { stub: 'too-large', title, state: 'open' } });

// studio's sheet asks about the login's auth; loft's, under the same session id, about the settings page's layout
const MACHINES: { machine: StoreMachine; records: Pick<StoreRead, 'envelope' | 'body'>[]; title: string }[] = [
  { machine: STUDIO, records: [recordOf(pinModel('answer-applied', 'before')!, SESSION), stubOf(STUB, 'Winter timetable import')], title: 'Login rework' },
  { machine: LOFT, records: [recordOf(pinModel('mixed', 'before')!, SESSION)], title: 'Settings page' },
];
const sheetsOf = (ref: string): CopiedSheet[] => MACHINES.find((entry) => entry.machine.ref === ref)!.records.map((record) => sheetOfRecord(record, [])!);
const PARTS: SheetPart[] = MACHINES.map(({ machine, title }) => {
  const sheets = sheetsOf(machine.ref);
  return {
    machine,
    sessions: sheets.flatMap((sheet) => (sheet.is === 'too-large' ? [] : [summaryOf(sheet, title)])),
    stubs: sheets.flatMap((sheet) => (sheet.is === 'too-large' ? [{ session: sheet.session, title: sheet.title }] : [])),
    copy: copy(),
  };
});
const hrefOf = (session: string, machine?: string) => `/machines/${machine}/s/${session}`;

/** The surface: the overview, or the record an address names, opened by S18's order. */
function Surface({ address = null }: { address?: string | null }) {
  const [at, setAt] = useState(address);
  if (at === null) return <SheetOverview sessions={[]} parts={PARTS} onOpen={(session, machine) => setAt(hrefOf(session, machine))} hrefOf={hrefOf} />;
  const [, ref, id] = /^\/machines\/([^/]+)\/s\/([^/]+)$/.exec(at)!;
  const machine = MACHINES.find((entry) => entry.machine.ref === ref)!.machine;
  const sheets = sheetsOf(ref!);
  const roles = sheetsAt(sheets, id!);
  const opened = sheets.find((sheet) => sheet.session === (roles.own ?? roles.keeps[0] ?? roles.kept[0]))!;
  if (opened.is === 'too-large') return <SheetStubView title={opened.title} machine={machine} />;
  if (opened.is !== 'sheet') throw new Error('not drawn here');
  return <SessionSheet model={opened.model} shown={opened.shown} settling={opened.settling} memory={EMPTY_MEMORY} onMemory={() => {}} host={storeSheetHost()} machine={machine} copy={copy()} presses={[]} />;
}

const rows = () => [...document.querySelectorAll<HTMLElement>('li[data-sheet-session]')];
/** The address the row of `machine`'s record `session` writes on its anchor. */
const hrefAt = (machine: StoreMachine, session: string) => document.querySelector(`li[data-sheet-machine="${machine.ref}"][data-sheet-session="${session}"] a`)!.getAttribute('href');
const AUTH = 'Which auth method should the login use?';
const LAYOUT = 'Which layout should the settings page take';

describe('the overview of two machines, through to the sheet each row opens (clause 11)', () => {
  it('lists one session id of two machines as two rows, each naming its Mac, at two addresses that each open their machine’s sheet', () => {
    render(<Surface />);
    expect(rows().map((row) => [row.getAttribute('data-sheet-machine'), row.getAttribute('data-sheet-session'), row.querySelector('[data-sheet-mac]')?.textContent])).toEqual([
      [STUDIO.ref, SESSION, 'studio'],
      [STUDIO.ref, STUB, 'studio'],
      [LOFT.ref, SESSION, 'loft'],
    ]);
    expect(hrefAt(STUDIO, SESSION)).toBe(`/machines/${STUDIO.ref}/s/${SESSION}`);
    expect(hrefAt(LOFT, SESSION)).toBe(`/machines/${LOFT.ref}/s/${SESSION}`);
    expect(hrefAt(STUDIO, STUB)).toBe(`/machines/${STUDIO.ref}/s/${STUB}`);
    fireEvent.click(screen.getByRole('link', { name: /Settings page/ }));
    expect(document.body.textContent).toContain(LAYOUT);
    expect(document.body.textContent).not.toContain(AUTH);
    cleanup();
    render(<Surface />);
    fireEvent.click(screen.getByRole('link', { name: /Login rework/ }));
    expect(document.body.textContent).toContain(AUTH);
    expect(document.body.textContent).not.toContain(LAYOUT);
  });

  it('opens each machine’s sheet from the address its row wrote, alone, as a reload or a kept link does', () => {
    render(<Surface />);
    const written = { loft: hrefAt(LOFT, SESSION)!, studio: hrefAt(STUDIO, SESSION)! };
    cleanup();
    render(<Surface address={written.loft} />);
    expect(document.body.textContent).toContain(LAYOUT);
    expect(document.body.textContent).not.toContain(AUTH);
    cleanup();
    render(<Surface address={written.studio} />);
    expect(document.body.textContent).toContain(AUTH);
    expect(document.body.textContent).not.toContain(LAYOUT);
  });

  it('lists a record too large to send by its title, and opens it by its address to say so in the sheet’s place', () => {
    render(<Surface />);
    const stub = document.querySelector<HTMLElement>('li[data-sheet-stub]')!;
    expect(stub.textContent).toContain('Winter timetable import');
    fireEvent.click(stub.querySelector('a, button')!);
    const view = document.querySelector<HTMLElement>('section[data-sheet-stub]')!;
    expect(view.textContent).toContain('Winter timetable import');
    expect(view.textContent).toContain('Too large to show here. Open it on studio.');
    cleanup();
    render(<Surface />);
    const written = hrefAt(STUDIO, STUB)!;
    cleanup();
    render(<Surface address={written} />);
    expect(document.querySelector('section[data-sheet-stub]')!.textContent).toContain('Winter timetable import');
  });

  it('names no Mac with one machine', () => {
    render(<SheetOverview sessions={[]} parts={[PARTS[1]!]} onOpen={() => {}} hrefOf={hrefOf} />);
    expect(rows()).toHaveLength(1);
    expect(document.querySelector('[data-sheet-mac]')).toBeNull();
  });
});
