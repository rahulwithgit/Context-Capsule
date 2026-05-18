import { Graph } from "@dagrejs/graphlib";
import type { FileAnalysis, GraphEdge, GraphNode, DependencyGraphJson } from "../types";
import { log } from "../utils/logger";
import { moduleIdFromWorkspace, normalizeFsPath, toPosix } from "../utils/paths";
import { cruiseToGraphFragments } from "./cruiserClient";

export class DependencyGraphBuilder {
  async build(
    workspaceRoot: string,
    files: Record<string, FileAnalysis>,
    useCruiser: boolean,
    extraEdges: GraphEdge[] = [],
  ): Promise<DependencyGraphJson> {
    const root = normalizeFsPath(workspaceRoot);
    const moduleIdByPath: Record<string, string> = {};
    const nodeMap = new Map<string, GraphNode>();
    const edges: GraphEdge[] = [];

    for (const p of Object.keys(files)) {
      const norm = normalizeFsPath(p);
      const moduleId = moduleIdFromWorkspace(root, norm);
      moduleIdByPath[norm] = moduleId;
      nodeMap.set(norm, {
        id: norm,
        path: norm,
        label: toPosix(norm.startsWith(root) ? norm.slice(root.length + 1) || norm : norm),
        kind: "file",
        language: files[p]?.language,
        meta: { moduleId },
      });
    }

    for (const [p, fa] of Object.entries(files)) {
      const from = normalizeFsPath(p);
      for (const imp of fa.imports) {
        if (!imp.startsWith(".") && !imp.includes("/") && !imp.includes("\\")) {
          continue;
        }
        const to = normalizeFsPath(imp);
        if (!files[to]) {
          continue;
        }
        edges.push({
          from,
          to,
          kind: "imports",
          meta: {
            fromModuleId: moduleIdByPath[from],
            toModuleId: moduleIdByPath[to],
          },
        });
      }
    }

    const cruiser = await cruiseToGraphFragments(root, useCruiser);
    for (const n of cruiser.nodes) {
      if (!nodeMap.has(n.id)) {
        const mid = moduleIdFromWorkspace(root, n.id);
        moduleIdByPath[n.id] = mid;
        nodeMap.set(n.id, {
          id: n.id,
          path: n.path,
          label: n.label,
          kind: n.kind,
          language: n.language,
          meta: { ...n.meta, moduleId: mid },
        });
      }
    }
    for (const e of cruiser.edges) {
      const fromMeta = moduleIdByPath[e.from];
      const toMeta = moduleIdByPath[e.to];
      edges.push({
        ...e,
        meta: {
          ...e.meta,
          ...(fromMeta ? { fromModuleId: fromMeta } : {}),
          ...(toMeta ? { toModuleId: toMeta } : {}),
        },
      });
    }
    for (const e of extraEdges) {
      const fromMeta = moduleIdByPath[e.from];
      const toMeta = moduleIdByPath[e.to];
      edges.push({
        ...e,
        meta: {
          ...e.meta,
          ...(fromMeta ? { fromModuleId: fromMeta } : {}),
          ...(toMeta ? { toModuleId: toMeta } : {}),
        },
      });
    }

    const deduped = dedupeEdges(edges);
    const adjacency = buildAdjacency(deduped);
    const reverseAdjacency = buildReverseAdjacency(deduped);
    log.info("Graph built", { nodes: nodeMap.size, edges: deduped.length });
    return {
      version: 2,
      generatedAt: new Date().toISOString(),
      workspaceRoot: root,
      moduleIdByPath,
      nodes: [...nodeMap.values()],
      edges: deduped,
      adjacency,
      reverseAdjacency,
    };
  }
}

export function buildAdjacency(edges: GraphEdge[]): Record<string, GraphEdge[]> {
  const adj: Record<string, GraphEdge[]> = {};
  for (const e of edges) {
    if (!adj[e.from]) {
      adj[e.from] = [];
    }
    adj[e.from].push(e);
  }
  return adj;
}

export function buildReverseAdjacency(edges: GraphEdge[]): Record<string, GraphEdge[]> {
  const rev: Record<string, GraphEdge[]> = {};
  for (const e of edges) {
    if (!rev[e.to]) {
      rev[e.to] = [];
    }
    rev[e.to].push(e);
  }
  return rev;
}

function dedupeEdges(edges: GraphEdge[]): GraphEdge[] {
  const seen = new Set<string>();
  const out: GraphEdge[] = [];
  for (const e of edges) {
    const k = `${e.from}|${e.to}|${e.kind}`;
    if (seen.has(k)) {
      continue;
    }
    seen.add(k);
    out.push(e);
  }
  return out;
}

/** Build graphlib graph for algorithms (paths, cycles). */
export function toGraphLib(json: DependencyGraphJson): Graph {
  const g = new Graph({ multigraph: true });
  for (const n of json.nodes) {
    g.setNode(n.id, n);
  }
  for (const e of json.edges) {
    g.setEdge(e.from, e.to, e);
  }
  return g;
}
