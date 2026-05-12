import type {
  AiContextJson,
  ArchitectureSnapshot,
  DependencyGraphJson,
  FlowsJson,
  KnowledgeBaseIndex,
  ModulesJson,
  SummariesJson,
} from "../types";

export interface IStorage {
  ensureWorkspaceReady(workspaceRoot: string): Promise<void>;
  writeArchitecture(data: ArchitectureSnapshot): Promise<void>;
  writeDependencyGraph(data: DependencyGraphJson): Promise<void>;
  writeFlows(data: FlowsJson): Promise<void>;
  writeSummaries(data: SummariesJson): Promise<void>;
  writeModules(data: ModulesJson): Promise<void>;
  writeAiContext(data: AiContextJson): Promise<void>;
  writeKnowledgeIndex(data: KnowledgeBaseIndex): Promise<void>;
  readDependencyGraph(workspaceRoot: string): Promise<DependencyGraphJson | undefined>;
  readModules(workspaceRoot: string): Promise<ModulesJson | undefined>;
  readSummaries(workspaceRoot: string): Promise<SummariesJson | undefined>;
  readFlows(workspaceRoot: string): Promise<FlowsJson | undefined>;
  memoryDir(workspaceRoot: string): string;
}
