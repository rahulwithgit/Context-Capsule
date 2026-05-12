import type { GraphEdge, GraphNode } from "../types";
import { log } from "../utils/logger";
import { normalizeFsPath, toPosix } from "../utils/paths";

/**
 * Invokes dependency-cruiser programmatically (ESM) and maps modules to graph edges.
 */
export async function cruiseToGraphFragments(
  workspaceRoot: string,
  enabled: boolean,
): Promise<{ nodes: GraphNode[]; edges: GraphEdge[] }> {
  if (!enabled) {
    return { nodes: [], edges: [] };
  }
  const root = normalizeFsPath(workspaceRoot);
  try {
    const { cruise } = await import("dependency-cruiser");
    const reporter = await cruise([root], {
      exclude: "**/node_modules/**",
      doNotFollow: { path: "node_modules" },
      tsPreCompilationDeps: true,
      outputType: "json",
    });
    const raw = reporter.output;
    let parsed: {
      modules?: {
        source: string;
        dependencies?: { resolved?: string; couldNotResolve?: boolean; dependencyTypes?: string[]; dynamic?: boolean }[];
      }[];
    };
    if (typeof raw === "string") {
      try {
        parsed = JSON.parse(raw) as typeof parsed;
      } catch {
        log.warn("dependency-cruiser JSON parse failed; skipping merge");
        return { nodes: [], edges: [] };
      }
    } else {
      parsed = raw as typeof parsed;
    }
    const modules = parsed.modules ?? [];
    const nodes: GraphNode[] = [];
    const edges: GraphEdge[] = [];
    for (const m of modules) {
      const src = normalizeFsPath(m.source);
      if (!src.startsWith(root)) {
        continue;
      }
      nodes.push({
        id: src,
        path: src,
        label: toPosix(src.slice(root.length + 1) || src),
        kind: "module",
        language: "js-ts",
      });
      for (const dep of m.dependencies ?? []) {
        const resolved = dep.resolved;
        if (!resolved || dep.couldNotResolve) {
          continue;
        }
        const to = normalizeFsPath(resolved);
        if (!to.startsWith(root)) {
          continue;
        }
        edges.push({
          from: src,
          to,
          kind: "module",
          meta: { dependencyTypes: dep.dependencyTypes, dynamic: dep.dynamic },
        });
      }
    }
    return { nodes, edges };
  } catch (e) {
    log.warn("dependency-cruiser failed; continuing with AST-only graph", { err: e });
    return { nodes: [], edges: [] };
  }
}
