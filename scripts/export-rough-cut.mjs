#!/usr/bin/env node
/**
 * Exports work/<slug>/rough-cut.mp4 from edl.json via an FFmpeg
 * trim/atrim + concat filter_complex, verifies it with ffprobe, and writes
 * work/<slug>/rough-cut-transcript.json with word timestamps remapped onto
 * the new (gap-free) rough-cut timeline.
 *
 * Usage:
 *   node scripts/export-rough-cut.mjs <raw-clip-path | slug>
 */
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { keptSegments, remapWordTimestamps } from "../lib/edl.mjs";
import { checkAVSync, parseFfprobe } from "../lib/sync.mjs";
import { resolveClip } from "./lib/resolve-clip.mjs";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function buildFilterComplex(segments) {
  const parts = [];
  segments.forEach((seg, i) => {
    parts.push(`[0:v]trim=start=${seg.start}:end=${seg.end},setpts=PTS-STARTPTS[v${i}]`);
    parts.push(`[0:a]atrim=start=${seg.start}:end=${seg.end},asetpts=PTS-STARTPTS[a${i}]`);
  });
  const concatInputs = segments.map((_, i) => `[v${i}][a${i}]`).join("");
  parts.push(`${concatInputs}concat=n=${segments.length}:v=1:a=1[outv][outa]`);
  return parts.join(";");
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

async function main() {
  const [clipArg] = process.argv.slice(2);
  const { slug, sourcePath, workDir } = await resolveClip(ROOT, clipArg);
  if (!sourcePath) throw new Error(`Could not locate a raw source clip for slug "${slug}" under raw/.`);

  const edl = JSON.parse(await fs.readFile(path.join(workDir, "edl.json"), "utf8"));
  const kept = keptSegments(edl);
  if (!kept.length) throw new Error("EDL has no kept segments; nothing to export.");

  const outputPath = path.join(workDir, "rough-cut.mp4");
  const filterComplex = buildFilterComplex(kept);

  console.log(`Exporting rough cut (${kept.length} segments) -> ${path.relative(ROOT, outputPath)}`);
  await execFileAsync("ffmpeg", [
    "-y",
    "-i",
    sourcePath,
    "-filter_complex",
    filterComplex,
    "-map",
    "[outv]",
    "-map",
    "[outa]",
    "-c:v",
    "libx264",
    "-c:a",
    "aac",
    outputPath,
  ]);

  console.log("Verifying export with ffprobe");
  const probeJson = await ffprobeJson(outputPath);
  const info = parseFfprobe(probeJson);
  const expectedDurationSec = kept.reduce((acc, s) => acc + (s.end - s.start), 0);
  const syncCheck = checkAVSync(info, { expectedDurationSec, maxDriftMs: 120, durationToleranceSec: 0.75 });

  if (!syncCheck.ok) {
    console.error("Rough-cut export failed verification:", syncCheck.reasons.join("; "));
    process.exitCode = 1;
  } else {
    console.log(`Rough cut verified: duration=${syncCheck.duration}s drift=${syncCheck.driftMs}ms`);
  }

  const transcript = JSON.parse(await fs.readFile(path.join(workDir, "transcript.json"), "utf8"));
  const remappedWords = remapWordTimestamps(transcript.words ?? [], kept);
  const roughCutTranscript = {
    ...transcript,
    duration: expectedDurationSec,
    words: remappedWords,
  };
  await fs.writeFile(
    path.join(workDir, "rough-cut-transcript.json"),
    JSON.stringify(roughCutTranscript, null, 2) + "\n",
    "utf8"
  );
  console.log(`Wrote ${path.join("work", slug, "rough-cut-transcript.json")} (${remappedWords.length} words)`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
