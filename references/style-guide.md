# Style Guide

`references/style.json` is the single source of visual truth consumed by
`lib/hyperframes-template.mjs` when it generates each beat's `index.html`.

## Fields

- `canvas` — render resolution (`width`, `height`) and frame rate (`fps`). Beats
  inherit this unless a beat overrides it in `storyboard.json`.
- `palette` — background (`ground`), text (`ink`), `accent`, `muted`, and
  `captionBg` colors used across title cards, lower-thirds, and captions.
- `typography` — font stacks and default sizes for titles, lower-thirds, and
  captions.
- `captions` — kinetic caption behavior: `position`, `bottomPadding`,
  `maxWords` per caption chunk, and `highlightColor` for the active word.
- `lowerThird` — default `name` / `title` text and placement for talking-head
  beats (can be overridden per beat in the storyboard).
- `transitions` — default beat-to-beat transition style and duration.

## Saving a project style

After a review pass in the Studio UI, you can "Save as style" to snapshot the
current `references/style.json` under a new name (e.g.
`references/style.acme-brand.json`). Future runs of `/claude-edit` can be
pointed at a saved style by name so a creator's look stays consistent across
videos.

## Editing by hand

The file is plain JSON — edit colors, fonts, or caption behavior directly and
re-run `npm run render-beats -- --force` to regenerate affected beats.
