// A pull request's words drawn inertly (docs/doperpowers/specs/2026-12-22-pull-requests-design.md, Binding 4): strangers
// write them. Links open in the browser and nowhere else; a path, an artifact's name and a diagram are their own text;
// a picture comes through main's own rule for pictures or is a named place with a link to where it stands on GitHub, never to
// the picture itself: its address is a stranger's too.
import { createContext, useContext, useMemo, useState, type ComponentProps, type ReactNode } from 'react';
import type { ExtraProps } from 'streamdown';
import { useCommand } from '../ipc/query';
import { Markdown } from '../transcript/view/markdown/Markdown';
import { Tip } from '../ui/tip';
import { openOut } from './acts';
import { VIEW } from './copy';
import { readable } from './text';

const PICTURE = 'maws-image:'; // what the renderer's own gate makes of every picture that is not in the text itself

function PullLink({ href, children }: ComponentProps<'a'> & ExtraProps) {
  if (href?.startsWith(PICTURE)) return <Picture url={href.slice(PICTURE.length)}>{children}</Picture>;
  if (href === undefined || !/^(?:https?|mailto):/i.test(href)) return <span>{children}</span>;
  return <OutLink url={href}>{children}</OutLink>;
}

/** Where the words stand on GitHub. */
const Home = createContext('');
/** The pictures one pull request's view has asked for: a stranger's text may name any number. */
export const PictureBudget = createContext<Set<string> | null>(null);
const PICTURES = 40;

export function OutLink({ url, children, className }: { url: string; children: ReactNode; className?: string }) {
  return (
    <Tip content={url} description={url}>
      <a
        href={url}
        className={className}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation(); // a picture inside a link: the picture's own
          void openOut(url);
        }}
      >
        {children}
      </a>
    </Tip>
  );
}

const words = (node: ReactNode): string => (typeof node === 'string' ? node : Array.isArray(node) ? node.map(words).join('') : '');

const NoPicture = ({ name }: { name: string }) => <OutLink url={useContext(Home)}>{VIEW.picture(name)}</OutLink>;
// a picture written into the text itself was measured by nobody
const Inline = ({ alt }: ComponentProps<'img'> & ExtraProps) => <NoPicture name={alt?.trim() || VIEW.pictureReading} />;

function Picture({ url, children }: { url: string; children: ReactNode }) {
  const name = words(children).trim() || VIEW.pictureReading;
  const budget = useContext(PictureBudget);
  const [asks] = useState(() => {
    if (!/^https:\/\//i.test(url) || url.length > 2048) return false;
    if (budget !== null && !budget.has(url) && budget.size >= PICTURES) return false;
    budget?.add(url);
    return true;
  });
  const { data, isPending } = useCommand('pulls.picture', { url }, { enabled: asks, staleTime: Infinity, gcTime: 60_000 });
  if (!asks) return <NoPicture name={name} />;
  if (isPending) return <span aria-busy className="my-1.5 inline-block h-24 w-full max-w-80 rounded-md border border-border bg-bg-raised align-top" />;
  if (data?.dataUrl == null) return <NoPicture name={name} />;
  return <img src={data.dataUrl} alt={name} className="my-1.5 inline-block h-auto max-h-[560px] max-w-full rounded-md border border-border align-top" />;
}

/** `home`: where the words stand on GitHub. */
export function PullText({ source, home }: { source: string; home: string }) {
  const markdown = useMemo(() => readable(source), [source]);
  return (
    <Home.Provider value={home}>
      <div className="min-w-0 text-fg [overflow-wrap:anywhere]">
        <Markdown markdown={markdown} live={false} link={PullLink} image={Inline} fences="code" diagrams={false} />
      </div>
    </Home.Provider>
  );
}
