import * as path from "path";
import type {
  ArchitectureSnapshot,
  DependencyGraphJson,
  FileAnalysis,
  FlowDocument,
  ModuleSummary,
} from "../types";
import { moduleIdFromWorkspace, normalizeFsPath, toPosix } from "../utils/paths";

export function buildArchitectureSnapshot(
  workspaceRoot: string,
  files: Record<string, FileAnalysis>,
  graph: DependencyGraphJson,
  flows: FlowDocument[],
): ArchitectureSnapshot {
  const root = normalizeFsPath(workspaceRoot);
  const folders = new Set<string>();
  for (const p of Object.keys(files)) {
    const rel = toPosix(path.relative(root, p));
    const top = rel.split("/")[0];
    if (top && !top.startsWith("..")) {
      folders.add(top);
    }
  }
  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    workspaceRoot: root,
    stats: {
      fileCount: Object.keys(files).length,
      edgeCount: graph.edges.length,
      flowCount: flows.length,
      moduleCount: Object.keys(files).length,
    },
    topLevelFolders: [...folders].sort(),
  };
}

export function buildModuleSummaries(
  workspaceRoot: string,
  files: Record<string, FileAnalysis>,
  graph: DependencyGraphJson,
): ModuleSummary[] {
  const root = normalizeFsPath(workspaceRoot);
  const dependents = new Map<string, Set<string>>();
  for (const e of graph.edges) {
    if (e.kind !== "imports" && e.kind !== "module") {
      continue;
    }
    if (!dependents.has(e.to)) {
      dependents.set(e.to, new Set());
    }
    dependents.get(e.to)!.add(e.from);
  }
  const summaries: ModuleSummary[] = [];
  for (const [p, fa] of Object.entries(files)) {
    const norm = normalizeFsPath(p);
    const moduleId = moduleIdFromWorkspace(root, norm);
    const deps = fa.imports
      .filter((i) => i.startsWith(".") || path.isAbsolute(i))
      .map((i) => normalizeFsPath(i))
      .filter((i) => files[i]);
    const dependencyModuleIds = deps.map((d) => moduleIdFromWorkspace(root, d));
    const depAbs = [...(dependents.get(norm) ?? [])];
    const relatedModuleIds = depAbs.map((d) => moduleIdFromWorkspace(root, d));
    const rel = toPosix(path.relative(root, norm));
    const purpose = inferPurpose(rel, fa);
    const businessRole = inferRole(rel, fa);
    summaries.push({
      id: moduleId,
      moduleId,
      path: norm,
      purpose,
      dependencies: deps,
      dependents: depAbs,
      dependencyModuleIds,
      exposedApis: collectApis(fa),
      businessRole,
      importantMethods: fa.symbols
        .filter((s) => s.kind === "method" || s.kind === "function")
        .map((s) => s.name)
        .slice(0, 40),
      relatedFiles: deps.slice(0, 30),
      relatedModuleIds,
      routes: fa.routes,
      signals: fa.signals,
    });
  }
  return summaries;
}

function inferPurpose(relPath: string, fa: FileAnalysis): string {
  const parts = relPath.split("/").filter(Boolean);
  const folder = parts.slice(0, -1).join("/") || "(root)";
  if (fa.routes.length) {
    return `HTTP surface in ${folder}; defines ${fa.routes.length} route(s).`;
  }
  if (fa.signals.usesReact) {
    return `React UI module under ${folder}.`;
  }
  if (fa.signals.usesNest) {
    return `NestJS building block in ${folder}.`;
  }
  if (fa.signals.usesExpress) {
    return `Express/Node HTTP or middleware code in ${folder}.`;
  }
  return `Source module in ${folder} (${fa.exports.length} export(s)).`;
}

function inferRole(relPath: string, fa: FileAnalysis): string {
  const base = path.basename(relPath).toLowerCase();
  if (base.includes("controller")) {
    return "Request handling / orchestration";
  }
  if (base.includes("service")) {
    return "Domain or application services";
  }
  if (base.includes("repository") || base.includes("repo")) {
    return "Persistence / data access";
  }
  if (base.includes("middleware")) {
    return "Cross-cutting HTTP middleware";
  }
  if (base.includes("worker") || base.includes("consumer")) {
    return "Background processing";
  }
  if (fa.signals.usesReact) {
    return "User interface";
  }
  if (fa.routes.length) {
    return "API routing layer";
  }
  return "General implementation";
}

function collectApis(fa: FileAnalysis): string[] {
  const apis: string[] = [];
  for (const r of fa.routes) {
    apis.push(`${r.method} ${r.pathPattern || "/"}`);
  }
  for (const s of fa.symbols) {
    if (s.exported && (s.kind === "function" || s.kind === "class")) {
      apis.push(`export:${s.name}`);
    }
  }
  return [...new Set(apis)].slice(0, 50);
}
