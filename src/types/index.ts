/**
 * Core domain types for the AI Codebase Memory Engine.
 * Designed for multi-language extension: parsers implement LanguageParser.
 */

export type GraphEdgeKind =
  | "imports"
  | "calls"
  | "implements"
  | "extends"
  | "injects"
  | "route-handler"
  | "queue-publish"
  | "queue-consume"
  | "event-emit"
  | "event-on"
  | "db-access"
  | "middleware"
  | "module";

export interface GraphNode {
  id: string;
  path: string;
  label: string;
  kind: "file" | "symbol" | "module";
  language?: string;
  meta?: Record<string, unknown>;
}

export interface GraphEdge {
  from: string;
  to: string;
  kind: GraphEdgeKind;
  weight?: number;
  meta?: Record<string, unknown>;
}

export interface DependencyGraphJson {
  version: 2;
  generatedAt: string;
  workspaceRoot: string;
  /** Absolute normalized path → stable moduleId (POSIX rel. to workspace) */
  moduleIdByPath: Record<string, string>;
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** Outgoing edges by node id (absolute path for file nodes) */
  adjacency: Record<string, GraphEdge[]>;
  /** Incoming edges by node id (who depends on this file) */
  reverseAdjacency: Record<string, GraphEdge[]>;
}

export interface RouteDefinition {
  method: string;
  pathPattern: string;
  handlerRef?: string;
  file: string;
  line: number;
  framework: "express" | "nest" | "unknown";
}

export interface SymbolSummary {
  name: string;
  kind: "class" | "function" | "interface" | "type" | "variable" | "method" | "enum" | "decorator-target";
  exported: boolean;
  line?: number;
}

export interface FileAnalysis {
  path: string;
  language: string;
  imports: string[];
  exports: string[];
  symbols: SymbolSummary[];
  routes: RouteDefinition[];
  /** Heuristic tags for flow / summarization */
  signals: CodeSignals;
}

export interface CodeSignals {
  usesExpress: boolean;
  usesNest: boolean;
  usesReact: boolean;
  databaseClients: string[];
  queueClients: string[];
  redisClients: string[];
  cronPatterns: string[];
  websocketHints: string[];
  eventEmitter: boolean;
}

export interface ModuleSummary {
  /** Same as moduleId: POSIX path relative to workspace */
  id: string;
  moduleId: string;
  path: string;
  purpose: string;
  dependencies: string[];
  dependents: string[];
  /** moduleIds of local dependencies when resolvable */
  dependencyModuleIds: string[];
  exposedApis: string[];
  businessRole: string;
  importantMethods: string[];
  relatedFiles: string[];
  relatedModuleIds: string[];
  routes: RouteDefinition[];
  signals: CodeSignals;
}

/** Layered record for LLM drill-down (modules.json v2) */
export interface ModuleFacts {
  language: string;
  imports: string[];
  exports: string[];
  symbols: SymbolSummary[];
  routes: RouteDefinition[];
  signals: CodeSignals;
}

export interface ModuleEvidence {
  kind: "route" | "export" | "symbol";
  ref: string;
  line?: number;
  detail: string;
}

export interface ModuleRecord {
  moduleId: string;
  /** Absolute normalized path on disk */
  path: string;
  /** Short narrative — read this first */
  summary: string;
  businessRole: string;
  facts: ModuleFacts;
  evidence: ModuleEvidence[];
  /** Neighbor moduleIds (local imports) */
  relatedModuleIds: string[];
}

export interface FlowStep {
  order: number;
  ref: string;
  kind: "http" | "controller" | "service" | "validation" | "queue" | "worker" | "db" | "middleware" | "unknown";
  file?: string;
  moduleId?: string;
  line?: number;
  tags?: string[];
}

export interface FlowDocument {
  id: string;
  feature: string;
  entry: string;
  /** moduleId of the file that declared the route / entry */
  entryModuleId?: string;
  framework?: string;
  tags?: string[];
  rationale?: string;
  flow: FlowStep[];
  evidence: { file: string; moduleId?: string; detail: string }[];
}

export interface ProjectMap {
  root: string;
  files: string[];
  tsConfigPaths: string[];
}

export interface ArchitectureSnapshot {
  version: 1;
  generatedAt: string;
  workspaceRoot: string;
  stats: {
    fileCount: number;
    edgeCount: number;
    flowCount: number;
    moduleCount: number;
  };
  topLevelFolders: string[];
}

export interface SummariesJson {
  version: 2;
  generatedAt: string;
  workspaceRoot: string;
  modules: ModuleSummary[];
}

export interface ModulesJson {
  version: 2;
  generatedAt: string;
  workspaceRoot: string;
  /** moduleId → layered module record for agents */
  modules: Record<string, ModuleRecord>;
}

export interface FlowsJson {
  version: 2;
  generatedAt: string;
  workspaceRoot: string;
  flows: FlowDocument[];
}

export interface AiContextJson {
  version: 2;
  generatedAt: string;
  workspaceRoot: string;
  /** How agents should consume this bundle */
  instructions: string;
  readOrder: string[];
  artifactHints: { file: string; purpose: string }[];
  compressed: {
    moduleDigest: string;
    graphDigest: string;
    flowDigest: string;
  };
  contextBlocks: AiContextBlock[];
}

export interface AiContextBlock {
  title: string;
  content: string;
  tokenHint?: number;
}

/** Single entry point: start here for humans and LLMs */
export interface KnowledgeBaseIndex {
  schemaVersion: "1.0";
  generatedAt: string;
  workspaceRoot: string;
  memoryFolderRelative: string;
  instructionsForAgents: string;
  /** Filenames inside .project-memory/ in recommended read order */
  readOrder: string[];
  artifacts: { name: string; relativePath: string; purpose: string; keyFields: string[] }[];
}

export interface LanguageParser {
  readonly id: string;
  /** Supported file extensions including dot, e.g. ".ts" */
  readonly extensions: readonly string[];
  scanProject(root: vscodeUriLike, scan: ScanOptions): Promise<ProjectMap>;
  analyzeFile(absolutePath: string, projectMap: ProjectMap): Promise<FileAnalysis>;
  detectFlows(
    files: Record<string, FileAnalysis>,
    graph: DependencyGraphJson,
    maxFlows: number,
  ): Promise<FlowDocument[]>;
}

/** Minimal URI shape to avoid importing vscode in types-only consumers */
export interface vscodeUriLike {
  fsPath: string;
}

export interface IndexState {
  lastFullScanAt?: string;
  dirtyPaths: Set<string>;
}

export interface ScanOptions {
  maxFiles: number;
  /** If non-empty, only files matching at least one glob (relative to workspace) are indexed. */
  includeGlobs: string[];
  excludeGlobs: string[];
}

export interface MemoryEngineOptions {
  memoryFolder: string;
  debounceMs: number;
  maxFilesPerScan: number;
  useDependencyCruiser: boolean;
  includeGlobs: string[];
  excludeGlobs: string[];
  /** Cap flows.json size (keeps highest-signal routes). */
  maxFlows: number;
  /** Extract ts-morph call edges between indexed files. */
  enableCallGraph: boolean;
}
