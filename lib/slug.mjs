import path from "node:path";

/**
 * Turn an arbitrary clip filename/path into a filesystem-safe, URL-safe slug.
 * "My Clip (Take 2).MOV" -> "my-clip-take-2"
 */
export function slugify(input) {
  const base = path.basename(String(input), path.extname(String(input)));
  const slug = base
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "clip";
}

/** Absolute path to this video's isolated working directory: work/<slug>/ */
export function workDir(root, slug) {
  return path.join(root, "work", slug);
}

/** Absolute path to a named file inside work/<slug>/. */
export function workPath(root, slug, ...segments) {
  return path.join(workDir(root, slug), ...segments);
}

/** Absolute path to work/<slug>/cache/beats/ */
export function beatsCacheDir(root, slug) {
  return path.join(workDir(root, slug), "cache", "beats");
}

/** Absolute path to work/<slug>/cache/manifest.json */
export function manifestPath(root, slug) {
  return path.join(workDir(root, slug), "cache", "manifest.json");
}

/** Absolute path to the final stitched export: output/<slug>-final.mp4 */
export function finalOutputPath(root, slug) {
  return path.join(root, "output", `${slug}-final.mp4`);
}
