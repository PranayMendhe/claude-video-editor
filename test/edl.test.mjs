import { describe, expect, it } from "vitest";

import {
  buildEdl,
  detectDeadAir,
  detectFalseStarts,
  detectRepeatedTakes,
  flagUncertainCuts,
  keptSegments,
  remapWordTimestamps,
  summarizeEdl,
} from "../lib/edl.mjs";

function w(word, start, end, probability = 0.95) {
  return { word, start, end, probability };
}

describe("detectDeadAir", () => {
  it("flags a leading silence before the first word", () => {
    const words = [w("Hi", 1.0, 1.2)];
    const gaps = detectDeadAir(words, { minDeadAirSec: 0.6 });
    expect(gaps).toEqual([{ start: 0, end: 1.0, reason: "dead-air" }]);
  });

  it("flags gaps between words at or above the threshold", () => {
    const words = [w("Hi", 0, 0.2), w("there", 2.0, 2.3)];
    const gaps = detectDeadAir(words, { minDeadAirSec: 0.6 });
    expect(gaps).toEqual([{ start: 0.2, end: 2.0, reason: "dead-air" }]);
  });

  it("ignores gaps below the threshold", () => {
    const words = [w("Hi", 0, 0.2), w("there", 0.4, 0.6)];
    expect(detectDeadAir(words, { minDeadAirSec: 0.6 })).toEqual([]);
  });

  it("returns [] for an empty transcript", () => {
    expect(detectDeadAir([])).toEqual([]);
  });
});

describe("detectRepeatedTakes", () => {
  it("finds a restarted phrase and points at the later take", () => {
    const words = [
      w("so", 3.0, 3.2),
      w("today", 3.25, 3.5),
      w("we", 3.55, 3.7),
      w("are", 3.75, 3.9),
      w("so", 5.0, 5.2),
      w("today", 5.25, 5.5),
      w("we", 5.55, 5.7),
      w("ship.", 5.75, 6.0),
    ];
    const hits = detectRepeatedTakes(words);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ start: 3.0, end: 3.9, reason: "repeated-take" });
    expect(hits[0].supersededBy.start).toBe(5.0);
  });

  it("does not false-positive on distinct speech", () => {
    const words = [w("hey", 0, 0.2), w("everyone", 0.25, 0.6), w("welcome", 0.65, 0.9), w("back", 0.95, 1.1)];
    expect(detectRepeatedTakes(words)).toEqual([]);
  });
});

describe("detectFalseStarts", () => {
  it("flags a short aborted run followed by a pause and more speech", () => {
    const words = [w("Hey", 0, 0.2), w("everyone,", 0.25, 0.6), w("so", 3.0, 3.2), w("today", 3.25, 3.5)];
    const hits = detectFalseStarts(words, { minDeadAirSec: 0.6, falseStartMaxWords: 4 });
    expect(hits).toEqual([{ start: 0, end: 0.6, reason: "false-start" }]);
  });

  it("does not flag a run ending in terminal punctuation", () => {
    const words = [w("Hey.", 0, 0.2), w("so", 3.0, 3.2), w("today", 3.25, 3.5)];
    expect(detectFalseStarts(words, { minDeadAirSec: 0.6 })).toEqual([]);
  });

  it("does not flag the final run in the transcript", () => {
    const words = [w("ok", 0, 0.2)];
    expect(detectFalseStarts(words, { minDeadAirSec: 0.6 })).toEqual([]);
  });
});

describe("flagUncertainCuts", () => {
  it("flags words below the confidence floor", () => {
    const words = [w("clear", 0, 0.2, 0.99), w("mumble", 0.2, 0.4, 0.3)];
    const hits = flagUncertainCuts(words, { lowConfidence: 0.55 });
    expect(hits).toEqual([{ start: 0.2, end: 0.4, reason: "low-confidence", wordIndex: 1 }]);
  });
});

describe("buildEdl", () => {
  it("produces a gap-free partition of [0, sourceDuration]", () => {
    const words = [w("Hey", 0, 0.2), w("there", 3.0, 3.2)];
    const edl = buildEdl({ words, duration: 4 });
    expect(edl.segments[0].start).toBe(0);
    for (let i = 1; i < edl.segments.length; i++) {
      expect(edl.segments[i].start).toBeCloseTo(edl.segments[i - 1].end, 5);
    }
    expect(edl.segments[edl.segments.length - 1].end).toBe(4);
  });

  it("marks a keep segment uncertain when it overlaps a low-confidence word", () => {
    const words = [w("Hey", 0, 0.2, 0.99), w("mumble", 0.25, 0.5, 0.2)];
    const edl = buildEdl({ words, duration: 1 }, { minDeadAirSec: 10 });
    const seg = edl.segments.find((s) => s.start <= 0.3 && s.end >= 0.3);
    expect(seg.decision).toBe("uncertain");
  });

  it("includes a summary consistent with the segments", () => {
    const words = [w("Hey", 0, 0.2), w("there", 3.0, 3.2)];
    const edl = buildEdl({ words, duration: 4 });
    expect(edl.summary).toEqual(summarizeEdl(edl));
    expect(edl.summary.totalDuration).toBe(4);
    expect(edl.summary.keptDuration + edl.summary.cutDuration + edl.summary.uncertainDuration).toBeCloseTo(4, 5);
  });
});

describe("keptSegments + remapWordTimestamps", () => {
  it("drops words inside cut regions and shifts the rest onto a gap-free timeline", () => {
    const edl = {
      segments: [
        { id: "a", start: 0, end: 2, decision: "cut" },
        { id: "b", start: 2, end: 5, decision: "keep" },
        { id: "c", start: 5, end: 6, decision: "cut" },
        { id: "d", start: 6, end: 8, decision: "uncertain" },
      ],
    };
    const kept = keptSegments(edl);
    expect(kept.map((s) => s.id)).toEqual(["b", "d"]);

    const words = [w("cut1", 0.5, 0.8), w("kept1", 2.5, 2.8), w("kept2", 4.0, 4.3), w("cut2", 5.2, 5.5), w("kept3", 6.5, 6.8)];
    const remapped = remapWordTimestamps(words, kept);
    expect(remapped.map((w_) => w_.word)).toEqual(["kept1", "kept2", "kept3"]);
    // "kept1" starts at offset 0 (start of segment b), "kept3" is offset by segment b's 3s duration.
    expect(remapped[0].start).toBeCloseTo(0.5, 5);
    expect(remapped[2].start).toBeCloseTo(3 + 0.5, 5);
  });
});
