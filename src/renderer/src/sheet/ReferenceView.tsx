// One captured file on a card (the composite's §2.3 and §8, "The card"; the C3 plan's §G, "References"): a line with the
// path, its range and whether the file changed since asked, opening to the capture as it was when asked. The body is
// fetched through the host when first opened, never before; a text is drawn with its line numbers (EditDiff's lines,
// transcript.css), an image scaled to the card from the bytes the host supplied, as a `data:` URL, and never from a
// URL: C4's page allows no other image source. `changed` null (a reader off the session's machine) says nothing. The
// question sheet's C6.1 (Y2): a body a remote host could not send is drawn where a gone one is, its path and range kept.
// The question sheet's C9, Track V (its MAWS plan's E8, §I5): a video is a row like any reference's, saying `video` where
// a text says its lines, and opened it holds B7's file part, a tile read and played at its press through the surface's
// file host; where the surface reads no file, its name and the sentence. No body is ever asked of `body` for a video.
// Where the surface reads files, a picture's row holds the same part, so a picture the card already read where a preview
// placed it is read once for the card (E12, the scope's load); where it reads none, its body comes from `body` as before.
// The part is keyed by the card's generation of files, so a revise draws it afresh.
import { useEffect, useState } from 'react';
import type { AttachedFileHost } from '@shared/attached-files/host';
import type { SheetFile, SheetReference } from '@shared/sheet/model';
import { placedKindOf } from '@shared/sheet/placed';
import type { RemoteSheetBody } from '@shared/sheet/view';
import { AttachedFile } from '../attached-files';
import { NamedGlyph } from '../ui/glyph';
import { SHEET_WORDS } from './copy';
import { attachedOf, useFilePart, useSheetFiles } from './files';
import type { SheetHost } from './host';
import { Chevron, OpenIcon } from './icons';
import { VideoFrame } from './VideoFrame';

export interface ReferenceViewProps {
  session: string;
  reference: SheetFile; // C9: a video among them
  host: Pick<SheetHost, 'body' | 'openFile'>; // what both a door's and a store's host give (the hosted store's H7)
  fileHost?: AttachedFileHost | null; // C9: the file part's host for the session (`useCardFiles`), which a video's tile reads through; absent or null: none
  open?: boolean; // controlled by the card, which opens a reference its Markdown links to
  onOpenChange?: (open: boolean) => void;
}

const rangeOf = (reference: SheetReference): string | null => (reference.lines ? `:${reference.lines[0]}–${reference.lines[1]}` : null);

function TextBody({ text, startLine }: { text: string; startLine: number }) {
  const lines = text.endsWith('\n') ? text.slice(0, -1).split('\n') : text.split('\n');
  return (
    <div className="transcript-diff" data-reference-body="text">
      <div className="transcript-diff-hunk">
        {lines.map((line, i) => (
          <div key={i} className="transcript-diff-line">
            <span className="transcript-diff-number" data-line-number="">
              {startLine + i}
            </span>
            <span>{line}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Body({ body, reference }: { body: RemoteSheetBody | null; reference: SheetReference }) {
  if (body === null) return <p className="m-0 py-1 pl-[18px] text-ui-sm text-fg-muted">{SHEET_WORDS.loading}</p>;
  if (body.kind === 'gone') return <p className="m-0 py-1 pl-[18px] text-ui-sm text-fg-muted">{SHEET_WORDS.gone}</p>;
  if (body.kind === 'too-large') return <p className="m-0 py-1 pl-[18px] text-ui-sm text-fg-muted" data-reference-body="too-large">{SHEET_WORDS.tooLarge}</p>;
  if (body.kind === 'image') {
    return <img alt={reference.path} src={`data:${body.mediaType};base64,${body.data}`} data-reference-body="image" className="block h-auto max-w-full rounded-sm border border-border" />;
  }
  return <TextBody text={body.text} startLine={reference.kind === 'text' ? reference.startLine : 1} />;
}

export function ReferenceView({ session, reference, host, fileHost = null, open: controlled, onOpenChange }: ReferenceViewProps) {
  const [own, setOwn] = useState(false);
  const open = controlled ?? own;
  const [loaded, setLoaded] = useState<{ sha256: string; body: RemoteSheetBody } | null>(null);
  const body = loaded?.sha256 === reference.sha256 ? loaded.body : null; // a body is its capture's alone
  const [asked, setAsked] = useState<string | null>(null); // the capture whose body was asked for, by its hash
  const { generation, idOf } = useSheetFiles();
  const read = useFilePart(reference, fileHost);
  const video = reference.kind === 'video';
  // the part draws a video always, and a picture where the surface reads files; null: the row's body is `body`'s
  const part = video ? reference.mediaType : fileHost === null ? null : placedKindOf(reference);
  // a capture's body is asked once, when its row is open: a closed row never asks for a new capture of its file; the part's bytes are its own
  if (open && asked !== reference.sha256 && part === null) setAsked(reference.sha256);
  useEffect(() => {
    if (asked === null) return;
    let live = true;
    const sha256 = asked;
    host.body(session, { ref: sha256 }).then(
      (answer) => live && setLoaded({ sha256, body: answer }),
      () => live && setLoaded({ sha256, body: { kind: 'gone' } }),
    );
    return () => {
      live = false;
    };
  }, [asked, host, session]);
  const toggle = () => {
    setOwn(!open);
    onOpenChange?.(!open);
  };
  const range = reference.kind === 'video' ? null : rangeOf(reference);
  const file = part === null ? null : <AttachedFile key={generation} file={attachedOf(reference, part, idOf(reference.sha256))} host={read.host} as="placed" {...(!video && { alt: reference.path })} words={read.words} />;
  const startLine = reference.kind === 'text' ? reference.startLine : null;
  return (
    <div className="flex min-w-0 flex-col gap-0.5" data-sheet-reference={reference.sha256}>
      <div className="flex min-h-6 min-w-0 items-center gap-1.5 text-ui-sm text-fg-muted">
        <button type="button" aria-expanded={open} onClick={toggle} className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 rounded-sm text-left outline-accent focus-visible:outline-2">
          <Chevron />
          <span className="flex min-w-0 flex-[1_1_0] font-mono">
            <span className="min-w-0 truncate text-fg">{reference.path}</span>
            {range && <span className="shrink-0">{range}</span>}
          </span>
          {video && <span className="shrink-0 whitespace-nowrap">{SHEET_WORDS.video}</span>}
          {reference.changed === true && (
            <span className="flex shrink-0 items-center gap-1 whitespace-nowrap">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-warning" />
              {SHEET_WORDS.changed}
            </span>
          )}
        </button>
        {host.openFile && (
          <NamedGlyph label={SHEET_WORDS.openFile} className="inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2" onClick={() => host.openFile?.(reference.abs, startLine)}>
            <OpenIcon />
          </NamedGlyph>
        )}
      </div>
      {open &&
        (part !== null ? (
          <div className="pl-[18px]" data-reference-body={video ? 'video' : 'image'}>
            {video && read.host !== null ? (
              <VideoFrame>{file}</VideoFrame>
            ) : (
              file
            )}
          </div>
        ) : reference.kind === 'video' ? null : (
          <Body body={body} reference={reference} />
        ))}
    </div>
  );
}
