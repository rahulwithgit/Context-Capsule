import * as fs from "fs/promises";
import * as path from "path";
import * as vscode from "vscode";
import { readEngineOptions } from "./config/engineOptions";
import { MemoryEngine } from "./engine/memoryEngine";
import { ParserRegistry } from "./parser/parserRegistry";
import { TsMorphProjectService } from "./parser/tsMorphProject";
import { MemoryStorage } from "./storage/MemoryStorage";
import { log } from "./utils/logger";
import { buildCursorRulesSnippet } from "./utils/cursorRules";
import { isSourceFile, moduleIdFromWorkspace, normalizeFsPath } from "./utils/paths";
import { listCycles } from "./graph/graphTraversal";
import { IncrementalWatcher } from "./watcher/incrementalWatcher";

let engine: MemoryEngine | undefined;
let watcher: IncrementalWatcher | undefined;

function getMemoryFolder(): string {
  return readEngineOptions()?.memoryFolder ?? ".project-memory";
}

function ensureEngine(context: vscode.ExtensionContext): MemoryEngine | undefined {
  const opts = readEngineOptions();
  if (!opts) {
    void vscode.window.showWarningMessage(
      "Context Capsule needs a folder workspace. Use File → Open Folder, then try again.",
    );
    return undefined;
  }
  if (engine) {
    return engine;
  }
  const workspace = vscode.workspace.workspaceFolders![0];
  const morph = new TsMorphProjectService();
  const registry = new ParserRegistry(morph);
  const storage = new MemoryStorage(opts.memoryFolder);
  engine = new MemoryEngine(
    workspace.uri.fsPath,
    opts,
    storage,
    registry.getDefault(),
    morph,
  );
  watcher = new IncrementalWatcher(engine, opts.debounceMs);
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
        "Knowledge base written. Agents: open .project-memory/INDEX.json then ai-context.json.",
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
      const sample = g.edges.slice(0, 80).map((ed) => `${path.basename(ed.from)} → ${path.basename(ed.to)} [${ed.kind}]`);
      const cycles = listCycles(g);
      const callCount = g.edges.filter((x) => x.kind === "calls").length;
      const doc = await vscode.workspace.openTextDocument({
        content: [
          "# Dependency graph (sample)",
          `Nodes: ${g.nodes.length}  Edges: ${g.edges.length}  (calls: ${callCount})`,
          cycles.length ? `Cycles: ${cycles.length}` : "Cycles: none detected",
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
      await runWithProgress("Context Capsule: AI context", () => e.runFullIndex());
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
        void vscode.window.showWarningMessage("Save the file first.");
        return;
      }
      const e = ensureEngine(context);
      if (!e) {
        return;
      }
      const norm = normalizeFsPath(doc.uri.fsPath);
      if (!isSourceFile(norm)) {
        void vscode.window.showInformationMessage("Only JavaScript/TypeScript files are analyzed.");
      }
      await e.runIncremental([norm]);
      const mid = moduleIdFromWorkspace(e.getWorkspaceRoot(), norm);
      const record = e.getModuleRecord(mid);
      const content = record
        ? JSON.stringify(record, null, 2)
        : "No module record — run Generate Knowledge Base first.";
      const outDoc = await vscode.workspace.openTextDocument({ content, language: "json" });
      await vscode.window.showTextDocument(outDoc, { preview: true });
    }),
    vscode.commands.registerCommand("contextCapsule.copyAiContext", async () => {
      const e = ensureEngine(context);
      if (!e) {
        return;
      }
      const root = e.getWorkspaceRoot();
      const mem = getMemoryFolder();
      const indexPath = path.join(root, mem, "INDEX.json");
      const aiPath = path.join(root, mem, "ai-context.json");
      try {
        const indexRaw = await fs.readFile(indexPath, "utf8");
        const aiRaw = await fs.readFile(aiPath, "utf8");
        const bundle = `# Context Capsule (paste into agent)\n\n## INDEX.json\n${indexRaw}\n\n## ai-context.json\n${aiRaw}`;
        await vscode.env.clipboard.writeText(bundle);
        void vscode.window.showInformationMessage("Copied INDEX + ai-context to clipboard.");
      } catch {
        await runWithProgress("Context Capsule: building context", () => e.runFullIndex());
        try {
          const indexRaw = await fs.readFile(indexPath, "utf8");
          const aiRaw = await fs.readFile(aiPath, "utf8");
          const bundle = `# Context Capsule\n\n## INDEX.json\n${indexRaw}\n\n## ai-context.json\n${aiRaw}`;
          await vscode.env.clipboard.writeText(bundle);
          void vscode.window.showInformationMessage("Built memory and copied to clipboard.");
        } catch (err) {
          void vscode.window.showErrorMessage(`Copy failed: ${err}`);
        }
      }
    }),
    vscode.commands.registerCommand("contextCapsule.writeCursorRules", async () => {
      const opts = readEngineOptions();
      if (!opts) {
        return;
      }
      const root = vscode.workspace.workspaceFolders![0].uri.fsPath;
      const rulesDir = path.join(root, ".cursor", "rules");
      const target = path.join(rulesDir, "context-capsule-memory.mdc");
      const content = buildCursorRulesSnippet(opts.memoryFolder);
      await fs.mkdir(rulesDir, { recursive: true });
      await fs.writeFile(target, content, "utf8");
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(target));
      await vscode.window.showTextDocument(doc, { preview: false });
      void vscode.window.showInformationMessage(`Wrote ${target}`);
    }),
  );

  if (vscode.workspace.workspaceFolders?.[0]) {
    ensureEngine(context);
  }
}

export function deactivate(): void {
  watcher?.dispose();
  watcher = undefined;
  engine = undefined;
}
