import os from "node:os";
import fs from "node:fs/promises";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { renderBeatHtml, renderBeatManifest, writeBeatComposition } from "../lib/hyperframes-template.mjs";

const STYLE = {
  canvas: { width: 1280, height: 720, fps: 24 },
  palette: { ground: "#000", ink: "#fff", accent: "#f00", muted: "#888", captionBg: "#111" },
};

function expectContractCompliance(html) {
  expect(html).toContain('data-composition-id="main"');
  expect(html).toMatch(/<div\s+id="root"[^>]*data-start="0"/);
  expect(html).toMatch(/class="[^"]*\bclip\b[^"]*"/);
  expect(html).toContain('window.__timelines["main"] = tl;');
  expect(html).toContain("tl.seek(0);");
  expect(html).toContain('gsap.timeline({ paused: true })');
  expect(html).not.toContain("cdn.jsdelivr");
  expect(html).not.toMatch(/src="\//);
  expect(html).not.toContain("Date.now(");
  expect(html).not.toContain("Math.random(");
  expect(html).not.toMatch(/setTimeout|setInterval/);
  expect(html).not.toMatch(/repeat:\s*-1/);
}

describe("renderBeatHtml", () => {
  it("renders a contract-compliant title beat", () => {
    const html = renderBeatHtml({ id: "t1", type: "title", line: "Hello World", durationSec: 3 }, STYLE);
    expectContractCompliance(html);
    expect(html).toContain("Hello World");
    expect(html).toContain('data-width="1280"');
    expect(html).toContain('data-height="720"');
  });

  it("renders a contract-compliant talking-head beat with captions and lower third", () => {
    const html = renderBeatHtml(
      { id: "b1", type: "talking-head", line: "Hey everyone welcome", lowerThird: { name: "Jane", title: "Host" } },
      STYLE
    );
    expectContractCompliance(html);
    expect(html).toContain("caption-word");
    expect(html).toContain("Jane");
    expect(html).toContain("Host");
  });

  it("embeds a trimmed source clip with the required video attributes and never calls play/pause/seek", () => {
    const html = renderBeatHtml({ id: "b2", type: "talking-head", line: "Clip beat", sourceClip: "/tmp/clip.mp4" }, STYLE);
    expectContractCompliance(html);
    expect(html).toMatch(/<video[^>]*id="source-clip"[^>]*class="clip"[^>]*src="assets\/clip\.mp4"/);
    expect(html).toContain('data-has-audio="true"');
    expect(html).not.toMatch(/\.play\(\)|\.pause\(\)|\.currentTime\s*=/);
    expect(html).not.toContain("crossorigin");
  });

  it("renders a contract-compliant split beat", () => {
    const html = renderBeatHtml({ id: "s1", type: "split", visualNotes: "Demo footage" }, STYLE);
    expectContractCompliance(html);
    expect(html).toContain("Demo footage");
  });

  it("renders a contract-compliant broll beat", () => {
    const html = renderBeatHtml({ id: "r1", type: "broll", line: "Look at this" }, STYLE);
    expectContractCompliance(html);
    expect(html).toContain("Look at this");
  });

  it("escapes HTML in beat text to avoid markup injection", () => {
    const html = renderBeatHtml({ id: "t2", type: "title", line: "<script>alert(1)</script>" }, STYLE);
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("renderBeatManifest", () => {
  it("captures beat type, duration, and render options", () => {
    const manifest = renderBeatManifest({ id: "b1", type: "title", durationSec: 4 }, STYLE, { quality: "delivery" });
    expect(manifest).toMatchObject({ beatId: "b1", type: "title", durationSec: 4, width: 1280, height: 720, fps: 24, quality: "delivery" });
  });

  it("defaults duration to at least 0.5s", () => {
    const manifest = renderBeatManifest({ id: "b1", type: "title", durationSec: 0 }, STYLE, {});
    expect(manifest.durationSec).toBeGreaterThanOrEqual(0.5);
  });
});

describe("writeBeatComposition", () => {
  let dir;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "cve-beat-"));
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("writes index.html, hyperframes.json, and a gsap asset", async () => {
    await writeBeatComposition(dir, { id: "b1", type: "title", line: "Hi" }, STYLE, {});
    const html = await fs.readFile(path.join(dir, "index.html"), "utf8");
    const manifest = JSON.parse(await fs.readFile(path.join(dir, "hyperframes.json"), "utf8"));
    expectContractCompliance(html);
    expect(manifest.beatId).toBe("b1");
    await expect(fs.access(path.join(dir, "assets", "gsap.min.js"))).resolves.toBeUndefined();
  });

  it("copies a source clip into assets/clip.mp4 when provided", async () => {
    const fakeClip = path.join(dir, "fake-source.mp4");
    await fs.writeFile(fakeClip, "not really an mp4");
    await writeBeatComposition(path.join(dir, "beat"), { id: "b2", type: "talking-head", sourceClip: fakeClip }, STYLE, {});
    const copied = await fs.readFile(path.join(dir, "beat", "assets", "clip.mp4"), "utf8");
    expect(copied).toBe("not really an mp4");
  });
});
