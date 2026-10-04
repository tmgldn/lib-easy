import { API } from "typescript/unstable/sync";

/** The compiler API project a file was opened into. */
export type TscProject = NonNullable<
  ReturnType<ReturnType<API["updateSnapshot"]>["getDefaultProjectForFile"]>
>;

/** A source file as parsed by the TypeScript 7 compiler API. */
export type TscSourceFile = NonNullable<ReturnType<TscProject["program"]["getSourceFile"]>>;

export interface TscSourceFiles {
  /** The project for the file, throwing when none could be opened for it. */
  project: (path: string) => TscProject;
  /** The parsed source file, throwing when it is not part of the project. */
  file: (path: string) => TscSourceFile;
}

/**
 * Opens the given files (or the tsconfig project, when one is given) with the
 * TypeScript 7 compiler API and runs the callback against them: one visible
 * place for the API lifecycle. No type checking beyond parsing, no
 * third-party AST tools.
 */
export async function withSourceFiles<T>(
  files: readonly string[],
  fn: (ts: TscSourceFiles) => T | Promise<T>,
  projectConfig?: string,
): Promise<T> {
  const api = new API();
  try {
    const snapshot =
      projectConfig === undefined
        ? api.updateSnapshot({ openFiles: [...files] })
        : api.updateSnapshot({ openProjects: [projectConfig] });
    const project = (path: string): TscProject => {
      const opened =
        projectConfig === undefined
          ? snapshot.getDefaultProjectForFile(path)
          : snapshot.getProject(projectConfig);
      if (opened === undefined) {
        throw new Error(
          projectConfig === undefined
            ? `could not open a TypeScript project for ${path}`
            : "could not open tsconfig.json with the TypeScript compiler API",
        );
      }
      return opened;
    };
    return await fn({
      project,
      file: (path: string): TscSourceFile => {
        const sourceFile = project(path).program.getSourceFile(path);
        if (sourceFile === undefined) {
          throw new Error(`could not parse ${path} with the TypeScript compiler API`);
        }
        return sourceFile;
      },
    });
  } finally {
    api.close();
  }
}
