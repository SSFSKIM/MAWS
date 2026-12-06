// A store's host for the sheet's components (the hosted store's H7, M1, Z7:
// docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md, "The sheet"), written against `StoreSheetHost` from
// what Fleet Web's store layer gives a host and nothing more. It sends nothing: its presses are an array a test moves
// through every standing (`fixture`), which a sheet reads as its `presses`. The members it shares with a door's host
// are `fixtureHost`'s, recorded as there. H7's pictures and its suites mount it.
import type { SheetLine } from '@shared/sheet/model';
import type { SheetShown } from '@shared/sheet/store-host';
import { fixturePresses, type FixturePresses, type FixturePressesOptions } from '@shared/store-host/test-support/presses';
import type { StoreSheetHost } from '../host';
import { fixtureHost, type FixtureHostOptions, type RecordingHost } from './fixture-host';

export interface FixtureStoreSheetHost extends StoreSheetHost, Pick<RecordingHost, 'links' | 'bodies'> {
  readonly fixture: FixturePresses<SheetLine>; // the sheet's `presses` is `fixture.presses`
  readonly pressed: { session: string; lines: SheetLine[]; shown: SheetShown }[]; // each Send handed to `press`, in order
}

/** A store's host opens no file and no path, and holds no session (Z7's table for the sheet). `by` is what the machine
 *  stamps (`pressBy`): `desk` for the hosted page, the default, `maws` for the app. Pasting is not offered here until
 *  the sheet's milestone that presses an image gives `saveImage` the store's upload name (`pressUploadName`).
 *  `markdown`: whether its Markdown draws a diagram (S19; the hosted page's says `{ diagrams: false }`); absent: none. */
export type FixtureStoreSheetOptions = Pick<FixtureHostOptions, 'body'> & { by?: 'maws' | 'desk'; markdown?: StoreSheetHost['markdown'] } & FixturePressesOptions<SheetLine>;

export function storeSheetHost(options: FixtureStoreSheetOptions = {}): FixtureStoreSheetHost {
  const door = fixtureHost({ by: options.by ?? 'desk', body: options.body });
  const fixture = fixturePresses<SheetLine>(options);
  const pressed: FixtureStoreSheetHost['pressed'] = [];
  return {
    fixture,
    pressed,
    links: door.links,
    bodies: door.bodies,
    by: door.by,
    newKey: door.newKey,
    openLink: door.openLink,
    body: door.body,
    sessionHeld: false,
    ...(options.markdown !== undefined && { markdown: options.markdown }),
    press: (session, lines, shown) => {
      pressed.push({ session, lines, shown });
      return fixture.press(session, lines);
    },
    again: (press) => fixture.again(press),
    cancel: (press) => fixture.cancel(press),
  };
}
