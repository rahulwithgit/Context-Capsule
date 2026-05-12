import * as path from "path";
import * as vscode from "vscode";
import { MemoryEngine } from "./engine/memoryEngine";
import { DefaultJsTsParser } from "./parser/defaultJsTsParser";
import { TsMorphProjectService } from "./parser/tsMorphProject";
import { MemoryStorage } from "./storage/MemoryStorage";
import { log } from "./utils/logger";
import { isSourceFile, normalizeFsPath } from "./utils/paths";
import { toGraphLib } from "./graph/dependencyGraphBuilder";
import { listCycles } from "./graph/graphTraversal";
import { IncrementalWatcher } from "./watcher/incrementalWatcher";

let engine: MemoryEngine | undefined;
let watcher: IncrementalWatcher | undefined;

function getMemoryFolder(): string {
  const cfg = vscode.workspace.getConfiguration("contextCapsule");
  return (cfg.get<string>("memoryFolder") ?? ".project-memory").replace(/^\/+/, "");
}

function ensureEngine(context: vscode.ExtensionContext): MemoryEngine | undefined {
  const workspace = vscode.workspace.workspaceFolders?.[0];
  if (!workspace) {
    void vscode.window.showWarningMessage(
      "Context Capsule needs a folder workspace. Use File → Open Folder, then try again.",
    );
    return undefined;
  }
  if (engine) {
    return engine;
  }
  const cfg = vscode.workspace.getConfiguration("contextCapsule");
  const memoryFolder = getMemoryFolder();
  const debounceMs = cfg.get<number>("debounceMs") ?? 750;
  const maxFilesPerScan = cfg.get<number>("maxFilesPerScan") ?? 15000;
  const useDependencyCruiser = cfg.get<boolean>("useDependencyCruiser") ?? true;

  const morph = new TsMorphProjectService();
  const parser = new DefaultJsTsParser(morph);
  const storage = new MemoryStorage(memoryFolder);
  engine = new MemoryEngine(
    workspace.uri.fsPath,
    { memoryFolder, debounceMs, maxFilesPerScan, useDependencyCruiser },
    storage,
    parser,
    morph,
  );
  watcher = new IncrementalWatcher(engine, debounceMs);
  watcher.start(context);
  log.info("Context Capsule engine started", { root: workspace.uri.fsPath });
  return engine;
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const runWithProgress = async (title: string, fn: () => Promise<void>) => {
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title, cancellable: false },
      async () => {
        await fn();
      },
    );
  };

  context.subscriptions.push(
    vscode.commands.registerCommand("contextCapsule.generateKnowledgeBase", async () => {
      const e = ensureEngine(context);
      if (!e) {
        return;
      }
      await runWithProgress("Context Capsule: generating knowledge base", () => e.runFullIndex());
      void vscode.window.showInformationMessage(
        "Context Capsule: knowledge base generated. Start agents at .project-memory/INDEX.json then ai-context.json.",
      );
    }),
    vscode.commands.registerCommand("contextCapsule.refreshArchitecture", async () => {
      const e = ensureEngine(context);
      if (!e) {
        return;
      }
      await runWithProgress("Context Capsule: refreshing architecture", () => e.runFullIndex());
      void vscode.window.showInformationMessage("Context Capsule: architecture refreshed.");
    }),
    vscode.commands.registerCommand("contextCapsule.showDependencyGraph", async () => {
      const e = ensureEngine(context);
      if (!e) {
        return;
      }
      const g = e.getLastGraph();
      if (!g) {
        void vscode.window.showWarningMessage("Run “Generate Knowledge Base” first.");
        return;
      }
      const gl = toGraphLib(g);
      const sample = g.edges.slice(0, 80).map((ed) => `${path.basename(ed.from)} → ${path.basename(ed.to)} [${ed.kind}]`);
      const cycles = listCycles(g);
      const doc = await vscode.workspace.openTextDocument({
        content: [
          "# Dependency graph (sample)",
          `Nodes: ${g.nodes.length}  Edges: ${g.edges.length}  graphlib edges: ${gl.edges().length}`,
          cycles.length ? `Cycles (graphlib): ${cycles.length}` : "Cycles: none detected",
          "",
          ...sample,
        ].join("\n"),
        language: "markdown",
      });
      await vscode.window.showTextDocument(doc, { preview: true });
    }),
    vscode.commands.registerCommand("contextCapsule.generateAiContext", async () => {
      const e = ensureEngine(context);
      if (!e) {
        return;
      }
      await runWithProgress("Context Capsule: AI context", async () => {
        await e.runFullIndex();
      });
      const root = e.getWorkspaceRoot();
      const p = path.join(root, getMemoryFolder(), "ai-context.json");
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(p));
      await vscode.window.showTextDocument(doc, { preview: false });
    }),
    vscode.commands.registerCommand("contextCapsule.analyzeCurrentModule", async () => {
      const ed = vscode.window.activeTextEditor;
      if (!ed) {
        void vscode.window.showWarningMessage("Open a source file in the editor.");
        return;
      }
      const doc = ed.document;
      if (doc.isUntitled) {
        void vscode.window.showWarningMessage(
          "Save the file first — Context Capsule reads the file from disk for incremental analysis.",
        );
        return;
      }
      const e = ensureEngine(context);
      if (!e) {
        return;
      }
      const fp = doc.uri.fsPath;
      const norm = normalizeFsPath(fp);
      if (!isSourceFile(norm)) {
        void vscode.window.showInformationMessage(
          "Context Capsule only parses JavaScript and TypeScript. Open a .ts/.tsx/.js file here, or run “Generate Knowledge Base” to index the whole JS/TS tree.",
        );
      }
      await e.runIncremental([norm]);
      const mods = e.getModules();
      const mod =
        mods[norm] ??
        Object.keys(mods).find((k) => normalizeFsPath(k) === norm || path.normalize(k) === norm);
      const resolved = typeof mod === "string" ? mods[mod] : mod;
      const content = resolved
        ? JSON.stringify(resolved, null, 2)
        : "No analysis yet — run “Generate Knowledge Base” once, then try again (check Output → Context Capsule for errors).";
      const outDoc = await vscode.workspace.openTextDocument({ content, language: "json" });
      await vscode.window.showTextDocument(outDoc, { preview: true });
    }),
  );

  const ws = vscode.workspace.workspaceFolders?.[0];
  if (ws) {
    ensureEngine(context);
  } else {
    log.warn("Context Capsule: no workspace folder yet — commands will start the engine once you open a folder.");
  }
}

export function deactivate(): void {
  watcher?.dispose();
  watcher = undefined;
  engine = undefined;
}
