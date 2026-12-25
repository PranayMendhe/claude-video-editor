#!/usr/bin/env node
/**
 * Stitches every rendered beat clip (in storyboard order) into
 * output/<slug>-final.mp4, normalizing codec/fps/resolution/audio across
 * beats first. Runs an ffprobe A/V sync check on every beat clip and on the
 * stitched output, writes work/<slug>/sync-report.json, and exits non-zero
 * if any check fails.
 *
 * Usage:
 *   node scripts/stitch.mjs <raw-clip-path | slug> [--fps 30] [--width 1920] [--height 1080]
 */
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { readManifest } from "../lib/cache.mjs";
import { checkAVSync, parseFfprobe } from "../lib/sync.mjs";
import { finalOutputPath, manifestPath } from "../lib/slug.mjs";
import { resolveClip } from "./lib/resolve-clip.mjs";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--fps") out.fps = Number(argv[++i]);
    else if (a === "--width") out.width = Number(argv[++i]);
    else if (a === "--height") out.height = Number(argv[++i]);
    else out._.push(a);
  }
  return out;
}

async function ffprobeJson(file) {
  const { stdout } = await execFileAsync("ffprobe", [
    "-v",
    "quiet",
    "-print_format",
    "json",
    "-show_format",
    "-show_streams",
    file,
  ]);
  return JSON.parse(stdout);
}

async function normalizeBeatClip(inputFile, outputFile, { fps, width, height }) {
  const info = parseFfprobe(await ffprobeJson(inputFile));
  const hasAudio = Boolean(info.audio);

  const args = ["-y", "-i", inputFile];
  if (!hasAudio) {
    args.push("-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000", "-shortest");
  }
  args.push(
    "-vf",
    `scale=${width}:${height},fps=${fps}`,
    "-map",
    "0:v:0",
    "-map",
    hasAudio ? "0:a:0" : "1:a:0",
    "-c:v",
    "libx264",
    "-c:a",
    "aac",
    "-ar",
    "48000",
    "-ac",
    "2",
    outputFile
  );
  await execFileAsync("ffmpeg", args);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { slug, workDir } = await resolveClip(ROOT, args._[0]);
  const fps = args.fps ?? 30;
  const width = args.width ?? 1920;
  const height = args.height ?? 1080;

  const storyboard = JSON.parse(await fs.readFile(path.join(workDir, "storyboard.resolved.json"), "utf8"));
  const manifest = await readManifest(manifestPath(ROOT, slug));

  const normalizedDir = path.join(workDir, "cache", "normalized");
  await fs.mkdir(normalizedDir, { recursive: true });

  const beatReports = [];
  const normalizedFiles = [];

  for (const beat of storyboard.beats) {
    const entry = manifest.beats?.[beat.id];
    if (!entry) throw new Error(`Beat "${beat.id}" has not been rendered yet. Run render-beats first.`);
    const beatClip = path.join(workDir, entry.output);

    const rawInfo = parseFfprobe(await ffprobeJson(beatClip));
    const beatCheck = checkAVSync(rawInfo, { maxDriftMs: 120, requireAudio: false });
    beatReports.push({ beatId: beat.id, file: path.relative(ROOT, beatClip), ...beatCheck });

    const normalizedFile = path.join(normalizedDir, `${beat.id}.mp4`);
    await normalizeBeatClip(beatClip, normalizedFile, { fps, width, height });
    normalizedFiles.push(normalizedFile);
  }

  const listFile = path.join(normalizedDir, "concat-list.txt");
  await fs.writeFile(listFile, normalizedFiles.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join("\n") + "\n", "utf8");

  const outputFile = finalOutputPath(ROOT, slug);
  await fs.mkdir(path.dirname(outputFile), { recursive: true });
  console.log(`Stitching ${normalizedFiles.length} beat(s) -> ${path.relative(ROOT, outputFile)}`);
  await execFileAsync("ffmpeg", [
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    listFile,
    "-c:v",
    "libx264",
    "-c:a",
    "aac",
    outputFile,
  ]);

  const finalInfo = parseFfprobe(await ffprobeJson(outputFile));
  const finalCheck = checkAVSync(finalInfo, { maxDriftMs: 150 });

  const report = {
    slug,
    beats: beatReports,
    final: { file: path.relative(ROOT, outputFile), ...finalCheck },
  };
  await fs.writeFile(path.join(workDir, "sync-report.json"), JSON.stringify(report, null, 2) + "\n", "utf8");

  const allOk = beatReports.every((b) => b.ok) && finalCheck.ok;
  if (!allOk) {
    console.error("Sync verification failed. See work/<slug>/sync-report.json for details.");
    process.exitCode = 1;
  } else {
    console.log(`Stitch complete and verified: duration=${finalCheck.duration}s drift=${finalCheck.driftMs}ms`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
