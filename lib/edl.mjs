/**
 * EDL (Edit Decision List) construction from faster-whisper word timestamps.
 *
 * A transcript's `words` is an array of { word, start, end, probability? }.
 * An EDL is a contiguous, gap-free partition of [0, sourceDuration] into
 * segments, each tagged "keep" | "cut" | "uncertain" with a `reason`.
 */

const DEFAULT_OPTIONS = {
  minDeadAirSec: 0.6, // gaps of silence at/above this length are cut
  leadInSec: 0.12, // keep a small cushion before/after speech inside a kept segment
  repeatedTakeWindow: 6, // look back this many words for a near-duplicate phrase start
  repeatedTakeMinWords: 3, // minimum run of matching words to call it a repeated take
  falseStartMaxWords: 4, // a short aborted run of words followed by a restart
  lowConfidence: 0.55, // words below this probability are "uncertain"
};

function normWord(w) {
  return String(w ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9']/g, "");
}

/** Gaps between consecutive words (and from 0 to the first word) >= minDeadAirSec. */
export function detectDeadAir(words, options = {}) {
  const { minDeadAirSec } = { ...DEFAULT_OPTIONS, ...options };
  const gaps = [];
  if (!words.length) return gaps;

  if (words[0].start >= minDeadAirSec) {
    gaps.push({ start: 0, end: words[0].start, reason: "dead-air" });
  }

  for (let i = 1; i < words.length; i++) {
    const gap = words[i].start - words[i - 1].end;
    if (gap >= minDeadAirSec) {
      gaps.push({ start: words[i - 1].end, end: words[i].start, reason: "dead-air" });
    }
  }
  return gaps;
}

/**
 * Repeated takes: the speaker restarts a phrase and the earlier, shorter/
 * abandoned attempt should be cut in favor of the later one. Detected by
 * scanning for a run of >= repeatedTakeMinWords whose normalized text
 * reappears starting within repeatedTakeWindow words later.
 */
export function detectRepeatedTakes(words, options = {}) {
  const { repeatedTakeWindow, repeatedTakeMinWords } = { ...DEFAULT_OPTIONS, ...options };
  const norm = words.map((w) => normWord(w.word));
  const hits = [];

  for (let i = 0; i < words.length; i++) {
    const maxLook = Math.min(repeatedTakeWindow, words.length - i - 1);
    for (let look = 1; look <= maxLook; look++) {
      const j = i + look;
      let matchLen = 0;
      while (
        i + matchLen < j &&
        j + matchLen < words.length &&
        norm[i + matchLen] &&
        norm[i + matchLen] === norm[j + matchLen]
      ) {
        matchLen++;
      }
      if (matchLen >= repeatedTakeMinWords) {
        hits.push({
          start: words[i].start,
          end: words[j - 1].end,
          reason: "repeated-take",
          supersededBy: { start: words[j].start, end: words[j + matchLen - 1].end },
        });
        break;
      }
    }
  }
  return mergeRanges(hits);
}

/**
 * False starts: a short run of words (<= falseStartMaxWords) immediately
 * followed by dead air or a restart, with no terminal punctuation — the
 * speaker began a thought and abandoned it.
 */
export function detectFalseStarts(words, options = {}) {
  const { falseStartMaxWords, minDeadAirSec } = { ...DEFAULT_OPTIONS, ...options };
  const hits = [];
  let runStart = 0;

  for (let i = 0; i < words.length; i++) {
    const isLast = i === words.length - 1;
    const nextGap = isLast ? Infinity : words[i + 1].start - words[i].end;
    const endsRun = nextGap >= minDeadAirSec || isLast;
    if (!endsRun) continue;

    const runLen = i - runStart + 1;
    const endsWithPunctuation = /[.!?]$/.test(String(words[i].word).trim());
    const followedByMore = !isLast;
    if (runLen <= falseStartMaxWords && !endsWithPunctuation && followedByMore && runLen >= 1) {
      hits.push({ start: words[runStart].start, end: words[i].end, reason: "false-start" });
    }
    runStart = i + 1;
  }
  return hits;
}

/** Words whose recognition probability is below the confidence floor. */
export function flagUncertainCuts(words, options = {}) {
  const { lowConfidence } = { ...DEFAULT_OPTIONS, ...options };
  return words
    .map((w, index) => ({ ...w, index }))
    .filter((w) => typeof w.probability === "number" && w.probability < lowConfidence)
    .map((w) => ({ start: w.start, end: w.end, reason: "low-confidence", wordIndex: w.index }));
}

function mergeRanges(ranges) {
  if (!ranges.length) return [];
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  const out = [sorted[0]];
  for (const r of sorted.slice(1)) {
    const last = out[out.length - 1];
    if (r.start <= last.end) {
      last.end = Math.max(last.end, r.end);
    } else {
      out.push({ ...r });
    }
  }
  return out;
}

/**
 * Build a full, gap-free EDL covering [0, sourceDuration] from a transcript.
 * Cut ranges (dead air + repeated takes + false starts) are merged; anything
 * between them is "keep". Low-confidence word spans that overlap a kept
 * segment mark that segment "uncertain" rather than cutting it outright.
 */
export function buildEdl(transcript, options = {}) {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const words = transcript?.words ?? [];
  const sourceDuration =
    options.sourceDuration ?? transcript?.duration ?? (words.length ? words[words.length - 1].end : 0);

  const cutRanges = mergeRanges([
    ...detectDeadAir(words, opts),
    ...detectRepeatedTakes(words, opts).map((r) => ({ start: r.start, end: r.end, reason: "repeated-take" })),
    ...detectFalseStarts(words, opts),
  ]);
  const uncertainSpans = flagUncertainCuts(words, opts);

  const segments = [];
  let cursor = 0;
  let segIndex = 0;

  const pushSegment = (start, end, decision, reason) => {
    if (end - start <= 1e-6) return;
    segments.push({
      id: `seg-${segIndex++}`,
      start: round(start),
      end: round(end),
      decision,
      reason: reason ?? null,
    });
  };

  for (const cut of cutRanges) {
    if (cut.start > cursor) pushSegment(cursor, cut.start, "keep", null);
    pushSegment(cut.start, cut.end, "cut", cut.reason);
    cursor = Math.max(cursor, cut.end);
  }
  if (sourceDuration > cursor) pushSegment(cursor, sourceDuration, "keep", null);

  for (const seg of segments) {
    if (seg.decision !== "keep") continue;
    const overlaps = uncertainSpans.some((u) => u.start < seg.end && u.end > seg.start);
    if (overlaps) {
      seg.decision = "uncertain";
      seg.reason = "low-confidence";
    }
  }

  const edl = {
    sourceDuration: round(sourceDuration),
    segments,
  };
  edl.summary = summarizeEdl(edl);
  return edl;
}

/** Aggregate duration/count stats for an EDL, used in reports and the Studio UI. */
export function summarizeEdl(edl) {
  const segments = edl?.segments ?? [];
  const sum = (decision) =>
    round(segments.filter((s) => s.decision === decision).reduce((acc, s) => acc + (s.end - s.start), 0));
  return {
    totalDuration: round(edl?.sourceDuration ?? 0),
    keptDuration: sum("keep"),
    cutDuration: sum("cut"),
    uncertainDuration: sum("uncertain"),
    segmentCount: segments.length,
    uncertainCount: segments.filter((s) => s.decision === "uncertain").length,
    cutCount: segments.filter((s) => s.decision === "cut").length,
  };
}

/** Segments that survive into the rough cut (keep + uncertain, in source order). */
export function keptSegments(edl) {
  return (edl?.segments ?? []).filter((s) => s.decision !== "cut").sort((a, b) => a.start - b.start);
}

/**
 * Remap original-source word timestamps into the concatenated rough-cut
 * timeline defined by `kept` segments (as produced by keptSegments(edl)).
 * Words that fall entirely inside a cut region are dropped.
 */
export function remapWordTimestamps(words, kept) {
  const segments = [...kept].sort((a, b) => a.start - b.start);
  let offset = 0;
  const boundaries = segments.map((seg) => {
    const b = { start: seg.start, end: seg.end, offset };
    offset += seg.end - seg.start;
    return b;
  });

  const remapped = [];
  for (const word of words) {
    const seg = boundaries.find((b) => word.start >= b.start && word.end <= b.end + 1e-6);
    if (!seg) continue;
    remapped.push({
      ...word,
      start: round(seg.offset + (word.start - seg.start)),
      end: round(seg.offset + (word.end - seg.start)),
    });
  }
  return remapped;
}

function round(n) {
  return Math.round(n * 1000) / 1000;
}
