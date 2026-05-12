import * as fs from "fs/promises";
import * as path from "path";
import { Project, QuoteKind, type ProjectOptions, type SourceFile } from "ts-morph";
import { log } from "../utils/logger";
import { normalizeFsPath } from "../utils/paths";

/**
 * Owns a ts-morph {@link Project} for the workspace. Supports incremental add/remove.
 */
export class TsMorphProjectService {
  private project: Project | null = null;
  private workspaceRoot = "";
  private tsConfigPath: string | undefined;

  reset(): void {
    this.project = null;
    this.workspaceRoot = "";
    this.tsConfigPath = undefined;
  }

  getWorkspaceRoot(): string {
    return this.workspaceRoot;
  }

  async ensureProject(workspaceRoot: string, filePaths: string[]): Promise<Project> {
    if (this.project && this.workspaceRoot === workspaceRoot) {
      await this.syncFiles(filePaths);
      return this.project;
    }
    this.reset();
    this.workspaceRoot = normalizeFsPath(workspaceRoot);
    this.tsConfigPath = await findTsConfig(this.workspaceRoot);
    const looseCompiler = {
      allowJs: true,
      checkJs: false,
      skipLibCheck: true,
      target: 99 satisfies number,
      module: 1,
      moduleResolution: 2,
      jsx: 4,
      esModuleInterop: true,
    };
    const options: ProjectOptions = {
      ...(this.tsConfigPath
        ? { tsConfigFilePath: this.tsConfigPath }
        : {
            skipAddingFilesFromTsConfig: true,
            compilerOptions: looseCompiler,
          }),
      manipulationSettings: {
        quoteKind: QuoteKind.Double,
      },
    };
    this.project = new Project(options);
    if (!this.tsConfigPath) {
      this.project.addSourceFilesAtPaths(filePaths);
    } else {
      await this.syncFiles(filePaths);
    }
    log.info("ts-morph project ready", {
      tsConfig: this.tsConfigPath,
      fileCount: this.project.getSourceFiles().length,
    });
    return this.project;
  }

  getProject(): Project {
    if (!this.project) {
      throw new Error("TsMorphProjectService: project not initialized");
    }
    return this.project;
  }

  getSourceFile(absolutePath: string): SourceFile | undefined {
    if (!this.project) {
      return undefined;
    }
    const norm = normalizeFsPath(absolutePath);
    return (
      this.project.getSourceFile(norm) ??
      this.project.getSourceFile(norm.replace(/\\/g, "/")) ??
      this.project.addSourceFileAtPath(norm)
    );
  }

  removeSourceFile(absolutePath: string): void {
    if (!this.project) {
      return;
    }
    const sf = this.project.getSourceFile(normalizeFsPath(absolutePath));
    if (sf) {
      this.project.removeSourceFile(sf);
    }
  }

  private async syncFiles(filePaths: string[]): Promise<void> {
    if (!this.project) {
      return;
    }
    const want = new Set(filePaths.map((p) => normalizeFsPath(p)));
    for (const sf of this.project.getSourceFiles()) {
      const fp = sf.getFilePath();
      if (fp.includes("node_modules")) {
        continue;
      }
      if (!want.has(normalizeFsPath(fp))) {
        this.project.removeSourceFile(sf);
      }
    }
    for (const fp of want) {
      if (!this.project.getSourceFile(fp)) {
        try {
          await fs.access(fp);
          this.project.addSourceFileAtPath(fp);
        } catch {
          /* missing file */
        }
      }
    }
  }
}

async function findTsConfig(workspaceRoot: string): Promise<string | undefined> {
  const candidates = ["tsconfig.json", "jsconfig.json"];
  for (const c of candidates) {
    const p = path.join(workspaceRoot, c);
    try {
      await fs.access(p);
      return p;
    } catch {
      /* continue */
    }
  }
  return undefined;
}
