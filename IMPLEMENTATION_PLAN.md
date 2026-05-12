# Context Capsule — implementation plan

This document tracks how the MVP was delivered and how to extend it.

## Completed (MVP)

1. **Extension host** — `package.json` activation on startup and workspace TS/JS patterns; commands registered in `src/extension.ts`.
2. **Scanner** — `DefaultJsTsParser.scanProject` uses `vscode.workspace.findFiles` with ignore rules aligned to `utils/paths.ts`.
3. **AST analysis** — Primary path: `ts-morph` via `TsMorphProjectService` (tsconfig-aware when present). Fallback: `@babel/parser` + `@babel/traverse` in `babelFileAnalyzer.ts`.
4. **Dependency graph** — Import edges from ts-morph resolution; optional merge from `dependency-cruiser` (`graph/cruiserClient.ts`). Adjacency list in `dependency-graph.json`. `graphlib` (`@dagrejs/graphlib`) for cycles and traversal helpers.
5. **Flows** — `flow/flowHeuristics.ts` builds flows from Express/Nest routes plus import BFS heuristics.
6. **Knowledge base** — `.project-memory/` JSON artifacts via `MemoryStorage`; summaries from `summarizer/knowledgeBaseGenerator.ts`.
7. **AI context** — `context/aiContextCompressor.ts` ranks modules from graph reachability around the active editor and emits compact blocks.
8. **Watcher** — `IncrementalWatcher` debounces `vscode.workspace.createFileSystemWatcher` and calls `MemoryEngine.runIncremental`.
9. **Orchestration** — `MemoryEngine` serializes work with an internal promise chain to avoid overlapping indexes.

## Near-term improvements

- **Call graph** — Use ts-morph `findReferencesAsNodes` / type checker for deeper “controller → service” edges than import-only.
- **Workers** — Offload `dependency-cruiser` and full-folder ts-morph adds to a `Worker` when file count exceeds a threshold.
- **Parser plugins** — Implement `LanguageParser` for Python (tree-sitter or lib2to3), Go (`go/packages`), etc., and register in a small `ParserRegistry`.
- **SQLite** — Implement `IStorage` with better incremental diff and large-repo paging.
- **Semantic layer** — Optional summarization hook behind an interface; keep static path default.

## How to run locally

1. `cd contextCapsule && npm install && npm run compile`
2. Open the `contextCapsule` folder in VS Code (or use the provided launch config from the repo root with paths adjusted).
3. F5 “Run Extension”; in the Extension Development Host, open a JS/TS workspace and run **Context Capsule: Generate Knowledge Base**.
4. Inspect `.project-memory/*.json` and the Output channel **Context Capsule**.

## Packaging

From `contextCapsule`: `npx @vscode/vsce package` (requires `vsce` / `@vscode/vsce` as already in devDependencies).
