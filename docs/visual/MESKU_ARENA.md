# Ravintola Mesku arena

Ravintola Mesku is a presentation-only, retro-style arena. Its backdrop is a 640x360 PNG rendered by the arena pipeline from `docs/visual/references/mesku/layout.tmj` (see that folder's README): an evening restaurant front with the name sign, warm windows, awnings, wall lamps, birches and a quiet paved fighting area that starts above the back row of fighters. It contains no imported photography or logos and, lacking a free photo, does not reproduce the real building. Mesku is a real business name; the owner stated on 2026-12-24 that it may be used. The owner's own photos would let the art be traced from the real place.

The Turenki railway station remains the default arena. In a retro build, use `/?arena=mesku` to select Mesku locally or `/online.html?arena=mesku` on the online presentation page. Online still requires a match server to connect; arena selection only changes the rendered background. Unknown arena IDs fall back to the station and replace the page subtitle with an explicit warning. Mesku has no classic variant, so a classic build also explains that it is showing the station instead.

The typed arena visual manifest contains art metadata only. Arena selection, backdrop loading and layer depth are presentation concerns; the manifest does not define simulation bounds, spawn locations, collision, input, scoring or item lifetime. Fighter animation keys, logical camera size, HUD DOM and simulation interfaces are unchanged.

## Verification

The `meskuArena.spec.ts` browser checks capture 640×360, 1280×720, 1920×1080 and 390×844 views, validate the asset request, inspect four distinct fighter alpha silhouettes and verify HUD contrast. The existing `retroScaleVisual.spec.ts` remains the responsive HUD and station visual regression gate. `artifacts/visual/mesku-*.png` are generated locally by Playwright and are git-ignored.
