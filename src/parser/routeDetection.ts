import { SyntaxKind } from "ts-morph";

const HTTP_METHODS = new Set(["GET", "POST", "PUT", "DELETE", "PATCH", "ALL", "USE", "OPTIONS", "HEAD"]);

/** Names commonly used for Express/Fastify-style routers. */
const ROUTER_RECEIVER_NAMES = new Set([
  "app",
  "router",
  "route",
  "routes",
  "server",
  "api",
  "express",
  "fastify",
  "instance",
  "http",
  "https",
]);

/**
 * True when `receiver.get('path')` is likely HTTP routing, not config/Object/Map.get.
 */
export function isLikelyHttpRouteCall(
  receiverText: string,
  method: string,
  pathPattern: string,
  fileImportsExpress: boolean,
): boolean {
  if (!HTTP_METHODS.has(method)) {
    return false;
  }
  const recv = receiverText.trim();
  const recvLower = recv.toLowerCase();
  if (ROUTER_RECEIVER_NAMES.has(recvLower)) {
    return isPlausibleRoutePath(pathPattern, method);
  }
  if (recvLower.endsWith("router") || recvLower.endsWith("app")) {
    return isPlausibleRoutePath(pathPattern, method);
  }
  if (fileImportsExpress && /^[a-zA-Z_$][\w$]*$/.test(recv) && recv.length <= 24) {
    return isPlausibleRoutePath(pathPattern, method);
  }
  return false;
}

function isPlausibleRoutePath(pathPattern: string, method: string): boolean {
  if (method === "USE") {
    return pathPattern === "" || pathPattern.startsWith("/") || pathPattern.includes("*");
  }
  if (!pathPattern) {
    return false;
  }
  if (pathPattern.startsWith("/") || pathPattern.startsWith(":") || pathPattern.includes("*")) {
    return true;
  }
  if (/^https?:\/\//i.test(pathPattern)) {
    return true;
  }
  return false;
}

export function fileImportsExpressOrNest(sourceText: string): { express: boolean; nest: boolean } {
  return {
    express: /from\s+["']express["']|require\(["']express["']\)|from\s+["']fastify["']/.test(sourceText),
    nest: /@nestjs\/common|@Controller\s*\(/.test(sourceText),
  };
}

export function getReceiverNameFromPropertyAccess(expr: import("ts-morph").PropertyAccessExpression): string {
  const left = expr.getExpression();
  if (left.getKind() === SyntaxKind.Identifier) {
    return left.getText();
  }
  if (left.getKind() === SyntaxKind.PropertyAccessExpression) {
    return left.getText();
  }
  return left.getText();
}
