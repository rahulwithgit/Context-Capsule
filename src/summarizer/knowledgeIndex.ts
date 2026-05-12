import type { KnowledgeBaseIndex } from "../types";

const AGENT_INSTRUCTIONS = `This folder is a static knowledge base for AI coding agents. Use it as ground truth before editing code.

How to read (order matters):
1. INDEX.json (this bundle's manifest) — you are reading it now or its twin is embedded in ai-context.json.
2. architecture.json — repo shape and counts.
3. summaries.json — one short card per module (purpose, role, APIs).
4. flows.json — request/feature narratives with ordered steps; follow moduleId links into modules.json.
5. dependency-graph.json — import/module edges; use moduleIdByPath to map paths ↔ ids; reverseAdjacency finds callers.
6. modules.json — full facts per moduleId; start with "summary", then "facts", then "evidence".

Conventions:
- moduleId = POSIX path relative to workspace root (stable key across JSON files).
- Graph from/to use absolute normalized file paths; join with moduleIdByPath.

When answering questions: cite moduleId and flow id; open only the modules you need from modules.json.`;

export function buildKnowledgeBaseIndex(
  workspaceRoot: string,
  memoryFolderRelative: string,
): KnowledgeBaseIndex {
  const readOrder = [
    "INDEX.json",
    "architecture.json",
    "summaries.json",
    "flows.json",
    "dependency-graph.json",
    "modules.json",
    "ai-context.json",
  ];
  return {
    schemaVersion: "1.0",
    generatedAt: new Date().toISOString(),
    workspaceRoot,
    memoryFolderRelative,
    instructionsForAgents: AGENT_INSTRUCTIONS,
    readOrder,
    artifacts: [
      {
        name: "INDEX",
        relativePath: "INDEX.json",
        purpose: "Entry manifest: how to navigate the knowledge base.",
        keyFields: ["readOrder", "artifacts", "instructionsForAgents"],
      },
      {
        name: "architecture",
        relativePath: "architecture.json",
        purpose: "High-level workspace stats and top-level folders.",
        keyFields: ["stats", "topLevelFolders"],
      },
      {
        name: "summaries",
        relativePath: "summaries.json",
        purpose: "Short per-module cards for fast scanning.",
        keyFields: ["modules[].moduleId", "modules[].purpose", "modules[].exposedApis"],
      },
      {
        name: "flows",
        relativePath: "flows.json",
        purpose: "HTTP/feature flows with ordered steps linked by moduleId.",
        keyFields: ["flows[].id", "flows[].entry", "flows[].flow[].moduleId"],
      },
      {
        name: "dependency-graph",
        relativePath: "dependency-graph.json",
        purpose: "Directed edges; adjacency + reverseAdjacency; path↔moduleId map.",
        keyFields: ["moduleIdByPath", "adjacency", "reverseAdjacency", "edges"],
      },
      {
        name: "modules",
        relativePath: "modules.json",
        purpose: "Full structured analysis per moduleId (summary, facts, evidence).",
        keyFields: ["modules[moduleId].summary", "facts", "evidence", "relatedModuleIds"],
      },
      {
        name: "ai-context",
        relativePath: "ai-context.json",
        purpose: "Token-efficient curated slice for prompts; still points to readOrder.",
        keyFields: ["instructions", "readOrder", "contextBlocks"],
      },
    ],
  };
}
