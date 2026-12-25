import os from "node:os";
import fs from "node:fs/promises";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  emptyManifest,
  hashBeat,
  invalidateManifestEntry,
  isCacheHit,
  readManifest,
  shortHash,
  stableStringify,
  updateManifestEntry,
  writeManifest,
} from "../lib/cache.mjs";

describe("hashBeat", () => {
  it("is deterministic for identical input regardless of key order", () => {
    const a = hashBeat({ id: "beat-1", line: "Hi" }, { fps: 30 });
    const b = hashBeat({ line: "Hi", id: "beat-1" }, { fps: 30 });
    expect(a).toBe(b);
  });

  it("changes when the beat definition changes", () => {
    const a = hashBeat({ id: "beat-1", line: "Hi" }, { fps: 30 });
    const b = hashBeat({ id: "beat-1", line: "Bye" }, { fps: 30 });
    expect(a).not.toBe(b);
  });

  it("changes when render options change", () => {
    const a = hashBeat({ id: "beat-1" }, { fps: 30 });
    const b = hashBeat({ id: "beat-1" }, { fps: 60 });
    expect(a).not.toBe(b);
  });
});

describe("shortHash", () => {
  it("truncates to the requested length", () => {
    expect(shortHash("abcdefgh1234", 8)).toBe("abcdefgh");
    expect(shortHash("abcdef")).toBe("abcdef");
  });
});

describe("stableStringify", () => {
  it("sorts object keys recursively", () => {
    expect(stableStringify({ b: 1, a: { d: 1, c: 2 } })).toBe('{"a":{"c":2,"d":1},"b":1}');
  });

  it("preserves array order", () => {
    expect(stableStringify({ a: [3, 1, 2] })).toBe('{"a":[3,1,2]}');
  });
});

describe("manifest read/write + cache lookup", () => {
  let dir;
  let manifestFile;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "cve-cache-"));
    manifestFile = path.join(dir, "cache", "manifest.json");
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("returns an empty manifest when the file doesn't exist", async () => {
    expect(await readManifest(manifestFile)).toEqual(emptyManifest());
  });

  it("round-trips through write + read", async () => {
    const manifest = updateManifestEntry(emptyManifest(), "beat-1", { hash: "abc", output: "beat-1-abc.mp4" });
    await writeManifest(manifestFile, manifest);
    const loaded = await readManifest(manifestFile);
    expect(loaded).toEqual(manifest);
  });

  it("detects cache hits and misses", () => {
    const manifest = updateManifestEntry(emptyManifest(), "beat-1", { hash: "abc" });
    expect(isCacheHit(manifest, "beat-1", "abc")).toBe(true);
    expect(isCacheHit(manifest, "beat-1", "xyz")).toBe(false);
    expect(isCacheHit(manifest, "beat-2", "abc")).toBe(false);
  });

  it("invalidates an entry without mutating the original manifest", () => {
    const manifest = updateManifestEntry(emptyManifest(), "beat-1", { hash: "abc" });
    const invalidated = invalidateManifestEntry(manifest, "beat-1");
    expect(invalidated.beats["beat-1"]).toBeUndefined();
    expect(manifest.beats["beat-1"]).toBeDefined();
  });
});
