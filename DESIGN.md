# PADDIE design system

## Intent

A tool a developer can put in front of client data. Dense, quiet and predictable: figures carry the page, chrome recedes, and colour appears only when it means something.

## What the four references contributed

| Ref | Source screen | Taken | Left out |
|---|---|---|---|
| A | Marketing overview, warm grey | One divided band for headline figures; sidebar with nested sub-items; expandable rows that keep context; theme control | Orange accent; soft shadows on every block; uppercase table badges; social thumbnails |
| B | Trading terminal, white and blue | Table density and hairline row dividers; right-aligned figures; inline bars behind values; segmented controls | Icon-only navigation; three-column layout; many toolbar controls |
| C | AI analytics, black and violet | A real dark theme with stepped surfaces; large values with a clear delta; a plain date control; heatmap grid for cohorts | Glows, gradient cards, gauges, donut, AI narrative panels, very large type |
| D | Sales report, cream and crimson | Project name as the top-left switcher; wide centred search; comparison stated with its dates | Emoji chips, avatars, overlapping cards, hatched fills, two sidebars |

## Conflicts and how they were settled

| Question | Options | Chosen | Why |
|---|---|---|---|
| Headline figures | Separate cards (C) or one divided band (A) | Band | Values line up for comparison, less chrome per figure, and it avoids a card grid. Each cell still has value, change and sparkline. |
| Navigation | Icon rail (B), two sidebars (D), top tabs (C), one labelled sidebar (A) | One labelled sidebar | Fifteen sections need names. Icon rails make people guess, and top tabs do not fit. |
| Separation | Shadows (A, D) or borders (B) | 1px borders | Borders read the same in both themes; shadows vanish on dark. Shadow is kept for things that float. |
| Corners | 16 to 24px (A, C, D) or small (B) | 8px panels, 6px controls, 4px chips | Small radii keep dense tables tidy. |
| Accent | Orange (A), blue (B), violet (C), crimson (D) | Steel blue for controls, six hues for data | Buttons and focus stay one colour. Data is colour-coded so pages are easy to tell apart. |
| Change indicator | Filled pill (C, D) or coloured text (A) | Text with arrow | Six filled pills in a row would outshout the values. |
| Chart style | Gradient area (C) or plain line (A) | 2px line with a flat 8% fill | No decorative gradients. |
| Theme | Light (A, B, D) or dark (C) | Both, following the system | Each set of values is chosen separately, not inverted. |

## Colour

Tokens live in `apps/dashboard/src/app/tokens.css`. Components use the token names only.

| Role | Light | Dark |
|---|---|---|
| Page / panel | `#f3f4f6` / `#ffffff` | `#0e1014` / `#15181d` |
| Text 1, 2, 3 | `#171b21` `#454c57` `#5f6672` | `#e9ebee` `#bcc2cb` `#949ba7` |
| Accent | `#2f5da8` | `#80a7e3` |
| Positive / negative / warning | `#1c6e48` `#a93b39` `#7d5a06` | `#66c295` `#e88a85` `#d6ad54` |

Rules:

- One accent for controls: primary buttons, switches, links and focus rings.
- Data uses six validated hues. Each keeps one meaning wherever it appears:
  - Metrics: visitors violet, sessions blue, pageviews teal, bounce rate orange, session length rose, conversions gold.
  - Categories: channels, devices and main browsers have fixed hues. Unassigned is grey.
  - Sections: the sidebar icon and any chart without its own metric or category use the section's hue. Settings and Admin stay neutral.
- A container sets `--series`, and its sparklines, charts and table bars follow it. The mappings live in `apps/dashboard/src/lib/colors.ts`.
- Text and backgrounds stay neutral. Colour never fills a whole panel.
- Solid fills are used sparingly: headline change pills, status badges, the selected segment and a few rounded buttons.
- Projects show their favicon. Company logos for referrers, browsers and systems are fetched through `/logo/[id]`, from a fixed list of addresses.
- Comparison period: grey, dashed. It is context, not a second series.
- Semantic colours never stand alone. Changes carry an arrow and hidden "better" or "worse" text; ratings carry an icon and a word.
- A change is green when it is good, not when it is up. A falling bounce rate is green.
- Multi-series charts use six categorical colours in fixed order, with a legend and a table view.
- `tests/contrast.test.ts` holds text to 4.5:1 and graphics to 3:1 in both themes.

## Type

Inter, self-hosted by `next/font`. Sizes: 12, 13, 14, 16, 20 and 24px (the Realtime count alone is 48px). Weights 400, 500 and 600. Sentence case throughout.

Every number in tables and metric cells uses tabular figures. Large values are abbreviated (12.4k) with the exact value on hover. Exports always carry exact values.

## Space and layout

- 4px scale; 16px between panels, 16px inside them.
- Top bar 56px, sidebar 224px, content capped at 92rem.
- Order on every page: headline figures, then charts, then tables.
- Below 1024px the sidebar becomes a drawer. Wide tables scroll inside their panel.
- Half-width tables drop the Visitors column so no column is clipped.

## Components

| Component | Rules |
|---|---|
| Metric band | Label, value, change against the previous period (or last year), sparkline. The whole cell links to its report. |
| Chart panel | Title, range label, table toggle, PNG and CSV. Annotations are numbered and listed underneath. |
| Trend chart | The unfinished period is dotted and left out of sparklines, so a part-day does not look like a collapse. |
| Table | Sort by header, text filter, optional value filter, pagination, CSV. Row detail opens in a right drawer. |
| Loading | Skeletons shaped like the content. No spinners. |
| Empty | Says what is missing and what to do next. Projects with no events show the snippet with a copy button. |
| Destructive action | Confirmation; deleting data requires typing the project name. |

## Icons

Lucide only, through one `Icon` component: 16px, 1.75 stroke.

## Motion

250ms chart transitions and 150ms state changes. Nothing loops except the skeleton pulse. With reduced motion set, both CSS and chart animation are off.

## Keyboard

Skip link first; visible 2px focus ring everywhere; `/` or Cmd/Ctrl+K opens search; arrows and Enter in selectors; Shift+Enter pins a search result. Every chart has a table view, and drag-and-drop widgets also have move buttons.

## Copy

Plain verbs, no emoji, no exclamation marks. Demo and simulated data is labelled as such.
