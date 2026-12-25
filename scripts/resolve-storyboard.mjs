#!/usr/bin/env node
/**
 * Resolves work/<slug>/storyboard.json against
 * work/<slug>/rough-cut-transcript.json (falling back to transcript.json)
 * -> work/<slug>/storyboard.resolved.json.
 *
 * Usage:
 *   node scripts/resolve-storyboard.mjs <raw-clip-path | slug>
 *   node scripts/resolve-storyboard.mjs <raw-clip-path | slug> --init-sample [--title "My Video"]
 */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { generateSampleStoryboard, resolveStoryboard } from "../lib/storyboard.mjs";
import { resolveClip } from "./lib/resolve-clip.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--init-sample") out.initSample = true;
    else if (a === "--title") out.title = argv[++i];
    else out._.push(a);
  }
  return out;
}

async function readJsonIfExists(file) {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { slug, workDir } = await resolveClip(ROOT, args._[0]);
  await fs.mkdir(workDir, { recursive: true });

  const roughCutTranscript = await readJsonIfExists(path.join(workDir, "rough-cut-transcript.json"));
  const transcript = roughCutTranscript ?? (await readJsonIfExists(path.join(workDir, "transcript.json")));
  if (!transcript) {
    throw new Error(`No transcript found for "${slug}". Run transcribe + rough-cut first.`);
  }

  const storyboardPath = path.join(workDir, "storyboard.json");
  let storyboard = await readJsonIfExists(storyboardPath);

  if (args.initSample || !storyboard) {
    storyboard = generateSampleStoryboard(transcript, { slug, title: args.title ?? slug });
    await fs.writeFile(storyboardPath, JSON.stringify(storyboard, null, 2) + "\n", "utf8");
    console.log(`Wrote starter storyboard -> ${path.join("work", slug, "storyboard.json")} (${storyboard.beats.length} beats)`);
  }

  const resolved = resolveStoryboard(storyboard, transcript);
  const resolvedPath = path.join(workDir, "storyboard.resolved.json");
  await fs.writeFile(resolvedPath, JSON.stringify(resolved, null, 2) + "\n", "utf8");
  console.log(`Wrote ${path.join("work", slug, "storyboard.resolved.json")} (${resolved.beats.length} beats)`);

  if (resolved.warnings.length) {
    console.warn(`\n${resolved.warnings.length} warning(s):`);
    for (const w of resolved.warnings) console.warn(`  - [${w.type}] ${w.message}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
