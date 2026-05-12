import { alg } from "@dagrejs/graphlib";
import type { DependencyGraphJson, GraphEdge } from "../types";
import { toGraphLib } from "./dependencyGraphBuilder";

export function reachableSubgraph(json: DependencyGraphJson, startIds: string[], maxDepth: number): GraphEdge[] {
  const g = toGraphLib(json);
  const collected: GraphEdge[] = [];
  const visited = new Set<string>();
  const walk = (id: string, depth: number) => {
    if (depth > maxDepth || visited.has(id)) {
      return;
    }
    visited.add(id);
    const outs = g.outEdges(id) ?? [];
    for (const e of outs) {
      const data = g.edge(e) as GraphEdge | undefined;
      if (data) {
        collected.push(data);
      }
      walk(e.w, depth + 1);
    }
  };
  for (const s of startIds) {
    if (g.hasNode(s)) {
      walk(s, 0);
    }
  }
  return collected;
}

export function listCycles(json: DependencyGraphJson): string[][] {
  const g = toGraphLib(json);
  return alg.findCycles(g);
}
