import * as fs from "fs/promises";
import * as path from "path";
import * as vscode from "vscode";
import type {
  CodeSignals,
  DependencyGraphJson,
  FileAnalysis,
  FlowDocument,
  GraphEdge,
  LanguageParser,
  MemoryEngineOptions,
  ModuleRecord,
  ProjectMap,
  ScanOptions,
} from "../types";
import { compressForAi } from "../context/aiContextCompressor";
import { DependencyGraphBuilder } from "../graph/dependencyGraphBuilder";
import { extractCallEdges } from "../parser/callGraphExtractor";
import { log } from "../utils/logger";
import { matchesScanScope } from "../utils/globFilter";
import { moduleIdFromWorkspace, normalizeFsPath } from "../utils/paths";
import { CodebaseScanner } from "../scanner/codebaseScanner";
import { buildArchitectureSnapshot, buildModuleSummaries } from "../summarizer/knowledgeBaseGenerator";
import { buildKnowledgeBaseIndex } from "../summarizer/knowledgeIndex";
import { buildModuleRecords } from "../summarizer/moduleRecords";
import type { IStorage } from "../storage/IStorage";
import type { TsMorphProjectService } from "../parser/tsMorphProject";

type IndexProgress = vscode.Progress<{ message?: string; increment?: number }>;

function emptySignals(): CodeSignals {
  return {
    usesExpress: false,
    usesNest: false,
    usesReact: false,
    databaseClients: [],
    queueClients: [],
    redisClients: [],
    cronPatterns: [],
    websocketHints: [],
    eventEmitter: false,
  };
}

function minimalFallbackAnalysis(absPath: string): FileAnalysis {
  return {
    path: normalizeFsPath(absPath),
    language: "unknown",
    imports: [],
    exports: [],
    symbols: [],
    routes: [],
    signals: emptySignals(),
  };
}

export class MemoryEngine {
  private readonly scanner: CodebaseScanner;
  private readonly graphBuilder = new DependencyGraphBuilder();
  private projectMap: ProjectMap | null = null;
  private modules: Record<string, FileAnalysis> = {};
  private moduleRecords: Record<string, ModuleRecord> = {};
  private graph: DependencyGraphJson | null = null;
  private flows: FlowDocument[] = [];
  private indexMutex = Promise.resolve();

  constructor(
    private readonly workspaceRoot: string,
    private readonly options: MemoryEngineOptions,
    private readonly storage: IStorage,
    private readonly parser: LanguageParser,
    private readonly morph: TsMorphProjectService,
  ) {
    this.scanner = new CodebaseScanner(parser);
  }

  private scanOptions(): ScanOptions {
    return {
      maxFiles: this.options.maxFilesPerScan,
      includeGlobs: this.options.includeGlobs,
      excludeGlobs: this.options.excludeGlobs,
    };
  }

  getWorkspaceRoot(): string {
    return normalizeFsPath(this.workspaceRoot);
  }

  getLastGraph(): DependencyGraphJson | null {
    return this.graph;
  }

  getModules(): Record<string, FileAnalysis> {
    return { ...this.modules };
  }

  getModuleRecord(moduleIdOrPath: string): ModuleRecord | undefined {
    const root = this.getWorkspaceRoot();
    const asId = moduleIdOrPath.includes(path.sep) || moduleIdOrPath.startsWith("/")
      ? moduleIdFromWorkspace(root, normalizeFsPath(moduleIdOrPath))
      : moduleIdOrPath;
    return this.moduleRecords[asId];
  }

  getFlows(): FlowDocument[] {
    return [...this.flows];
  }

  async runFullIndex(progress?: IndexProgress): Promise<void> {
    await this.withMutex(async () => {
      const rootUri = vscode.Uri.file(this.getWorkspaceRoot());
      progress?.report({ message: "Scanning workspace…" });
      const map = await this.scanner.scan(rootUri, this.scanOptions());
      this.projectMap = map;
      this.morph.reset();
      await this.morph.ensureProject(map.root, map.files);
      const files: Record<string, FileAnalysis> = {};
      const total = map.files.length || 1;
      let done = 0;
      for (const f of map.files) {
        const fa = await this.parser.analyzeFile(f, map);
        files[normalizeFsPath(fa.path)] = fa;
        done++;
        if (done % 50 === 0) {
          progress?.report({ message: `Analyzing ${done}/${total}…` });
        }
      }
      this.modules = files;
      progress?.report({ message: "Building dependency graph…" });
      const callEdges = this.collectCallEdges(map);
      const graph = await this.graphBuilder.build(
        map.root,
        files,
        this.options.useDependencyCruiser,
        callEdges,
      );
      this.graph = graph;
      progress?.report({ message: "Detecting flows…" });
      const flows = await this.parser.detectFlows(files, graph, this.options.maxFlows);
      this.flows = flows;
      await this.persistAll(map.root, files, graph, flows);
      progress?.report({ message: "Knowledge base written." });
    });
  }

  async runIncremental(paths: string[]): Promise<void> {
    if (!this.projectMap) {
      await this.runFullIndex();
      return;
    }
    await this.withMutex(async () => {
      const map = this.projectMap!;
      const normPaths: string[] = [];
      for (const p of paths) {
        const n = normalizeFsPath(p);
        try {
          await fs.access(n);
          if (!this.matchesIncrementalScope(n, map.root)) {
            continue;
          }
          if (!map.files.includes(n)) {
            map.files.push(n);
          }
          normPaths.push(n);
        } catch {
          delete this.modules[n];
          delete this.moduleRecords[moduleIdFromWorkspace(map.root, n)];
          map.files = map.files.filter((f) => f !== n);
          this.morph.removeSourceFile(n);
        }
      }
      if (normPaths.length === 0) {
        await this.rebuildGraphAndDownstream();
        await this.persistAll(map.root, this.modules, this.graph!, this.flows);
        return;
      }
      await this.morph.ensureProject(map.root, map.files);
      for (const p of normPaths) {
        try {
          const fa = await this.parser.analyzeFile(p, map);
          this.modules[normalizeFsPath(fa.path)] = fa;
        } catch (e) {
          log.error("incremental analyze failed", e);
          const key = normalizeFsPath(p);
          this.modules[key] = this.modules[key] ?? minimalFallbackAnalysis(key);
        }
      }
      await this.rebuildGraphAndDownstream();
      await this.persistAll(map.root, this.modules, this.graph!, this.flows);
    });
  }

  private matchesIncrementalScope(absolutePath: string, root: string): boolean {
    return matchesScanScope(
      absolutePath,
      root,
      this.options.includeGlobs,
      this.options.excludeGlobs,
    );
  }

  private collectCallEdges(map: ProjectMap): GraphEdge[] {
    if (!this.options.enableCallGraph) {
      return [];
    }
    const pathSet = new Set(map.files.map((f) => normalizeFsPath(f)));
    const all: GraphEdge[] = [];
    for (const f of map.files) {
      const sf = this.morph.getSourceFile(f);
      if (sf) {
        all.push(...extractCallEdges(sf, pathSet));
      }
    }
    log.info("Call graph edges extracted", { count: all.length });
    return all;
  }

  private async rebuildGraphAndDownstream(): Promise<void> {
    if (!this.projectMap) {
      return;
    }
    const callEdges = this.collectCallEdges(this.projectMap);
    const graph = await this.graphBuilder.build(
      this.projectMap.root,
      this.modules,
      this.options.useDependencyCruiser,
      callEdges,
    );
    this.graph = graph;
    this.flows = await this.parser.detectFlows(
      this.modules,
      graph,
      this.options.maxFlows,
    );
  }

  private async persistAll(
    root: string,
    files: Record<string, FileAnalysis>,
    graph: DependencyGraphJson,
    flows: FlowDocument[],
  ): Promise<void> {
    await this.storage.ensureWorkspaceReady(root);
    const summaries = buildModuleSummaries(root, files, graph);
    this.moduleRecords = buildModuleRecords(root, files, summaries);
    const arch = buildArchitectureSnapshot(root, files, graph, flows);
    await this.storage.writeArchitecture(arch);
    await this.storage.writeDependencyGraph(graph);
    await this.storage.writeFlows({
      version: 2,
      generatedAt: new Date().toISOString(),
      workspaceRoot: root,
      flows,
    });
    await this.storage.writeSummaries({
      version: 2,
      generatedAt: new Date().toISOString(),
      workspaceRoot: root,
      modules: summaries,
    });
    await this.storage.writeModules({
      version: 2,
      generatedAt: new Date().toISOString(),
      workspaceRoot: root,
      modules: this.moduleRecords,
    });
    const index = buildKnowledgeBaseIndex(root, this.options.memoryFolder);
    await this.storage.writeKnowledgeIndex(index);
    const focus = vscode.window.activeTextEditor?.document.uri.fsPath
      ? [vscode.window.activeTextEditor.document.uri.fsPath]
      : [];
    const ai = compressForAi({
      workspaceRoot: root,
      memoryFolderRelative: this.options.memoryFolder,
      graph,
      modules: files,
      summaries,
      flows,
      focusPaths: focus,
      maxRelatedFiles: 40,
      snippetMaxChars: 1200,
    });
    await this.storage.writeAiContext(ai);
    log.info("Persisted .project-memory", arch.stats);
  }

  private withMutex<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.indexMutex.then(fn, fn);
    this.indexMutex = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }
}
