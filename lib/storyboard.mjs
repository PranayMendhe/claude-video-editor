/**
 * Storyboard resolution: anchor each beat's `openingWords` to a position in
 * a transcript's word list, then derive start/end times, trim carry-over
 * between adjacent beats, and missing-b-roll warnings.
 */

function normalize(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9'\s]/g, "")
    .trim();
}

function normalizedWords(text) {
  const n = normalize(text);
  return n ? n.split(/\s+/) : [];
}

/** Exact, case-sensitive, punctuation-sensitive match of the opening phrase. */
export function findExactAnchor(words, openingWords) {
  const needle = normalizedWordsRaw(openingWords);
  if (!needle.length) return null;
  for (let i = 0; i <= words.length - needle.length; i++) {
    let ok = true;
    for (let k = 0; k < needle.length; k++) {
      if (String(words[i + k].word).trim() !== needle[k]) {
        ok = false;
        break;
      }
    }
    if (ok) return { method: "exact", startIndex: i, endIndex: i + needle.length - 1, confidence: 1 };
  }
  return null;
}

function normalizedWordsRaw(text) {
  return String(text ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

/** Case/punctuation-insensitive match of the opening phrase. */
export function findNormalizedAnchor(words, openingWords) {
  const needle = normalizedWords(openingWords);
  if (!needle.length) return null;
  const haystack = words.map((w) => normalize(w.word));
  for (let i = 0; i <= haystack.length - needle.length; i++) {
    let ok = true;
    for (let k = 0; k < needle.length; k++) {
      if (haystack[i + k] !== needle[k]) {
        ok = false;
        break;
      }
    }
    if (ok) return { method: "normalized", startIndex: i, endIndex: i + needle.length - 1, confidence: 0.9 };
  }
  return null;
}

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] =
        a[i - 1] === b[j - 1]
          ? dp[i - 1][j - 1]
          : 1 + Math.min(dp[i - 1][j - 1], dp[i - 1][j], dp[i][j - 1]);
    }
  }
  return dp[m][n];
}

/**
 * Sliding-window fuzzy match: tries every window of `needle.length` words
 * (+/- 1 word to absorb a dropped/extra filler word) and scores by combined
 * normalized Levenshtein distance across the window, picking the best score
 * under `maxDistanceRatio` of total characters.
 */
export function findFuzzyAnchor(words, openingWords, options = {}) {
  const { maxDistanceRatio = 0.34 } = options;
  const needle = normalizedWords(openingWords);
  if (!needle.length) return null;
  const haystack = words.map((w) => normalize(w.word));
  const needleStr = needle.join(" ");

  let best = null;
  for (const widthDelta of [0, -1, 1, -2, 2]) {
    const width = needle.length + widthDelta;
    if (width <= 0) continue;
    for (let i = 0; i <= haystack.length - width; i++) {
      const windowStr = haystack.slice(i, i + width).join(" ");
      if (!windowStr) continue;
      const dist = levenshtein(needleStr, windowStr);
      const ratio = dist / Math.max(needleStr.length, windowStr.length, 1);
      if (ratio <= maxDistanceRatio && (!best || ratio < best.ratio)) {
        best = { startIndex: i, endIndex: i + width - 1, ratio };
      }
    }
  }
  if (!best) return null;
  return {
    method: "fuzzy",
    startIndex: best.startIndex,
    endIndex: best.endIndex,
    confidence: round(1 - best.ratio),
  };
}

/** Try exact, then normalized, then fuzzy anchoring; null if none match. */
export function anchorBeat(words, openingWords, options = {}) {
  if (!words?.length || !String(openingWords ?? "").trim()) return null;
  const anchor =
    findExactAnchor(words, openingWords) ||
    findNormalizedAnchor(words, openingWords) ||
    findFuzzyAnchor(words, openingWords, options);
  if (!anchor) return null;
  return {
    ...anchor,
    startTime: round(words[anchor.startIndex].start),
    endTime: round(words[anchor.endIndex].end),
  };
}

/**
 * Resolve every beat in a storyboard against a transcript's word list.
 * Produces resolved start/end times, carries trims from an unresolved or
 * zero-duration beat forward onto the next beat's start, and flags beats
 * whose type requires b-roll but have none supplied.
 */
export function resolveStoryboard(storyboard, transcript, options = {}) {
  const words = transcript?.words ?? [];
  const beats = storyboard?.beats ?? [];
  const warnings = [];
  const resolvedBeats = [];
  let carryOverSec = 0;

  for (let i = 0; i < beats.length; i++) {
    const beat = beats[i];
    const anchor = anchorBeat(words, beat.openingWords, options);
    const resolved = {
      ...beat,
      anchor: anchor
        ? { method: anchor.method, confidence: anchor.confidence, startIndex: anchor.startIndex, endIndex: anchor.endIndex }
        : null,
    };

    if (anchor) {
      resolved.sourceStart = round(anchor.startTime - carryOverSec >= 0 ? anchor.startTime - carryOverSec : anchor.startTime);
      carryOverSec = 0;
    } else {
      warnings.push({
        beatId: beat.id,
        type: "unresolved-anchor",
        message: `Could not anchor opening words "${beat.openingWords}" for beat "${beat.id}".`,
      });
      resolved.sourceStart = null;
    }

    const nextBeat = beats[i + 1];
    if (anchor && nextBeat) {
      const nextAnchor = anchorBeat(words, nextBeat.openingWords, options);
      if (nextAnchor) {
        resolved.sourceEnd = round(nextAnchor.startTime);
      } else if (typeof beat.durationHint === "number") {
        resolved.sourceEnd = round(anchor.endTime + beat.durationHint);
      } else {
        resolved.sourceEnd = round(anchor.endTime);
      }
    } else if (anchor) {
      resolved.sourceEnd =
        typeof beat.durationHint === "number" ? round(anchor.endTime + beat.durationHint) : round(anchor.endTime);
    } else {
      resolved.sourceEnd = null;
    }

    if (resolved.sourceStart != null && resolved.sourceEnd != null && resolved.sourceEnd < resolved.sourceStart) {
      carryOverSec = resolved.sourceStart - resolved.sourceEnd;
      resolved.sourceEnd = resolved.sourceStart;
      resolved.trimCarryOverSec = round(carryOverSec);
    }

    const needsBroll = beat.type === "broll" || beat.type === "split";
    const brollList = Array.isArray(beat.broll) ? beat.broll.filter(Boolean) : [];
    resolved.missingBroll = needsBroll && brollList.length === 0;
    if (resolved.missingBroll) {
      warnings.push({
        beatId: beat.id,
        type: "missing-broll",
        message: `Beat "${beat.id}" (${beat.type}) has no b-roll assets listed.`,
      });
    }

    resolvedBeats.push(resolved);
  }

  return {
    slug: storyboard?.slug ?? null,
    style: storyboard?.style ?? "default",
    beats: resolvedBeats,
    warnings,
  };
}

/**
 * Build a minimal starter storyboard from a transcript: a title card, a
 * talking-head beat per sentence-ish chunk of words, and an outro.
 */
export function generateSampleStoryboard(transcript, options = {}) {
  const { slug = "clip", chunkWords = 18, title = "Untitled" } = options;
  const words = transcript?.words ?? [];
  const beats = [
    {
      id: "beat-title",
      type: "title",
      openingWords: words[0]?.word ?? "",
      line: title,
      visualNotes: "Full-bleed title card on brand background.",
      motionNotes: "Title fades + rises in, holds, fades out.",
      durationHint: 2.5,
    },
  ];

  let chunkStart = 0;
  let beatIndex = 1;
  while (chunkStart < words.length) {
    const chunkEnd = Math.min(chunkStart + chunkWords, words.length);
    const chunkWordsSlice = words.slice(chunkStart, chunkEnd);
    const openingWords = chunkWordsSlice
      .slice(0, 3)
      .map((w) => w.word)
      .join(" ");
    beats.push({
      id: `beat-${beatIndex++}`,
      type: "talking-head",
      openingWords,
      line: chunkWordsSlice.map((w) => w.word).join(" "),
      visualNotes: "Talking head, kinetic captions bottom third.",
      motionNotes: "Captions pop word-by-word in sync with speech.",
      broll: [],
    });
    chunkStart = chunkEnd;
  }

  return { slug, style: "default", beats };
}

function round(n) {
  return Math.round(n * 1000) / 1000;
}
