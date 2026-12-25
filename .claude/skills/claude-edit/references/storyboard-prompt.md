# Writing `storyboard.json`

A storyboard is an ordered list of **beats** — the visual treatment for each
chunk of the rough-cut's spoken content. It must validate against
`schemas/storyboard.schema.json`.

```json
{
  "slug": "my-clip",
  "style": "default",
  "beats": [
    { "id": "beat-title", "type": "title", "openingWords": "", "line": "The Hook", "durationHint": 2.5 },
    { "id": "beat-1", "type": "talking-head", "openingWords": "so today we're", "line": "So today we're shipping a new feature.", "visualNotes": "Talking head, kinetic captions.", "motionNotes": "Captions pop in word-by-word." },
    { "id": "beat-2", "type": "split", "openingWords": "here's what it", "line": "Here's what it looks like.", "broll": ["b-roll/screen-demo.mp4"] }
  ]
}
```

## Beat types

- **title** — a text-only title card. No spoken anchor is required; use
  `durationHint` to set how long it holds.
- **talking-head** — the default. A trimmed clip of the speaker (set
  `sourceClip` once you've cut it) with kinetic captions, optionally a
  `lowerThird: { name, title }`.
- **split** — two panes: the speaker on one side, a labelled b-roll
  placeholder on the other. Needs non-empty `broll`.
- **broll** — full-bleed b-roll with a caption. Needs non-empty `broll`.

## Opening-word anchoring

`openingWords` is how a beat finds its place in the transcript — give the
**first 3-6 words actually spoken** at the start of this beat, copied as
closely as possible from the transcript text. `lib/storyboard.mjs` tries, in
order:

1. **Exact** match (verbatim words, including punctuation).
2. **Normalized** match (case/punctuation-insensitive).
3. **Fuzzy** sliding-window match (tolerates one dropped/extra filler word
   or a minor transcription slip).

If none match, the beat is flagged `unresolved-anchor` in
`storyboard.resolved.json` — fix by quoting the transcript more exactly
(check `work/<slug>/rough-cut-transcript.json` for the authoritative text and
timestamps the storyboard resolves against).

## Beat duration and trim carry-over

A beat's end is normally the next beat's anchor start. If a beat's own
anchor is *after* where the previous beat's span would have ended (e.g. a
cut was moved around), the shortfall carries over and shortens the next
beat automatically (`trimCarryOverSec` on the resolved beat) — you don't
need to account for this by hand.

## Style

Leave `style: "default"` to use `references/style.json`, or name a saved
style (`references/style.<name>.json`) to reuse a creator's established
palette/typography/caption look.
