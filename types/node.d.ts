// Ambient Node API declarations, maintained by hand.
// lib-easy deliberately has no dependencies beyond typescript and biome, so the
// subset of the Node API it uses is declared here instead of pulling in @types/node.

declare namespace NodeJS {
  interface ProcessEnv {
    [key: string]: string | undefined;
  }

  interface Writable {
    write(chunk: string | Uint8Array): boolean;
  }

  interface Process {
    argv: string[];
    argv0: string;
    execPath: string;
    cwd(): string;
    chdir(directory: string): void;
    env: ProcessEnv;
    exitCode?: number | string | undefined;
    platform: string;
    version: string;
    stdout: Writable;
    stderr: Writable;
    exit(code?: number): never;
  }
}

declare const process: NodeJS.Process;

interface ImportMeta {
  readonly url: string;
  readonly main?: boolean;
}

declare const console: {
  log(...data: unknown[]): void;
  error(...data: unknown[]): void;
};

declare class URL {
  constructor(url: string, base?: string | URL);
  href: string;
  protocol: string;
  pathname: string;
  toString(): string;
}

declare module "node:os" {
  export function tmpdir(): string;
  export function homedir(): string;
  export function platform(): string;
  export const EOL: string;
}

declare module "node:path" {
  export const sep: string;
  export const delimiter: string;
  export function join(...parts: string[]): string;
  export function resolve(...parts: string[]): string;
  export function normalize(p: string): string;
  export function dirname(p: string): string;
  export function basename(p: string, ext?: string): string;
  export function extname(p: string): string;
  export function relative(from: string, to: string): string;
  export function isAbsolute(p: string): boolean;
}

declare module "node:path/posix" {
  export const sep: string;
  export const delimiter: string;
  export function join(...parts: string[]): string;
  export function resolve(...parts: string[]): string;
  export function normalize(p: string): string;
  export function dirname(p: string): string;
  export function basename(p: string, ext?: string): string;
  export function extname(p: string): string;
  export function relative(from: string, to: string): string;
  export function isAbsolute(p: string): boolean;
}

interface StatsBase {
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
  size: number;
  mtimeMs: number;
}

declare module "node:fs/promises" {
  export interface Stats extends StatsBase {}
  export interface Dirent {
    name: string;
    isFile(): boolean;
    isDirectory(): boolean;
    isSymbolicLink(): boolean;
  }

  export function mkdir(
    path: string,
    options?: { recursive?: boolean },
  ): Promise<string | undefined>;
  export function mkdtemp(prefix: string): Promise<string>;
  export function writeFile(path: string, data: string | Uint8Array): Promise<void>;
  export function readFile(path: string, encoding: "utf8"): Promise<string>;
  export function readFile(path: string): Promise<Uint8Array>;
  export function readdir(path: string): Promise<string[]>;
  export function readdir(path: string, options: { withFileTypes: true }): Promise<Dirent[]>;
  export function rm(
    path: string,
    options?: { recursive?: boolean; force?: boolean },
  ): Promise<void>;
  export function unlink(path: string): Promise<void>;
  export function rename(from: string, to: string): Promise<void>;
  export function copyFile(from: string, to: string): Promise<void>;
  export function stat(path: string): Promise<Stats>;
  export function lstat(path: string): Promise<Stats>;
  export function symlink(
    target: string,
    path: string,
    type?: "file" | "dir" | "junction",
  ): Promise<void>;
  export function readlink(path: string): Promise<string>;
  export function access(path: string): Promise<void>;
  export function chmod(path: string, mode: number): Promise<void>;
}

declare module "node:fs" {
  export interface Stats extends StatsBase {}

  export function existsSync(path: string): boolean;
  export function statSync(path: string): Stats;
  export function lstatSync(path: string): Stats;
  export function readFileSync(path: string, encoding: "utf8"): string;
  export function readFileSync(path: string): Uint8Array;
  export function writeFileSync(path: string, data: string | Uint8Array): void;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): string | undefined;
  export function rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void;
  export function unlinkSync(path: string): void;
  export function renameSync(from: string, to: string): void;
  export function copyFileSync(from: string, to: string): void;
  export function readdirSync(path: string): string[];
  export function readdirSync(path: string, options: { withFileTypes: true }): Dirent[];
  export function symlinkSync(
    target: string,
    path: string,
    type?: "file" | "dir" | "junction",
  ): void;
  export function readlinkSync(path: string): string;
  export function realpathSync(path: string): string;

  interface Dirent {
    name: string;
    isFile(): boolean;
    isDirectory(): boolean;
    isSymbolicLink(): boolean;
  }
}

declare module "node:child_process" {
  export interface SpawnSyncResult {
    status: number | null;
    signal: string | null;
    stdout: string;
    stderr: string;
    error?: Error;
  }

  export interface SpawnSyncOptions {
    cwd?: string;
    env?: Record<string, string | undefined>;
    encoding?: "utf8";
    input?: string;
    stdio?: "inherit" | "pipe" | "ignore";
    shell?: boolean;
  }

  export function spawnSync(
    command: string,
    args: string[],
    options?: SpawnSyncOptions,
  ): SpawnSyncResult;

  export interface ChildProcess {
    on(event: "exit", listener: (code: number | null, signal: string | null) => void): ChildProcess;
    on(event: "error", listener: (error: Error) => void): ChildProcess;
    kill(signal?: string): void;
    pid?: number;
  }

  export interface SpawnOptions {
    cwd?: string;
    env?: Record<string, string | undefined>;
    stdio?: "inherit" | "pipe" | "ignore";
    shell?: boolean;
    detached?: boolean;
  }

  export function spawn(command: string, args: string[], options?: SpawnOptions): ChildProcess;
}

declare module "node:util" {
  export interface ParseArgsOptionsConfig {
    type?: "string" | "boolean";
    multiple?: boolean;
  }

  export interface ParseArgsConfig {
    args?: string[];
    options?: Record<string, ParseArgsOptionsConfig>;
    strict?: boolean;
    allowPositionals?: boolean;
    tokens?: boolean;
  }

  export interface ParseArgsResult {
    values: Record<string, boolean | string | (string | boolean)[] | undefined>;
    positionals: string[];
  }

  export function parseArgs(config?: ParseArgsConfig): ParseArgsResult;

  export function promisify<T extends (...args: never[]) => unknown>(fn: T): never;
}

declare module "node:url" {
  export function pathToFileURL(path: string): URL;
  export function fileURLToPath(url: string | URL): string;
}

declare module "node:module" {
  export interface NodeRequire {
    (id: string): unknown;
    resolve(id: string, options?: { paths?: string[] }): string;
  }

  export function createRequire(url: string | URL): NodeRequire;
}

declare module "node:test" {
  export type TestFn = () => void | Promise<void>;

  export function test(name: string, fn: TestFn): void;
  export function test(
    options: { name: string; skip?: boolean | string; todo?: boolean },
    fn?: TestFn,
  ): void;
  export namespace test {
    function skip(name: string, fn: TestFn): void;
    function only(name: string, fn: TestFn): void;
    function todo(name: string, fn: TestFn): void;
  }

  export function describe(name: string, fn: () => void): void;
  export function it(name: string, fn: TestFn): void;
  export function before(fn: () => void | Promise<void>): void;
  export function after(fn: () => void | Promise<void>): void;
  export function beforeEach(fn: () => void | Promise<void>): void;
  export function afterEach(fn: () => void | Promise<void>): void;
}

declare module "node:assert/strict" {
  export function ok(value: unknown, message?: string): void;
  export function equal(actual: unknown, expected: unknown, message?: string): void;
  export function notEqual(actual: unknown, expected: unknown, message?: string): void;
  export function strictEqual(actual: unknown, expected: unknown, message?: string): void;
  export function notStrictEqual(actual: unknown, expected: unknown, message?: string): void;
  export function deepStrictEqual(actual: unknown, expected: unknown, message?: string): void;
  export function notDeepStrictEqual(actual: unknown, expected: unknown, message?: string): void;
  export function match(string: string, pattern: RegExp, message?: string): void;
  export function doesNotMatch(string: string, pattern: RegExp, message?: string): void;
  export function throws(fn: () => unknown, message?: string): void;
  export function throws(fn: () => unknown, error: RegExp, message?: string): void;
  export function throws(
    fn: () => unknown,
    error: new (...args: never[]) => Error,
    message?: string,
  ): void;
  export function doesNotThrow(fn: () => unknown, message?: string): void;
  export function fail(message?: string): never;
}
