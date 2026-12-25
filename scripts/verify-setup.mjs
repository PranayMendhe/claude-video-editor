#!/usr/bin/env node
/**
 * Verifies that every tool the 5-step workflow depends on is installed and
 * working: Node, FFmpeg/ffprobe, Python3 (+ faster-whisper in .venv),
 * HyperFrames CLI (`doctor --json`), and Playwright Chromium.
 *
 * With `--clip <path>`, additionally runs a short end-to-end smoke test:
 * trims 3s of the given clip, transcribes it, renders a short HyperFrames
 * title beat, and screenshots a frame of it with Playwright.
 *
 * Usage: node scripts/verify-setup.mjs [--clip <path>]
 */
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { writeBeatComposition } from "../lib/hyperframes-template.mjs";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--clip") out.clip = argv[++i];
  }
  return out;
}

async function tryRun(label, cmd, args) {
  try {
    const { stdout } = await execFileAsync(cmd, args, { cwd: ROOT });
    return { label, ok: true, detail: stdout.trim().split("\n")[0] };
  } catch (err) {
    return { label, ok: false, detail: err.message.split("\n")[0] };
  }
}

async function pythonBin() {
  const venvPython = path.join(ROOT, ".venv", "bin", "python3");
  try {
    await fs.access(venvPython);
    return venvPython;
  } catch {
    return "python3";
  }
}

async function printTree(dir, prefix = "") {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    console.log(`${prefix}${entry.name}${entry.isDirectory() ? "/" : ""}`);
    if (entry.isDirectory()) {
      await printTree(path.join(dir, entry.name), `${prefix}  `);
    }
  }
}

async function checkTools() {
  const python = await pythonBin();
  const results = await Promise.all([
    tryRun("node", "node", ["--version"]),
    tryRun("ffmpeg", "ffmpeg", ["-version"]),
    tryRun("ffprobe", "ffprobe", ["-version"]),
    tryRun("python3", python, ["--version"]),
    tryRun("faster-whisper", python, ["-c", "import faster_whisper; print(faster_whisper.__name__)"]),
    tryRun("hyperframes --version", "npx", ["--yes", "hyperframes", "--version"]),
  ]);

  let doctor = null;
  try {
    const { stdout } = await execFileAsync("npx", ["--yes", "hyperframes", "doctor", "--json"], { cwd: ROOT });
    doctor = JSON.parse(stdout);
  } catch (err) {
    doctor = { error: err.message };
  }

  return { results, doctor };
}

async function runSmokeTest(clipPath) {
  const verifyDir = path.join(ROOT, "work", "_verify");
  await fs.rm(verifyDir, { recursive: true, force: true });
  await fs.mkdir(verifyDir, { recursive: true });

  console.log("\n==> Trimming 3s sample clip");
  const trimmedClip = path.join(verifyDir, "clip.mp4");
  await execFileAsync("ffmpeg", [
    "-y",
    "-i",
    clipPath,
    "-t",
    "3",
    "-c:v",
    "libx264",
    "-c:a",
    "aac",
    trimmedClip,
  ]);

  console.log("==> Transcribing sample clip");
  const python = await pythonBin();
  const transcriptPath = path.join(verifyDir, "transcript.json");
  let transcribeOk = true;
  try {
    await execFileAsync(python, [
      path.join(ROOT, "scripts", "transcribe.py"),
      "--input",
      trimmedClip,
      "--output",
      transcriptPath,
      "--model",
      "tiny",
      "--device",
      "cpu",
      "--compute-type",
      "int8",
    ]);
  } catch (err) {
    transcribeOk = false;
    console.error(`    transcription failed: ${err.message}`);
    if (err.stderr) console.error(`    stderr: ${err.stderr}`);
  }

  console.log("==> Rendering sample title beat");
  const beatDir = path.join(verifyDir, "beat");
  await writeBeatComposition(
    beatDir,
    { id: "verify-title", type: "title", line: "HyperFrames Verified", durationSec: 2 },
    {},
    {}
  );
  const beatOutput = path.join(verifyDir, "beat.mp4");
  let renderOk = true;
  try {
    await execFileAsync("npx", ["--yes", "hyperframes", "render", beatDir, "-o", beatOutput, "-f", "30", "-q", "draft"], {
      cwd: ROOT,
    });
  } catch (err) {
    renderOk = false;
    console.error(`    render failed: ${err.message}`);
    if (err.stderr) console.error(`    stderr: ${err.stderr}`);
  }

  console.log("==> Capturing a Playwright screenshot of the composition");
  let screenshotOk = true;
  let browser = null;
  try {
    const { chromium } = await import("playwright");
    browser = await chromium.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage"] });
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    await page.goto(`file://${path.join(beatDir, "index.html")}`, {
      waitUntil: "domcontentloaded",
      timeout: 15000,
    });
    await page.waitForFunction(() => Boolean(window.__timelines?.main), null, { timeout: 15000 });
    await page.evaluate(() => { window.__timelines.main.seek(0.5); });
    await page.screenshot({
      path: path.join(verifyDir, "frame.png"),
      animations: "disabled",
      timeout: 15000,
    });
  } catch (err) {
    screenshotOk = false;
    console.error(`    screenshot failed: ${err.message}`);
    if (err.stderr) console.error(`    stderr: ${err.stderr}`);
  } finally {
    if (browser) await browser.close();
  }

  return { renderOk, screenshotOk, transcribeOk, verifyDir };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  console.log("Claude Video Editor — setup verification\n");

  const { results, doctor } = await checkTools();
  for (const r of results) {
    console.log(`${r.ok ? "✔" : "✘"} ${r.label}: ${r.detail}`);
  }
  console.log(`\nhyperframes doctor --json:\n${JSON.stringify(doctor, null, 2)}`);

  let smoke = null;
  if (args.clip) {
    smoke = await runSmokeTest(path.resolve(args.clip));
    console.log(
      `\nSmoke test: transcribe=${smoke.transcribeOk ? "ok" : "failed"} render=${smoke.renderOk ? "ok" : "failed"} screenshot=${smoke.screenshotOk ? "ok" : "failed"}`
    );
    console.log(`\nwork/_verify/ contents:`);
    await printTree(smoke.verifyDir);
  }

  const toolsOk = results.every((r) => r.ok) && !doctor.error;
  const smokeOk = !smoke || (smoke.transcribeOk && smoke.renderOk && smoke.screenshotOk);
  if (!toolsOk || !smokeOk) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
