/**
 * Shared "what video are we operating on" resolution for scripts/*.mjs.
 * Accepts either a path to a raw clip (first run of the pipeline) or a
 * bare slug (subsequent steps that only need work/<slug>/).
 */
import fs from "node:fs/promises";
import path from "node:path";

import { slugify, workDir as workDirFor } from "../../lib/slug.mjs";

async function fileExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function findRawClipForSlug(root, slug) {
  const rawDir = path.join(root, "raw");
  let entries = [];
  try {
    entries = await fs.readdir(rawDir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (slugify(entry.name) === slug) return path.join(rawDir, entry.name);
  }
  return null;
}

/**
 * @param {string} root repo root
 * @param {string} input raw clip path (absolute/relative) or a bare slug
 * @returns {Promise<{slug: string, sourcePath: string|null, workDir: string}>}
 */
export async function resolveClip(root, input) {
  if (!input) {
    throw new Error("Usage: provide a raw clip path or a slug as the first argument.");
  }

  const asPath = path.resolve(root, input);
  if (await fileExists(asPath)) {
    const stat = await fs.stat(asPath);
    if (stat.isFile()) {
      const slug = slugify(asPath);
      return { slug, sourcePath: asPath, workDir: workDirFor(root, slug) };
    }
  }

  const slug = slugify(input);
  const sourcePath = await findRawClipForSlug(root, slug);
  return { slug, sourcePath, workDir: workDirFor(root, slug) };
}
