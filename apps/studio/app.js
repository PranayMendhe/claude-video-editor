const state = {
  slug: null,
  mode: "rough-cut",
  edl: null,
  waveform: null,
  transcript: null,
  storyboard: null,
  manifest: { beats: {} },
  notes: { notes: [] },
  currentBeatId: null,
  history: [],
  future: [],
  drag: null,
};

const SEGMENT_COLORS = {
  keep: "rgba(47, 191, 113, 0.28)",
  cut: "rgba(230, 69, 63, 0.3)",
  uncertain: "rgba(230, 184, 0, 0.32)",
};

const $ = (sel) => document.querySelector(sel);
const projectSelect = $("#project-select");
const statusLine = $("#status-line");

function setStatus(message, isError = false) {
  statusLine.textContent = message;
  statusLine.style.color = isError ? "#e6453f" : "";
}

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}`);
  return res.json();
}

const apiGet = (path) => api("GET", path);
const apiPut = (path, body) => api("PUT", path, body);
const apiPost = (path, body) => api("POST", path, body ?? {});

// ---------------------------------------------------------------- projects

async function loadProjects() {
  const { projects } = await apiGet("/api/projects");
  projectSelect.innerHTML = '<option value="">Select a project…</option>';
  for (const p of projects) {
    const opt = document.createElement("option");
    opt.value = p.slug;
    opt.textContent = p.slug;
    projectSelect.appendChild(opt);
  }
}

projectSelect.addEventListener("change", () => {
  if (projectSelect.value) selectProject(projectSelect.value);
});

async function selectProject(slug) {
  state.slug = slug;
  state.history = [];
  state.future = [];
  setStatus(`Loading ${slug}…`);
  try {
    await Promise.all([loadRoughCutData(), loadBeatsData()]);
    setStatus(`Loaded ${slug}`);
  } catch (err) {
    setStatus(err.message, true);
  }
}

document.querySelectorAll(".mode-tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".mode-tab").forEach((t) => t.classList.remove("active"));
    document.querySelectorAll(".mode-panel").forEach((p) => p.classList.remove("active"));
    tab.classList.add("active");
    state.mode = tab.dataset.mode;
    document.getElementById(`mode-${state.mode}`).classList.add("active");
  });
});

// ===================================================================
// MODE 1: Rough Cut Review Player
// ===================================================================

const rcVideo = $("#rc-video");
const waveformCanvas = $("#waveform-canvas");
const wfCtx = waveformCanvas.getContext("2d");
const wordTranscriptEl = $("#word-transcript");
const edlSummaryEl = $("#edl-summary");
const skipCutsToggle = $("#skip-cuts-toggle");

async function loadRoughCutData() {
  const [edl, waveform, transcript] = await Promise.all([
    apiGet(`/api/projects/${state.slug}/edl`),
    apiGet(`/api/projects/${state.slug}/waveform`),
    apiGet(`/api/projects/${state.slug}/transcript`),
  ]);
  state.edl = edl ?? { sourceDuration: 0, segments: [], summary: {}, wordOverrides: [] };
  if (!Array.isArray(state.edl.wordOverrides)) state.edl.wordOverrides = [];
  state.waveform = waveform ?? { peaks: [], durationSec: 0 };
  state.transcript = transcript ?? { words: [] };
  rcVideo.src = `/media/${state.slug}/raw`;
  renderWaveform();
  renderTranscript();
  renderEdlSummary();
}

function pushHistory() {
  state.history.push(JSON.parse(JSON.stringify(state.edl)));
  if (state.history.length > 100) state.history.shift();
  state.future = [];
}

function segmentAt(time) {
  return state.edl.segments.find((s) => time >= s.start && time < s.end);
}

function resizeCanvas() {
  waveformCanvas.width = waveformCanvas.clientWidth || 800;
}

function timeToX(t) {
  const duration = state.edl.sourceDuration || state.waveform.durationSec || 1;
  return (t / duration) * waveformCanvas.width;
}

function xToTime(x) {
  const duration = state.edl.sourceDuration || state.waveform.durationSec || 1;
  return Math.max(0, Math.min(duration, (x / waveformCanvas.width) * duration));
}

function renderWaveform() {
  resizeCanvas();
  const { width, height } = waveformCanvas;
  wfCtx.clearRect(0, 0, width, height);

  for (const seg of state.edl.segments ?? []) {
    wfCtx.fillStyle = SEGMENT_COLORS[seg.decision] ?? "rgba(255,255,255,0.05)";
    const x1 = timeToX(seg.start);
    const x2 = timeToX(seg.end);
    wfCtx.fillRect(x1, 0, Math.max(x2 - x1, 1), height);
  }

  const peaks = state.waveform.peaks ?? [];
  wfCtx.fillStyle = "#f2f2f0";
  const barWidth = width / Math.max(peaks.length, 1);
  peaks.forEach((p, i) => {
    const h = Math.max(p * height * 0.9, 1);
    wfCtx.fillRect(i * barWidth, (height - h) / 2, Math.max(barWidth - 1, 1), h);
  });

  for (const seg of state.edl.segments ?? []) {
    wfCtx.fillStyle = "rgba(255,255,255,0.6)";
    wfCtx.fillRect(timeToX(seg.start) - 1, 0, 2, height);
  }

  const playheadX = timeToX(rcVideo.currentTime || 0);
  wfCtx.fillStyle = "#ff5a36";
  wfCtx.fillRect(playheadX - 1, 0, 2, height);
}

function renderEdlSummary() {
  const s = state.edl.summary ?? {};
  edlSummaryEl.innerHTML = `
    <span>Total: ${fmt(s.totalDuration)}</span>
    <span class="chip chip-keep">Kept: ${fmt(s.keptDuration)}</span>
    <span class="chip chip-cut">Cut: ${fmt(s.cutDuration)}</span>
    <span class="chip chip-uncertain">Uncertain: ${s.uncertainCount ?? 0}</span>
    ${state.edl.approved ? '<span class="chip chip-keep">APPROVED</span>' : ""}
  `;
}

function fmt(sec) {
  if (typeof sec !== "number") return "—";
  const m = Math.floor(sec / 60);
  const s = (sec % 60).toFixed(1);
  return `${m}:${s.padStart(4, "0")}`;
}

function renderTranscript() {
  const words = state.transcript.words ?? [];
  wordTranscriptEl.innerHTML = "";
  words.forEach((w, i) => {
    const span = document.createElement("span");
    const seg = state.edl.segments.find((s) => w.start >= s.start && w.end <= s.end + 1e-6);
    const decision = seg?.decision ?? "keep";
    span.className = `word decision-${decision}${state.edl.wordOverrides.includes(i) ? " word-cut-override" : ""}`;
    span.textContent = w.word;
    span.dataset.index = String(i);
    span.title = `${w.start.toFixed(2)}s - ${w.end.toFixed(2)}s`;
    span.addEventListener("click", () => toggleWordOverride(i));
    wordTranscriptEl.appendChild(span);
  });
}

function toggleWordOverride(index) {
  pushHistory();
  const pos = state.edl.wordOverrides.indexOf(index);
  if (pos === -1) state.edl.wordOverrides.push(index);
  else state.edl.wordOverrides.splice(pos, 1);
  renderTranscript();
}

// --- edge-handle dragging on the waveform canvas ---
const EDGE_GRAB_PX = 8;

function findEdgeNear(x) {
  for (let i = 0; i < state.edl.segments.length; i++) {
    const seg = state.edl.segments[i];
    if (Math.abs(timeToX(seg.start) - x) <= EDGE_GRAB_PX && i > 0) return { index: i, edge: "start" };
    if (Math.abs(timeToX(seg.end) - x) <= EDGE_GRAB_PX && i < state.edl.segments.length - 1) return { index: i, edge: "end" };
  }
  return null;
}

waveformCanvas.addEventListener("mousedown", (e) => {
  const x = e.offsetX;
  const edge = findEdgeNear(x);
  if (edge) {
    pushHistory();
    state.drag = edge;
  } else {
    rcVideo.currentTime = xToTime(x);
  }
});

window.addEventListener("mousemove", (e) => {
  if (!state.drag || !state.edl) return;
  const rect = waveformCanvas.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const t = xToTime(x);
  const seg = state.edl.segments[state.drag.index];
  const segments = state.edl.segments;
  if (state.drag.edge === "start") {
    const prev = segments[state.drag.index - 1];
    const clamped = Math.max(prev.start + 0.05, Math.min(t, seg.end - 0.05));
    prev.end = clamped;
    seg.start = clamped;
  } else {
    const next = segments[state.drag.index + 1];
    const clamped = Math.max(seg.start + 0.05, Math.min(t, next.end - 0.05));
    seg.end = clamped;
    next.start = clamped;
  }
  renderWaveform();
});

window.addEventListener("mouseup", () => {
  if (state.drag) {
    state.drag = null;
    renderTranscript();
  }
});

window.addEventListener("resize", () => state.edl && renderWaveform());

rcVideo.addEventListener("timeupdate", () => {
  renderWaveform();
  if (skipCutsToggle.checked && state.edl) {
    const seg = segmentAt(rcVideo.currentTime);
    if (seg && seg.decision === "cut") {
      const next = state.edl.segments.find((s) => s.start >= seg.end && s.decision !== "cut");
      rcVideo.currentTime = next ? next.start : state.edl.sourceDuration;
    }
  }
});

$("#split-btn").addEventListener("click", () => {
  const t = rcVideo.currentTime;
  const seg = segmentAt(t);
  if (!seg || t - seg.start < 0.05 || seg.end - t < 0.05) return setStatus("Playhead is not inside a segment to split", true);
  pushHistory();
  const idx = state.edl.segments.indexOf(seg);
  const first = { ...seg, end: t };
  const second = { ...seg, id: `${seg.id}-b`, start: t };
  state.edl.segments.splice(idx, 1, first, second);
  renderWaveform();
  renderTranscript();
  setStatus(`Split segment at ${fmt(t)}`);
});

$("#toggle-keep-cut-btn").addEventListener("click", () => {
  const seg = segmentAt(rcVideo.currentTime);
  if (!seg) return setStatus("Playhead is not inside a segment", true);
  pushHistory();
  seg.decision = seg.decision === "cut" ? "keep" : "cut";
  seg.reason = seg.decision === "cut" ? "manual" : null;
  renderWaveform();
  renderTranscript();
  setStatus(`Segment ${seg.id} -> ${seg.decision}`);
});

$("#undo-btn").addEventListener("click", () => {
  if (!state.history.length) return;
  state.future.push(JSON.parse(JSON.stringify(state.edl)));
  state.edl = state.history.pop();
  renderWaveform();
  renderTranscript();
  renderEdlSummary();
});

$("#redo-btn").addEventListener("click", () => {
  if (!state.future.length) return;
  state.history.push(JSON.parse(JSON.stringify(state.edl)));
  state.edl = state.future.pop();
  renderWaveform();
  renderTranscript();
  renderEdlSummary();
});

$("#save-edl-btn").addEventListener("click", async () => {
  state.edl.summary = recomputeSummary();
  await apiPut(`/api/projects/${state.slug}/edl`, state.edl);
  renderEdlSummary();
  setStatus("Saved EDL");
});

$("#approve-rc-btn").addEventListener("click", async () => {
  state.edl.approved = true;
  state.edl.summary = recomputeSummary();
  await apiPut(`/api/projects/${state.slug}/edl`, state.edl);
  renderEdlSummary();
  setStatus("Rough cut approved");
});

$("#export-rc-btn").addEventListener("click", async () => {
  setStatus("Exporting rough cut…");
  try {
    const result = await apiPost(`/api/projects/${state.slug}/actions/export-rough-cut`);
    setStatus(result.ok ? "Rough cut exported" : "Export failed — see console", !result.ok);
    if (!result.ok) console.error(result.stderr);
    rcVideo.src = `/media/${state.slug}/raw?t=${Date.now()}`;
  } catch (err) {
    setStatus(err.message, true);
  }
});

function recomputeSummary() {
  const segments = state.edl.segments ?? [];
  const sum = (d) => segments.filter((s) => s.decision === d).reduce((a, s) => a + (s.end - s.start), 0);
  return {
    totalDuration: state.edl.sourceDuration,
    keptDuration: sum("keep"),
    cutDuration: sum("cut"),
    uncertainDuration: sum("uncertain"),
    segmentCount: segments.length,
    uncertainCount: segments.filter((s) => s.decision === "uncertain").length,
    cutCount: segments.filter((s) => s.decision === "cut").length,
  };
}

// ===================================================================
// MODE 2: Beat Preview, Timeline & Notes Player
// ===================================================================

const beatVideo = $("#beat-video");
const beatTimelineEl = $("#beat-timeline");
const beatDetailsEl = $("#beat-details");
const notesListEl = $("#notes-list");

async function loadBeatsData() {
  const [storyboard, manifest, notes] = await Promise.all([
    apiGet(`/api/projects/${state.slug}/storyboard`),
    apiGet(`/api/projects/${state.slug}/manifest`),
    apiGet(`/api/projects/${state.slug}/notes`),
  ]);
  state.storyboard = storyboard ?? { beats: [], warnings: [] };
  state.manifest = manifest ?? { beats: {} };
  state.notes = notes ?? { notes: [] };
  state.currentBeatId = state.storyboard.beats[0]?.id ?? null;
  renderBeatTimeline();
  renderBeatDetails();
  renderNotes();
}

function renderBeatTimeline() {
  beatTimelineEl.innerHTML = "";
  for (const beat of state.storyboard.beats ?? []) {
    const chip = document.createElement("div");
    chip.className = `beat-chip${beat.id === state.currentBeatId ? " active" : ""}`;
    const cached = Boolean(state.manifest.beats?.[beat.id]);
    chip.innerHTML = `
      <span class="beat-id">${beat.id}</span>
      <span>${beat.type}</span>
      <span class="badge ${cached ? "badge-cached" : "badge-missing"}">${cached ? "rendered" : "needs render"}</span>
      ${beat.missingBroll ? '<span class="badge badge-warning">missing b-roll</span>' : ""}
    `;
    chip.addEventListener("click", () => {
      state.currentBeatId = beat.id;
      renderBeatTimeline();
      renderBeatDetails();
      if (cached) {
        beatVideo.src = `/media/${state.slug}/beat/${beat.id}`;
      }
    });
    beatTimelineEl.appendChild(chip);
  }
}

function renderBeatDetails() {
  const beat = (state.storyboard.beats ?? []).find((b) => b.id === state.currentBeatId);
  if (!beat) {
    beatDetailsEl.innerHTML = "<p>No beat selected.</p>";
    return;
  }
  const warnings = (state.storyboard.warnings ?? []).filter((w) => w.beatId === beat.id);
  beatDetailsEl.innerHTML = `
    <dl>
      <dt>Type</dt><dd>${beat.type}</dd>
      <dt>Opening words anchor</dt>
      <dd>"${beat.openingWords ?? ""}" — ${beat.anchor ? `${beat.anchor.method} (confidence ${beat.anchor.confidence})` : "unresolved"}</dd>
      <dt>Spoken line</dt><dd>${beat.line ?? ""}</dd>
      <dt>Visual notes</dt><dd>${beat.visualNotes ?? "—"}</dd>
      <dt>Motion notes</dt><dd>${beat.motionNotes ?? "—"}</dd>
      ${warnings.length ? `<dt>Warnings</dt><dd>${warnings.map((w) => `⚠ ${w.message}`).join("<br/>")}</dd>` : ""}
    </dl>
  `;
}

$("#play-final-btn").addEventListener("click", () => {
  beatVideo.src = `/media/${state.slug}/final`;
  beatVideo.play().catch(() => {});
});

$("#render-current-beat-btn").addEventListener("click", async () => {
  if (!state.currentBeatId) return;
  setStatus(`Rendering ${state.currentBeatId}…`);
  const result = await apiPost(`/api/projects/${state.slug}/actions/render-beats`, { beatId: state.currentBeatId });
  setStatus(result.ok ? `Rendered ${state.currentBeatId}` : "Render failed — see console", !result.ok);
  if (!result.ok) console.error(result.stderr);
  const manifest = await apiGet(`/api/projects/${state.slug}/manifest`);
  state.manifest = manifest ?? { beats: {} };
  renderBeatTimeline();
  if (state.manifest.beats?.[state.currentBeatId]) {
    beatVideo.src = `/media/${state.slug}/beat/${state.currentBeatId}?t=${Date.now()}`;
  }
});

$("#render-all-beats-btn").addEventListener("click", async () => {
  setStatus("Rendering all beats…");
  const result = await apiPost(`/api/projects/${state.slug}/actions/render-beats`, {});
  setStatus(result.ok ? "Rendered all beats" : "Render failed — see console", !result.ok);
  if (!result.ok) console.error(result.stderr);
  state.manifest = await apiGet(`/api/projects/${state.slug}/manifest`);
  renderBeatTimeline();
});

$("#stitch-btn").addEventListener("click", async () => {
  setStatus("Stitching final video…");
  const result = await apiPost(`/api/projects/${state.slug}/actions/stitch`);
  setStatus(result.ok ? "Stitched final video" : "Stitch failed — see console", !result.ok);
  if (!result.ok) console.error(result.stderr);
});

// --- notes ---

function renderNotes() {
  const notes = [...(state.notes.notes ?? [])].sort((a, b) => a.timeSec - b.timeSec);
  notesListEl.innerHTML = "";
  for (const note of notes) {
    const item = document.createElement("div");
    item.className = `note-item${note.resolved ? " resolved" : ""}`;
    item.innerHTML = `
      <div class="note-meta"><span>${note.beatId ?? "—"} @ ${fmt(note.timeSec)}</span><span>${note.resolved ? "resolved" : "open"}</span></div>
      <div class="note-text">${note.text}</div>
      <div class="note-actions">
        <button data-action="resolve">${note.resolved ? "Mark Open" : "Mark Resolved"}</button>
        <button data-action="delete">Delete</button>
      </div>
    `;
    item.querySelector('[data-action="resolve"]').addEventListener("click", () => toggleNoteResolved(note.id));
    item.querySelector('[data-action="delete"]').addEventListener("click", () => deleteNote(note.id));
    notesListEl.appendChild(item);
  }
}

async function saveNotes() {
  await apiPut(`/api/projects/${state.slug}/notes`, state.notes);
}

$("#add-note-btn").addEventListener("click", async () => {
  const text = $("#note-text").value.trim();
  if (!text) return;
  state.notes.notes = state.notes.notes ?? [];
  state.notes.notes.push({
    id: crypto.randomUUID(),
    beatId: state.currentBeatId,
    timeSec: Math.round((beatVideo.currentTime ?? 0) * 100) / 100,
    text,
    resolved: false,
  });
  $("#note-text").value = "";
  renderNotes();
  await saveNotes();
  setStatus("Note added");
});

async function toggleNoteResolved(id) {
  const note = state.notes.notes.find((n) => n.id === id);
  if (!note) return;
  note.resolved = !note.resolved;
  renderNotes();
  await saveNotes();
}

async function deleteNote(id) {
  state.notes.notes = state.notes.notes.filter((n) => n.id !== id);
  renderNotes();
  await saveNotes();
}

// ---------------------------------------------------------------- boot

loadProjects().catch((err) => setStatus(err.message, true));
