# Context Capsule

VS Code extension that builds a **static, AI-readable codebase memory** under `.project-memory/` — no cloud LLM required.

## Features

- Full-workspace scan for JavaScript/TypeScript (ts-morph + Babel fallback)
- Dependency graph (imports + optional dependency-cruiser + **call edges**)
- HTTP flow detection (Express + Nest, with false-positive filtering)
- Layered artifacts: `INDEX.json`, summaries, modules, flows, `ai-context.json`
- Incremental file watcher
- **Copy AI context** to clipboard
- **Write Cursor rules** pointing agents at the memory folder

## Install

```bash
cd contextCapsule
npm install
npm run compile
npx @vscode/vsce package
```

In Cursor/VS Code: **Extensions: Install from VSIX…** → reload.

## Commands

| Command | Purpose |
|---------|---------|
| Generate Knowledge Base | Full index → `.project-memory/` |
| Refresh Architecture | Same as full index |
| Show Dependency Graph | Preview graph stats + sample edges |
| Generate AI Context | Full index + open `ai-context.json` |
| Analyze Current Module | Incremental update for active file → `ModuleRecord` |
| Copy AI Context to Clipboard | `INDEX.json` + `ai-context.json` for pasting into agents |
| Write Cursor Rules for Memory | Creates `.cursor/rules/context-capsule-memory.mdc` |

## Agent workflow

1. Run **Generate Knowledge Base**
2. Run **Write Cursor Rules** (once per repo) or paste from **Copy AI Context**
3. Agents read **`INDEX.json` first**, then `ai-context.json`, then drill into `modules.json` by `moduleId`

`moduleId` = path relative to workspace root (POSIX), stable across all JSON files.

## Settings

| Setting | Default | Description |
|---------|---------|-------------|
| `memoryFolder` | `.project-memory` | Output directory |
| `includeGlobs` | `[]` | Allow-list (empty = all JS/TS except ignores) |
| `excludeGlobs` | `[]` | Extra excludes (plus built-in `bench`, `vendor`, etc.) |
| `maxFlows` | `250` | Cap on `flows.json` entries |
| `enableCallGraph` | `true` | `calls` edges between indexed files |
| `useDependencyCruiser` | `true` | Merge module graph from dependency-cruiser |
| `maxFilesPerScan` | `15000` | Safety cap |
| `debounceMs` | `750` | Watcher debounce |

### Example: index only this extension

```json
"contextCapsule.includeGlobs": ["contextCapsule/**"]
```

## Development

```bash
npm run compile
npm test
```

Open `contextCapsule` folder → F5 **Run Extension** → use Extension Development Host.

## Artifacts

| File | Role |
|------|------|
| `INDEX.json` | Entry manifest + agent instructions |
| `architecture.json` | Stats and top-level folders |
| `summaries.json` | Short per-module cards |
| `flows.json` | Ranked HTTP/feature flows |
| `dependency-graph.json` | Edges, adjacency, reverseAdjacency, `moduleIdByPath` |
| `modules.json` | Full `ModuleRecord` per `moduleId` |
| `ai-context.json` | Token-efficient curated slice |

## License

MIT
