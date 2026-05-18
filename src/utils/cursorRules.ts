/** Suggested `.cursor/rules` snippet pointing agents at the knowledge base. */
export function buildCursorRulesSnippet(memoryFolder: string): string {
  const mem = memoryFolder.replace(/^\/+/, "") || ".project-memory";
  return `---
description: Use Context Capsule project memory before editing code
globs: ["**/*"]
---

Before implementing or refactoring, read the static architecture memory:

1. \`${mem}/INDEX.json\` — navigation contract and read order
2. \`${mem}/ai-context.json\` — compact curated slice for prompts
3. \`${mem}/flows.json\` — HTTP/feature flows (follow \`moduleId\` in steps)
4. \`${mem}/modules.json\` — per-module summary, facts, and evidence (key = moduleId)

Conventions:
- \`moduleId\` = POSIX path relative to repo root
- Cite \`moduleId\` and flow \`id\` when explaining architecture
- Do not invent files; only use paths present in these artifacts
`;
}
