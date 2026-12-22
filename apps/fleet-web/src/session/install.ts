// Whether the page asks to be added to the Home Screen before pairing (the Fleet View composite's D11; ux-wave's answer
// 3, docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M3): on an iPhone or iPad, in a Safari tab. A
// Home Screen app has storage of its own, so a pairing made in the tab is not the installed app's, which would then sign
// in by the passkey with a record it never wrote. That still works (D10's step 5), so the screen keeps a way on.
//
// iOS's WebKit says `navigator.standalone`: false in a tab, true in a Home Screen app; a Mac's Safari has no touch points.
export function asksToInstall(nav: { standalone?: boolean; maxTouchPoints: number }): boolean {
  return nav.standalone === false && nav.maxTouchPoints > 0;
}
