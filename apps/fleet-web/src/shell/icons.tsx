// The bar's glyphs, in the app's 16 px stroke style, as the local page draws it (apps/sheet-page/src/frame/icons.tsx).
export const MenuIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden className="size-4 shrink-0 fill-none stroke-current [stroke-linecap:round] [stroke-linejoin:round] [stroke-width:1.5]">
    <path d="M3.5 8v.01M8 8v.01M12.5 8v.01" strokeWidth="2" />
  </svg>
);

export const OutlineIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden className="size-4 shrink-0 fill-none stroke-current [stroke-linecap:round] [stroke-linejoin:round] [stroke-width:1.5]">
    <rect x="2.5" y="3" width="11" height="10" rx="2" />
    <path d="M6.5 3v10" />
  </svg>
);
