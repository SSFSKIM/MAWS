// A store's host for the sheet's components (the hosted store's H7, M1, Z7:
// docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md, "The sheet"), written against `StoreSheetHost` from
// what Fleet Web's store layer gives a host and nothing more. It sends nothing: its presses are an array a test moves
// through every standing (`fixture`), which a sheet reads as its `presses`. The members it shares with a door's host
// are `fixtureHost`'s, recorded as there. H7's pictures and its suites mount it.
import { sha256Bytes } from '@shared/composer/sha256';
import type { SheetImageType, SheetLine } from '@shared/sheet/model';
import type { SheetShown } from '@shared/sheet/store-host';
import { fixturePresses, type FixturePresses, type FixturePressesOptions } from '@shared/store-host/test-support/presses';
import type { StoreSheetHost } from '../host';
import { fixtureHost, type FixtureHostOptions, type RecordingHost } from './fixture-host';

export interface FixtureStoreSheetHost extends StoreSheetHost, Pick<RecordingHost, 'links' | 'bodies' | 'images' | 'frames' | 'frameAsks'> {
  readonly fixture: FixturePresses<SheetLine>; // the sheet's `presses` is `fixture.presses`
  readonly pressed: { session: string; lines: SheetLine[]; shown: SheetShown; tried?: true }[]; // each Send handed to `press`, in order
}

/** A store's host opens no file and no path, and holds no session (Z7's table for the sheet). `by` is what the machine
 *  stamps (`pressBy`): `desk` for the hosted page, the default, `maws` for the app. A pasted image is uploaded under its
 *  SHA-256 and named as a press names it (`pressUploadName`), recorded in `images`; `saveImage: false` offers no paste.
 *  `markdown`: whether its Markdown draws a diagram (S19; the hosted page's says `{ diagrams: false }`); absent: none.
 *  `frame`: C9's, as `fixtureHost`'s; absent: an option's HTML preview is drawn as its text. */
export type FixtureStoreSheetOptions = Pick<FixtureHostOptions, 'body' | 'frame'> & { by?: 'maws' | 'desk'; markdown?: StoreSheetHost['markdown']; saveImage?: boolean } & FixturePressesOptions<SheetLine>;

// `pressUploadName`'s extensions (src/shared/sheet/store.ts, which a component imports for a type alone); store-host.test.tsx holds the two equal
const EXTENSION: Record<SheetImageType, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

export function storeSheetHost(options: FixtureStoreSheetOptions = {}): FixtureStoreSheetHost {
  const door = fixtureHost({ by: options.by ?? 'desk', body: options.body, ...(options.frame === undefined ? {} : { frame: options.frame }) });
  const fixture = fixturePresses<SheetLine>(options);
  const pressed: FixtureStoreSheetHost['pressed'] = [];
  return {
    fixture,
    pressed,
    links: door.links,
    bodies: door.bodies,
    images: door.images,
    frames: door.frames,
    frameAsks: door.frameAsks,
    by: door.by,
    newKey: door.newKey,
    openLink: door.openLink,
    body: door.body,
    sessionHeld: false,
    ...(options.markdown !== undefined && { markdown: options.markdown }),
    ...(door.frame !== undefined && { frame: door.frame }),
    ...(options.saveImage !== false && {
      saveImage: (session: string, image: { mediaType: SheetImageType; bytes: Uint8Array }) => {
        door.images.push({ session, ...image });
        return Promise.resolve({ ok: true as const, path: `uploads/store-${hex(sha256Bytes(image.bytes))}.${EXTENSION[image.mediaType]}` });
      },
    }),
    press: (session, lines, shown, tried) => {
      pressed.push({ session, lines, shown, ...(tried && { tried: true as const }) });
      return fixture.press(session, lines);
    },
    again: (press) => fixture.again(press),
    cancel: (press) => fixture.cancel(press),
  };
}
