// The pictures a message to the person links, drawn under the block that links them, as the to-human mod draws them
// (`blockImages`, to-human 0.16.2, `hooks/mods/images.tsx`). Which links count is the mod's rule: an image or a plain
// link whose target is an absolute path of this machine (or a `file:` URL of it), by an image's extension, at most six a
// block, each once; never a web address, and never a link in code, which is no link here. The link stays as it is above
// its picture, and alone where there is none.
//
// Nothing is read by the text itself. The row says it is a whole message (`PicturesOf`), and the mount reads the file
// (`TranscriptActions.readPicture`), through the reads and the refusals a press on the link has. A picture is measured
// before it is drawn, so its box has its size from the first frame; one that cannot be read or drawn says nothing.
import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { Element, ElementContent, Root, RootContent } from 'hast';
import type { AppSessionId } from '@shared/graph/ids';
import { useActions, useRowSession } from '../context';
import { pathOf } from './Link';

/** The row whose message is drawn, whole and sent; null (any other Markdown) draws no picture. */
const PicturesContext = createContext<string | null>(null);
export const PicturesOf = PicturesContext.Provider;

export const MESSAGE_PICTURES = 'message-pictures';
export interface PictureLink { path: string; alt: string }

const PER_BLOCK = 6;
const IMAGE = /\.(?:png|jpe?g|gif|webp|heic|heif|tiff?|bmp)$/i; // the mod's; one Chromium does not draw is read as none
const CHIP = /^maws-(?:path|image):(?=\/)/; // sanitize.ts's schemes, which a local path or a `file:` URL of this machine has here

const wordsOf = (node: ElementContent): string => (node.type === 'text' ? node.value : 'children' in node ? node.children.map(wordsOf).join('') : '');

function linksIn(node: RootContent, found: Map<string, PictureLink>): void {
  if (node.type !== 'element') return;
  const href = node.tagName === 'a' ? node.properties.href : null;
  if (typeof href === 'string' && CHIP.test(href)) {
    const path = pathOf(href.replace(CHIP, '')).path.replace(/[?#].*$/, '');
    if (IMAGE.test(path) && !found.has(path) && found.size < PER_BLOCK) found.set(path, { path, alt: wordsOf(node).trim() || path.slice(path.lastIndexOf('/') + 1) });
  }
  for (const child of node.children) linksIn(child, found);
}

/** What stands under a message's block: its pictures' element, or null for a block that links none. */
export function picturesUnder(block: RootContent): [Element] | null {
  const found = new Map<string, PictureLink>();
  linksIn(block, found);
  return found.size === 0 ? null : [{ type: 'element', tagName: MESSAGE_PICTURES, properties: { pictures: JSON.stringify([...found.values()]) }, children: [] }];
}

/** The last stage of a Markdown tree that is one message's body. */
export const rehypeMessagePictures = () => (tree: Root) => {
  tree.children = tree.children.flatMap((block) => [block, ...(picturesUnder(block) ?? [])]);
};
Object.defineProperty(rehypeMessagePictures, 'name', { value: 'rehypeMessagePictures' }); // Streamdown keeps a processor by its plugins' names

// ---- the drawing -------------------------------------------------------------------------------------------------------

const MAX_HEIGHT = 360;
const MAX_PIXELS = 64_000_000; // a small file can hold a picture no window should paint unasked
const READS = 2; // at once: the daemon searches a transcript for one path at a time and lets few wait
const HELD_MAX = 48 * 1024 * 1024; // characters of the sources kept across mounts
// The daemon lets a message read a file outside the session's folders once the transcript file holds the message, which the
// engine writes a moment after it sends it: a read refused is asked again after each of these
const AGAIN_MS = [500, 2500];
const NONE_FOR_MS = 30_000; // a file not there yet, or a machine out of reach, is asked for again after this

interface Picture { src: string; width: number; height: number }
// By session, row and path: a row keeps the version it first showed, and a later message of a file written again reads it anew
const held = new Map<string, Picture>();
const none = new Map<string, number>();
const reading = new Map<string, Promise<Picture | null>>();
let heldSize = 0;
let forgotten = 0; // how often every picture was forgotten, which ends the asking under way

const waiting: (() => void)[] = [];
let running = 0;
async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (running < READS) running += 1;
  else await new Promise<void>((resolve) => waiting.push(resolve)); // the one that ends hands its place on
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next === undefined) running -= 1;
    else next();
  }
}

function measured(src: string): Promise<Picture | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => {
      const { naturalWidth: width, naturalHeight: height } = image;
      resolve(width > 0 && height > 0 && width * height <= MAX_PIXELS ? { src, width, height } : null);
    };
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

function keep(key: string, picture: Picture): void {
  held.set(key, picture);
  heldSize += picture.src.length;
  for (const [other, { src }] of held) {
    if (heldSize <= HELD_MAX || other === key) break;
    held.delete(other);
    heldSize -= src.length;
  }
}

type Read = (appSessionId: AppSessionId, path: string) => Promise<string | null>;
function pictureOf(key: string, session: AppSessionId, path: string, read: Read): Promise<Picture | null> {
  const known = held.get(key) ?? reading.get(key);
  if (known !== undefined) return Promise.resolve(known);
  if (Date.now() - (none.get(key) ?? Number.NEGATIVE_INFINITY) < NONE_FOR_MS) return Promise.resolve(null);
  const since = forgotten;
  const sourceOf = () => inTurn(() => read(session, path)).catch(() => null);
  const found = (async () => {
    let src = await sourceOf();
    for (const wait of AGAIN_MS) {
      if (src !== null) break;
      await new Promise((resolve) => setTimeout(resolve, wait));
      if (since !== forgotten) return null;
      src = await sourceOf();
    }
    return src === null ? null : measured(src);
  })().then((picture) => {
    if (since !== forgotten) return null;
    reading.delete(key);
    if (picture === null) none.set(key, Date.now());
    else keep(key, picture);
    return picture;
  });
  reading.set(key, found);
  return found;
}

/** Tests: forget every picture read. */
export function forgetPictures(): void {
  held.clear();
  none.clear();
  reading.clear();
  heldSize = 0;
  forgotten += 1;
}

export function MessagePictures({ pictures = '[]' }: { pictures?: string }) {
  const row = useContext(PicturesContext);
  const session = useRowSession();
  const { readPicture, openFile } = useActions();
  const links = useMemo(() => JSON.parse(pictures) as PictureLink[], [pictures]);
  const owner = row === null || session === null ? null : `${session}\n${row}\n`;
  const [shown, setShown] = useState<ReadonlyMap<string, Picture>>(() => new Map(links.flatMap(({ path }) => {
    const picture = owner === null ? undefined : held.get(owner + path);
    return picture === undefined ? [] : [[path, picture]];
  })));
  useEffect(() => {
    if (owner === null || session === null || readPicture === undefined) return;
    let live = true;
    for (const { path } of links) {
      void pictureOf(owner + path, session, path, readPicture).then((picture) => {
        if (live && picture !== null) setShown((before) => (before.get(path) === picture ? before : new Map(before).set(path, picture)));
      });
    }
    return () => {
      live = false;
    };
  }, [owner, session, links, readPicture]);
  const drawn = owner === null ? [] : links.flatMap((link) => (shown.has(link.path) ? [{ ...link, ...shown.get(link.path)! }] : []));
  if (drawn.length === 0) return null; // no box: a message whose file is gone reads as it does without this
  return (
    <div className="transcript-pictures">
      {drawn.map(({ path, alt, src, width, height }) => (
        <button
          key={path} type="button" className="transcript-picture" data-picture={path} title={path}
          style={{ width: Math.min(width, Math.round((MAX_HEIGHT * width) / height)), aspectRatio: `${width} / ${height}` }}
          onClick={(event) => openFile(path, undefined, session, { main: event.metaKey })}
        >
          <img src={src} alt={alt} />
        </button>
      ))}
    </div>
  );
}
