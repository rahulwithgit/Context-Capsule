import { moduleIdFromWorkspace, normalizeFsPath, toPosix } from "./paths";

function escapeRegex(s: string): string {
  return s.replace(/[.+^${}()|[\]\\]/g, "\\$&");
}

/** Turn a simple glob (supports ** and *) into a RegExp against POSIX relative paths. */
function globToRegex(glob: string): RegExp {
  const posix = glob.replace(/\\/g, "/").replace(/\/+$/, "");
  if (posix === "**") {
    return /^.*$/;
  }
  if (posix.startsWith("**/") && posix.endsWith("/**")) {
    const mid = posix.slice(3, -3);
    return new RegExp(`(^|.*/)${escapeRegex(mid)}(/.*)?$`);
  }
  if (posix.startsWith("**/")) {
    const rest = posix.slice(3);
    if (rest.endsWith("/**")) {
      const mid = rest.slice(0, -3);
      return new RegExp(`(^|.*/)${escapeRegex(mid)}(/.*)?$`);
    }
    return new RegExp(`(^|.*/)${escapeRegex(rest)}$`);
  }
  if (posix.endsWith("/**")) {
    const base = posix.slice(0, -3);
    return new RegExp(`^${escapeRegex(base)}(/.*)?$`);
  }
  let re = "^";
  for (let i = 0; i < posix.length; i++) {
    const c = posix[i];
    if (c === "*") {
      if (posix[i + 1] === "*") {
        re += ".*";
        i++;
        if (posix[i + 1] === "/") {
          i++;
        }
      } else {
        re += "[^/]*";
      }
    } else if (c === "?") {
      re += "[^/]";
    } else {
      re += escapeRegex(c);
    }
  }
  re += "$";
  return new RegExp(re);
}

export function compileGlobs(globs: string[]): RegExp[] {
  return globs.filter((g) => g.trim().length > 0).map((g) => globToRegex(g.trim()));
}

export function matchesAnyGlob(relPosix: string, patterns: RegExp[]): boolean {
  if (patterns.length === 0) {
    return true;
  }
  return patterns.some((p) => p.test(relPosix));
}

export function matchesScanScope(
  absolutePath: string,
  workspaceRoot: string,
  includeGlobs: string[],
  excludeGlobs: string[],
): boolean {
  const rel = toPosix(moduleIdFromWorkspace(workspaceRoot, normalizeFsPath(absolutePath)));
  if (excludeGlobs.length > 0) {
    const excludes = compileGlobs(excludeGlobs);
    if (matchesAnyGlob(rel, excludes)) {
      return false;
    }
  }
  if (includeGlobs.length === 0) {
    return true;
  }
  const includes = compileGlobs(includeGlobs);
  return matchesAnyGlob(rel, includes);
}

export const DEFAULT_EXTRA_EXCLUDE_GLOBS = [
  "**/bench/**",
  "**/benchmark/**",
  "**/.buildkite/**",
  "**/vendor/**",
];
