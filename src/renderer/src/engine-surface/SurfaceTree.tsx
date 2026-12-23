// One renderer for the plain-data tree a plugin drew (R2; charter D-9 as amended 2026-10-01, the waves plan's R2
// rulings; U1 of the mod client repair): every element of the desktop surface's table in MAWS's tokens and UI font (code
// in the code font). Box is a flex box and Text a span (style.ts), each knowing what it stands on (`Paper`); an Input is
// kept in step with its mod by field.ts; the tree is held inside its place (surface.css); what of it MAWS does not draw
// (interface.ts) is said once per session in the log. A Button, Input or Select sends the person's press, typing or pick to the engine
// naming the element by the `plugin` and `handle` its drawing carried (actions.ts); a Link opens through the app's link
// handling (`layout.openExternal`); Code and Markdown draw through the transcript's own markdown renderer (Code as a
// fenced block; numbered, as a diff or cut at the edge, SurfaceCode.tsx draws it); an Svg is a `data:` image, or a frame with `sandbox=""` when
// it asks to be interactive; `engine` draws MAWS's own drawing of the site (`engine`, given by the site). A Client is the
// mod's own live drawing (U5: ClientRegion.tsx), whose tree these same elements draw, its acts going to its frame
// (`site.within`) and its controls naming no plugin, since the engine's focus ring counts it as one.
// UX wave U6b-4b (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4b-links.md, R4): a path chip in Code and Markdown
// opens the file through the registered opener for this surface's session (`SiteFiles`), in a composer site and a pane as
// inside a transcript row; the chip's own click carries the line, ⌘ and the keyboard, so the capture handler is not given it.
import { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { NamedGlyph } from '../ui/glyph';
import { SPINNER } from '../ui/spinner';
import { Tip } from '../ui/tip';
import { parseArtifactLink } from '@shared/artifacts/link'; // P4-B4
import { SURFACE_VALUE_MAX } from '@shared/engine/surface';
import { endsSelection, Markdown, openArtifactMention, registeredActions, useRegisteredActions } from '../transcript';
import { NO_ACTIONS, TranscriptActionsProvider } from '../transcript/view/context';
import { ClientRegion } from './ClientRegion';
import { clientsIn, keepClients } from './client-instance';
import { press as sendPress, select as sendSelect, type Site } from './actions';
import { useLook, type Look } from './color';
import { behindFields, useSyncedField, type Control } from './field';
import { groupOf, useHoverGroup } from './hover';
import { askedAt } from './order';
import { boxStyle, hovered, PAGE, paperIn, paperUnder, textStyle, type Paper } from './style';
import { codeLines, SurfaceCode } from './SurfaceCode';
import { aroundCard, firstEngineNode, isCard, isPlain, undrawnIn, type SurfaceNode } from './tree';
import './surface.css';

export const SURFACE_COPY = {
  dismiss: (label: string) => label || 'Dismiss',
  submit: '↵ submit', // what Enter does, while the field has the keyboard and its mod names no word for it
  busy: 'Working',
};

interface SurfaceContextValue {
  site: Site;
  nativeNode: Extract<SurfaceNode, { type: 'engine' }> | null;
  engine: ReactNode; // MAWS's own drawing of the site, for an `engine` node
  look: Look;
  asked: number | undefined; // when this drawing was asked for (order.ts)
  nearCard: boolean; // one of MAWS's cards stands in it, or may
}
const RowHover = createContext(false);
const PaperContext = createContext<Paper>(PAGE);
const SurfaceContext = createContext<SurfaceContextValue | null>(null);
const useSurface = (): SurfaceContextValue => {
  const value = useContext(SurfaceContext);
  if (!value) throw new Error('a surface element rendered outside SurfaceTree');
  return value;
};

const openExternal = (site: Site, url: string) =>
  void site.client.invoke('layout.openExternal', { url }).then((result) => {
    if (!result.ok) console.warn(`[engine-surface] could not open ${url}: ${result.error.message}`);
  });

// How the engine's focus ring and a plugin's scroll find an element; nothing for one inside a live drawing.
const named = (site: Site, plugin: string, key: string, autoFocus?: boolean) => (site.within ? {} : { 'data-plugin': plugin, 'data-key': key, 'data-autofocus': autoFocus || undefined });

const CONTROL = 'shrink-0 items-center rounded-sm text-ui-sm outline-accent focus-visible:outline-2';
const RAISED = 'border border-border-strong bg-bg-raised hover:bg-[color-mix(in_srgb,var(--fg)_6%,var(--bg-raised))]';
const BUTTON = `inline-flex h-6 max-w-full px-2 text-fg ${CONTROL} ${RAISED}`;
const PRIMARY = `inline-flex h-6 max-w-full bg-accent px-2 text-bg hover:opacity-90 ${CONTROL}`;
const PLAIN = `inline-flex max-w-full px-0.5 hover:bg-[color-mix(in_srgb,currentColor_9%,transparent)] ${CONTROL}`;
const CARD = 'relative flex min-w-0 max-w-full flex-col rounded-md text-left text-ui outline-accent focus-visible:outline-2';
const FIELD = 'min-w-0 max-w-full rounded-sm border border-border-strong bg-bg px-1.5 text-ui-sm text-fg outline-accent focus-visible:outline-2';

// What a session's drawings asked that MAWS does not draw, each said once (U1): a mod's author can find why it is missing.
const said = new Map<string, Set<string>>();
function sayUndrawn(site: Site, tree: SurfaceNode): void {
  const known = said.get(site.appSessionId) ?? new Set<string>();
  const fresh = undrawnIn(tree).filter((name) => !known.has(name));
  if (fresh.length === 0) return;
  said.set(site.appSessionId, new Set([...known, ...fresh]));
  console.debug(`[engine-surface] ${site.component} ${site.instanceId} holds what MAWS does not draw: ${fresh.join(', ')}`);
}

/** `whole`: the place's whole drawing, where `tree` is one part of it. `holdsCard`: `engine` holds a card of MAWS's. */
export function SurfaceTree({ tree, site, engine = null, whole = tree, holdsCard = false }: { tree: SurfaceNode; site: Site; engine?: ReactNode; whole?: SurfaceNode; holdsCard?: boolean }) {
  const look = useLook();
  const { appSessionId, component, instanceId, client } = site;
  useEffect(() => sayUndrawn({ appSessionId, component, instanceId, client }, tree), [tree, appSessionId, component, instanceId, client]);
  useEffect(() => keepClients({ appSessionId, component, instanceId }, new Set(clientsIn(whole))), [whole, appSessionId, component, instanceId]);
  const asks = component === 'AskUserQuestion';
  const aroundOne = asks || (holdsCard && firstEngineNode(tree) !== null);
  const drawn = useMemo(() => (aroundOne ? aroundCard(tree) : tree), [tree, aroundOne]);
  const nativeNode = firstEngineNode(drawn);
  const node = <Node key={identityOf(drawn) ?? 'root'} node={drawn} />;
  return (
    <SurfaceContext.Provider value={{ site, engine, look, asked: askedAt(tree), nearCard: aroundOne, nativeNode }}>
      {/* a scrolling place is bounded by its scroller; beside the question card each thing of the mod's own is (Children) */}
      {isPlain(drawn) ? node : <div data-surface-place={(asks && nativeNode !== null) || component === 'Pane' || component === 'AbovePrompt' ? 'open' : 'cut'}>{node}</div>}
    </SurfaceContext.Provider>
  );
}

function Children({ nodes, inline }: { nodes: SurfaceNode[]; inline: boolean }) {
  const { look, nearCard, nativeNode } = useSurface();
  const paper = useContext(PaperContext);
  const keys = childKeys(nodes);
  const holds = (child: SurfaceNode) => firstEngineNode(child) === nativeNode;
  const besideCard = nearCard && nativeNode !== null && nodes.some(holds);
  return (
    <>
      {nodes.map((child, index) => {
        const key = keys[index];
        const bounded = besideCard && !holds(child) && !(typeof child !== 'string' && child.type === 'engine');
        // a Box wraps each string in a Text, as core does
        const drawn = typeof child === 'string' && !inline ? <span key={key} style={textStyle({}, paper, look)}>{child}</span> : <Node key={key} node={child} inline={inline} />;
        // whatever it is (a formula can draw far outside its line), it paints in its own place and not over the card (surface.css)
        return bounded ? <div key={key} data-beside-card="" data-flow="column">{drawn}</div> : drawn;
      })}
    </>
  );
}

// A node's React key: an element a plugin addresses (`press.plugin` and `props.key`) keeps its identity, and so the
// text typed or the option picked in it, when siblings move around it or another element takes its place (the root
// included); anything else, or a duplicate among siblings, its position.
const identityOf = (node: SurfaceNode): string | null =>
  typeof node !== 'string' && node.type === 'Box' && (typeof node.props.key === 'string' || typeof node.props.key === 'number')
    ? `box:${node.props.key}`
    : typeof node !== 'string' && node.type === 'Client'
    ? `client:${node.client.plugin}:${node.props.key}`
    : typeof node !== 'string' && (node.type === 'Button' || node.type === 'Input' || node.type === 'Select' || (node.type === 'Markdown' && node.press)) && node.props.key !== undefined
    ? `el:${node.press!.plugin}:${node.props.key}`
    : null;

export function childKeys(nodes: readonly SurfaceNode[]): string[] {
  const identities = nodes.map(identityOf);
  const counts = new Map<string, number>();
  for (const id of identities) if (id !== null) counts.set(id, (counts.get(id) ?? 0) + 1);
  return identities.map((id, index) => (id !== null && counts.get(id) === 1 ? id : `at:${index}`));
}

function Node({ node, inline = false }: { node: SurfaceNode; inline?: boolean }) {
  if (typeof node === 'string') return <>{node}</>;
  switch (node.type) {
    case 'fragment':
      return <Children nodes={node.children} inline={inline} />;
    case 'Box':
    case 'div':
      return <BoxNode node={node} />;
    case 'Text':
    case 'span':
    case 'b':
      return <TextNode node={node} inline={inline} />;
    case 'Button':
      return <ButtonNode node={node} />;
    case 'Input':
      return <InputNode node={node} />;
    case 'Select':
      return <SelectNode node={node} />;
    case 'Link':
      return <LinkNode node={node} />;
    case 'Code':
      return <CodeNode node={node} />;
    case 'Markdown':
      return <MarkdownNode node={node} />;
    case 'Svg':
      return <SvgNode node={node} />;
    case 'Image':
      return <ImageNode node={node} />;
    case 'Client':
      return <ClientNode node={node} />;
    case 'engine':
      return <NativeNode node={node} />;
  }
}

type Styled = Extract<SurfaceNode, { type: 'Box' | 'Text' | 'div' | 'span' | 'b' }>;
const isPlaced = (node: SurfaceNode): boolean => typeof node !== 'string' && (node.type === 'fragment' ? node.children.some(isPlaced) : node.type === 'Box' && node.props.position === 'absolute');

// Engine 2.1.309 cli.pretty.js:134182-134201,135295-135301: the nearest keyed Box owns its hover context; an element
// whose hover names a `scope` follows that group instead (hover.ts).
function BoxNode({ node }: { node: Styled }) {
  const { site, look } = useSurface();
  const paper = useContext(PaperContext);
  const inherited = useContext(RowHover);
  const [over, setOver] = useState(false);
  const group = useHoverGroup(groupOf(site.appSessionId, node.group?.plugin, node.hover?.scope));
  const keyed = node.type === 'Box' && (typeof node.props.key === 'string' || typeof node.props.key === 'number');
  const hot = keyed ? over : inherited;
  const props = (group?.lit ?? hot) ? hovered(node.props, node.hover) : node.props;
  const enter = () => {
    if (keyed) setOver(true);
    group?.onMouseEnter();
  };
  const leave = () => {
    if (keyed) setOver(false);
    group?.onMouseLeave();
  };
  const listens = keyed || group !== null;
  const spaced = props.gap !== undefined || props.columnGap !== undefined || props.rowGap !== undefined;
  return (
    <RowHover.Provider value={hot}>
      <div
        data-surface="box"
        data-flow={typeof props.flexDirection === 'string' && props.flexDirection.startsWith('column') ? 'column' : 'row'}
        data-aligned={props.alignItems === undefined ? undefined : ''}
        data-gap={spaced ? '' : undefined}
        style={boxStyle(props, paper, look, node.children.some(isPlaced))}
        onMouseEnter={listens ? enter : undefined}
        onMouseLeave={listens ? leave : undefined}
      >
        <PaperContext.Provider value={paperIn(props, paper, look)}>
          <Children nodes={node.children} inline={false} />
        </PaperContext.Provider>
      </div>
    </RowHover.Provider>
  );
}

function TextNode({ node, inline }: { node: Styled; inline: boolean }) {
  const { site, look } = useSurface();
  const paper = useContext(PaperContext);
  const inherited = useContext(RowHover);
  const group = useHoverGroup(groupOf(site.appSessionId, node.group?.plugin, node.hover?.scope));
  const own = node.type === 'b' ? { ...node.props, bold: true } : node.props;
  const props = (group?.lit ?? inherited) ? hovered(own, node.hover) : own;
  const dir = props.dir === 'ltr' || props.dir === 'rtl' ? props.dir : undefined;
  return (
    <span data-surface="text" dir={dir} style={textStyle(props, paper, look, inline)} onMouseEnter={group?.onMouseEnter} onMouseLeave={group?.onMouseLeave}>
      <PaperContext.Provider value={paperUnder(props, paper, look)}>
        <Children nodes={node.children} inline />
      </PaperContext.Provider>
    </span>
  );
}

// A mod's live drawing stands on what its region stands on; no hover of a row around it is its own.
function ClientNode({ node }: { node: Extract<SurfaceNode, { type: 'Client' }> }) {
  const surface = useSurface();
  return (
    <ClientRegion site={surface.site} node={node} besideCard={surface.nearCard}>
      {(tree, site) => (
        <SurfaceContext.Provider value={{ ...surface, site, engine: null, nativeNode: null, asked: askedAt(tree) }}>
          <RowHover.Provider value={false}>
            <Node node={tree} />
          </RowHover.Provider>
        </SurfaceContext.Provider>
      )}
    </ClientRegion>
  );
}

// There is exactly one native placement, the first engine node: one persistent row host cannot mount in two places.
// MAWS's own drawing keeps its own type and ink inside a mod's Boxes, and its own ground where theirs would not show it.
function NativeNode({ node }: { node: Extract<SurfaceNode, { type: 'engine' }> }) {
  const { engine, nativeNode, look } = useSurface();
  const paper = useContext(PaperContext);
  if (node !== nativeNode) return null;
  const style: CSSProperties = { display: 'contents' };
  if (paper.mono) Object.assign(style, { fontFamily: 'var(--font-ui)', fontSize: 'var(--text-ui)', lineHeight: 1.43, fontVariantLigatures: 'normal' });
  if (paper.ground !== null) style.color = 'var(--fg)';
  if (paper.ground !== null && look.on(undefined, paper.ground) !== undefined) Object.assign(style, { display: 'flow-root', minWidth: 0, flexGrow: 1, backgroundColor: 'var(--bg)' });
  return <div style={style}>{engine}</div>;
}

// A press that is not answered at once marks its Button until it is.
const BUSY_AFTER_MS = 100;
function usePress(run: () => Promise<boolean>): [busy: boolean, press: () => void] {
  const [busy, setBusy] = useState(false);
  const last = useRef(0);
  const press = () => {
    const mine = (last.current += 1);
    const sent = run();
    const timer = setTimeout(() => last.current === mine && setBusy(true), BUSY_AFTER_MS);
    const settle = () => {
      clearTimeout(timer);
      if (last.current === mine) setBusy(false);
    };
    sent.then(settle, settle);
  };
  return [busy, press];
}

function ButtonNode({ node }: { node: Extract<SurfaceNode, { type: 'Button' }> }) {
  const { site, look } = useSurface();
  const paper = useContext(PaperContext);
  const inherited = useContext(RowHover);
  const group = useHoverGroup(groupOf(site.appSessionId, node.press.plugin, node.hover?.scope));
  const { key, label, variant, role, plain, dimColor, hotkey, autoFocus } = node.props;
  const latest = useRef(node); // a press may wait behind what was typed, over a drawing or two
  useLayoutEffect(() => void (latest.current = node));
  const [busy, onClick] = usePress(() => behindFields(site, () => sendPress(site, latest.current.press, key)));
  const held = { 'data-surface': 'button', ...named(site, node.press.plugin, key, autoFocus), 'aria-busy': busy || undefined, onClick, onMouseEnter: group?.onMouseEnter, onMouseLeave: group?.onMouseLeave };
  const quiet = look.on({ css: 'var(--fg-muted)', rgb: look.token('fg-muted') }, paper.ground);
  if (role === 'dismiss') {
    return (
      // board ticket 815: the named glyph, its word a tooltip keyboard focus opens
      <NamedGlyph {...held} data-role="dismiss" data-hotkey={hotkey} aria-keyshortcuts={hotkey} label={SURFACE_COPY.dismiss(label)} style={{ color: quiet }} className="inline-flex size-5 shrink-0 items-center justify-center rounded-sm outline-accent hover:bg-[color-mix(in_srgb,currentColor_9%,transparent)] focus-visible:outline-2">
        ×
      </NamedGlyph>
    );
  }
  const card = isCard(node.children ?? []);
  const filled = plain ? null : look.token(variant === 'primary' ? 'accent' : 'bg-raised');
  const inside: Paper = plain ? paper : { ...paper, ground: filled, ink: null };
  // Hover overrides the button's own inversion/dimming, not only its parent (engine 2.1.309:134883-134897).
  const override = (group?.lit ?? inherited) && node.hover ? textStyle({ dimColor: dimColor === true, ...node.hover }, paper, look, true) : null;
  const style: CSSProperties | undefined = override
    ? { ...override, color: override.color ?? 'var(--fg)', backgroundColor: override.backgroundColor ?? 'transparent' }
    : plain && !card
      ? { color: dimColor ? quiet : (look.on(paper.ink ?? undefined, paper.ground) ?? 'var(--fg)') }
      : undefined;
  const surface = plain ? PLAIN : variant === 'primary' ? PRIMARY : BUTTON;
  const block = `${CARD} ${plain ? 'hover:bg-[color-mix(in_srgb,currentColor_6%,transparent)]' : variant === 'primary' ? 'bg-accent p-2 text-bg hover:opacity-90' : `p-2 text-fg ${RAISED}`}`;
  const cap = hotkey ? <kbd aria-hidden="true" className={`shrink-0 rounded-[4px] border border-current px-1 font-ui text-[11px] leading-4 opacity-70 ${plain ? 'mr-1.5' : 'ml-1.5'}`}>{hotkey}</kbd> : null;
  const spinner = busy ? <span role="img" aria-label={SURFACE_COPY.busy} className={`${SPINNER} ${card ? 'absolute top-2 right-2' : 'ml-1.5'}`} /> : null;
  const words = (
    <PaperContext.Provider value={inside}>
      <Children nodes={node.children?.length ? node.children : [label]} inline />
    </PaperContext.Provider>
  );
  return (
    <button type="button" {...held} data-card={card ? '' : undefined} data-hotkey={hotkey} aria-keyshortcuts={hotkey} aria-label={node.children?.length ? label : undefined} style={style} className={`${card ? block : surface}${dimColor && !plain ? ' text-fg-muted hover:text-fg' : ''}`}>
      {plain && !card && cap}
      {card ? words : <span className="min-w-0 truncate">{words}</span>}
      {(!plain || card) && cap}
      {spinner}
    </button>
  );
}

// What the person picked, until a redraw draws another value, which replaces it as the engine's own field does
// (adjusted while rendering, so the field keeps its element and the keyboard).
function usePick(drawn: string) {
  const initial = () => ({ drawn, current: drawn.length > SURFACE_VALUE_MAX ? '' : drawn, refused: drawn.length > SURFACE_VALUE_MAX });
  const [state, setState] = useState(initial);
  const errorId = useId();
  const current = state.drawn === drawn ? state : initial();
  if (current !== state) setState(current);
  const setValue = (value: string): boolean => {
    if (value.length > SURFACE_VALUE_MAX) {
      setState({ ...current, refused: true });
      return false;
    }
    setState({ drawn, current: value, refused: false });
    return true;
  };
  return { value: current.current, refused: current.refused, setValue, errorId };
}

function FieldError({ id }: { id: string }) {
  return <span id={id} role="alert" className="text-ui-sm text-fg-muted">Value refused: maximum 16,384 characters.</span>;
}

const useQuiet = (): string | undefined => {
  const { look } = useSurface();
  const { ground } = useContext(PaperContext);
  return look.on({ css: 'var(--fg-muted)', rgb: look.token('fg-muted') }, ground);
};

function InputNode({ node }: { node: Extract<SurfaceNode, { type: 'Input' }> }) {
  const { site, asked } = useSurface();
  const { key, label, placeholder, submitLabel, rows = 1 } = node.props;
  const ref = useRef<Control>(null);
  const field = useSyncedField(site, node, asked, ref);
  const color = useQuiet();
  const [focused, setFocused] = useState(false);
  const tall = rows > 1;
  const control = {
    ...field.bind,
    value: field.text,
    placeholder,
    'aria-invalid': field.refused || undefined,
    'aria-describedby': field.refused ? field.errorId : undefined,
    'aria-label': label ?? key,
    spellCheck: false,
    onFocus: () => setFocused(true),
    onBlur: () => setFocused(false),
    // Enter submits, in several lines too, where Shift and Enter break the line; never the Enter that ends a composition
    onKeyDown: (event: { key: string; shiftKey: boolean; nativeEvent: { isComposing: boolean }; preventDefault: () => void }) => {
      if (event.key !== 'Enter' || event.nativeEvent.isComposing || (tall && event.shiftKey)) return;
      event.preventDefault();
      field.submit();
    },
  };
  return (
    <label data-surface="input" data-tall={tall ? '' : undefined} {...named(site, node.press.plugin, key, node.props.autoFocus)} style={{ color }} className={`inline-flex min-w-0 max-w-full gap-1.5 text-ui-sm ${tall ? 'items-start' : 'items-center'}`}>
      {label && <span className={`min-w-0 truncate${tall ? ' pt-1' : ''}`}>{label}</span>}
      {tall ? (
        <textarea {...control} ref={ref as RefObject<HTMLTextAreaElement | null>} rows={rows} className={`${FIELD} flex-1 resize-y py-1`} />
      ) : (
        <input {...control} ref={ref as RefObject<HTMLInputElement | null>} type="text" className={`${FIELD} h-6`} />
      )}
      {field.refused && <FieldError id={field.errorId} />}
      {submitLabel ? (
        // Enter's act for the pointer, which leaves the keyboard in the field
        <button type="button" tabIndex={-1} aria-label={submitLabel} onMouseDown={(event) => event.preventDefault()} onClick={field.submit} className={BUTTON}>{submitLabel}</button>
      ) : (
        focused && <span className="shrink-0">{SURFACE_COPY.submit}</span>
      )}
    </label>
  );
}

function SelectNode({ node }: { node: Extract<SurfaceNode, { type: 'Select' }> }) {
  const { site } = useSurface();
  const { key, label, options, value } = node.props;
  const latest = useRef(node);
  useLayoutEffect(() => void (latest.current = node));
  const field = usePick(value ?? options[0]!.value);
  const color = useQuiet();
  return (
    <label data-surface="select" {...named(site, node.press.plugin, key, node.props.autoFocus)} style={{ color }} className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-ui-sm">
      {label && <span className="min-w-0 truncate">{label}</span>}
      <select
        value={field.value}
        aria-invalid={field.refused || undefined}
        aria-describedby={field.refused ? field.errorId : undefined}
        aria-label={label ?? key}
        onChange={(event) => {
          if (!field.setValue(event.target.value)) return;
          const picked = event.target.value;
          void behindFields(site, () => sendSelect(site, latest.current.press, key, picked));
        }}
        className={`${FIELD} h-6`}
      >
        {field.value === '' && !options.some((option) => option.value === '') && <option value="" disabled>Choose a value</option>}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label ?? option.value}
          </option>
        ))}
      </select>
      {field.refused && <FieldError id={field.errorId} />}
    </label>
  );
}

function LinkNode({ node }: { node: Extract<SurfaceNode, { type: 'Link' }> }) {
  const { site, look } = useSurface();
  const { ground } = useContext(PaperContext);
  const { href, label } = node.props;
  return (
    // board ticket 815: where the link goes is its tooltip, which keyboard focus opens, and its description
    <Tip content={href} description={href}>
      <a
        data-surface="link"
        href={href}
        style={{ color: look.on({ css: 'var(--accent)', rgb: look.token('accent') }, ground) }}
        className="rounded-sm underline-offset-2 outline-accent hover:underline focus-visible:outline-2"
        onClick={(event) => {
          event.preventDefault();
          openExternal(site, href);
        }}
      >
        {node.children.length > 0 ? <Children nodes={node.children} inline /> : (label ?? href)}
      </a>
    </Tip>
  );
}

// A fence the source cannot close early: one backtick longer than its longest run.
export function fenced(source: string, language: string): string {
  let longest = 2;
  for (const match of source.matchAll(/`+/g)) longest = Math.max(longest, match[0].length);
  const fence = '`'.repeat(longest + 1);
  return `${fence}${language}\n${source}\n${fence}`;
}

// UX wave U6b-4b (R4): the file action of the surface's Markdown, for the site's session.
function SiteFiles({ children }: { children: ReactNode }) {
  const { site } = useSurface();
  // where the app registered no file opener (the desk) the no-op stays itself, so an image's chip there opens nothing
  const opens = useRegisteredActions().openFile !== NO_ACTIONS.openFile;
  return <TranscriptActionsProvider actions={{ openFile: opens ? (path, line, _session, options) => registeredActions().openFile(path, line, site.appSessionId, options) : NO_ACTIONS.openFile }}>{children}</TranscriptActionsProvider>;
}

function CodeNode({ node }: { node: Extract<SurfaceNode, { type: 'Code' }> }) {
  const { source, language, path, format } = node.props;
  const lines = codeLines(node.props);
  if (lines) return <SurfaceCode node={node.props} lines={lines} />;
  const lang = format === 'diff' ? 'diff' : (language ?? path?.split('.').pop() ?? '');
  return (
    <div data-surface="code" className="min-w-0">
      <SiteFiles>
        <Markdown markdown={fenced(source, lang)} live={false} />
      </SiteFiles>
    </div>
  );
}

function MarkdownNode({ node }: { node: Extract<SurfaceNode, { type: 'Markdown' }> }) {
  const { site } = useSurface();
  const { text, dimColor, pressableLinks, key } = node.props;
  const latest = useRef(node);
  useLayoutEffect(() => void (latest.current = node));
  // links: the plugin's own when it answers them (a press carrying the href), else the app's link handling; the
  // transcript's link component is not mounted under a transcript here, so the click is taken before it. P3-F wave S
  // (F14): an artifact mention is MAWS's own, opened for this surface's session as the transcript opens it; P4-B4: at
  // the place its fragment names, which the mention carries (`parseArtifactLink`). UX wave U6d: by the transcript's own
  // rule (`openArtifactMention`: the main tab that already shows it, else the panel; a ⌘-click, its main tab, on the
  // session's machine), not on a click that ends a selection in its words; Enter and Space on it arrive here as a click.
  const onClickCapture = (event: MouseEvent<HTMLDivElement>) => {
    // an image's chip inside a mention or a link opens its own file (Link.tsx), as in a transcript: neither is asked
    if ((event.target as HTMLElement).closest('button[data-chip="image"]')) return;
    const mention = (event.target as HTMLElement).closest<HTMLElement>('[data-chip="artifact"]');
    const link = mention ? parseArtifactLink(`maws-artifact:${mention.dataset.artifactId ?? ''}${mention.dataset.artifactAt ?? ''}`) : null;
    if (mention && link) {
      event.preventDefault();
      event.stopPropagation();
      if (!endsSelection(event.nativeEvent, mention)) openArtifactMention(registeredActions(), site.appSessionId, link, event.metaKey);
      return;
    }
    const anchor = (event.target as HTMLElement).closest('a[href]');
    if (!anchor) return;
    event.preventDefault();
    event.stopPropagation();
    const href = anchor.getAttribute('href')!;
    if (node.press && key !== undefined && (pressableLinks === undefined || pressableLinks.includes(href))) {
      const go = () => sendPress(site, latest.current.press ?? node.press!, key, href);
      void behindFields(site, go);
    }
    else if (/^https?:/.test(href)) openExternal(site, href);
  };
  return (
    <div data-surface="markdown" data-plugin={node.press?.plugin} data-key={key} className={`min-w-0${dimColor ? ' text-fg-muted' : ''}`} onClickCapture={onClickCapture}>
      <SiteFiles>
        <Markdown markdown={text} live={false} />
      </SiteFiles>
    </div>
  );
}

// The frame's page has no margin of its own, and (by its colour scheme) no ground of its own in the dark theme.
const FRAME = '<!doctype html><style>body{margin:0}svg{display:block}</style>';

function SvgNode({ node }: { node: Extract<SurfaceNode, { type: 'Svg' }> }) {
  const { source, alt, width, height, isInteractive } = node.props;
  if (isInteractive) return <iframe data-surface="svg" sandbox="" srcDoc={`${FRAME}${source}`} title={alt} width={width} height={height} style={{ colorScheme: 'light' }} className="max-w-full border-0" />;
  return <img data-surface="svg" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(new TextDecoder().decode(new TextEncoder().encode(source)))}`} alt={alt} width={width} height={height} className="max-w-full" />;
}

// A picture in the cells its mod gave it; its words where it cannot be drawn.
function ImageNode({ node }: { node: Extract<SurfaceNode, { type: 'Image' }> }) {
  const color = useQuiet();
  const { png, columns, rows, alt } = node.props;
  const [broken, setBroken] = useState<string | null>(null);
  if (png === '' || broken === png) return <span data-surface="image" style={{ color }}>{alt}</span>;
  return <img data-surface="image" src={`data:image/png;base64,${png}`} alt={alt} onError={() => setBroken(png)} style={{ width: `${columns}ch`, height: `${rows}lh` }} className="max-w-full object-contain object-left-top" />;
}
