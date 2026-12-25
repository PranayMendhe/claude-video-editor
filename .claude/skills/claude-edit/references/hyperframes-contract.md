# HyperFrames v0.10.70 contract

`lib/hyperframes-template.mjs` already generates compliant beat
compositions — read this only if you need to hand-edit a beat's
`index.html` (e.g. a one-off visual tweak the template doesn't cover).

## CLI

```bash
npx hyperframes --version
npx hyperframes doctor --json
npx hyperframes browser ensure
npx hyperframes check --json [DIR]
npx hyperframes render [DIR] -o <output.mp4> -f <fps> -q <draft|looks|delivery>
```

Always run `npx hyperframes check --json <beatDir>` after a manual edit and
before rendering — it catches contract violations before you burn render
time.

## HTML composition (`index.html` inside a beat directory)

- Root element:
  ```html
  <div id="root" data-composition-id="main" data-start="0" data-duration="<sec>" data-width="<w>" data-height="<h>">
  ```
- Timed elements inside root:
  ```html
  <div class="clip" data-start="0" data-duration="<sec>" data-track-index="0">...</div>
  ```
- A single **paused** GSAP timeline, registered after all tweens are added:
  ```html
  <script>
    const tl = gsap.timeline({ paused: true });
    // tweens...
    window.__timelines["main"] = tl;
    tl.seek(0);
  </script>
  ```
- No CDN script tag. Copy `gsap.min.js` into `assets/gsap.min.js` (it's a
  declared dependency in `package.json`) and load it with
  `<script src="assets/gsap.min.js"></script>`.
- **Determinism is mandatory**: no `Date.now()`, no unseeded `Math.random()`,
  no `setTimeout`/`setInterval`, no `repeat: -1`. The renderer seeks the
  paused timeline to arbitrary times and must get the same frame every time.
- Asset paths are relative with no leading slash: `assets/...`, never
  `/assets/...`.
- To embed a trimmed video clip, place it at `assets/clip.mp4` and reference
  it as:
  ```html
  <video id="source-clip" class="clip" data-start="0" data-duration="<sec>"
         data-track-index="0" data-has-audio="true" src="assets/clip.mp4"></video>
  ```
  Never call `.play()`, `.pause()`, or `.currentTime =` on it from JS, and
  never add `crossorigin` — the HyperFrames runtime owns playback/seeking of
  `class="clip"` media elements.

## Why this matters

HyperFrames renders by seeking the paused timeline frame-by-frame and
screenshotting each seek — any non-determinism (timers, unseeded randomness,
wall-clock reads) produces a different result on every render, breaking the
content-hash cache in `lib/cache.mjs` and `scripts/render-beats.mjs`.
