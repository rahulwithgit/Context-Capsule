import * as path from "path";
import type { DependencyGraphJson, FileAnalysis, FlowDocument, FlowStep } from "../types";
import { moduleIdFromWorkspace, normalizeFsPath } from "../utils/paths";

/**
 * Builds machine-readable flows from HTTP route declarations and import/call graph heuristics.
 * Pure static analysis — no LLM.
 */
export function buildFlowsFromRoutesAndGraph(
  files: Record<string, FileAnalysis>,
  graph: DependencyGraphJson,
  maxFlows: number,
): FlowDocument[] {
  const root = graph.workspaceRoot;
  const flows: FlowDocument[] = [];
  const byPath = files;
  for (const [, fa] of Object.entries(byPath)) {
    for (const route of fa.routes) {
      const steps: FlowStep[] = [];
      const evidence: FlowDocument["evidence"] = [];
      const entry = `${route.method} ${route.pathPattern || "/"}`;
      const routeFile = normalizeFsPath(route.file);
      const entryModuleId = moduleIdFromWorkspace(root, routeFile);
      let order = 0;
      steps.push({
        order: order++,
        ref: entry,
        kind: "http",
        file: routeFile,
        moduleId: entryModuleId,
        line: route.line,
        tags: ["http", route.framework],
      });
      if (route.handlerRef) {
        steps.push({
          order: order++,
          ref: route.handlerRef,
          kind: route.framework === "nest" ? "controller" : "unknown",
          file: routeFile,
          moduleId: entryModuleId,
          line: route.line,
          tags: ["handler", route.framework],
        });
        evidence.push({
          file: routeFile,
          moduleId: entryModuleId,
          detail: `handler ${route.handlerRef}`,
        });
      }
      const chain = followImportChain(routeFile, byPath, graph, 5);
      for (const ref of chain) {
        const kind = classifyRef(ref);
        const fileGuess = guessFileForRef(ref, byPath);
        const modId = fileGuess ? moduleIdFromWorkspace(root, fileGuess) : undefined;
        steps.push({
          order: order++,
          ref,
          kind,
          file: fileGuess,
          moduleId: modId,
          tags: [kind],
        });
      }
      const feature = guessFeatureName(route.pathPattern, routeFile);
      const tags = ["flow", route.framework, feature];
      const rationale = `Static trace from ${entry} starting at moduleId "${entryModuleId}"; follow steps[].moduleId into modules.json.`;
      flows.push({
        id: `${feature}-${route.method}-${route.line}`.replace(/\s+/g, "-"),
        feature,
        entry,
        entryModuleId,
        framework: route.framework,
        tags,
        rationale,
        flow: dedupeSteps(steps),
        evidence,
      });
    }
  }
  return rankAndCapFlows(flows, maxFlows);
}

/** Prefer Nest routes and paths with `/`; drop low-signal duplicates. */
function rankAndCapFlows(flows: FlowDocument[], maxFlows: number): FlowDocument[] {
  const scored = flows.map((f) => ({
    f,
    score: flowScore(f),
  }));
  scored.sort((a, b) => b.score - a.score);
  const cap = Math.max(1, maxFlows);
  return scored.slice(0, cap).map((s) => s.f);
}

function flowScore(f: FlowDocument): number {
  let s = 0;
  if (f.framework === "nest") {
    s += 50;
  }
  if (f.entry.includes("/")) {
    s += 30;
  }
  if (f.flow.length > 2) {
    s += 10;
  }
  if (f.evidence.length) {
    s += 5;
  }
  if (/^GET\s+\w+$/.test(f.entry) && !f.entry.includes("/")) {
    s -= 40;
  }
  return s;
}

function followImportChain(
  startFile: string,
  byPath: Record<string, FileAnalysis>,
  graph: DependencyGraphJson,
  maxHops: number,
): string[] {
  const out: string[] = [];
  const visited = new Set<string>();
  let frontier = [normalizeFsPath(startFile)];
  for (let hop = 0; hop < maxHops && frontier.length; hop++) {
    const nextFrontier: string[] = [];
    for (const f of frontier) {
      const fa = byPath[f];
      if (!fa) {
        continue;
      }
      for (const imp of fa.imports) {
        const target =
          imp.startsWith(".") || path.isAbsolute(imp) ? normalizeFsPath(imp) : undefined;
        if (!target || !/\.(m?tsx?|jsx?|cjs|mjs)$/.test(target)) {
          continue;
        }
        if (visited.has(target)) {
          continue;
        }
        visited.add(target);
        const role = path.basename(target);
        if (/service|repository|repo|worker|consumer|queue|model|schema|validation|dto/i.test(role)) {
          out.push(role);
        }
        nextFrontier.push(target);
      }
      const extras = graph.edges
        .filter(
          (e) =>
            normalizeFsPath(e.from) === f &&
            (e.kind === "module" || e.kind === "imports" || e.kind === "calls"),
        )
        .map((e) => normalizeFsPath(e.to))
        .filter((t) => /\.(m?tsx?|jsx?|cjs|mjs)$/.test(t));
      for (const t of extras) {
        if (!visited.has(t)) {
          visited.add(t);
          nextFrontier.push(t);
        }
      }
    }
    frontier = nextFrontier;
  }
  return out;
}

function classifyRef(ref: string): FlowStep["kind"] {
  const s = ref.toLowerCase();
  if (s.includes("worker") || s.includes("consumer")) {
    return "worker";
  }
  if (s.includes("queue") || s.includes("bull")) {
    return "queue";
  }
  if (s.includes("repo") || s.includes("repository") || s.includes("prisma") || s.includes("model")) {
    return "db";
  }
  if (s.includes("service")) {
    return "service";
  }
  if (s.includes("validation") || s.includes("validate") || s.includes("dto")) {
    return "validation";
  }
  if (s.includes("middleware")) {
    return "middleware";
  }
  if (s.includes("controller")) {
    return "controller";
  }
  return "unknown";
}

function guessFileForRef(ref: string, files: Record<string, FileAnalysis>): string | undefined {
  for (const p of Object.keys(files)) {
    if (p.endsWith(ref) || path.basename(p) === ref) {
      return p;
    }
  }
  return undefined;
}

function guessFeatureName(routePath: string, file: string): string {
  const seg = routePath.split("/").filter(Boolean)[0];
  if (seg) {
    return seg.replace(/[^a-zA-Z0-9_-]/g, "");
  }
  return path.basename(file).replace(/\.[^.]+$/, "");
}

function dedupeSteps(steps: FlowStep[]): FlowStep[] {
  const key = (s: FlowStep) => `${s.kind}:${s.ref}:${s.moduleId ?? ""}`;
  const seen = new Set<string>();
  const out: FlowStep[] = [];
  let o = 0;
  for (const s of steps) {
    const k = key(s);
    if (seen.has(k)) {
      continue;
    }
    seen.add(k);
    out.push({ ...s, order: o++ });
  }
  return out;
}
