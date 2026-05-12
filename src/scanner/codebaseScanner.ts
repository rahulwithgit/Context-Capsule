import * as vscode from "vscode";
import type { LanguageParser, ProjectMap } from "../types";

/**
 * Thin façade over {@link LanguageParser#scanProject} for testability.
 */
export class CodebaseScanner {
  constructor(private readonly parser: LanguageParser) {}

  scan(root: vscode.Uri, maxFiles: number): Promise<ProjectMap> {
    return this.parser.scanProject({ fsPath: root.fsPath }, maxFiles);
  }
}
