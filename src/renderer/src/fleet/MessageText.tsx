// A message as Fleet View draws it (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md, G7;
// the composite's V6; R35, "As written, asks marked"): the transcript's Markdown, whose parser keeps HTML written in a
// message as its text, mounted with no diagram where the host says so (a closed `mermaid` fence is then its code, H7's
// S19). A link to a file on the Mac shows as its plain name and leads nowhere; a web link is kept, opened apart. An image
// shows as its words: nothing a message names is fetched by the page. Bold italics are tinted where they stand.
import type { ComponentProps } from 'react';
import type { ExtraProps } from 'streamdown';
import { Markdown } from '../transcript/view/markdown/Markdown';
import { useFleet } from './context';

const WEB = /^https?:\/\//i;

/** The last part of a path, for a link whose words are the path itself. */
const plainName = (text: string) => text.replace(/[/\\]+$/, '').split(/[/\\]/).at(-1) || text;

function MessageLink({ href, children }: ComponentProps<'a'> & ExtraProps) {
  if (typeof href === 'string' && WEB.test(href)) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className="text-accent underline underline-offset-2">
        {children}
      </a>
    );
  }
  const words = typeof children === 'string' ? plainName(children) : children;
  return <span data-fleet-file-link="">{words}</span>;
}

function MessageImage({ alt }: ComponentProps<'img'> & ExtraProps) {
  return <span data-fleet-image="">{alt ?? ''}</span>;
}

export function MessageText({ text }: { text: string }) {
  const { host } = useFleet();
  return (
    <div data-fleet-message-text="" className="min-w-0 [&_em_strong]:rounded-[2px] [&_em_strong]:bg-accent-soft [&_strong_em]:rounded-[2px] [&_strong_em]:bg-accent-soft">
      <Markdown markdown={text} live={false} link={MessageLink} image={MessageImage} diagrams={host.markdown?.diagrams ?? true} cache />
    </div>
  );
}
