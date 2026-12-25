/**
 * Parse and validate `ffprobe -v quiet -print_format json -show_format
 * -show_streams <file>` output, and check audio/video sync drift.
 */

/** Normalize raw ffprobe JSON into { duration, video, audio } or throw on malformed input. */
export function parseFfprobe(json) {
  if (!json || typeof json !== "object") {
    throw new Error("parseFfprobe: expected a parsed ffprobe JSON object");
  }
  const streams = Array.isArray(json.streams) ? json.streams : [];
  const video = streams.find((s) => s.codec_type === "video") ?? null;
  const audio = streams.find((s) => s.codec_type === "audio") ?? null;
  const formatDuration = Number(json.format?.duration);

  return {
    duration: Number.isFinite(formatDuration) ? formatDuration : null,
    video: video
      ? {
          codec: video.codec_name ?? null,
          width: video.width ?? null,
          height: video.height ?? null,
          fps: parseFrameRate(video.r_frame_rate ?? video.avg_frame_rate),
          duration: parseStreamDuration(video),
        }
      : null,
    audio: audio
      ? {
          codec: audio.codec_name ?? null,
          sampleRate: audio.sample_rate ? Number(audio.sample_rate) : null,
          channels: audio.channels ?? null,
          duration: parseStreamDuration(audio),
        }
      : null,
  };
}

function parseFrameRate(rate) {
  if (!rate || typeof rate !== "string") return null;
  const [num, den] = rate.split("/").map(Number);
  if (!den) return num || null;
  return round(num / den);
}

function parseStreamDuration(stream) {
  const d = Number(stream?.duration);
  return Number.isFinite(d) ? d : null;
}

/**
 * Validate that parsed stream info meets expectations: presence of a video
 * and/or audio stream, and optional codec allow-lists.
 */
export function validateStreams(info, expectations = {}) {
  const { requireVideo = true, requireAudio = true, allowedVideoCodecs, allowedAudioCodecs } = expectations;
  const errors = [];

  if (requireVideo && !info.video) errors.push("missing video stream");
  if (requireAudio && !info.audio) errors.push("missing audio stream");

  if (info.video && allowedVideoCodecs && !allowedVideoCodecs.includes(info.video.codec)) {
    errors.push(`unexpected video codec "${info.video.codec}" (allowed: ${allowedVideoCodecs.join(", ")})`);
  }
  if (info.audio && allowedAudioCodecs && !allowedAudioCodecs.includes(info.audio.codec)) {
    errors.push(`unexpected audio codec "${info.audio.codec}" (allowed: ${allowedAudioCodecs.join(", ")})`);
  }

  return { ok: errors.length === 0, errors };
}

/** Absolute drift in milliseconds between video and audio stream durations. */
export function computeDriftMs(info) {
  if (!info.video?.duration || !info.audio?.duration) return null;
  return round(Math.abs(info.video.duration - info.audio.duration) * 1000);
}

/**
 * Full A/V sync check: streams present, codecs acceptable (if specified),
 * duration matches `expectedDurationSec` within tolerance, and video/audio
 * stream drift is within `maxDriftMs`.
 */
export function checkAVSync(info, options = {}) {
  const { maxDriftMs = 80, expectedDurationSec = null, durationToleranceSec = 0.3 } = options;
  const streamCheck = validateStreams(info, options);
  const driftMs = computeDriftMs(info);
  const reasons = [...streamCheck.errors];

  if (driftMs != null && driftMs > maxDriftMs) {
    reasons.push(`audio/video drift ${driftMs}ms exceeds max ${maxDriftMs}ms`);
  }

  if (expectedDurationSec != null && info.duration != null) {
    const delta = Math.abs(info.duration - expectedDurationSec);
    if (delta > durationToleranceSec) {
      reasons.push(
        `duration ${info.duration}s differs from expected ${expectedDurationSec}s by ${round(delta)}s (tolerance ${durationToleranceSec}s)`
      );
    }
  }

  return { ok: reasons.length === 0, driftMs, duration: info.duration, reasons };
}

function round(n) {
  return Math.round(n * 1000) / 1000;
}
