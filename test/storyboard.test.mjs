import { describe, expect, it } from "vitest";

import {
  anchorBeat,
  findExactAnchor,
  findFuzzyAnchor,
  findNormalizedAnchor,
  generateSampleStoryboard,
  resolveStoryboard,
} from "../lib/storyboard.mjs";

function transcriptFrom(sentence, startAt = 0) {
  const words = sentence.split(" ");
  let t = startAt;
  return words.map((word) => {
    const start = t;
    const end = t + 0.25;
    t = end + 0.05;
    return { word, start, end, probability: 0.95 };
  });
}

describe("findExactAnchor", () => {
  it("matches verbatim words including punctuation", () => {
    const words = transcriptFrom("Hey everyone, welcome back to the channel");
    const anchor = findExactAnchor(words, "Hey everyone, welcome");
    expect(anchor).toMatchObject({ method: "exact", startIndex: 0, endIndex: 2 });
  });

  it("returns null when the phrase isn't present", () => {
    const words = transcriptFrom("Hey everyone, welcome back");
    expect(findExactAnchor(words, "goodbye forever")).toBeNull();
  });
});

describe("findNormalizedAnchor", () => {
  it("matches case- and punctuation-insensitively", () => {
    const words = transcriptFrom("Hey everyone, welcome back");
    const anchor = findNormalizedAnchor(words, "hey EVERYONE welcome");
    expect(anchor).toMatchObject({ method: "normalized", startIndex: 0, endIndex: 2 });
  });
});

describe("findFuzzyAnchor", () => {
  it("tolerates a minor transcription slip", () => {
    const words = transcriptFrom("Hey everyone welcome back to the channel");
    const anchor = findFuzzyAnchor(words, "hey evryone wellcome");
    expect(anchor).not.toBeNull();
    expect(anchor.startIndex).toBe(0);
  });

  it("returns null when nothing is close enough", () => {
    const words = transcriptFrom("Hey everyone welcome back");
    expect(findFuzzyAnchor(words, "quantum thermodynamics equation")).toBeNull();
  });
});

describe("anchorBeat", () => {
  it("prefers exact over normalized over fuzzy", () => {
    const words = transcriptFrom("So today we are shipping a new feature");
    const anchor = anchorBeat(words, "So today we");
    expect(anchor.method).toBe("exact");
  });
});

describe("resolveStoryboard", () => {
  it("anchors beats, derives source ranges, and flags missing b-roll", () => {
    const words = transcriptFrom("Hey everyone welcome back today we are shipping a new feature");
    const transcript = { words };
    const storyboard = {
      slug: "demo",
      style: "default",
      beats: [
        { id: "beat-1", type: "talking-head", openingWords: "Hey everyone welcome", line: "Hey everyone welcome back" },
        { id: "beat-2", type: "broll", openingWords: "today we are", line: "today we are shipping", broll: [] },
      ],
    };

    const resolved = resolveStoryboard(storyboard, transcript);
    expect(resolved.beats[0].anchor.method).toBe("exact");
    expect(resolved.beats[0].sourceStart).toBe(0);
    expect(resolved.beats[1].missingBroll).toBe(true);
    expect(resolved.warnings).toContainEqual(
      expect.objectContaining({ beatId: "beat-2", type: "missing-broll" })
    );
  });

  it("flags an unresolved anchor without throwing", () => {
    const words = transcriptFrom("Hello world");
    const storyboard = { slug: "demo", beats: [{ id: "beat-1", type: "title", openingWords: "nonexistent phrase here" }] };
    const resolved = resolveStoryboard(storyboard, { words });
    expect(resolved.beats[0].anchor).toBeNull();
    expect(resolved.warnings[0]).toMatchObject({ beatId: "beat-1", type: "unresolved-anchor" });
  });

  it("carries a trim shortfall forward onto the next beat", () => {
    // Engineered out-of-order anchor times: beat-1's anchor starts after
    // beat-2's, producing a negative span that must be carried forward.
    const words = [
      { word: "alpha", start: 5, end: 5.3 },
      { word: "beta", start: 3, end: 3.3 },
    ];
    const storyboard = {
      slug: "demo",
      beats: [
        { id: "beat-1", type: "talking-head", openingWords: "alpha" },
        { id: "beat-2", type: "talking-head", openingWords: "beta", durationHint: 1 },
      ],
    };
    const resolved = resolveStoryboard(storyboard, { words });
    expect(resolved.beats[0].sourceStart).toBe(5);
    expect(resolved.beats[0].sourceEnd).toBe(5); // clamped to zero-length instead of negative
    expect(resolved.beats[0].trimCarryOverSec).toBe(2);
    expect(resolved.beats[1].sourceStart).toBe(1); // 3 - 2s carried-over shortfall
  });
});

describe("generateSampleStoryboard", () => {
  it("produces a title beat followed by chunked talking-head beats", () => {
    const words = transcriptFrom(Array.from({ length: 40 }, (_, i) => `word${i}`).join(" "));
    const sample = generateSampleStoryboard({ words }, { slug: "demo", chunkWords: 18, title: "Demo" });
    expect(sample.beats[0]).toMatchObject({ type: "title", line: "Demo" });
    expect(sample.beats.length).toBeGreaterThan(1);
    expect(sample.beats.slice(1).every((b) => b.type === "talking-head")).toBe(true);
  });
});
