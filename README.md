# Claude Video Editor

A local, free, open-source 5-step video-editing workflow for Claude Code:
transcribe → rough cut → storyboard → render beats → stitch. Built entirely
on [HyperFrames](https://hyperframes.heygen.com), `faster-whisper`, FFmpeg,
and Playwright — no cloud services, no paid APIs. Targets macOS (Apple
Silicon) and Linux. Tracked under Jira Epic SCRUM-97.

## Setup

Requires Node >= 22.19.

```bash
bash scripts/setup.sh
```

This is idempotent and safe to re-run — it never touches `raw/`. It
installs/verifies, per platform (macOS via Homebrew, Linux via
apt/dnf/pacman):

- Node >= 22.19
- FFmpeg / ffprobe
- Python 3 + a local `.venv` with `faster-whisper`
- npm dependencies (`npm install`)
- Playwright Chromium
- the HyperFrames render browser (`npx hyperframes browser ensure`)

Verify everything works (optionally with an end-to-end smoke test on a
sample clip):

```bash
node scripts/verify-setup.mjs
node scripts/verify-setup.mjs --clip raw/my-clip.mp4   # trims 3s, transcribes, renders, screenshots
```

## The 5-step pipeline

Drop a clip anywhere under `raw/`, then:

```bash
.venv/bin/python scripts/transcribe.py --input raw/my-clip.mp4 --output work/my-clip/transcript.json
npm run rough-cut -- raw/my-clip.mp4              # -> work/my-clip/edl.json, waveform.json
npm run export-rough-cut -- my-clip               # -> work/my-clip/rough-cut.mp4, rough-cut-transcript.json
npm run resolve-storyboard -- my-clip --init-sample --title "My Clip"
npm run render-beats -- my-clip                   # -> work/my-clip/cache/beats/*.mp4 (content-hash cached)
npm run stitch -- my-clip                         # -> output/my-clip-final.mp4
```

Every clip is isolated under `work/<slug>/`; nothing under `raw/` is ever
modified. See `.claude/skills/claude-edit/references/workflow.md` for the
full command reference, flags, and recovery steps for each script.

## Studio UI

```bash
npm run studio -- --port 4173
```

Open `http://localhost:4173`. Two modes:

- **Rough Cut Review** — synced video + waveform (kept/cut/uncertain
  shading, draggable edge handles), playhead scrubbing, Skip Cut Segments,
  Split at Playhead, Toggle Keep/Cut, per-word cut/restore, Undo/Redo, Save
  EDL, Approve Rough Cut, Export Rough Cut.
- **Beats, Timeline & Notes** — jump to any beat, preview its rendered clip
  or the final stitched video, see its opening-word anchor/line/notes/cache
  status, and keep timestamped review notes (auto-saved).

The server streams MP4s with HTTP Range support (required for `<video>`
seeking) and reads/writes the same JSON files the CLI scripts use, so the
UI and CLI can be used interchangeably.

## `/claude-edit` skill

`.claude/skills/claude-edit/SKILL.md` drives the whole pipeline from a
single prompt or `/claude-edit <path-to-clip>`. It runs all 5 steps, pauses
at three human checkpoints (rough cut approval, storyboard review, final
review) instead of auto-publishing, and can save a reviewed look as a named
style under `references/style.<name>.json` for reuse on future videos.

## Repository layout

```
lib/          pure, unit-tested modules (EDL, storyboard anchoring, cache, sync, HyperFrames templates, slugs)
scripts/      the 5-step CLI + Studio server
apps/studio/  the Studio UI (static HTML/CSS/JS, no build step)
schemas/      JSON Schema for storyboard.json
test/         Vitest unit tests for lib/
raw/          your source clips (gitignored)
work/<slug>/  per-video transcript/EDL/storyboard/cache (gitignored)
output/       finished videos (gitignored)
```

## Tests

```bash
npm test
```
