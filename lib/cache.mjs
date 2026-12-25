import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

/**
 * Deterministic content hash for a beat: depends only on the beat's own
 * definition plus the render options that affect pixels/audio, never on
 * wall-clock time or file mtimes, so identical inputs always cache-hit.
 */
export function hashBeat(beat, renderOptions = {}) {
  const payload = stableStringify({ beat, renderOptions });
  return crypto.createHash("sha256").update(payload).digest("hex");
}

/** First `len` hex chars of a hash, used in cached filenames (default 12). */
export function shortHash(hash, len = 12) {
  return String(hash).slice(0, len);
}

/** Deterministic JSON.stringify: object keys are sorted recursively. */
export function stableStringify(value) {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    return Object.keys(value)
      .sort()
      .reduce((acc, key) => {
        acc[key] = sortKeys(value[key]);
        return acc;
      }, {});
  }
  return value;
}

/** Read work/<slug>/cache/manifest.json, returning {} when absent. */
export async function readManifest(manifestFile) {
  try {
    const raw = await fs.readFile(manifestFile, "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : emptyManifest();
  } catch (err) {
    if (err.code === "ENOENT") return emptyManifest();
    throw err;
  }
}

export function emptyManifest() {
  return { beats: {} };
}

/** Write manifest atomically-ish (write then rename) with stable key order. */
export async function writeManifest(manifestFile, manifest) {
  await fs.mkdir(path.dirname(manifestFile), { recursive: true });
  const tmp = `${manifestFile}.tmp-${process.pid}`;
  await fs.writeFile(tmp, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  await fs.rename(tmp, manifestFile);
}

/** True when the manifest already has a fresh render for beatId+hash. */
export function isCacheHit(manifest, beatId, hash) {
  const entry = manifest?.beats?.[beatId];
  return Boolean(entry && entry.hash === hash);
}

/** Return a new manifest with beatId's entry replaced/inserted. */
export function updateManifestEntry(manifest, beatId, entry) {
  const next = {
    ...manifest,
    beats: { ...(manifest?.beats ?? {}) },
  };
  next.beats[beatId] = entry;
  return next;
}

/** Remove a beat's cache entry, e.g. when a beat is deleted from the storyboard. */
export function invalidateManifestEntry(manifest, beatId) {
  const next = { ...manifest, beats: { ...(manifest?.beats ?? {}) } };
  delete next.beats[beatId];
  return next;
}
