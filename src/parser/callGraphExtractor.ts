import { Node, SyntaxKind, type SourceFile } from "ts-morph";
import type { GraphEdge } from "../types";
import { normalizeFsPath } from "../utils/paths";

/**
 * Resolves in-project call targets for a source file (bounded, best-effort).
 */
export function extractCallEdges(
  sf: SourceFile,
  indexedPaths: Set<string>,
): GraphEdge[] {
  const from = normalizeFsPath(sf.getFilePath());
  const edges: GraphEdge[] = [];
  const seen = new Set<string>();

  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const expr = call.getExpression();
    if (Node.isPropertyAccessExpression(expr)) {
      const name = expr.getName();
      if (["get", "post", "put", "delete", "patch", "use", "all"].includes(name.toLowerCase())) {
        continue;
      }
    }
    const symbol = expr.getSymbol() ?? expr.getType().getSymbol();
    if (!symbol) {
      continue;
    }
    for (const decl of symbol.getDeclarations()) {
      const df = decl.getSourceFile();
      if (!df) {
        continue;
      }
      const to = normalizeFsPath(df.getFilePath());
      if (to === from || !indexedPaths.has(to)) {
        continue;
      }
      const key = `${from}|${to}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      edges.push({
        from,
        to,
        kind: "calls",
        meta: { callee: expr.getText().slice(0, 80) },
      });
    }
  }
  return edges;
}
