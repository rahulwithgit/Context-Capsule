import * as vscode from "vscode";
import { DEFAULT_EXTRA_EXCLUDE_GLOBS } from "../utils/globFilter";
import type { MemoryEngineOptions } from "../types";

export function readEngineOptions(): MemoryEngineOptions | undefined {
  const workspace = vscode.workspace.workspaceFolders?.[0];
  if (!workspace) {
    return undefined;
  }
  const cfg = vscode.workspace.getConfiguration("contextCapsule");
  const memoryFolder = (cfg.get<string>("memoryFolder") ?? ".project-memory").replace(/^\/+/, "");
  const userExclude = cfg.get<string[]>("excludeGlobs") ?? [];
  const excludeGlobs = [...DEFAULT_EXTRA_EXCLUDE_GLOBS, ...userExclude];
  return {
    memoryFolder,
    debounceMs: cfg.get<number>("debounceMs") ?? 750,
    maxFilesPerScan: cfg.get<number>("maxFilesPerScan") ?? 15000,
    useDependencyCruiser: cfg.get<boolean>("useDependencyCruiser") ?? true,
    includeGlobs: cfg.get<string[]>("includeGlobs") ?? [],
    excludeGlobs,
    maxFlows: cfg.get<number>("maxFlows") ?? 250,
    enableCallGraph: cfg.get<boolean>("enableCallGraph") ?? true,
  };
}
