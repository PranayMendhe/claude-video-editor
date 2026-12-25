import { describe, expect, it } from "vitest";

import { checkAVSync, computeDriftMs, parseFfprobe, validateStreams } from "../lib/sync.mjs";

function ffprobeFixture({ videoDuration = "10.0", audioDuration = "10.0", hasAudio = true } = {}) {
  const streams = [
    {
      codec_type: "video",
      codec_name: "h264",
      width: 1920,
      height: 1080,
      r_frame_rate: "30/1",
      duration: videoDuration,
    },
  ];
  if (hasAudio) {
    streams.push({ codec_type: "audio", codec_name: "aac", sample_rate: "48000", channels: 2, duration: audioDuration });
  }
  return { format: { duration: videoDuration }, streams };
}

describe("parseFfprobe", () => {
  it("extracts video and audio stream info", () => {
    const info = parseFfprobe(ffprobeFixture());
    expect(info.video).toMatchObject({ codec: "h264", width: 1920, height: 1080, fps: 30 });
    expect(info.audio).toMatchObject({ codec: "aac", sampleRate: 48000, channels: 2 });
    expect(info.duration).toBe(10);
  });

  it("returns null for missing streams", () => {
    const info = parseFfprobe(ffprobeFixture({ hasAudio: false }));
    expect(info.audio).toBeNull();
  });

  it("throws on non-object input", () => {
    expect(() => parseFfprobe(null)).toThrow();
    expect(() => parseFfprobe("nope")).toThrow();
  });
});

describe("validateStreams", () => {
  it("passes when required streams are present", () => {
    const info = parseFfprobe(ffprobeFixture());
    expect(validateStreams(info, {})).toEqual({ ok: true, errors: [] });
  });

  it("fails when a required stream is missing", () => {
    const info = parseFfprobe(ffprobeFixture({ hasAudio: false }));
    const result = validateStreams(info, { requireAudio: true });
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toMatch(/missing audio stream/);
  });

  it("fails on a disallowed codec", () => {
    const info = parseFfprobe(ffprobeFixture());
    const result = validateStreams(info, { allowedVideoCodecs: ["vp9"] });
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toMatch(/unexpected video codec/);
  });
});

describe("computeDriftMs", () => {
  it("computes absolute drift in milliseconds", () => {
    const info = parseFfprobe(ffprobeFixture({ videoDuration: "10.0", audioDuration: "10.05" }));
    expect(computeDriftMs(info)).toBe(50);
  });

  it("returns null when a stream duration is unavailable", () => {
    const info = parseFfprobe(ffprobeFixture({ hasAudio: false }));
    expect(computeDriftMs(info)).toBeNull();
  });
});

describe("checkAVSync", () => {
  it("passes a well-synced file within tolerance", () => {
    const info = parseFfprobe(ffprobeFixture({ videoDuration: "10.0", audioDuration: "10.02" }));
    const result = checkAVSync(info, { maxDriftMs: 80, expectedDurationSec: 10 });
    expect(result.ok).toBe(true);
    expect(result.driftMs).toBe(20);
  });

  it("fails when drift exceeds maxDriftMs", () => {
    const info = parseFfprobe(ffprobeFixture({ videoDuration: "10.0", audioDuration: "10.5" }));
    const result = checkAVSync(info, { maxDriftMs: 80 });
    expect(result.ok).toBe(false);
    expect(result.reasons.join(" ")).toMatch(/drift/);
  });

  it("fails when duration differs from expected beyond tolerance", () => {
    const info = parseFfprobe(ffprobeFixture({ videoDuration: "10.0", audioDuration: "10.0" }));
    const result = checkAVSync(info, { expectedDurationSec: 20, durationToleranceSec: 0.3 });
    expect(result.ok).toBe(false);
    expect(result.reasons.join(" ")).toMatch(/differs from expected/);
  });
});
