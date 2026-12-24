// The withheld session (P5 O7 M5a2 fix wave 1, apps/org-protocol/src/withheld.ts): a machine writes org-protocol's
// reserved WITHHELD_SESSION in an artifact answer's actor fields for every session the member can't view. The page shows
// it as the untitled agent ("Claude") and treats it as no session wherever an actor's session is looked up: no title, no
// session to open or resume, no link.
import { cleanup, render, screen } from '@testing-library/react';
import { WITHHELD_SESSION } from 'org-protocol';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import { OTHER_MACHINE, at } from '../../../../test/support/machine';
import { actorSessionOnPage } from '../ipc/machine';
import { libraryRow } from '../test-support/remote-artifacts';
import { Row } from '../library/Row';

const WITHHELD_HERE = at(WITHHELD_SESSION as AppSessionId);
const WITHHELD_THERE = addressOf(OTHER_MACHINE, WITHHELD_SESSION) as AppSessionId;

afterEach(cleanup);

describe('the withheld session', () => {
  it('is no session on the page, bare or addressed; any other id is its address', () => {
    expect(actorSessionOnPage(WITHHELD_SESSION)).toBeNull();
    expect(actorSessionOnPage(WITHHELD_HERE)).toBeNull();
    expect(actorSessionOnPage(WITHHELD_THERE)).toBeNull();
    expect(actorSessionOnPage('app-a')).toBe(at('app-a'));
    expect(actorSessionOnPage(addressOf(OTHER_MACHINE, 'app-b'))).toBe(addressOf(OTHER_MACHINE, 'app-b'));
  });

  it('reads as Claude in a library row, which names and links no session for it', () => {
    const row = libraryRow(1, { title: 'Shared deck', lastEditor: { kind: 'session', appSessionId: WITHHELD_THERE } });
    render(<Row row={row} machine={OTHER_MACHINE} stop menuOpen={false} onMenuOpen={() => {}} onFocus={() => {}} onFocusWithin={() => {}} onKeyDown={() => {}} />);
    expect(screen.getByText(/by Claude/)).toBeTruthy();
    expect(document.body.textContent).not.toContain(WITHHELD_SESSION);
  });
});
