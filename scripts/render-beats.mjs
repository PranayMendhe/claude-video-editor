#!/usr/bin/env node
/**
 * Renders each beat in work/<slug>/storyboard.resolved.json via
 * `npx hyperframes render` into work/<slug>/cache/beats/<beatId>-<hash12>.mp4,
 * skipping cache hits on unchanged beats and updating
 * work/<slug>/cache/manifest.json.
 *
 * Usage:
 *   node scripts/render-beats.mjs <raw-clip-path | slug>
 *     [--fps 30] [--width 1920] [--height 1080] [--quality draft|looks|delivery]
 *     [--beat <beatId>] [--force]
 */
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { hashBeat, isCacheHit, readManifest, shortHash, updateManifestEntry, writeManifest } from "../lib/cache.mjs";
import { writeBeatComposition } from "../lib/hyperframes-template.mjs";
import { beatsCacheDir, manifestPath } from "../lib/slug.mjs";
import { resolveClip } from "./lib/resolve-clip.mjs";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function parseArgs(argv) {
  const out = { _: [], force: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--fps") out.fps = Number(argv[++i]);
    else if (a === "--width") out.width = Number(argv[++i]);
    else if (a === "--height") out.height = Number(argv[++i]);
    else if (a === "--quality") out.quality = argv[++i];
    else if (a === "--beat") out.beat = argv[++i];
    else if (a === "--force") out.force = true;
    else out._.push(a);
  }
  return out;
}

async function readJson(file) {
  return JSON.parse(await fs.readFile(file, "utf8"));
}

async function loadStyle(workDir, styleName) {
  const candidates =
    styleName && styleName !== "default"
      ? [path.join(ROOT, "references", `style.${styleName}.json`)]
      : [];
  candidates.push(path.join(ROOT, "references", "style.json"));
  for (const file of candidates) {
    try {
      return JSON.parse(await fs.readFile(file, "utf8"));
    } catch (err) {
      if (err.code !== "ENOENT") throw err;
    }
  }
  return {};
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { slug, workDir } = await resolveClip(ROOT, args._[0]);

  const resolvedPath = path.join(workDir, "storyboard.resolved.json");
  const storyboard = await readJson(resolvedPath);
  const style = await loadStyle(workDir, storyboard.style);
  if (args.width || args.height || args.fps) {
    style.canvas = { ...(style.canvas ?? {}), ...(args.width && { width: args.width }), ...(args.height && { height: args.height }), ...(args.fps && { fps: args.fps }) };
  }

  const cacheDir = beatsCacheDir(ROOT, slug);
  await fs.mkdir(cacheDir, { recursive: true });
  const manifestFile = manifestPath(ROOT, slug);
  let manifest = await readManifest(manifestFile);

  const renderOptions = {
    fps: args.fps ?? style.canvas?.fps ?? 30,
    width: args.width ?? style.canvas?.width ?? 1920,
    height: args.height ?? style.canvas?.height ?? 1080,
    quality: args.quality ?? "draft",
  };

  const beats = storyboard.beats.filter((b) => !args.beat || b.id === args.beat);
  if (!beats.length) throw new Error(`No beats matched${args.beat ? ` --beat ${args.beat}` : ""}.`);

  let rendered = 0;
  let skipped = 0;

  for (const beat of beats) {
    const hash = hashBeat(beat, renderOptions);
    const hash12 = shortHash(hash);
    const outputFile = path.join(cacheDir, `${beat.id}-${hash12}.mp4`);

    if (!args.force && isCacheHit(manifest, beat.id, hash)) {
      try {
        await fs.access(outputFile);
        console.log(`[cache hit] ${beat.id} -> ${path.basename(outputFile)}`);
        skipped++;
        continue;
      } catch {
        // Manifest says cached, but the file is gone; fall through and re-render.
      }
    }

    console.log(`[render]    ${beat.id} -> ${path.basename(outputFile)}`);
    const beatDir = path.join(cacheDir, `${beat.id}-src`);
    await writeBeatComposition(beatDir, beat, style, renderOptions);

    await execFileAsync("npx", [
      "--yes",
      "hyperframes",
      "render",
      beatDir,
      "-o",
      outputFile,
      "-f",
      String(renderOptions.fps),
      "-q",
      renderOptions.quality,
    ]);

    manifest = updateManifestEntry(manifest, beat.id, {
      hash,
      output: path.relative(workDir, outputFile),
      renderedAt: new Date().toISOString(),
      ...renderOptions,
    });
    rendered++;
  }

  await writeManifest(manifestFile, manifest);
  console.log(`\nRendered ${rendered} beat(s), skipped ${skipped} cache hit(s).`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
