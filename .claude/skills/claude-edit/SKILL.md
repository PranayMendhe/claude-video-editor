---
name: claude-edit
description: Edit a single raw talking-head/screen-recording clip into a polished short video using the 5-step local workflow (transcribe, rough cut, storyboard, render beats, stitch) built on faster-whisper, FFmpeg, and HyperFrames. Use this whenever the user gives a video clip and asks to "edit", "cut down", "turn into a short", or "make a reel from" it.
---

# claude-edit

Turn one raw clip in `raw/` into a finished, captioned short video in
`output/` by running the 5-step pipeline in this repo, pausing at human
checkpoints instead of silently publishing a cut the creator hasn't seen.

## Trigger

Invoke this skill when the user:
- Points at a video file (path or drag-in) and asks for an edit, rough cut, short, or reel.
- Runs `/claude-edit <path-to-clip>`.
- Asks to continue work on a clip already in `work/<slug>/`.

## Inputs

- A raw clip, somewhere under `raw/` (any video container FFmpeg can read).
- Optionally, a named style (`references/style.<name>.json`) to reuse a creator's established look. Defaults to `references/style.json`.
- Optionally, b-roll assets under `b-roll/` to reference from the storyboard.

## Per-video isolation

Every clip gets its own sandbox: `work/<slug>/`, where `<slug>` is the
clip's filename slugified (see `lib/slug.mjs`). Nothing under `raw/` is ever
modified. All intermediate artifacts, caches, and the EDL/storyboard live
inside that one directory, so multiple clips can be in flight without
interfering with each other.

## The 5 steps

Run each step with the corresponding npm script, passing the clip path (first
run) or just the slug (later steps). Read `references/workflow.md` for the
exact commands, expected outputs, and failure handling for each step.

1. **Transcribe** — `faster-whisper` produces `work/<slug>/transcript.json`
   with word-level timestamps (`scripts/transcribe.py`).
2. **Rough cut** — detect dead air, false starts, and repeated takes to build
   `work/<slug>/edl.json` (`npm run rough-cut`). 🛑 **Human checkpoint:**
   open Studio (`npm run studio`) and have the creator review/adjust the
   rough cut (waveform, transcript, keep/cut toggles) before exporting.
   Once approved, `npm run export-rough-cut` writes `rough-cut.mp4` +
   `rough-cut-transcript.json`.
3. **Storyboard** — author `work/<slug>/storyboard.json` (see
   `references/storyboard-prompt.md` for how to write beats), then
   `npm run resolve-storyboard` anchors each beat's opening words into the
   transcript and flags missing b-roll. 🛑 **Human checkpoint:** review
   `storyboard.resolved.json` (or the Beats tab in Studio) for anchor
   confidence and missing-footage warnings before rendering.
4. **Render beats** — `npm run render-beats` renders each beat through real
   HyperFrames (`lib/hyperframes-template.mjs` + `npx hyperframes render`),
   caching unchanged beats by content hash so edits only re-render what
   changed.
5. **Stitch** — `npm run stitch` normalizes and concatenates the rendered
   beats into `output/<slug>-final.mp4`, verifying A/V sync across every
   beat and the final file. 🛑 **Human checkpoint:** final review in Studio
   (or by eye) before calling the video done.

## Style-saving option

After a final review the creator likes, offer to snapshot the current
`references/style.json` as a named style (e.g.
`references/style.<creator-or-brand>.json`) so future `/claude-edit` runs for
that creator start from the same palette, typography, and caption look. Only
do this when asked — don't overwrite an existing named style without
confirmation.

## Human checkpoints — do not skip

Never auto-approve the rough cut, auto-finalize the storyboard, or ship the
final render without the user seeing it first. If the user explicitly asks
for a fully autonomous pass, still surface a summary (EDL stats, storyboard
warnings, sync report) so they can object before the next step runs.

## References

- `references/workflow.md` — exact command sequence, inputs/outputs, and
  recovery steps for each of the 5 steps.
- `references/storyboard-prompt.md` — how to write `storyboard.json` beats
  (types, opening-word anchors, visual/motion notes).
- `references/hyperframes-contract.md` — the HyperFrames v0.10.70 HTML/CLI
  contract beats must satisfy if you hand-edit a beat's `index.html`.
