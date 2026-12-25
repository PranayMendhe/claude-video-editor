#!/usr/bin/env node
/**
 * Local HTTP server for the Studio UI: serves apps/studio/ as static assets
 * and exposes a small REST API for listing projects, streaming MP4s with
 * HTTP Range support, reading/saving per-project JSON state, and triggering
 * the export/render/stitch scripts.
 *
 * Usage: node scripts/studio-server.mjs [--port 4173]
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { readManifest } from "../lib/cache.mjs";
import { finalOutputPath, manifestPath, workDir as workDirFor } from "../lib/slug.mjs";
import { resolveClip } from "./lib/resolve-clip.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const STUDIO_DIR = path.join(ROOT, "apps", "studio");

const JSON_FILES = {
  edl: "edl.json",
  storyboard: "storyboard.resolved.json",
  notes: "notes.json",
  waveform: "waveform.json",
  "sync-report": "sync-report.json",
  manifest: path.join("cache", "manifest.json"),
  transcript: "transcript.json",
};

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mp4": "video/mp4",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

function parsePort(argv) {
  const i = argv.indexOf("--port");
  return i !== -1 ? Number(argv[i + 1]) : 4173;
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

function sendError(res, status, message) {
  sendJson(res, status, { error: message });
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return undefined;
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function listProjectSlugs() {
  const workRoot = path.join(ROOT, "work");
  let entries = [];
  try {
    entries = await fsp.readdir(workRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.filter((e) => e.isDirectory() && e.name !== "_verify" && !e.name.startsWith(".")).map((e) => e.name);
}

async function existsFile(p) {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

async function projectSummary(slug) {
  const dir = workDirFor(ROOT, slug);
  const checks = await Promise.all([
    existsFile(path.join(dir, "transcript.json")),
    existsFile(path.join(dir, "edl.json")),
    existsFile(path.join(dir, "rough-cut.mp4")),
    existsFile(path.join(dir, "storyboard.json")),
    existsFile(path.join(dir, "storyboard.resolved.json")),
    existsFile(finalOutputPath(ROOT, slug)),
  ]);
  const [hasTranscript, hasEdl, hasRoughCut, hasStoryboard, hasResolvedStoryboard, hasFinal] = checks;
  return { slug, hasTranscript, hasEdl, hasRoughCut, hasStoryboard, hasResolvedStoryboard, hasFinal };
}

function sendStaticFile(req, res, filePath) {
  fs.stat(filePath, (err, stat) => {
    if (err) return sendError(res, 404, "Not found");
    const ext = path.extname(filePath);
    res.writeHead(200, { "Content-Type": MIME[ext] ?? "application/octet-stream", "Content-Length": stat.size });
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(filePath).pipe(res);
  });
}

/** Stream a video file, honoring Range requests (required for <video> seeking). */
function sendRangeableFile(req, res, filePath) {
  fs.stat(filePath, (err, stat) => {
    if (err) return sendError(res, 404, "Media not found");
    const ext = path.extname(filePath);
    const contentType = MIME[ext] ?? "application/octet-stream";
    const range = req.headers.range;

    if (!range) {
      res.writeHead(200, { "Content-Type": contentType, "Content-Length": stat.size, "Accept-Ranges": "bytes" });
      if (req.method === "HEAD") return res.end();
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    const match = /bytes=(\d*)-(\d*)/.exec(range);
    if (!match) {
      res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
      return res.end();
    }
    let [, startStr, endStr] = match;
    let start = startStr ? Number(startStr) : 0;
    let end = endStr ? Number(endStr) : stat.size - 1;
    if (Number.isNaN(start) || Number.isNaN(end) || start > end || end >= stat.size) {
      res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
      return res.end();
    }

    res.writeHead(206, {
      "Content-Type": contentType,
      "Content-Range": `bytes ${start}-${end}/${stat.size}`,
      "Accept-Ranges": "bytes",
      "Content-Length": end - start + 1,
    });
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(filePath, { start, end }).pipe(res);
  });
}

function runScript(scriptName, args) {
  return new Promise((resolve) => {
    const child = spawn("node", [path.join(ROOT, "scripts", scriptName), ...args], { cwd: ROOT });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (code) => resolve({ ok: code === 0, code, stdout, stderr }));
  });
}

async function handleApi(req, res, url) {
  const parts = url.pathname.split("/").filter(Boolean); // ["api", "projects", ...]

  if (parts.length === 2 && parts[1] === "projects" && req.method === "GET") {
    const slugs = await listProjectSlugs();
    return sendJson(res, 200, { projects: await Promise.all(slugs.map(projectSummary)) });
  }

  if (parts.length === 3 && parts[1] === "projects" && req.method === "GET") {
    return sendJson(res, 200, await projectSummary(parts[2]));
  }

  // /api/projects/:slug/:resource  (edl | storyboard | notes | waveform | sync-report)
  if (parts.length === 4 && parts[1] === "projects" && JSON_FILES[parts[3]]) {
    const slug = parts[2];
    const dir = workDirFor(ROOT, slug);
    const file = path.join(dir, JSON_FILES[parts[3]]);

    if (req.method === "GET") {
      try {
        return sendJson(res, 200, JSON.parse(await fsp.readFile(file, "utf8")));
      } catch (err) {
        if (err.code === "ENOENT") {
          if (parts[3] === "notes") return sendJson(res, 200, { slug, notes: [] });
          if (parts[3] === "manifest") return sendJson(res, 200, { beats: {} });
          return sendJson(res, 200, null);
        }
        throw err;
      }
    }

    if (req.method === "PUT") {
      const body = await readBody(req);
      await fsp.mkdir(dir, { recursive: true });
      await fsp.writeFile(file, JSON.stringify(body, null, 2) + "\n", "utf8");
      return sendJson(res, 200, { ok: true });
    }
  }

  // /api/projects/:slug/actions/:action
  if (parts.length === 5 && parts[1] === "projects" && parts[3] === "actions" && req.method === "POST") {
    const slug = parts[2];
    const action = parts[4];
    const body = (await readBody(req)) ?? {};

    if (action === "export-rough-cut") {
      return sendJson(res, 200, await runScript("export-rough-cut.mjs", [slug]));
    }
    if (action === "render-beats") {
      const extra = body.beatId ? ["--beat", body.beatId] : [];
      if (body.force) extra.push("--force");
      return sendJson(res, 200, await runScript("render-beats.mjs", [slug, ...extra]));
    }
    if (action === "stitch") {
      return sendJson(res, 200, await runScript("stitch.mjs", [slug]));
    }
    return sendError(res, 400, `Unknown action "${action}"`);
  }

  return sendError(res, 404, "Not found");
}

async function handleMedia(req, res, url) {
  const parts = url.pathname.split("/").filter(Boolean); // ["media", slug, kind, ...]
  const [, slug, kind, maybeBeatId] = parts;
  const dir = workDirFor(ROOT, slug);

  if (kind === "raw") {
    const { sourcePath } = await resolveClip(ROOT, slug);
    if (!sourcePath) return sendError(res, 404, "Raw clip not found");
    return sendRangeableFile(req, res, sourcePath);
  }
  if (kind === "rough-cut") {
    return sendRangeableFile(req, res, path.join(dir, "rough-cut.mp4"));
  }
  if (kind === "final") {
    return sendRangeableFile(req, res, finalOutputPath(ROOT, slug));
  }
  if (kind === "beat" && maybeBeatId) {
    const manifest = await readManifest(manifestPath(ROOT, slug));
    const entry = manifest.beats?.[maybeBeatId];
    if (!entry) return sendError(res, 404, "Beat not rendered yet");
    return sendRangeableFile(req, res, path.join(dir, entry.output));
  }
  return sendError(res, 404, "Not found");
}

async function requestListener(req, res) {
  try {
    const url = new URL(req.url, "http://localhost");

    if (url.pathname.startsWith("/api/")) return await handleApi(req, res, url);
    if (url.pathname.startsWith("/media/")) return await handleMedia(req, res, url);

    const staticPath = url.pathname === "/" ? "/index.html" : url.pathname;
    const filePath = path.normalize(path.join(STUDIO_DIR, staticPath));
    if (!filePath.startsWith(STUDIO_DIR)) return sendError(res, 403, "Forbidden");
    return sendStaticFile(req, res, filePath);
  } catch (err) {
    sendError(res, 500, err.message);
  }
}

const port = parsePort(process.argv.slice(2));
const server = http.createServer((req, res) => {
  requestListener(req, res).catch((err) => sendError(res, 500, err.message));
});
server.listen(port, () => {
  console.log(`Claude Video Editor Studio running at http://localhost:${port}`);
});
