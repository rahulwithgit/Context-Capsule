import * as fs from "fs/promises";
import * as path from "path";
import traverse from "@babel/traverse";
import * as babelParser from "@babel/parser";
import type {
  CodeSignals,
  FileAnalysis,
  ProjectMap,
  RouteDefinition,
  SymbolSummary,
} from "../types";
import { log } from "../utils/logger";
import { normalizeFsPath } from "../utils/paths";

/**
 * Fallback analyzer for JS/TS when ts-morph cannot load a file (syntax edge cases).
 */
export async function analyzeFileWithBabel(
  absolutePath: string,
  projectMap: ProjectMap,
): Promise<FileAnalysis | undefined> {
  const code = await fs.readFile(normalizeFsPath(absolutePath), "utf8");
  let ast: babelParser.ParseResult<import("@babel/types").File>;
  try {
    ast = babelParser.parse(code, {
      sourceType: "unambiguous",
      allowReturnOutsideFunction: true,
      errorRecovery: true,
      plugins: [
        "typescript",
        "jsx",
        "decorators-legacy",
        "classProperties",
        "topLevelAwait",
        "importMeta",
        "dynamicImport",
        "optionalChaining",
        "nullishCoalescingOperator",
      ],
      sourceFilename: absolutePath,
    });
  } catch (e) {
    log.warn("Babel parse failed", { absolutePath, err: e });
    return undefined;
  }
  const imports: string[] = [];
  const exports: string[] = [];
  const symbols: SymbolSummary[] = [];
  const routes: RouteDefinition[] = [];

  traverse(ast, {
    ImportDeclaration(p) {
      const src = p.node.source?.value;
      if (typeof src === "string") {
        imports.push(resolveImportLike(projectMap.root, absolutePath, src));
      }
    },
    ExportNamedDeclaration(p) {
      const d = p.node.declaration;
      if (d && "id" in d && d.id && "name" in d.id && typeof d.id.name === "string") {
        exports.push(d.id.name);
      }
      for (const spec of p.node.specifiers) {
        if (spec.type === "ExportSpecifier" && spec.exported.type === "Identifier") {
          exports.push(spec.exported.name);
        }
      }
    },
    ExportDefaultDeclaration(p) {
      const d = p.node.declaration;
      if (d.type === "Identifier") {
        exports.push(`default:${d.name}`);
      } else {
        exports.push("default");
      }
    },
    TSInterfaceDeclaration(p) {
      symbols.push({
        name: p.node.id.name,
        kind: "interface",
        exported: !!p.parent && (p.parent as { type?: string }).type === "ExportNamedDeclaration",
      });
    },
    ClassDeclaration(p) {
      if (p.node.id) {
        symbols.push({
          name: p.node.id.name,
          kind: "class",
          exported: !!p.parent && (p.parent as { type?: string }).type === "ExportNamedDeclaration",
          line: p.node.loc?.start.line,
        });
      }
    },
    FunctionDeclaration(p) {
      if (p.node.id) {
        symbols.push({
          name: p.node.id.name,
          kind: "function",
          exported: !!p.parent && (p.parent as { type?: string }).type === "ExportNamedDeclaration",
          line: p.node.loc?.start.line,
        });
      }
    },
    CallExpression(p) {
      const r = tryExpressRouteFromCall(p.node, absolutePath);
      if (r) {
        routes.push(r);
      }
    },
  });

  const signals = inferSignalsFromText(code, imports);
  return {
    path: normalizeFsPath(absolutePath),
    language: guessLang(absolutePath),
    imports,
    exports,
    symbols,
    routes,
    signals,
  };
}

function guessLang(file: string): string {
  if (file.endsWith(".tsx") || file.endsWith(".jsx")) {
    return "tsx";
  }
  if (file.endsWith(".ts") || file.endsWith(".mts") || file.endsWith(".cts")) {
    return "typescript";
  }
  return "javascript";
}

function resolveImportLike(_root: string, fromFile: string, spec: string): string {
  if (spec.startsWith(".") || spec.startsWith("/")) {
    return normalizeFsPath(path.join(path.dirname(fromFile), spec));
  }
  return spec;
}

function tryExpressRouteFromCall(
  node: import("@babel/types").CallExpression,
  file: string,
): RouteDefinition | undefined {
  const callee = node.callee;
  if (callee.type !== "MemberExpression" || callee.property.type !== "Identifier") {
    return undefined;
  }
  const method = callee.property.name.toUpperCase();
  const http = new Set(["GET", "POST", "PUT", "DELETE", "PATCH", "ALL", "USE"]);
  if (!http.has(method)) {
    return undefined;
  }
  const arg0 = node.arguments[0];
  let pathPattern = "";
  if (arg0?.type === "StringLiteral") {
    pathPattern = arg0.value;
  }
  const line = node.loc?.start.line ?? 0;
  return {
    method: method === "USE" ? "USE" : method,
    pathPattern,
    file: normalizeFsPath(file),
    line,
    framework: "express",
  };
}

function inferSignalsFromText(code: string, imports: string[]): CodeSignals {
  const joined = `${code}\n${imports.join("\n")}`;
  const usesExpress = /express|Router\(/i.test(joined);
  const usesNest = /@nestjs\/|@Controller|@Injectable/i.test(joined);
  const usesReact = /from\s+["']react["']|require\(["']react["']\)/.test(joined);
  const databaseClients: string[] = [];
  if (/mongoose|mongodb|prisma|typeorm|sequelize|knex|@\/prisma|drizzle-orm/i.test(joined)) {
    databaseClients.push("detected");
  }
  const queueClients: string[] = [];
  if (/amqplib|bullmq|bull\b|kafkajs|@nestjs\/microservices|sqs-consumer/i.test(joined)) {
    queueClients.push("detected");
  }
  const redisClients: string[] = [];
  if (/ioredis|redis\b|@nestjs\/bull/i.test(joined)) {
    redisClients.push("detected");
  }
  const cronPatterns: string[] = [];
  if (/node-cron|@nestjs\/schedule|cron\.schedule/i.test(joined)) {
    cronPatterns.push("detected");
  }
  const websocketHints: string[] = [];
  if (/ws\b|socket\.io|@nestjs\/websockets|WebSocket/i.test(joined)) {
    websocketHints.push("detected");
  }
  const eventEmitter = /EventEmitter|\.emit\(|\.on\(/i.test(joined);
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
