import * as fs from "fs/promises";
import * as path from "path";
import type {
  AiContextJson,
  ArchitectureSnapshot,
  DependencyGraphJson,
  FlowsJson,
  KnowledgeBaseIndex,
  ModulesJson,
  SummariesJson,
} from "../types";
import { log } from "../utils/logger";
import type { IStorage } from "./IStorage";

export class MemoryStorage implements IStorage {
  constructor(private readonly relativeMemoryFolder: string) {}

  memoryDir(workspaceRoot: string): string {
    return path.join(workspaceRoot, this.relativeMemoryFolder);
  }

  async ensureWorkspaceReady(workspaceRoot: string): Promise<void> {
    const dir = this.memoryDir(workspaceRoot);
    await fs.mkdir(dir, { recursive: true });
  }

  private async writeJson<T>(workspaceRoot: string, name: string, data: T): Promise<void> {
    const dir = this.memoryDir(workspaceRoot);
    await fs.mkdir(dir, { recursive: true });
    const target = path.join(dir, name);
    const tmp = `${target}.tmp`;
    const body = JSON.stringify(data, null, 2);
    await fs.writeFile(tmp, body, "utf8");
    await fs.rename(tmp, target);
    log.debug(`Wrote ${name}`, { bytes: body.length });
  }

  async writeArchitecture(data: ArchitectureSnapshot): Promise<void> {
    await this.writeJson(data.workspaceRoot, "architecture.json", data);
  }

  async writeDependencyGraph(data: DependencyGraphJson): Promise<void> {
    await this.writeJson(data.workspaceRoot, "dependency-graph.json", data);
  }

  async writeFlows(data: FlowsJson): Promise<void> {
    await this.writeJson(data.workspaceRoot, "flows.json", data);
  }

  async writeSummaries(data: SummariesJson): Promise<void> {
    await this.writeJson(data.workspaceRoot, "summaries.json", data);
  }

  async writeModules(data: ModulesJson): Promise<void> {
    await this.writeJson(data.workspaceRoot, "modules.json", data);
  }

  async writeAiContext(data: AiContextJson): Promise<void> {
    await this.writeJson(data.workspaceRoot, "ai-context.json", data);
  }

  async writeKnowledgeIndex(data: KnowledgeBaseIndex): Promise<void> {
    await this.writeJson(data.workspaceRoot, "INDEX.json", data);
  }

  async readDependencyGraph(workspaceRoot: string): Promise<DependencyGraphJson | undefined> {
    return readJson<DependencyGraphJson>(path.join(this.memoryDir(workspaceRoot), "dependency-graph.json"));
  }

  async readModules(workspaceRoot: string): Promise<ModulesJson | undefined> {
    return readJson<ModulesJson>(path.join(this.memoryDir(workspaceRoot), "modules.json"));
  }

  async readSummaries(workspaceRoot: string): Promise<SummariesJson | undefined> {
    return readJson<SummariesJson>(path.join(this.memoryDir(workspaceRoot), "summaries.json"));
  }

  async readFlows(workspaceRoot: string): Promise<FlowsJson | undefined> {
    return readJson<FlowsJson>(path.join(this.memoryDir(workspaceRoot), "flows.json"));
  }
}

async function readJson<T>(file: string): Promise<T | undefined> {
  try {
    const raw = await fs.readFile(file, "utf8");
    return JSON.parse(raw) as T;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      return undefined;
    }
    log.warn("readJson failed", { file, err: e });
    return undefined;
  }
}
