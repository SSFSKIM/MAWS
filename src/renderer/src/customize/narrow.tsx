// The rows of My items where Customize is narrow, as in a session's right sidebar: one column. The image, then a line with
// the name, its badges and its kind, and the row's switch or action at the end; under it one line of facts, in quiet ink;
// then what a kind adds. Wider, the rows keep their columns (`KindWord.tsx`). The page measures itself, once for all its
// rows: the two arrangements read in different orders, which a style alone cannot give a screen reader or the keyboard.
import { createContext, Fragment, useContext, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Tip } from '../ui/tip';
import { FOCUSABLE_WORD } from '../widgets/parts';

const NARROW_PX = 560;
const Narrow = createContext(false);
export const NarrowRows = Narrow.Provider;
/** Whether the row is to be drawn in one column: false outside Customize's page. */
export const useNarrowRow = (): boolean => useContext(Narrow);

/** Whether the page is narrow, by its own width; a page that is not laid out keeps its last answer. */
export function useNarrowPage(): [RefObject<HTMLDivElement | null>, boolean] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const measure = () => {
      const { width } = element.getBoundingClientRect();
      if (width > 0) setNarrow(width < NARROW_PX);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, narrow];
}

const drawn = (part: ReactNode): boolean => part !== null && part !== undefined && part !== false && part !== '';

/** `facts` with nothing in them are left out; `children` stand under them. */
export function NarrowRow({ image, name, kind, end, facts, children }: { image: ReactNode; name: ReactNode; kind: ReactNode; end?: ReactNode; facts: readonly ReactNode[]; children?: ReactNode }) {
  const shown = facts.filter(drawn);
  return (
    <>
      {image}
      <div data-narrow-row="" className="relative flex min-h-9 min-w-0 flex-1 flex-col justify-center gap-0.5">
        <div className="flex min-w-0 items-center gap-2">
          {name}
          {kind}
          {drawn(end) && <span className="ml-auto flex shrink-0 items-center gap-1">{end}</span>}
        </div>
        {shown.length > 0 && (
          <div data-row-facts="" className="text-ui-sm text-fg-muted [overflow-wrap:anywhere]">
            {shown.map((fact, i) => <Fragment key={i}>{i > 0 && ' · '}{fact}</Fragment>)}
          </div>
        )}
        {children}
      </div>
    </>
  );
}

/** A path on one line: too long, it is cut before its last folder and its file, and is whole on pointing or focus. */
export function PathLine({ path }: { path: string }) {
  const end = path.lastIndexOf('/', path.lastIndexOf('/') - 1) + 1; // the last two parts
  return (
    <Tip content={<span className="break-all">{path}</span>} description={null}>
      <span data-path-line="" tabIndex={0} className={`flex max-w-full min-w-0 self-start font-mono text-ui-sm text-fg-faint ${FOCUSABLE_WORD}`}>
        <span className="truncate">{path.slice(0, end)}</span>
        <span className="max-w-[80%] shrink-0 truncate">{path.slice(end)}</span>
      </span>
    </Tip>
  );
}
