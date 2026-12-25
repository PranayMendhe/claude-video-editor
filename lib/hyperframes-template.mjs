import fs from "node:fs/promises";
import path from "node:path";

/**
 * Generates HyperFrames v0.10.70-compliant `index.html` (+ a sidecar
 * `hyperframes.json` manifest) for a single storyboard beat.
 *
 * Contract (see .claude/skills/claude-edit/references/hyperframes-contract.md):
 *  - root: <div id="root" data-composition-id="main" data-start="0"
 *    data-duration="<sec>" data-width="<w>" data-height="<h>">
 *  - timed elements: class="clip" data-start data-duration data-track-index
 *  - a single paused GSAP timeline registered as window.__timelines["main"]
 *  - no Date.now(), unseeded Math.random(), timers, or repeat: -1
 *  - asset paths are relative ("assets/...") with no leading slash
 */

const DEFAULT_CANVAS = { width: 1920, height: 1080, fps: 30 };

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function canvasFor(style) {
  return { ...DEFAULT_CANVAS, ...(style?.canvas ?? {}) };
}

function paletteFor(style) {
  return {
    ground: "#0b0b0d",
    ink: "#f5f5f0",
    accent: "#ff5a36",
    muted: "#9a9aa5",
    captionBg: "#111114",
    ...(style?.palette ?? {}),
  };
}

function typographyFor(style) {
  return {
    fontDisplay: "Inter, sans-serif",
    fontMono: "monospace",
    titleSize: 96,
    lowerThirdSize: 44,
    captionSize: 52,
    ...(style?.typography ?? {}),
  };
}

function baseDocument({ width, height, head, body, scripts }) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=${width}, height=${height}" />
    <script src="assets/gsap.min.js"></script>
    <style>
      * { margin: 0; padding: 0; box-sizing: border-box; }
      html, body {
        margin: 0;
        width: ${width}px;
        height: ${height}px;
        overflow: hidden;
      }
      #root { width: 100%; height: 100%; position: relative; overflow: hidden; }
${head}
    </style>
  </head>
  <body>
${body}
    <script>
${scripts}
    </script>
  </body>
</html>
`;
}

function captionWordSpans(line, style) {
  const words = String(line ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return words
    .map((w, i) => `<span class="caption-word" data-index="${i}">${escapeHtml(w)}</span>`)
    .join(" ");
}

/** Build the GSAP timeline script shared by every beat type (paused, deterministic). */
function timelineScript(tweenLines) {
  return `      const tl = gsap.timeline({ paused: true });
${tweenLines.map((l) => `      ${l}`).join("\n")}
      window.__timelines = window.__timelines || {};
      window.__timelines["main"] = tl;
      tl.seek(0);`;
}

function titleBeatHtml(beat, style) {
  const { width, height } = canvasFor(style);
  const palette = paletteFor(style);
  const typography = typographyFor(style);
  const duration = beatDuration(beat);

  const head = `      #root {
        background: ${palette.ground};
        display: flex;
        align-items: center;
        justify-content: center;
        font-family: ${typography.fontDisplay};
      }
      #title {
        color: ${palette.ink};
        font-size: ${typography.titleSize}px;
        font-weight: 700;
        letter-spacing: -0.02em;
        text-align: center;
        max-width: 85%;
        opacity: 0;
      }`;

  const body = `    <div id="root" data-composition-id="main" data-start="0" data-duration="${duration}" data-width="${width}" data-height="${height}">
      <h1 id="title" class="clip" data-start="0" data-duration="${duration}" data-track-index="0">${escapeHtml(beat.line ?? beat.title ?? "")}</h1>
    </div>`;

  const scripts = timelineScript([
    `tl.fromTo("#title", { opacity: 0, y: 24 }, { opacity: 1, y: 0, duration: 0.5, ease: "power3.out" }, 0);`,
    `tl.to("#title", { opacity: 0, duration: 0.3, ease: "power2.in" }, ${Math.max(duration - 0.3, 0.2)});`,
  ]);

  return baseDocument({ width, height, head, body, scripts });
}

function talkingHeadBeatHtml(beat, style) {
  const { width, height } = canvasFor(style);
  const palette = paletteFor(style);
  const typography = typographyFor(style);
  const captions = { position: "bottom", bottomPadding: 180, highlightColor: palette.accent, ...(style?.captions ?? {}) };
  const lowerThird = { position: "bottom-left", margin: 96, ...(style?.lowerThird ?? {}) };
  const duration = beatDuration(beat);
  const hasClip = Boolean(beat.sourceClip);
  const showLowerThird = Boolean(beat.lowerThird?.name || beat.lowerThird?.title);

  const head = `      #root { background: ${palette.ground}; font-family: ${typography.fontDisplay}; }
      #source-clip, #freeze-frame {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        object-fit: cover;
      }
      .caption-box {
        position: absolute;
        left: 50%;
        bottom: ${captions.bottomPadding}px;
        transform: translateX(-50%);
        max-width: 80%;
        background: ${palette.captionBg}cc;
        padding: 16px 32px;
        border-radius: 20px;
        display: flex;
        justify-content: center;
        opacity: 0;
      }
      .caption-text {
        color: ${palette.ink};
        font-size: ${typography.captionSize}px;
        font-weight: 700;
        text-align: center;
        line-height: 1.2;
      }
      .caption-word { margin: 0 6px; }
      .caption-word.active { color: ${captions.highlightColor}; }
      .lower-third {
        position: absolute;
        left: ${lowerThird.margin}px;
        bottom: ${lowerThird.margin}px;
        color: ${palette.ink};
        font-family: ${typography.fontDisplay};
        opacity: 0;
      }
      .lower-third .name { font-size: ${typography.lowerThirdSize}px; font-weight: 700; }
      .lower-third .title { font-size: ${Math.round(typography.lowerThirdSize * 0.55)}px; color: ${palette.muted}; }`;

  const videoTag = hasClip
    ? `      <video id="source-clip" class="clip" data-start="0" data-duration="${duration}" data-track-index="0" data-has-audio="true" src="assets/clip.mp4"></video>`
    : `      <div id="freeze-frame" class="clip" data-start="0" data-duration="${duration}" data-track-index="0" style="background: ${palette.ground};"></div>`;

  const lowerThirdTag = showLowerThird
    ? `
      <div id="lower-third" class="lower-third clip" data-start="0.2" data-duration="${Math.max(duration - 0.2, 0.2)}" data-track-index="2">
        <div class="name">${escapeHtml(beat.lowerThird?.name ?? "")}</div>
        <div class="title">${escapeHtml(beat.lowerThird?.title ?? "")}</div>
      </div>`
    : "";

  const body = `    <div id="root" data-composition-id="main" data-start="0" data-duration="${duration}" data-width="${width}" data-height="${height}">
${videoTag}
      <div id="caption-box" class="caption-box clip" data-start="0" data-duration="${duration}" data-track-index="1">
        <div id="caption-text" class="caption-text">${captionWordSpans(beat.line, style)}</div>
      </div>${lowerThirdTag}
    </div>`;

  const scripts = timelineScript([
    `tl.fromTo("#caption-box", { opacity: 0 }, { opacity: 1, duration: 0.2, ease: "power2.out" }, 0);`,
    showLowerThird
      ? `tl.fromTo("#lower-third", { opacity: 0, x: -16 }, { opacity: 1, x: 0, duration: 0.3, ease: "power3.out" }, 0.2);`
      : `// no lower third for this beat`,
  ]);

  return baseDocument({ width, height, head, body, scripts });
}

function splitBeatHtml(beat, style) {
  const { width, height } = canvasFor(style);
  const palette = paletteFor(style);
  const typography = typographyFor(style);
  const duration = beatDuration(beat);

  const head = `      #root { background: ${palette.ground}; display: flex; font-family: ${typography.fontDisplay}; }
      .split-pane { width: 50%; height: 100%; position: relative; overflow: hidden; opacity: 0; }
      #pane-left { background: ${palette.ground}; }
      #pane-right { background: ${palette.muted}22; display: flex; align-items: center; justify-content: center; }
      #pane-right-label {
        color: ${palette.ink};
        font-size: ${Math.round(typography.titleSize * 0.4)}px;
        text-align: center;
        padding: 40px;
      }`;

  const body = `    <div id="root" data-composition-id="main" data-start="0" data-duration="${duration}" data-width="${width}" data-height="${height}">
      <div id="pane-left" class="split-pane clip" data-start="0" data-duration="${duration}" data-track-index="0"></div>
      <div id="pane-right" class="split-pane clip" data-start="0" data-duration="${duration}" data-track-index="1">
        <div id="pane-right-label">${escapeHtml(beat.visualNotes ?? "B-roll")}</div>
      </div>
    </div>`;

  const scripts = timelineScript([
    `tl.fromTo("#pane-left", { opacity: 0, x: -20 }, { opacity: 1, x: 0, duration: 0.4, ease: "power3.out" }, 0);`,
    `tl.fromTo("#pane-right", { opacity: 0, x: 20 }, { opacity: 1, x: 0, duration: 0.4, ease: "power3.out" }, 0);`,
  ]);

  return baseDocument({ width, height, head, body, scripts });
}

function brollBeatHtml(beat, style) {
  const { width, height } = canvasFor(style);
  const palette = paletteFor(style);
  const typography = typographyFor(style);
  const duration = beatDuration(beat);

  const head = `      #root { background: ${palette.ground}; font-family: ${typography.fontDisplay}; }
      #broll-frame { position: absolute; inset: 0; width: 100%; height: 100%; background: ${palette.muted}33; opacity: 0; }
      #broll-caption {
        position: absolute;
        left: 64px;
        bottom: 64px;
        color: ${palette.ink};
        font-size: ${Math.round(typography.captionSize * 0.7)}px;
        opacity: 0;
      }`;

  const body = `    <div id="root" data-composition-id="main" data-start="0" data-duration="${duration}" data-width="${width}" data-height="${height}">
      <div id="broll-frame" class="clip" data-start="0" data-duration="${duration}" data-track-index="0"></div>
      <div id="broll-caption" class="clip" data-start="0" data-duration="${duration}" data-track-index="1">${escapeHtml(beat.line ?? "")}</div>
    </div>`;

  const scripts = timelineScript([
    `tl.fromTo("#broll-frame", { opacity: 0, scale: 1.05 }, { opacity: 1, scale: 1, duration: 0.5, ease: "power2.out" }, 0);`,
    `tl.fromTo("#broll-caption", { opacity: 0 }, { opacity: 1, duration: 0.3, ease: "power2.out" }, 0.1);`,
  ]);

  return baseDocument({ width, height, head, body, scripts });
}

function beatDuration(beat) {
  const d = Number(beat.durationSec ?? beat.durationHint ?? 3);
  return Math.max(round(d), 0.5);
}

/** Render the `index.html` string for a beat. Pure function, no filesystem access. */
export function renderBeatHtml(beat, style = {}) {
  switch (beat?.type) {
    case "title":
      return titleBeatHtml(beat, style);
    case "split":
      return splitBeatHtml(beat, style);
    case "broll":
      return brollBeatHtml(beat, style);
    case "talking-head":
    default:
      return talkingHeadBeatHtml(beat, style);
  }
}

/** Sidecar hyperframes.json manifest: our own render bookkeeping for this beat. */
export function renderBeatManifest(beat, style = {}, options = {}) {
  const canvas = canvasFor(style);
  return {
    beatId: beat.id,
    type: beat.type ?? "talking-head",
    durationSec: beatDuration(beat),
    width: options.width ?? canvas.width,
    height: options.height ?? canvas.height,
    fps: options.fps ?? canvas.fps,
    quality: options.quality ?? "draft",
    hasSourceClip: Boolean(beat.sourceClip),
  };
}

/**
 * Write a beat's full composition directory: index.html, hyperframes.json,
 * assets/gsap.min.js (copied from the installed gsap package so the
 * composition never depends on a CDN), and assets/clip.mp4 when the beat
 * references a trimmed source clip.
 */
export async function writeBeatComposition(beatDir, beat, style = {}, options = {}) {
  await fs.mkdir(path.join(beatDir, "assets"), { recursive: true });

  const html = renderBeatHtml(beat, style);
  const manifest = renderBeatManifest(beat, style, options);

  await fs.writeFile(path.join(beatDir, "index.html"), html, "utf8");
  await fs.writeFile(path.join(beatDir, "hyperframes.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");
  await copyGsap(beatDir, options);

  if (beat.sourceClip) {
    await fs.copyFile(beat.sourceClip, path.join(beatDir, "assets", "clip.mp4"));
  }

  return { html, manifest };
}

async function copyGsap(beatDir, options = {}) {
  const gsapSrc = options.gsapMinJsPath ?? path.join(process.cwd(), "node_modules", "gsap", "dist", "gsap.min.js");
  const dest = path.join(beatDir, "assets", "gsap.min.js");
  try {
    await fs.copyFile(gsapSrc, dest);
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
    // Fall back to an empty stub only if gsap isn't installed yet (e.g. pre-`npm install`).
    await fs.writeFile(dest, "// gsap not found at build time\n", "utf8");
  }
}

function round(n) {
  return Math.round(n * 1000) / 1000;
}
