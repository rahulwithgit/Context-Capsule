import * as path from "path";
import { type Decorator, type Identifier, SyntaxKind } from "ts-morph";
import * as vscode from "vscode";
import type {
  CodeSignals,
  DependencyGraphJson,
  FileAnalysis,
  FlowDocument,
  LanguageParser,
  ProjectMap,
  RouteDefinition,
  ScanOptions,
  SymbolSummary,
  vscodeUriLike,
} from "../types";
import { log } from "../utils/logger";
import { DEFAULT_EXTRA_EXCLUDE_GLOBS, matchesScanScope } from "../utils/globFilter";
import { isSourceFile, normalizeFsPath, shouldIgnorePath } from "../utils/paths";
import { buildFlowsFromRoutesAndGraph } from "../flow/flowHeuristics";
import { analyzeFileWithBabel } from "./babelFileAnalyzer";
import {
  fileImportsExpressOrNest,
  getReceiverNameFromPropertyAccess,
  isLikelyHttpRouteCall,
} from "./routeDetection";
import type { TsMorphProjectService } from "./tsMorphProject";

const EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"] as const;

export class DefaultJsTsParser implements LanguageParser {
  readonly id = "js-ts-default";
  readonly extensions = EXTENSIONS;

  constructor(private readonly morph: TsMorphProjectService) {}

  async scanProject(root: vscodeUriLike, scan: ScanOptions): Promise<ProjectMap> {
    const workspaceRoot = normalizeFsPath(root.fsPath);
    const pattern = "**/*.{ts,tsx,js,jsx,mjs,cjs,mts,cts}";
    const exclude = "**/{node_modules,.git,dist,build,out,.next,.nuxt,coverage,.turbo,.cache,.venv,venv}/**";
    const uris = await vscode.workspace.findFiles(pattern, exclude, scan.maxFiles);
    const excludeGlobs = [...DEFAULT_EXTRA_EXCLUDE_GLOBS, ...scan.excludeGlobs];
    const files: string[] = [];
    const tsConfigs = new Set<string>();
    for (const u of uris) {
      const p = normalizeFsPath(u.fsPath);
      if (!isSourceFile(p) || shouldIgnorePath(p, workspaceRoot)) {
        continue;
      }
      if (!matchesScanScope(p, workspaceRoot, scan.includeGlobs, excludeGlobs)) {
        continue;
      }
      files.push(p);
    }
    const tcUris = await vscode.workspace.findFiles("**/tsconfig.json", exclude, 200);
    const jcUris = await vscode.workspace.findFiles("**/jsconfig.json", exclude, 200);
    for (const u of [...tcUris, ...jcUris]) {
      if (!shouldIgnorePath(u.fsPath, workspaceRoot)) {
        tsConfigs.add(normalizeFsPath(u.fsPath));
      }
    }
    return {
      root: workspaceRoot,
      files,
      tsConfigPaths: [...tsConfigs],
    };
  }

  async analyzeFile(absolutePath: string, projectMap: ProjectMap): Promise<FileAnalysis> {
    const norm = normalizeFsPath(absolutePath);
    if (!isSourceFile(norm)) {
      return emptyAnalysis(norm);
    }
    try {
      await this.morph.ensureProject(projectMap.root, projectMap.files);
      const sf = this.morph.getSourceFile(norm);
      if (!sf) {
        const babel = await analyzeFileWithBabel(norm, projectMap);
        if (babel) {
          return babel;
        }
        return emptyAnalysis(norm);
      }
      const imports = collectResolvedImports(sf);
      const exports = collectExports(sf);
      const symbols = collectSymbols(sf);
      const routes = [...detectExpressRoutes(sf), ...detectNestRoutes(sf)];
      const signals = inferSignals(sf.getFullText(), imports);
      return {
        path: norm,
        language: norm.endsWith("x") ? (norm.endsWith("tsx") ? "tsx" : "jsx") : norm.includes(".ts") ? "typescript" : "javascript",
        imports,
        exports,
        symbols,
        routes,
        signals,
      };
    } catch (e) {
      log.warn("ts-morph analyze failed, trying babel", { norm, err: e });
      const babel = await analyzeFileWithBabel(norm, projectMap);
      return babel ?? emptyAnalysis(norm);
    }
  }

  async detectFlows(
    files: Record<string, FileAnalysis>,
    graph: DependencyGraphJson,
    maxFlows: number,
  ): Promise<FlowDocument[]> {
    return buildFlowsFromRoutesAndGraph(files, graph, maxFlows);
  }
}

function emptyAnalysis(norm: string): FileAnalysis {
  return {
    path: norm,
    language: "unknown",
    imports: [],
    exports: [],
    symbols: [],
    routes: [],
    signals: emptySignals(),
  };
}

function emptySignals(): CodeSignals {
  return {
    usesExpress: false,
    usesNest: false,
    usesReact: false,
    databaseClients: [],
    queueClients: [],
    redisClients: [],
    cronPatterns: [],
    websocketHints: [],
    eventEmitter: false,
  };
}

function collectResolvedImports(sf: import("ts-morph").SourceFile): string[] {
  const out: string[] = [];
  for (const d of sf.getImportDeclarations()) {
    const resolved = d.getModuleSpecifierSourceFile();
    if (resolved) {
      out.push(normalizeFsPath(resolved.getFilePath()));
      continue;
    }
    const spec = d.getModuleSpecifierValue();
    if (spec.startsWith(".") || spec.startsWith("/")) {
      const dir = normalizeFsPath(sf.getDirectoryPath());
      out.push(normalizeFsPath(path.join(dir, spec)));
    } else {
      out.push(spec);
    }
  }
  return dedupe(out);
}

function collectExports(sf: import("ts-morph").SourceFile): string[] {
  const names: string[] = [];
  for (const [exportName] of sf.getExportedDeclarations()) {
    names.push(exportName);
  }
  const def = sf.getDefaultExportSymbol();
  if (def) {
    names.push("default");
  }
  return dedupe(names);
}

function collectSymbols(sf: import("ts-morph").SourceFile): SymbolSummary[] {
  const list: SymbolSummary[] = [];
  for (const c of sf.getClasses()) {
    list.push({
      name: c.getName() ?? "(anonymous)",
      kind: "class",
      exported: c.isExported(),
      line: c.getStartLineNumber(),
    });
    for (const m of c.getMethods()) {
      list.push({
        name: `${c.getName() ?? "class"}.${m.getName()}`,
        kind: "method",
        exported: false,
        line: m.getStartLineNumber(),
      });
    }
  }
  for (const f of sf.getFunctions()) {
    list.push({
      name: f.getName() ?? "(anonymous)",
      kind: "function",
      exported: f.isExported(),
      line: f.getStartLineNumber(),
    });
  }
  for (const i of sf.getInterfaces()) {
    list.push({
      name: i.getName(),
      kind: "interface",
      exported: i.isExported(),
      line: i.getStartLineNumber(),
    });
  }
  for (const t of sf.getTypeAliases()) {
    list.push({
      name: t.getName(),
      kind: "type",
      exported: t.isExported(),
      line: t.getStartLineNumber(),
    });
  }
  return list;
}

function detectExpressRoutes(sf: import("ts-morph").SourceFile): RouteDefinition[] {
  const routes: RouteDefinition[] = [];
  const { express: fileImportsExpress } = fileImportsExpressOrNest(sf.getFullText());
  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const expr = call.getExpression();
    if (expr.getKind() !== SyntaxKind.PropertyAccessExpression) {
      continue;
    }
    const propAccess = expr.asKindOrThrow(SyntaxKind.PropertyAccessExpression);
    const prop = propAccess.getName().toUpperCase();
    const receiverName = getReceiverNameFromPropertyAccess(propAccess);
    const args = call.getArguments();
    const pathArg = args[0];
    let pathPattern = "";
    if (pathArg?.getKind() === SyntaxKind.StringLiteral) {
      pathPattern = pathArg.getText().slice(1, -1);
    }
    if (!isLikelyHttpRouteCall(receiverName, prop, pathPattern, fileImportsExpress)) {
      continue;
    }
    const handler = args[1] ?? args[0];
    let handlerRef: string | undefined;
    if (handler && handler.getKind() === SyntaxKind.Identifier) {
      handlerRef = (handler as Identifier).getText();
    } else if (handler && handler.getKind() === SyntaxKind.PropertyAccessExpression) {
      handlerRef = handler.getText();
    }
    routes.push({
      method: prop,
      pathPattern,
      handlerRef,
      file: normalizeFsPath(sf.getFilePath()),
      line: call.getStartLineNumber(),
      framework: "express",
    });
  }
  return routes;
}

function detectNestRoutes(sf: import("ts-morph").SourceFile): RouteDefinition[] {
  const routes: RouteDefinition[] = [];
  for (const cls of sf.getClasses()) {
    const ctrl = cls.getDecorators().find((d) => d.getName() === "Controller");
    if (!ctrl) {
      continue;
    }
    const base = getFirstStringArg(ctrl) ?? "";
    for (const m of cls.getMethods()) {
      const httpDec = m
        .getDecorators()
        .find((d) => /^(Get|Post|Put|Delete|Patch|All|Options|Head)$/.test(d.getName() ?? ""));
      if (!httpDec) {
        continue;
      }
      const sub = getFirstStringArg(httpDec) ?? "";
      const method = (httpDec.getName() ?? "GET").toUpperCase();
      const pathPattern = joinNestPaths(base, sub);
      routes.push({
        method,
        pathPattern,
        handlerRef: `${cls.getName() ?? "Controller"}.${m.getName()}`,
        file: normalizeFsPath(sf.getFilePath()),
        line: m.getStartLineNumber(),
        framework: "nest",
      });
    }
  }
  return routes;
}

function getFirstStringArg(dec: Decorator): string | undefined {
  const call = dec.getCallExpression();
  const arg0 = call?.getArguments()[0];
  if (arg0?.getKind() === SyntaxKind.StringLiteral) {
    return arg0.getText().slice(1, -1);
  }
  return undefined;
}

function joinNestPaths(base: string, sub: string): string {
  const b = base.replace(/\/$/, "");
  const s = sub.startsWith("/") ? sub : `/${sub}`;
  return `${b}${s}` || "/";
}

function inferSignals(text: string, imports: string[]): CodeSignals {
  const joined = `${text}\n${imports.join("\n")}`;
  const usesExpress = /from\s+["']express["']|require\(["']express["']\)/.test(joined);
  const usesNest = /@nestjs\//.test(joined) || (/@Controller\s*\(/.test(joined) && /@nestjs/.test(joined));
  const usesReact = /from\s+["']react["']|require\(["']react["']\)/.test(joined);
  const databaseClients: string[] = [];
  if (/mongoose|mongodb|prisma|typeorm|sequelize|knex|drizzle-orm/i.test(joined)) {
    databaseClients.push("detected");
  }
  const queueClients: string[] = [];
  if (/amqplib|bullmq|bull\b|kafkajs|sqs-consumer/i.test(joined)) {
    queueClients.push("detected");
  }
  const redisClients: string[] = [];
  if (/ioredis|from\s+["']redis["']/i.test(joined)) {
    redisClients.push("detected");
  }
  const cronPatterns: string[] = [];
  if (/node-cron|@Cron|cron\.schedule/i.test(joined)) {
    cronPatterns.push("detected");
  }
  const websocketHints: string[] = [];
  if (/\bws\b|socket\.io|WebSocket|@WebSocketGateway/i.test(joined)) {
    websocketHints.push("detected");
  }
  const eventEmitter = /EventEmitter/.test(joined);
  return {
    usesExpress,
    usesNest,
    usesReact,
    databaseClients,
    queueClients,
    redisClients,
    cronPatterns,
    websocketHints,
    eventEmitter,
  };
}

function dedupe<T>(arr: T[]): T[] {
  return [...new Set(arr)];
}
