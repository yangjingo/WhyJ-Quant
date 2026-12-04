# WhyJ Quant Design System

Updated: 2026-12-04

This is the visual specification for the website, CLI/TUI, Desktop, and generated reports. The website and shared Web workspace use the reading palette below. The native TUI and generated report renderers currently keep their own text defaults. The canonical workspace preview is captured from the updated website. Desktop installation and shortcut-icon acceptance remain separate release checks.

## 1. Visual Direction

The [product guide](./docs/prd.md#scope) defines two product forms: Desktop for Windows/macOS users and CLI/TUI for Linux professionals. Share visual semantics while adapting input, layout, shortcuts, and accessibility to each host. The Web UI is a shared implementation and development surface; the website is public presentation. Current Windows assets and screenshots do not establish macOS delivery or acceptance.

**A professional, uncluttered research workspace with warm black surfaces, neutral reading text, and gold headings, metrics, and controls.**

![Current warm workspace preview: JQ identity, Market research, Overview visible, red-up convention, synthetic demonstration data](./site/public/workspace-preview.png)

The preview above shows the website workspace with synthetic demonstration data, not a running Desktop or CLI session. The current brand mark is JQ.

The single current product preview is [workspace-preview.png](./site/public/workspace-preview.png), captured from the website's `#workspace` in English with Market research selected, Overview visible, and the red-up convention. README and presentation materials reuse that exact file. The website's translated, interactive, and responsive states may vary deliberately; they are not independently maintained mockups. Do not label the website preview as a CLI screenshot.

Prioritize the research answer, its evidence, and the next action. Keep chrome quiet. Use alignment and spacing to establish hierarchy before adding containers, borders, or color.

## 2. Design Foundation

Use Google's Material Design 3 as a vocabulary for roles and reusable decisions, adapted to this product's visual identity. This specification does not adopt the default Material palette, Android components, or dynamic wallpaper colors.

- **Color roles:** distinguish a surface, content placed on that surface, an action, and content placed on that action. Apply intended foreground/background pairs. See [Material color roles](https://m3.material.io/styles/color/roles).
- **Tokens:** name reusable decisions rather than copying hex values into each component. See [Material foundations](https://m3.material.io/foundations/).
- **Typography:** use a small set of display, headline, title, body, and label roles with product-specific fonts. See [Material theming](https://developer.android.com/develop/ui/compose/designsystems/material3) and [applying type](https://m3.material.io/styles/typography/applying-type).
- **Accessibility:** verify contrast, focus, labels, and input behavior in the implemented interface. See [Google's accessibility guidance](https://developer.android.com/guide/topics/ui/accessibility/apps).

Keep three levels of responsibility clear:

| Level | Example | Responsibility |
|---|---|---|
| Reference value | `ref.color.gold = #C99A2E` | A reusable palette value |
| Semantic role | `sys.color.primary = ref.color.gold` | What that value means in the interface |
| Component assignment | `button.primary.background = sys.color.primary` | Where a role is used |

These semantic names describe the design contract; the implementation uses the existing shared token names. The shared implementation owner remains [theme-colors.ts](./src/types/theme-colors.ts).

## 3. Color System

### Reference-derived palette

Keep the warm-black surfaces and use a neutral foreground for sustained reading. This follows the separate foreground and accent roles used by [Rosé Pine](https://github.com/rose-pine/neovim/blob/main/lua/rose-pine/palette.lua), [Tokyo Night](https://github.com/folke/tokyonight.nvim/blob/main/lua/tokyonight/colors/night.lua), and [Catppuccin](https://catppuccin.com/palette/).

| Reference color | Value | Visual purpose |
|---|---|---|
| Warm black | `#0C0C0C` | Continuous workspace background |
| Gold | `#C99A2E` | Brand identity, headings, metric labels, and active controls |
| Light gray | `#D5D8DE` | Body, code, and calculated or returned values |
| Steel blue | `#8FAFCC` | Underlined links in reading content |
| Warm gray | `#8F8A7B` | Supporting text |
| Quiet bronze-gray | `#8C856B` | Low-emphasis labels in the reference |
| Warm divider | `#3A362C` | Subtle separation |

Use gold on the brand, content headings, and metric labels. Session names and their list content use the light-gray text role even when selected. Display calculated and returned values in light gray. Market direction and operation status use their semantic colors. A surface change or outline identifies selected and keyboard-focused controls. Use light gray across long reading surfaces, with hierarchy set by weight and spacing. Underlined steel-blue links identify references in prose. Supporting metadata and idle or disabled controls use warm gray.

### Semantic roles

| Role | Value | Use |
|---|---|---|
| `surface` | `#0C0C0C` | Main canvas and terminal background |
| `surfaceContainer` | `#141312` | Quiet panels, menus, and input regions |
| `surfaceContainerHigh` | `#1C1B18` | Raised controls or overlays when separation is needed |
| `onSurface` | `#D5D8DE` | Ordinary text on dark surfaces |
| `readingText` | `#D5D8DE` | Long-form paragraphs, list items, table values, code, and bibliography text |
| `readingLink` | `#8FAFCC` | Underlined links within reading prose |
| `onSurfaceVariant` | `#8F8A7B` | Supporting text on the three surfaces above |
| `primary` | `#C99A2E` | JQ mark, content headings, metric labels, active controls, primary actions, and focus indicators |
| `onPrimary` | `#0C0C0C` | Text and icons on a gold fill |
| `primaryContainer` | `#2A2416` | Restrained selected or highlighted container |
| `onPrimaryContainer` | `#C99A2E` | Text inside that highlighted container |
| `outline` | `#817F77` | Control boundaries that must remain identifiable |
| `outlineVariant` | `#3A362C` | Decorative dividers and grouping rules |

The surface ladder, selection container, and role assignments adapt the reference to the product. Use the same gold across brand and interaction states.

### Pairing and contrast

Use at least 4.5:1 contrast for ordinary text and 3:1 for large text. Measure the actual size, weight, background, and state; Android `sp` values are not CSS pixels or terminal cells. Google documents these text-contrast thresholds in its [accessibility guidance](https://developer.android.com/guide/topics/ui/accessibility/apps#contrast).

Calculated against `surface` (`#0C0C0C`):

| Pair | Contrast |
|---|---|
| Light gray reading text / warm black | 13.70:1 |
| Steel-blue reading link / warm black | 8.54:1 |
| Gold / warm black, including dark text on a gold fill | 7.59:1 |
| Gold / selected container (`#2A2416`) | 5.98:1 |
| Supporting warm-gray text (`#8F8A7B`) / warm black | 5.67:1 |
| Decorative divider / warm black | 1.62:1 |

The decorative divider must not be the only cue for a control or an important boundary. On selected containers, use `onPrimaryContainer`; warm-gray text on `#2A2416` is only about 4.47:1 and is unsuitable for ordinary text. Avoid opacity-based dimming of essential copy.

### Market and status semantics

Use gold for brand identity and interaction. Market movement and operation status have their own semantic colors.

The reference's dark green (`#3D603A`) and dark red (`#713228`) have only about 2.73:1 and 2.04:1 contrast against its canvas. Preserve their restrained character through these more readable domain colors:

| Domain role | Target value | Meaning |
|---|---|---|
| `marketGreen` | `#75A26F` | Green side of the selected market convention |
| `marketRed` | `#D87565` | Red side of the selected market convention |
| `positive` | `#75A26F` | Successful operation or explicitly positive outcome |
| `negative` | `#D87565` | Failed operation or explicitly negative outcome |
| `neutral` | `#8F8A7B` | Flat movement or unavailable value, with distinct labels |

The adjusted green and red exceed 5.4:1 against all three ordinary surfaces. They are product extensions, not colors prescribed by Google or literal samples from the image.

`/config > Market Colors` selects one explicit convention for the entire workspace: `red-up` by default, or `green-up`. Map rise/fall roles through that setting; never switch conventions silently per instrument. Operation success/failure and risk semantics do not flip with market colors.

Keep signs, numbers, labels, and legends visible. Distinguish `0.00%` from `N/A` and `--`. Risk amounts must not become positive simply because they are unsigned. New reports capture the convention used at generation time; historical reports remain unchanged. Changing a visual preference must not trigger an unrelated data request.

## 4. Typography

Blog prose uses the light-gray `--reading-text` role. Headings use gold on screen and dark text in print. Mark key sentences with Markdown `**...**` or HTML `<strong>` so font weight conveys emphasis. References inherit the prose role and their annotations use the supporting role. Expanded tables use the same reading color as inline tables. Diagrams retain their label and data-series roles. Print uses `#222` for reading text and `#111` for links on white.

Use Geist Sans for website copy and graphical chrome. Use Geist Mono for commands, code, prices, dates, and aligned numbers. Keep fonts self-hosted and retain the [Geist license](./site/public/fonts/OFL-Geist.txt).

The roles follow Material's naming model; the values below are a compact WhyJ scale, not the default Roboto scale.

| Role | Size / line height | Weight | Use |
|---|---|---|---|
| Display | 56 / 64px | 700 | Website hero; reduce to fit narrow screens |
| Headline | 32 / 40px | 600 | Section titles |
| Title | 22 / 28px | 600 | Panel or report titles |
| Body | 16 / 24px | 400 | Reading text and explanations |
| Label | 14 / 20px | 600 | Controls and navigation |
| Supporting | 13 / 20px | 400 | Secondary metadata |
| Data / code | 14 / 20px | 400 | Monospaced values and commands |

Use tabular numbers and right alignment for comparable numeric columns. Keep units, currency, dates, and missing-value conventions explicit. Reading paragraphs should normally stay within 65 characters per line. Use weight and spacing before adding more colors. These choices follow [Material's typography guidance](https://m3.material.io/styles/typography/applying-type).

Terminal font family and physical size belong to the user's terminal. The Desktop host supplies its own terminal font controls. Pixel typography rules do not imply that the CLI can enforce fonts, line height, or rounded shapes. Preserve CJK-aware width calculations and allow localized content to wrap normally.

Use the reading and title roles in the shared Web workspace for conversation body, list text, table values, code, and Markdown headings. In the native TUI, conversation body, list text, ordinary tables, and code use its opaque reading token. Markdown headings and strong emphasis use the TUI heading token. Thinking content uses `#8F8A7B`, two-cell indentation, and paragraph spacing, including while streaming. Keep the active progress indicator visible without a separate Thinking heading. Avoid ANSI faint and pane opacity and preserve semantic market and error colors. The status bar uses a single regular-weight `◈` immediately before the model, aligned with the existing `◉` / `◫` pane and `›` composer symbols.

## 5. Layout, Shape, and Interaction

- Keep the research area primary, Overview secondary, and Composer reachable. On a narrow terminal, hide the secondary pane before sacrificing input or readable research text. The current TUI threshold is 78 columns; it is an implementation rule, not a Material breakpoint.
- In compact mode, keep the idle Composer at 5 rows; slash suggestions, multiline input and queued messages expand it to 8 rows, bounded by terminal height. Layout, hit testing and scroll limits use the same calculation.
- Use a spacing scale of `4, 8, 12, 16, 24, 32, 48, 80px` for graphical surfaces. In the CLI, budget rows and columns instead of translating pixels into cells.
- Prefer a continuous canvas, open sections, and a single quiet divider over repeated card borders. Leave working space without hiding useful content or creating artificial empty rows.
- Use square terminal/data regions, 4px compact controls, and up to 12px graphical overlays. Keep pill shapes for the website's primary call to action; do not turn every data region into a rounded card.
- Keep website navigation around 64px high and the Desktop utility bar around 48px. Maintain one clear brand group and stable alignment.
- Use a recognizable icon on its own when the action is clear in context. Give every icon-only control an accessible name and a tooltip. Keep visible text for content names, status messages, and actions that users would otherwise have to guess.
- Render shared workbench action and status icons in a 14 × 14 CSS px box with a 1 CSS px visible stroke. Size the interactive target independently. Use 44 × 44 CSS px for standard icon buttons.
- Use a visible 2px gold focus ring for text and form controls. Web icon controls in the banner, Composer, and Canvas use warm-gray glyphs at rest. Press, expanded, selected, and running states use gold. A keyboard focus underline makes focus visible. In forced-colors mode, use the system focus ring.
- Provide at least 44px graphical pointer targets where practical, and prefer 48px for touch. These are product target sizes, not a conversion of Android density-independent units.
- Keep motion functional: focus, opening, loading, and state feedback. Avoid moving logos, decorative market motion, and repeated entrance effects. Respect reduced-motion preferences.
- Make loading, empty, partial, stale, failed, and completed states explicit. Do not communicate them through color alone.

## Brand Rules

The full product name is **WhyJ Quant**. The mark is the compact **JQ** monogram. The product line is **Research before conviction.**

J sits inside Q and joins its short tail. Keep the approved geometry: a 64-unit viewBox; Q centered at `(31, 31)` with radius `19`; a `13 x 14` tail diagonal and a `3`-unit terminal horizontal. The monochrome, favicon, and application versions share the same geometry.

| Asset | Role |
|---|---|
| [logo-mark.svg](./docs/assets/logo-mark.svg) | Master JQ geometry |
| [logo-wordmark.svg](./docs/assets/logo-wordmark.svg) | Outlined Geist Semibold wordmark |
| [logo-lockup-dark.svg](./docs/assets/logo-lockup-dark.svg) / [logo-lockup-light.svg](./docs/assets/logo-lockup-light.svg) | Dark-background and light-background lockups |
| [logo-lockup-mono.svg](./docs/assets/logo-lockup-mono.svg) | Single-color lockup |
| [app-icon.svg](./docs/assets/app-icon.svg) | Application container source |
| [app-icon.ico](./docs/assets/app-icon.ico) | Seven Windows icon sizes, 16 through 256px |
| [icons/](./docs/assets/icons/) | PNG exports named `16x16.png` through `1024x1024.png` |
| [Asset preview](./docs/assets/index.html) | Actual exported variants and downloads |

Use lowercase kebab-case filenames based on asset role: `logo-mark` for the JQ symbol, `logo-wordmark` for the product name, `logo-lockup-{dark,light,mono}` for symbol-and-name combinations, and `app-icon` for the application container. The dark/light suffix identifies the intended background. Keep the nine raster exports as `icons/widthxheight.png`. The website owns its product preview at `site/public/workspace-preview.png`; do not store website screenshots in `docs/assets/`. The website retains the conventional public name `favicon.svg`, copied from `app-icon.svg`. Preserve the existing [ZCode naming reference](https://github.com/zai-org/ZCode/tree/main/public/logo/icons).

Use the same SVG in website and Desktop chrome. Terminal headers use the fixed-cell Unicode Braille raster in `src/tui/src/brand.ts`, a simplified 4×4-dot outline of the master SVG with an open center and a lower-right tail; loading copy uses the product name. The mark occupies 2 columns × 1 row, matching the original JQ text footprint. Product name and version share that row; the second header row is a divider. Fine logo details are necessarily reduced at this size. Unicode monospace glyph coverage is required (for example Consolas/Cascadia Mono); no Nerd Font, private-use glyph or image protocol is required. Hosts without Braille coverage should select a Unicode font; plain `JQ` is not an equivalent brand fallback. Verification uses xterm.js on Windows ConPTY; this evidence does not certify native Windows Terminal or every font. Retain the existing self-hosted Lucide family for interface controls. Do not reintroduce feather, W, or staircase alternatives as active brand marks.

## 6. Implementation and Verification

The [website tokens](./site/public/styles.css) and [workbench styles](./apps/web/src/styles/app.css) apply the roles below. The [shared theme](./src/types/theme-colors.ts) also supplies brand and market colors. Keep SVG masters and their PNG and Windows ICO exports aligned with the JQ geometry and colors.

| Area | Target roles |
|---|---|
| Canvas and panels | `#0C0C0C`, `#141312`, `#1C1B18` |
| Content headings, metric labels, brand, and active controls | `#C99A2E` |
| Session names, reading text, and values | `#D5D8DE` |
| Reading links | `#8FAFCC` |
| Supporting text and inactive controls | `#8F8A7B` |
| Decorative dividers | `#3A362C` |
| Domain green / red | `#75A26F` / `#D87565` |
| Current product preview | One website capture reused by README and slides |

Preserve semantic mappings and explicit market conventions. Generated reports use the report renderer's palette and saved reports retain their original bytes. The historical reference remains unchanged and is labeled as design input. Never create a second current palette in a report template or a client-specific patch.

Maintain the committed assets directly. When a master changes, update its SVG variants, website/Desktop copies, size-named PNGs, and Windows ICO together. Keep the PNG set only in `docs/assets/icons/`; Desktop consumes its committed `app-icon.ico` and `logo-mark.svg`. Builds use those files directly, without a separate brand-generation script. Verify both the color assignments and the rendered result.

For visual acceptance and subsequent changes, verify:

- Shared brand and market roles agree across graphical surfaces and exports.
- Reading text, numeric values, focused controls, and error states meet contrast requirements on their actual backgrounds.
- Small JQ icons remain recognizable at 16/24/32px in dark and light contexts.
- The website works on narrow screens and with keyboard navigation; CLI regions remain usable at small character-grid sizes.
- Desktop resource loading, window icons, and installer/shortcut icons are checked in the built application. A successful build is not installation proof.
- Synthetic illustrations and historical references remain labeled; they do not become evidence of live data, model performance, or deployment.
