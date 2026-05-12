import * as vscode from "vscode";
import { debounce } from "../utils/debounce";
import { log } from "../utils/logger";
import { isSourceFile, normalizeFsPath, shouldIgnorePath } from "../utils/paths";
import type { MemoryEngine } from "../engine/memoryEngine";

/**
 * Subscribes to workspace FS events and triggers incremental indexing.
 */
export class IncrementalWatcher implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];
  private readonly pending = new Set<string>();
  private readonly flush: () => void;

  constructor(
    private readonly engine: MemoryEngine,
    debounceMs: number,
  ) {
    this.flush = debounce(() => {
      const paths = [...this.pending];
      this.pending.clear();
      if (paths.length) {
        void this.engine.runIncremental(paths);
      }
    }, debounceMs);
  }

  start(context: vscode.ExtensionContext): void {
    const root = this.engine.getWorkspaceRoot();
    const pattern = new vscode.RelativePattern(root, "**/*.{ts,tsx,js,jsx,mjs,cjs,mts,cts}");
    const watcher = vscode.workspace.createFileSystemWatcher(pattern, false, false, false);
    const on = (uri: vscode.Uri, kind: string) => {
      const p = normalizeFsPath(uri.fsPath);
      if (!isSourceFile(p) || shouldIgnorePath(p, root)) {
        return;
      }
      log.debug(`FS ${kind}`, { p });
      this.pending.add(p);
      this.flush();
    };
    this.disposables.push(
      watcher,
      watcher.onDidCreate((u) => on(u, "create")),
      watcher.onDidChange((u) => on(u, "change")),
      watcher.onDidDelete((u) => on(u, "delete")),
    );
    context.subscriptions.push(...this.disposables);
  }

  dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;
  }
}
