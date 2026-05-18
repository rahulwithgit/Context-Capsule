import type { LanguageParser } from "../types";
import type { TsMorphProjectService } from "./tsMorphProject";
import { DefaultJsTsParser } from "./defaultJsTsParser";

/**
 * Central registry for language parsers. Add new parsers here as they are implemented.
 */
export class ParserRegistry {
  private readonly parsers: LanguageParser[];

  constructor(morph: TsMorphProjectService) {
    this.parsers = [new DefaultJsTsParser(morph)];
  }

  getDefault(): LanguageParser {
    return this.parsers[0];
  }

  list(): readonly LanguageParser[] {
    return this.parsers;
  }
}
