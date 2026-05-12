import * as vscode from "vscode";

const channel = vscode.window.createOutputChannel("Context Capsule");

export const log = {
  debug(message: string, meta?: unknown): void {
    if (meta !== undefined) {
      channel.appendLine(`[debug] ${message} ${safeJson(meta)}`);
    } else {
      channel.appendLine(`[debug] ${message}`);
    }
  },
  info(message: string, meta?: unknown): void {
    if (meta !== undefined) {
      channel.appendLine(`[info] ${message} ${safeJson(meta)}`);
    } else {
      channel.appendLine(`[info] ${message}`);
    }
  },
  warn(message: string, meta?: unknown): void {
    if (meta !== undefined) {
      channel.appendLine(`[warn] ${message} ${safeJson(meta)}`);
    } else {
      channel.appendLine(`[warn] ${message}`);
    }
  },
  error(message: string, err?: unknown): void {
    const detail = err instanceof Error ? `${err.message}\n${err.stack ?? ""}` : safeJson(err);
    channel.appendLine(`[error] ${message} ${detail}`);
  },
  show(): void {
    channel.show(true);
  },
};

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}
