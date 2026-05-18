import * as vscode from "vscode";
import type { LanguageParser, ProjectMap, ScanOptions } from "../types";

/**
 * Thin façade over {@link LanguageParser#scanProject} for testability.
 */
export class CodebaseScanner {
  constructor(private readonly parser: LanguageParser) {}

  scan(root: vscode.Uri, options: ScanOptions): Promise<ProjectMap> {
    return this.parser.scanProject({ fsPath: root.fsPath }, options);
  }
}
