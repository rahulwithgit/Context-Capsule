import * as path from "path";
import type { FileAnalysis, ModuleEvidence, ModuleFacts, ModuleRecord, ModuleSummary } from "../types";
import { moduleIdFromWorkspace, normalizeFsPath } from "../utils/paths";

/**
 * Builds layered `ModuleRecord` entries keyed by stable moduleId for `modules.json` v2.
 */
export function buildModuleRecords(
  workspaceRoot: string,
  files: Record<string, FileAnalysis>,
  summaries: ModuleSummary[],
): Record<string, ModuleRecord> {
  const root = normalizeFsPath(workspaceRoot);
  const byModuleId = new Map(summaries.map((s) => [s.moduleId, s]));
  const out: Record<string, ModuleRecord> = {};
  for (const [absKey, fa] of Object.entries(files)) {
    const abs = normalizeFsPath(absKey);
    const moduleId = moduleIdFromWorkspace(root, abs);
    const sum = byModuleId.get(moduleId);
    const facts: ModuleFacts = {
      language: fa.language,
      imports: fa.imports,
      exports: fa.exports,
      symbols: fa.symbols,
      routes: fa.routes,
      signals: fa.signals,
    };
    const evidence = buildEvidence(fa, moduleId);
    const relatedModuleIds = localImportModuleIds(root, fa.imports, files);
    out[moduleId] = {
      moduleId,
      path: abs,
      summary: sum?.purpose ?? defaultSummary(moduleId, fa),
      businessRole: sum?.businessRole ?? "General implementation",
      facts,
      evidence,
      relatedModuleIds,
    };
  }
  return out;
}

function defaultSummary(moduleId: string, fa: FileAnalysis): string {
  if (fa.routes.length) {
    return `Defines ${fa.routes.length} HTTP route(s).`;
  }
  return `Source module ${moduleId} (${fa.exports.length} export(s)).`;
}

function buildEvidence(fa: FileAnalysis, moduleId: string): ModuleEvidence[] {
  const list: ModuleEvidence[] = [];
  for (const r of fa.routes) {
    list.push({
      kind: "route",
      ref: `${r.method} ${r.pathPattern || "/"}`,
      line: r.line,
      detail: `${moduleId} — ${r.framework} route`,
    });
  }
  for (const s of fa.symbols) {
    if (s.exported && (s.kind === "function" || s.kind === "class" || s.kind === "interface")) {
      list.push({
        kind: "symbol",
        ref: s.name,
        line: s.line,
        detail: `exported ${s.kind}`,
      });
    }
  }
  for (const e of fa.exports.slice(0, 15)) {
    if (!list.some((x) => x.kind === "export" && x.ref === e)) {
      list.push({ kind: "export", ref: e, detail: "exported binding" });
    }
  }
  return list.slice(0, 40);
}

function localImportModuleIds(
  root: string,
  imports: string[],
  files: Record<string, FileAnalysis>,
): string[] {
  const ids: string[] = [];
  for (const imp of imports) {
    if (!imp.startsWith(".") && !path.isAbsolute(imp)) {
      continue;
    }
    const abs = normalizeFsPath(imp);
    if (!files[abs]) {
      continue;
    }
    ids.push(moduleIdFromWorkspace(root, abs));
  }
  return [...new Set(ids)];
}
