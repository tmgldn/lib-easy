import { formatSyntaxKind, isExportDeclaration, type Statement } from "typescript/unstable/ast";
import { withSourceFiles } from "../util/tsc.ts";

export interface ParsedStatement {
  /** Syntax kind name, e.g. "ExportDeclaration" or "VariableStatement". */
  kindName: string;
  /** True for `export ... from "..."` statements. */
  isExportFrom: boolean;
}

export interface ParsedFile {
  statements: ParsedStatement[];
}

/**
 * Parses the syntax of the given files with the TypeScript compiler API.
 * No type checking, no third-party AST tools.
 */
export async function parseFiles(files: string[]): Promise<Map<string, ParsedFile>> {
  const results = new Map<string, ParsedFile>();
  if (files.length === 0) {
    return results;
  }
  await withSourceFiles(files, (ts) => {
    for (const file of files) {
      results.set(file, {
        statements: ts.file(file).statements.map((statement: Statement) => ({
          kindName: formatSyntaxKind(statement.kind),
          isExportFrom: isExportDeclaration(statement) && statement.moduleSpecifier !== undefined,
        })),
      });
    }
  });
  return results;
}
