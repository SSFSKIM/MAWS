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

export interface FixtureStoreSheetHost extends StoreSheetHost, Pick<RecordingHost, 'links' | 'bodies' | 'images'> {
  readonly fixture: FixturePresses<SheetLine>; // the sheet's `presses` is `fixture.presses`
  readonly pressed: { session: string; lines: SheetLine[]; shown: SheetShown }[]; // each Send handed to `press`, in order
}

/** A store's host opens no file and no path, and holds no session (Z7's table for the sheet). */
export type FixtureStoreSheetOptions = Pick<FixtureHostOptions, 'by' | 'body' | 'saveImage'> & FixturePressesOptions<SheetLine>;

export function storeSheetHost(options: FixtureStoreSheetOptions = {}): FixtureStoreSheetHost {
  const door = fixtureHost({ by: options.by ?? 'page', body: options.body, saveImage: options.saveImage });
  const fixture = fixturePresses<SheetLine>(options);
  const pressed: FixtureStoreSheetHost['pressed'] = [];
  const host: FixtureStoreSheetHost = {
    fixture,
    pressed,
    links: door.links,
    bodies: door.bodies,
    images: door.images,
    by: door.by,
    newKey: door.newKey,
    openLink: door.openLink,
    body: door.body,
    sessionHeld: false,
    press: (session, lines, shown) => {
      pressed.push({ session, lines, shown });
      return fixture.press(session, lines);
    },
    again: (press) => fixture.again(press),
    cancel: (press) => fixture.cancel(press),
  };
  if (door.saveImage) host.saveImage = door.saveImage;
  return host;
}
