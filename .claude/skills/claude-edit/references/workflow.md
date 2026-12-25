# Workflow: step-by-step commands

All commands run from the repo root. `<clip>` is a path under `raw/` on the
first command you run for a video; every later command accepts either that
same path or the bare `<slug>` it resolved to (printed by each script).

## 0. Setup (once per machine)

```bash
bash scripts/setup.sh                # installs/verifies Node, FFmpeg, Python+faster-whisper, Playwright, HyperFrames
node scripts/verify-setup.mjs --clip raw/<any-clip>   # optional end-to-end smoke test
```

## 1. Transcribe

```bash
.venv/bin/python scripts/transcribe.py --input raw/<clip> --output work/<slug>/transcript.json --model small --device cpu --compute-type int8
```

Output: `work/<slug>/transcript.json` — word-level timestamps + segments.
If this is slow or inaccurate, try `--model base` or `--model tiny`.

## 2. Rough cut

```bash
npm run rough-cut -- raw/<clip>
```

Output: `work/<slug>/edl.json` (segments tagged `keep`/`cut`/`uncertain`,
reasons `dead-air`/`false-start`/`repeated-take`/`low-confidence`, and a
summary) and `work/<slug>/waveform.json` (amplitude peaks for the Studio
waveform view).

**Checkpoint:** run `npm run studio` and open the Rough Cut Review tab.
Let the creator drag segment edges, split/toggle keep-cut, restore/cut
individual words, then **Save EDL** and **Approve Rough Cut**.

```bash
npm run export-rough-cut -- <slug>
```

Output: `work/<slug>/rough-cut.mp4` and `work/<slug>/rough-cut-transcript.json`
(word timestamps remapped onto the gap-free rough-cut timeline). Exits
non-zero if the exported file fails A/V sync verification — check the ffmpeg
output and the kept segments before retrying.

## 3. Storyboard

Write `work/<slug>/storyboard.json` by hand (see `storyboard-prompt.md`), or
generate a starting point from the transcript:

```bash
npm run resolve-storyboard -- <slug> --init-sample --title "My Video"
```

Then (or whenever the storyboard changes):

```bash
npm run resolve-storyboard -- <slug>
```

Output: `work/<slug>/storyboard.resolved.json` with each beat's anchored
`sourceStart`/`sourceEnd`, trim carry-over applied, and a `warnings` array
for unresolved anchors or missing b-roll.

**Checkpoint:** fix any `unresolved-anchor` warnings by adjusting
`openingWords` to match the transcript more closely, and fill in `broll`
for any `missing-broll` warning, before rendering.

## 4. Render beats

```bash
npm run render-beats -- <slug> [--fps 30] [--width 1920] [--height 1080] [--quality draft|looks|delivery] [--beat <beatId>] [--force]
```

Renders each beat via `npx hyperframes render` into
`work/<slug>/cache/beats/<beatId>-<hash12>.mp4`. Beats whose content hash
(definition + render options) is unchanged are skipped — use `--force` to
re-render anyway, or `--beat <id>` to target one beat after a storyboard
tweak. Draft quality while iterating; switch to `--quality delivery` for the
final pass.

## 5. Stitch

```bash
npm run stitch -- <slug> [--fps 30] [--width 1920] [--height 1080]
```

Normalizes codec/fps/resolution/audio across all rendered beats, concatenates
them into `output/<slug>-final.mp4`, and writes
`work/<slug>/sync-report.json`. Exits non-zero if any beat or the final file
fails A/V sync verification — inspect the report before re-running.

**Checkpoint:** watch `output/<slug>-final.mp4` (Studio's Beats tab has a
"Play Final Stitched Video" button) before calling the edit done.

## Studio UI

```bash
npm run studio -- --port 4173
```

Open `http://localhost:4173`. Pick the project from the dropdown; switch
between the Rough Cut Review tab and the Beats/Timeline/Notes tab. All edits
made in Studio are persisted back to the same JSON files these scripts read
and write, so you can freely alternate between the CLI and the UI.
