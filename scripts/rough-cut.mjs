#!/usr/bin/env node
/**
 * Builds work/<slug>/edl.json from work/<slug>/transcript.json and
 * generates work/<slug>/waveform.json (normalized audio amplitude peaks
 * extracted via FFmpeg) for the Studio waveform view.
 *
 * Usage:
 *   node scripts/rough-cut.mjs <raw-clip-path | slug> [--min-dead-air 0.6]
 */
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildEdl } from "../lib/edl.mjs";
import { resolveClip } from "./lib/resolve-clip.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--min-dead-air") out.minDeadAirSec = Number(argv[++i]);
    else if (a === "--points") out.points = Number(argv[++i]);
    else out._.push(a);
  }
  return out;
}

function extractWaveform(sourcePath, { points = 1200, sampleRate = 8000 } = {}) {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn("ffmpeg", [
      "-i",
      sourcePath,
      "-vn",
      "-ac",
      "1",
      "-ar",
      String(sampleRate),
      "-f",
      "s16le",
      "pipe:1",
    ]);
    const chunks = [];
    let stderr = "";
    ffmpeg.stdout.on("data", (d) => chunks.push(d));
    ffmpeg.stderr.on("data", (d) => {
      stderr += d;
    });
    ffmpeg.on("error", reject);
    ffmpeg.on("close", (code) => {
      if (code !== 0) return reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-500)}`));
      const buf = Buffer.concat(chunks);
      const sampleCount = Math.floor(buf.length / 2);
      if (sampleCount === 0) return resolve({ sampleRate, points: 0, durationSec: 0, peaks: [] });
      const samplesPerPoint = Math.max(1, Math.floor(sampleCount / points));
      const peaks = [];
      for (let i = 0; i < sampleCount; i += samplesPerPoint) {
        const end = Math.min(i + samplesPerPoint, sampleCount);
        let max = 0;
        for (let j = i; j < end; j++) {
          const abs = Math.abs(buf.readInt16LE(j * 2)) / 32768;
          if (abs > max) max = abs;
        }
        peaks.push(Math.round(max * 1000) / 1000);
      }
      resolve({ sampleRate, points: peaks.length, durationSec: round(sampleCount / sampleRate), peaks });
    });
  });
}

function round(n) {
  return Math.round(n * 1000) / 1000;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { slug, sourcePath, workDir } = await resolveClip(ROOT, args._[0]);

  const transcriptPath = path.join(workDir, "transcript.json");
  const transcript = JSON.parse(await fs.readFile(transcriptPath, "utf8"));

  const edl = buildEdl(transcript, { minDeadAirSec: args.minDeadAirSec });
  await fs.mkdir(workDir, { recursive: true });
  await fs.writeFile(path.join(workDir, "edl.json"), JSON.stringify({ slug, ...edl }, null, 2) + "\n", "utf8");
  console.log(`Wrote ${path.join("work", slug, "edl.json")} (${edl.summary.segmentCount} segments)`);

  if (sourcePath) {
    const waveform = await extractWaveform(sourcePath, { points: args.points });
    await fs.writeFile(path.join(workDir, "waveform.json"), JSON.stringify({ slug, ...waveform }, null, 2) + "\n", "utf8");
    console.log(`Wrote ${path.join("work", slug, "waveform.json")} (${waveform.points} points)`);
  } else {
    console.warn("No source clip resolved; skipping waveform extraction.");
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
