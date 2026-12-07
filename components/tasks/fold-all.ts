// Collapse all / Expand all on the List tab (2026-12-06): the toolbar's two buttons tell every task list on the page to
// fold or open everything it can (date sections, groups, parents' sub-tasks). The toolbar and the lists are separate
// components, so the message goes through a window event; each list still folds its own parts one by one as before.

export const FOLD_ALL_EVENT = "trackwise:fold-all";

export type FoldAllDetail = { folded: boolean };

export function foldAll(folded: boolean) {
  window.dispatchEvent(new CustomEvent<FoldAllDetail>(FOLD_ALL_EVENT, { detail: { folded } }));
}
