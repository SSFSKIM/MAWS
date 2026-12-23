// The word that ends a row of My items, All (UX wave U11c, docs/doperpowers/plans/2026-11-14-ux-wave-U11c-customize.md,
// §E): "Plugin", "Mod", "Skill" or "Connector", in one cell whose width is the widest word's, so that the words of every
// kind stand in one column. Since the word cut gave a plugin its switch (G215), a row ends in two control cells, the
// switch's and then the menu's: the word goes before them (a version just before it then lines up across kinds, the M4
// picture review). A mod has its switch and no menu, so it ends in `NoMenu`; a skill's and a connector's row have
// neither and end in `NoLastControl` and `NoMenu`. The cell's width comes from the widest word drawn invisibly, with no
// height, under the row's own word (an invisible generated text is neither read aloud nor part of the row's text).
// Where the page is narrow a row is one column (`narrow.tsx`) and the word stands beside the name.
import type { ItemKind } from './image/tile';
import { PAGE } from './copy';
import { useNarrowRow } from './narrow';

export function KindWord({ kind }: { kind: ItemKind }) {
  if (useNarrowRow()) return <span data-kind-word={kind} className="shrink-0 text-ui-sm text-fg-muted">{PAGE.kindWord[kind]}</span>; // beside the name, in no column
  return (
    <span data-kind-word={kind} className="inline-flex shrink-0 flex-col text-ui-sm text-fg-muted after:invisible after:h-0 after:overflow-hidden after:content-['Connector']">
      {PAGE.kindWord[kind]}
    </span>
  );
}

/** The width of a row's switch (1.75rem), held where a row has none. */
export function NoLastControl() {
  return <span aria-hidden="true" className="w-7 shrink-0" />;
}

/** The width of a plugin row's menu (1.75rem), held at the end of a row that has none. */
export function NoMenu() {
  return <span aria-hidden="true" className="w-7 shrink-0" />;
}
