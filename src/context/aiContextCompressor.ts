import * as path from "path";
import type {
  AiContextBlock,
  AiContextJson,
  DependencyGraphJson,
  FileAnalysis,
  FlowDocument,
  ModuleSummary,
} from "../types";
import { moduleIdFromWorkspace, normalizeFsPath } from "../utils/paths";
import { reachableSubgraph } from "../graph/graphTraversal";

export interface CompressContextInput {
  workspaceRoot: string;
  memoryFolderRelative: string;
  graph: DependencyGraphJson;
  modules: Record<string, FileAnalysis>;
  summaries: ModuleSummary[];
  flows: FlowDocument[];
  /** Active file paths to bias relevance */
  focusPaths: string[];
  maxRelatedFiles: number;
  snippetMaxChars: number;
}

const READ_ORDER = [
  "INDEX.json",
  "architecture.json",
  "summaries.json",
  "flows.json",
  "dependency-graph.json",
  "modules.json",
  "ai-context.json",
];

const INSTRUCTIONS = `You are an AI agent with access to a pre-built codebase memory under ${"{memoryFolder}"}.

Start with INDEX.json in that folder for the full navigation contract. This file (ai-context.json) duplicates readOrder and gives a small curated slice.

Rules:
- Identify modules by moduleId (POSIX path relative to repo root). The same id appears in summaries.json, modules.json keys, and flow steps.
- dependency-graph.json maps absolute file paths (from/to) via moduleIdByPath; use reverseAdjacency to find importers.
- For a feature, read flows.json then open only modules.json[moduleId] entries referenced in flow.steps.

Do not invent files; only use paths and moduleIds present in these artifacts.`;

/**
 * Produces token-efficient context blocks for LLM prompts from static artifacts only.
 */
export function compressForAi(input: CompressContextInput): AiContextJson {
  const root = normalizeFsPath(input.workspaceRoot);
  const mem = input.memoryFolderRelative.replace(/^\/+/, "") || ".project-memory";
  const focus = input.focusPaths.map((p) => normalizeFsPath(p)).filter((p) => input.modules[p]);
  const relatedEdges =
    focus.length > 0 ? reachableSubgraph(input.graph, focus, 3) : input.graph.edges.slice(0, 400);
  const relatedFiles = new Set<string>();
  for (const e of relatedEdges) {
    relatedFiles.add(normalizeFsPath(e.from));
    relatedFiles.add(normalizeFsPath(e.to));
  }
  for (const f of focus) {
    relatedFiles.add(f);
  }
  const picked = [...relatedFiles].filter((p) => input.modules[p]).slice(0, input.maxRelatedFiles);
  const summaryByPath = new Map(input.summaries.map((s) => [normalizeFsPath(s.path), s]));
  const blocks: AiContextBlock[] = [];
  const digestParts: string[] = [];

  const intro = INSTRUCTIONS.replace("{memoryFolder}", mem);
  blocks.push({
    title: "instructions",
    content: intro,
    tokenHint: estimateTokens(intro),
  });

  if (picked.length) {
    const lines = picked.map((p) => {
      const s = summaryByPath.get(p);
      const mid = moduleIdFromWorkspace(root, p);
      return `- moduleId \`${mid}\`: ${s?.purpose ?? "module"} | role: ${s?.businessRole ?? "?"} | deps: ${(s?.dependencyModuleIds ?? []).slice(0, 6).join(", ")}`;
    });
    const content = ["## Relevant modules (graph-ranked by focus)", ...lines].join("\n");
    blocks.push({ title: "modules", content, tokenHint: estimateTokens(content) });
    digestParts.push(content.slice(0, 2000));
  }
  const flowPick = pickFlowsForFocus(input.flows, focus, root);
  if (flowPick.length) {
    const content = ["## Flows (use flow[].moduleId to open modules.json)", ...flowPick.map((f) => JSON.stringify(f))].join("\n");
    blocks.push({ title: "flows", content, tokenHint: estimateTokens(content) });
    digestParts.push(content.slice(0, 2000));
  }
  const snippets: string[] = [];
  for (const p of picked.slice(0, 8)) {
    const fa = input.modules[p];
    const head = extractHeadSnippet(fa, input.snippetMaxChars);
    if (head) {
      snippets.push(`### ${moduleIdFromWorkspace(root, p)}\n${head}`);
    }
  }
  if (snippets.length) {
    const content = ["## Snippets (truncated facts)", ...snippets].join("\n\n");
    blocks.push({ title: "snippets", content, tokenHint: estimateTokens(content) });
    digestParts.push(content.slice(0, 2000));
  }

  const artifactHints = READ_ORDER.map((f) => ({
    file: `${mem}/${f}`,
    purpose:
      f === "INDEX.json"
        ? "Entry manifest — read first"
        : f.replace(".json", "").replace("-", " "),
  }));

  return {
    version: 2,
    generatedAt: new Date().toISOString(),
    workspaceRoot: root,
    instructions: intro,
    readOrder: READ_ORDER,
    artifactHints,
    compressed: {
      moduleDigest: hashLight(digestParts[0] ?? ""),
      graphDigest: hashLight(JSON.stringify(relatedEdges.slice(0, 80))),
      flowDigest: hashLight(JSON.stringify(flowPick)),
    },
    contextBlocks: blocks,
  };
}

function pickFlowsForFocus(flows: FlowDocument[], focus: string[], workspaceRoot: string): FlowDocument[] {
  if (!focus.length) {
    return flows.slice(0, 12);
  }
  const focusIds = new Set(focus.map((p) => moduleIdFromWorkspace(workspaceRoot, p)));
  const focusAbs = new Set(focus.map((p) => normalizeFsPath(p)));
  return flows
    .filter(
      (f) =>
        (f.entryModuleId && focusIds.has(f.entryModuleId)) ||
        f.flow.some(
          (s) =>
            (s.moduleId !== undefined && focusIds.has(s.moduleId)) ||
            (s.file !== undefined && focusAbs.has(normalizeFsPath(s.file))),
        ),
    )
    .slice(0, 20);
}

function extractHeadSnippet(fa: FileAnalysis, max: number): string {
  const bits: string[] = [];
  if (fa.routes.length) {
    bits.push(`routes: ${fa.routes.map((r) => `${r.method} ${r.pathPattern}`).join("; ")}`);
  }
  bits.push(`exports: ${fa.exports.slice(0, 20).join(", ")}`);
  bits.push(
    `imports(local): ${fa.imports
      .filter((i) => i.startsWith(".") || path.isAbsolute(i))
      .slice(0, 12)
      .map((i) => path.basename(i))
      .join(", ")}`,
  );
  const s = bits.join("\n");
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

function estimateTokens(s: string): number {
  return Math.ceil(s.length / 4);
}

function hashLight(s: string): string {
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  }
  return `h${(h >>> 0).toString(16)}`;
}
