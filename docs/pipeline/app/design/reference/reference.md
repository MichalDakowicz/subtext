# Reference: Canvas UI (adapted monochrome, less glass)

Source image: `canvas-ref.png` (attached by user on 2026-12-28).
User direction: "canvas similar to this for ui, but more monochrome and less glass, also there should be a section for actors, taken from tmdb (i will provide you a key) to then explain also the characters with their look as a representation."

## Colours (adapted from reference to monochrome matte)
- Reference base: deep slate-navy `#111318` with subtle dot grid, translucent smoked-glass pills, and multicolour icon badges (amber, green, purple, blue).
- Subtext adaptation: true neutral charcoal-monochrome, no blue/purple tint and no frosted glass blur:
  - Canvas bg: `#0C0C0D` with crisp 1 px dot grid `#1E1E21` (20 px spacing).
  - Surfaces (cards, rail, inspector, dock): solid matte `#141416` and `#1A1A1D` (opaque or near-opaque, zero heavy backdrop blur).
  - Borders: 1 px hairline `#27272B`, active/selected card border `#E5E5E7` (crisp 1.5 px) or `#71717A`.
  - Text: primary `#F4F4F5`, secondary `#A1A1AA`, muted `#686870`.
  - Restraint on colour: keep chrome, icons, and cards monochrome (grayscale + subtle warm-stone or single muted semantic tint only for Confirmed vs Interpretation / Spoiler-gate states).

## Type
- Clean geometric sans (Inter / Geist / Plus Jakarta Sans) for UI, mono (`JetBrains Mono` / `IBM Plex Mono`) for episode markers (`S01E04`), counts, and timestamps.
- Title bar space name: 16–18 px semibold; lane headers: 12 px medium muted with right-aligned count; card title: 13–14 px semibold; card meta: 11–12 px muted; inspector title: 20 px semibold.

## Spacing & Radius
- **Continuous sculpted matte frame (signature structural move, matching `canvas-ref.png`):**
  - A single unified solid monochrome matte chassis/bezel (`#18181B`, ~`12–14 px` thick around all 4 viewport edges) frames the recessed `#0B0B0C` dot-grid canvas (which has `20 px` rounded inner corners).
  - **Controls are sculpted directly into this continuous frame with smooth concave (inverse-radius) fillets** — NOT floating detached boxes:
    - **Left bezel** widens inward mid-height (`~54 px` wide) with concave top & bottom fillets (`16 px`) to form the vertical icon rail as one seamless piece of the left border.
    - **Bottom bezel** rises upward at center (`~56 px` tall) with concave left & right fillets (`16 px`) to form the bottom Ask + tools dock as one seamless piece of the bottom border.
    - **Top & right bezels** form a clean continuous `~12–14 px` matte border around the canvas (with a subtle `1 px` `#26262A` inner highlight/hairline edge where bezel meets canvas, optional or pure tonal step).
- Card padding: 12–14 px, compact 2-line title + 1-line meta (`220–240 px` wide).
- Radii: inner canvas corners `20 px`, sculpted control tabs `16 px` outer + `16 px` concave fillets, cards `10 px`, inspector panel `12 px`; zero frosted glass blur or glow shadows.

## Component Shapes & Layout
- **Top bar:** sits cleanly inside the top of the recessed canvas: left = space wordmark + space/title switcher; center = status/spoiler-progress pill (episode marker + Prepare/Debrief toggle); right = compact matte controls (facts count, Ask toggle, zoom %).
- **Sub-header view tabs:** centered segmented bar (`Graph | Timeline | Cast | Subtext`).
- **Left slim icon rail (integrated into left bezel):** seamless `#18181B` inward tab of the left frame wall with concave top/bottom fillets, monochrome line icons + active `#2A2A2F` pill indicator.
- **Bottom Ask & tools dock (integrated into bottom bezel):** seamless `#18181B` upward tab of the bottom frame wall with concave left/right fillets, housing canvas tools on the left and `"Ask the graph: ..."` on the right.
- **Canvas:** structured lanes/columns with dashed curved connectors and tiny inline relationship pills (`allied with`, `betrayed`, `foreshadows`). Hover highlights connected edges; dashed card outline for unlinked/inferred nodes.
- **Right inspector card:** docked floating card (`300–340 px` wide) showing type tag, actor portrait + character look note (for characters), concise explanation + subtext, connected entities list with edge labels, and 1–2 action buttons (`Focus on canvas`, `Show subtext`).
- **Bottom command dock:** centered floating bar with canvas tool buttons on the left and `"Ask the graph: ..."` input on the right.

## What makes it work
- Calm, editorial dark spatial workspace where the graph breathes; the inspector and bottom ask bar stay lightweight and never bury the canvas.
- Making it more monochrome and matte removes the generic "AI glass" look and lets actor portraits (from TMDB) stand out cleanly as visual anchors for characters.
