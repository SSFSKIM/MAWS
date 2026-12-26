// A session's message to the person, drawn where nothing a message names may be fetched or opened: Fleet View's inbox
// (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md, G7) and the local page's Messages. The
// transcript's Markdown, whose parser keeps HTML written in a message as its text, mounted with no diagram where the
// surface says so (a closed `mermaid` fence is then its code). A link to a file on the Mac shows as its plain name and
// leads nowhere, unless the surface opens files (`fileLink`, the Messages page's and the Inbox's, each saying which paths it can open); a web link is kept, opened apart. An
// image shows as its words: nothing a message names is fetched by the page. Bold italics, an ask of the person, are
// tinted where they stand.
import { createContext, createElement, useContext, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import type { ExtraProps } from 'streamdown';
import { pathOf } from './Link';
import { Markdown } from './Markdown';

const WEB = /^https?:\/\//i;
const CHIP = /^maws-(?:path|image):/;
const SCHEME = /^[a-z][a-z\d+.-]*:/i; // a picture by its address

export type FileLink = ComponentType<{ path: string; line?: number; children?: ReactNode }>;
const FileLinkContext = createContext<FileLink | null>(null);

/** The last part of a path, for a link whose words are the path itself. */
const plainName = (text: string) => text.replace(/[/\\]+$/, '').split(/[/\\]/).at(-1) || text;

function MessageLink({ href, children }: ComponentProps<'a'> & ExtraProps) {
  const fileLink = useContext(FileLinkContext);
  if (typeof href === 'string' && WEB.test(href)) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className="text-accent underline underline-offset-2">
        {children}
      </a>
    );
  }
  const words = typeof children === 'string' ? plainName(children) : children;
  const { path, line } = pathOf((href ?? '').replace(CHIP, ''));
  if (fileLink !== null && href !== undefined && CHIP.test(href) && path !== '' && !SCHEME.test(path)) {
    return createElement(fileLink, { path, line }, words || plainName(path));
  }
  return <span data-message-file-link="">{words}</span>;
}

function MessageImage({ alt }: ComponentProps<'img'> & ExtraProps) {
  return <span data-message-image="">{alt ?? ''}</span>;
}

// Bold is a span of Streamdown's own (`data-streamdown="strong"`), no `strong` element
const ASK = '[&_em_[data-streamdown=strong]]:rounded-[2px] [&_em_[data-streamdown=strong]]:bg-accent-soft [&_[data-streamdown=strong]_em]:rounded-[2px] [&_[data-streamdown=strong]_em]:bg-accent-soft';

export function PlainMessage({ text, diagrams = true, fileLink = null }: { text: string; diagrams?: boolean; fileLink?: FileLink | null }) {
  return (
    <div data-plain-message="" className={`min-w-0 ${ASK}`}>
      <FileLinkContext.Provider value={fileLink}>
        <Markdown markdown={text} live={false} link={MessageLink} image={MessageImage} diagrams={diagrams} cache />
      </FileLinkContext.Provider>
    </div>
  );
}
