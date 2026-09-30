import { formatSyntaxKind, isExportDeclaration, type Statement } from "typescript/unstable/ast";
import { API } from "typescript/unstable/sync";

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
 * Parses the syntax of the given files with the TypeScript 7 compiler API.
 * No type checking, no third-party AST tools.
 */
export async function parseFiles(files: string[]): Promise<Map<string, ParsedFile>> {
  const results = new Map<string, ParsedFile>();
  if (files.length === 0) {
    return results;
  }
  const api = new API();
  try {
    const snapshot = api.updateSnapshot({ openFiles: files });
    for (const file of files) {
      const project = snapshot.getDefaultProjectForFile(file);
      if (project === undefined) {
        throw new Error(`could not open a TypeScript project for ${file}`);
      }
      const sourceFile = project.program.getSourceFile(file);
      if (sourceFile === undefined) {
        throw new Error(`could not parse ${file} with the TypeScript compiler API`);
      }
      results.set(file, {
        statements: sourceFile.statements.map((statement: Statement) => ({
          kindName: formatSyntaxKind(statement.kind),
          isExportFrom: isExportDeclaration(statement) && statement.moduleSpecifier !== undefined,
        })),
      });
    }
  } finally {
    api.close();
  }
  return results;
}
