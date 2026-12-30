# Subtext — Design System

**Reference:** `design/monochrome-canvas.html` and screenshots `design/desktop-graph.png`, `design/desktop-cast.png`, `design/mobile-graph.png`, `design/mobile-cast.png` (adapted from `design/reference/canvas-ref.png`).
**Character:** Editorial, calm, monochrome matte dark spatial workspace anchored by a single continuous `#1B1B1E` sculpted perimeter frame that physically merges into the left icon rail and bottom Ask dock around a recessed dot-grid canvas; must never look like frosted glassmorphism, neon/purple AI slop, cluttered enterprise dashboards, or decorative emoji-filled cards.

## Tokens
All tokens live in `apps/web/src/styles/tokens.css` as CSS custom properties; dark monochrome matte is the sole v1 theme.

### Colours
- Chassis / sculpted perimeter frame (`--chassis`): `#1B1B1E`
- Recessed dot-grid canvas (`--bg-canvas`): `#0B0B0C` with a dot grid that can be seen at a glance yet stays quiet (`#1E1E22` was too dark), part of the map on `S3`: it moves with it, spacing on screen about `16–32px` at every zoom
- Elevated surfaces: `--surface-1: #141416` (cards, inspector, pills), `--surface-2: #19191D` (nested panels, active segments), `--surface-3: #27272C` (hover & active icon pills)
- Borders: `--border-subtle: #242429`, `--border-default: #2D2D33`, `--border-strong: #4A4A52`, `--border-selected: #E5E5E7`
- Text: `--text-primary: #F4F4F5`, `--text-secondary: #A1A1AA`, `--text-muted: #71717A`
- Primary action fill: `--accent-solid: #F4F4F5` with `--accent-solid-text: #0B0B0C` (crisp monochrome high-contrast button)
- Semantic status dots (tiny `6px` indicators only, never large saturated fills): `--status-confirmed: #5E9E7E` (muted sage), `--status-inferred: #B8935A` (muted ochre), `--status-error: #C26464` (muted brick)

### Type Scale (6 sizes max)
- UI font: `'Inter', system-ui, -apple-system, sans-serif`
- Monospace font (episode tags `S01 E04`, timestamps, counts, tokens): `'JetBrains Mono', ui-monospace, monospace`
- Sizes: `11px` (meta, badges, edge pills), `12px` (secondary labels, lane headers, tabs), `13px` (body copy, node titles), `15px` (card headers, wordmark), `20px` (inspector/section title), `24px` (page header like `Cast & character look`)
- Weights: `400` body, `500` controls/labels, `600` headings/titles

### Spacing & Radius
- Spacing scale: `4px` base (`4, 8, 12, 16, 20, 24, 32`)
- Outer sculpted chassis thickness: `12px` desktop (`8px` mobile)
- Inner recessed canvas corner radius: `20px` desktop (`16px` mobile)
- Sculpted rail & dock outward radius: `18px` with `16px` crisp inline-SVG concave inverse-radius fillets
- Component radii: cards `10px`, inspector `12px`, segmented bar & pills `999px` (or `8px` for compact square buttons)
- Elevation: zero drop shadows and zero `backdrop-filter: blur`; rely strictly on tonal steps and `1px` hairline borders

### Motion
- Fast, crisp state transitions (`120ms ease-out` for hover/selection border & edge opacity; `180ms cubic-bezier(0.2, 0, 0, 1)` for mobile drawer slide)
- Respect `prefers-reduced-motion: reduce` (disable transitions and smooth pan animations)

## Components

- **SculptedFrame:** full-viewport `#1B1B1E` matte chassis wrapping the recessed `#0B0B0C` dot-grid canvas (`20px` inner corners), seamlessly fused with `IconRail` on the left (`S2–S7`) and `AskDock` at the bottom (`S3–S6`) via inline SVG `16px` concave fillets; collapses on `<768px` to an `8px` perimeter frame merging into the bottom `AskDock` + `MobileInspectBar`. Used on `S1–S7`.
- **TopBar:** left wordmark `Subtext.` + `SpaceSwitcher` dropdown (`Manage titles`); center `ProgressModePill` (spoiler dot, `< Not started / S01 E04 / Watched >` stepper, `Prepare | Debrief` segmented switch); right utility pills (`Research`, facts count, `Ask`, plus zoom controls on `S3` only). Used on `S2–S7`.
- **ViewTabs:** centered matte pill segmented bar (`Graph | Timeline | Cast | Subtext`) with inline monochrome count badge on `Cast`. Used on `S3–S6`.
- **IconRail:** `52px` wide sculpted left bezel tab (`#1B1B1E`) with `1.5px`-stroke monochrome SVG icons, active `#2A2A2F` rounded square indicator, and tooltip labels. Used on `S2–S7`.
- **GraphNodeCard:** `224px` wide matte `#141416` card (`1px solid #2D2D33`, `10px` radius); selected state `#E5E5E7` border; `Interpretation` variant uses `dashed` border; the outline tells the kind (character: rounded card with a round portrait; place or faction: square corners; turning point: cut corners; motif or subtext: strongly rounded); far out only the name is shown, bigger; character nodes display a `32×32` monochrome-treated TMDB portrait (`filter: grayscale(100%) contrast(1.06)`). Used on `S3`.
- **Lines and EdgePill:** solid line = confirmed, dashed = interpretation, arrow at the end; `11px` label on the line, as a pill (`#19191D`, `1px solid #2D2D33`) when lit, readable at rest when zoomed in, hidden far out; steps back (still readable) when an unrelated node is hovered/selected and illuminates to `#E5E5E7` when connected. Lines never run behind a card or on top of each other. Used on `S3`.
- **InspectorDrawer:** `320px` docked matte card on desktop (bottom slide-up sheet on mobile) holding entity badge, confidence dot, `ActorLookCard` (for characters), spoiler-gated `On screen` facts, `Subtext` inner panel with source credit, `Connected to` list, `Focus on canvas`, and `"Why does this matter?"`. Used on `S3`, `S5`.
- **CastCard:** matte `#141416` grid card pairing a `64×72` monochrome TMDB actor portrait with debut tag, character & actor names, `Visual recognition cues` block (with inline `Edit cue`), spoiler-safe summary, faction footer, and `Open in graph ↗`. Used on `S4`.
- **AskDock:** sculpted bottom `#1B1B1E` tab rising from the bottom bezel; shows canvas tool icons (`Pan`, `Filter`, `Edge labels`, `+ Add node`, `Reset layout`) + divider + `"Ask the graph: ..."` on `S3`, and compact `"Ask the graph: ..."` input only on `S4–S6`, with upward `AskAnswerPopover`. Used on `S3–S6`.
- **SpoilerCurtain:** dashed-border matte divider card explicitly marking locked post-progress episodes without leaking titles or plots. Used on `S5`.
- **KeyConfigRow:** settings card row with provider name, masked key indicator, curated model dropdown + custom model input, `Save`, `Test`, `Remove`, and inline status badge. Used on `S7`.

## Voice

Concise, editorial, and grounded — like sharp film-criticism margin notes, never chatty assistant filler or hype. Always separate observable plot ("On screen") from analytical meaning ("Subtext"), and state spoiler boundaries plainly.

- Example 1 (empty graph): `"No graph nodes yet for S01 E04. Run AI research up to this episode, connect MCP in Settings, or add your first node."`
- Example 2 (spoiler curtain): `"S01 E05–E09 hidden. Advance your progress marker when you watch them."`
