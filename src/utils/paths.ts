import * as path from "path";

const SOURCE_EXT = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".mts",
  ".cts",
]);

const IGNORE_DIR = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "out",
  ".next",
  ".nuxt",
  "coverage",
  ".turbo",
  ".cache",
  "__pycache__",
  ".venv",
  "venv",
  ".project-memory",
]);

export function isSourceFile(filePath: string): boolean {
  return SOURCE_EXT.has(path.extname(filePath).toLowerCase());
}

export function shouldIgnorePath(fsPath: string, workspaceRoot: string): boolean {
  const rel = path.relative(workspaceRoot, fsPath);
  const parts = rel.split(path.sep);
  for (const p of parts) {
    if (IGNORE_DIR.has(p)) {
      return true;
    }
  }
  return false;
}

export function normalizeFsPath(p: string): string {
  return path.normalize(p);
}

export function toPosix(p: string): string {
  return p.split(path.sep).join("/");
}

/**
 * Stable cross-artifact id: path relative to workspace, POSIX, no leading "./".
 * Used in INDEX, modules.json, flow steps, and graph moduleIdByPath keys.
 */
export function moduleIdFromWorkspace(workspaceRoot: string, absolutePath: string): string {
  const root = normalizeFsPath(workspaceRoot);
  const abs = normalizeFsPath(absolutePath);
  let rel = path.relative(root, abs);
  if (rel.startsWith("..")) {
    rel = abs;
  }
  return toPosix(rel);
}
