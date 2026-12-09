/**
 * Herdr's module declarations (U3, SECURITY.md §1.2): which runtime names the running Herdr declares, read from
 * `<appHome>/herdr.d.ts` (one module, `herdr`, its statements at column 0) and `gpui-kit.d.ts` (`declare module
 * "<name>" {` … `}` blocks at column 0, their statements indented exactly two spaces). Pure: text in, names out, no
 * I/O, never throws. The grammar is line-anchored and closed:
 *
 *   export [declare ]function N            → function (async when its return type is a Promise)
 *   export [declare ](const|let|var) N     → const
 *   export [declare ][abstract ]class N    → class
 *   export default N;                      → the module has a default export
 *   export * from "S";                     → the module re-exports S
 *   export [declare ](interface|type) …    → ignored (no runtime value)
 *
 * Any other `export` statement is counted in `unparsed`, never guessed. A name failing {@link DECL_NAME} (or `default`,
 * which only `export default N;` declares), a specifier failing {@link DECL_SPECIFIER}, and anything past
 * {@link DECL_LIMITS} is dropped and counted in `rejected`. Lines inside a block comment that starts at the statement
 * indent are not statements.
 */

export type DeclKind = "function" | "const" | "class";

export interface DeclaredExport {
  name: string;
  kind: DeclKind;
  /** A function of which an overload returns a Promise: its placeholder rejects instead of throwing. */
  async: boolean;
}

export interface DeclaredModule {
  specifier: string;
  /** Runtime exports, sorted by name, one per name. */
  exports: DeclaredExport[];
  hasDefault: boolean;
  /** Specifiers of `export * from "S";`, sorted, without duplicates. */
  reexports: string[];
}

export interface ParsedDeclarations {
  /** Sorted by specifier, one per specifier. */
  modules: DeclaredModule[];
  /** Names and specifiers that failed their pattern, and modules or exports past {@link DECL_LIMITS}: dropped. */
  rejected: number;
  /** `export` statements outside the grammar. */
  unparsed: number;
}

/** Largest files read, most modules kept, most runtime exports kept per module. */
export const DECL_LIMITS = {
  herdrDtsBytes: 1 << 20,
  gpuiKitDtsBytes: 8 << 20,
  modules: 64,
  exportsPerModule: 2048,
} as const;
/** A declared name the bridge may emit (as a JSON string literal and as an `IdentifierName` after `as`). */
export const DECL_NAME = /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/;
/** A declared module specifier the bridge may put in an import map (`herdr`, `gpui-kit`, `fs/promises`). */
export const DECL_SPECIFIER = /^[a-z][a-z0-9-]{0,31}(?:\/[a-z][a-z0-9-]{0,31})?$/;

/** Longest text from a function's `export` read to tell whether it returns a Promise. */
const ASYNC_SCAN_CHARS = 4096;
const ASYNC_RETURN = /\)\s*:\s*Promise</;
/** The first character of a statement at the statement indent (a `)`, `}` or `|` line continues the one before). */
const STATEMENT_CHAR = /[A-Za-z_$@]|\//;
const MODULE_HEADER = /^declare module "([^"]+)" \{$/;

/**
 * The runtime-export forms, each capturing the declared name (checked against {@link DECL_NAME} afterwards). An
 * ambient `const enum` has no runtime value: it is not a `const`, so it counts as unparsed.
 */
const RUNTIME_FORMS: readonly (readonly [RegExp, DeclKind])[] = [
  [/^export\s+(?:declare\s+)?function\s+([^\s(<]*)/, "function"],
  [/^export\s+(?:declare\s+)?(?:const|let|var)\s+(?!enum\b)([^\s:=;,]*)/, "const"],
  [/^export\s+(?:declare\s+)?(?:abstract\s+)?class\s+([^\s{<]*)/, "class"],
];
const DEFAULT = /^export\s+default\s+[A-Za-z_$][A-Za-z0-9_$]*\s*;\s*$/;
const REEXPORT = /^export\s*\*\s*from\s*"([^"]*)"\s*;\s*$/;
const TYPE_ONLY = /^export\s+(?:declare\s+)?(?:interface|type)\b/;

/** One module being collected. */
interface ModuleAcc {
  exports: Map<string, DeclaredExport>;
  hasDefault: boolean;
  reexports: Set<string>;
}

interface Acc {
  modules: Map<string, ModuleAcc>;
  rejected: number;
  unparsed: number;
}

const newAcc = (): Acc => ({ modules: new Map(), rejected: 0, unparsed: 0 });

/** The module of `specifier`, created when its pattern and the module limit allow; null (and counted) otherwise. */
function moduleOf(acc: Acc, specifier: string): ModuleAcc | null {
  const known = acc.modules.get(specifier);
  if (known) return known;
  if (!DECL_SPECIFIER.test(specifier) || acc.modules.size >= DECL_LIMITS.modules) {
    acc.rejected++;
    return null;
  }
  const mod: ModuleAcc = { exports: new Map(), hasDefault: false, reexports: new Set() };
  acc.modules.set(specifier, mod);
  return mod;
}

/** Adds one runtime export: overloads merge (async if any is), a new name counts against the per-module limit. */
function addExport(acc: Acc, mod: ModuleAcc, name: string, kind: DeclKind, async: boolean): void {
  if (!DECL_NAME.test(name) || name === "default") {
    acc.rejected++;
    return;
  }
  const known = mod.exports.get(name);
  if (known) {
    if (async && known.kind === "function") known.async = true;
    return;
  }
  if (mod.exports.size >= DECL_LIMITS.exportsPerModule) {
    acc.rejected++;
    return;
  }
  mod.exports.set(name, { name, kind, async: kind === "function" && async });
}

function addReexport(acc: Acc, mod: ModuleAcc, specifier: string): void {
  if (DECL_SPECIFIER.test(specifier)) mod.reexports.add(specifier);
  else acc.rejected++;
}

function isStatementStart(line: string, indent: string): boolean {
  return line.length > indent.length && line.startsWith(indent) && STATEMENT_CHAR.test(line[indent.length]);
}

/** The name and kind of a runtime-export statement (`rest` starts at the statement indent), or null. */
function runtimeExport(rest: string): { name: string; kind: DeclKind } | null {
  for (const [pattern, kind] of RUNTIME_FORMS) {
    const m = pattern.exec(rest);
    if (m !== null) return { name: m[1], kind };
  }
  return null;
}

/**
 * Collects the statements of `lines[start..end)` at `indent` into `mod`. `mod` null: the block's specifier was
 * dropped, nothing is collected.
 */
function parseBlock(
  acc: Acc,
  mod: ModuleAcc | null,
  lines: readonly string[],
  start: number,
  end: number,
  indent: string,
): void {
  if (mod === null) return;
  let inComment = false;
  for (let i = start; i < end; i++) {
    const line = lines[i];
    if (inComment) {
      if (line.includes("*/")) inComment = false;
      continue;
    }
    if (!isStatementStart(line, indent)) continue;
    const rest = line.slice(indent.length);
    if (rest.startsWith("/*")) {
      if (!rest.includes("*/", 2)) inComment = true;
      continue;
    }
    if (!/^export\b/.test(rest) || TYPE_ONLY.test(rest)) continue;
    const decl = runtimeExport(rest);
    const reexport = REEXPORT.exec(rest);
    if (decl !== null) {
      addExport(acc, mod, decl.name, decl.kind, decl.kind === "function" && returnsPromise(lines, i, end, indent));
    } else if (DEFAULT.test(rest)) {
      mod.hasDefault = true;
    } else if (reexport !== null) {
      addReexport(acc, mod, reexport[1]);
    } else {
      acc.unparsed++;
    }
  }
}

/** Whether the text from line `at` to the next statement start (at most {@link ASYNC_SCAN_CHARS}) returns a Promise. */
function returnsPromise(lines: readonly string[], at: number, end: number, indent: string): boolean {
  let text = lines[at];
  for (let i = at + 1; i < end && text.length < ASYNC_SCAN_CHARS && !isStatementStart(lines[i], indent); i++) {
    text += "\n" + lines[i];
  }
  return ASYNC_RETURN.test(text.slice(0, ASYNC_SCAN_CHARS));
}

/** The lines of a file, with a CRLF line end's `\r` removed. */
function linesOf(text: string): string[] {
  return text.split("\n").map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The result. `keepEmpty` false: a module that declares nothing at runtime is left out. */
function finish(acc: Acc, keepEmpty: boolean): ParsedDeclarations {
  const modules: DeclaredModule[] = [];
  for (const [specifier, mod] of acc.modules) {
    if (!keepEmpty && mod.exports.size === 0 && !mod.hasDefault && mod.reexports.size === 0) continue;
    modules.push({
      specifier,
      exports: [...mod.exports.values()].sort((a, b) => compare(a.name, b.name)),
      hasDefault: mod.hasDefault,
      reexports: [...mod.reexports].sort(compare),
    });
  }
  modules.sort((a, b) => compare(a.specifier, b.specifier));
  return { modules, rejected: acc.rejected, unparsed: acc.unparsed };
}

/**
 * `herdr.d.ts`: one module, `herdr`, its statements at column 0. A file that declares nothing at runtime gives no
 * module.
 */
export function parseHerdrDts(text: string): ParsedDeclarations {
  const acc = newAcc();
  const lines = linesOf(text);
  parseBlock(acc, moduleOf(acc, "herdr"), lines, 0, lines.length, "");
  return finish(acc, false);
}

/**
 * `gpui-kit.d.ts`: every `declare module "<name>" {` line at column 0 up to the next line `}`, statements indented
 * exactly two spaces. A block that declares no runtime name is still a module (an import of it links). A block without
 * its closing line is counted in `unparsed` and ends the parse.
 */
export function parseGpuiKitDts(text: string): ParsedDeclarations {
  const acc = newAcc();
  const lines = linesOf(text);
  for (let i = 0; i < lines.length; i++) {
    const header = MODULE_HEADER.exec(lines[i]);
    if (header === null) continue;
    let end = i + 1;
    while (end < lines.length && lines[end] !== "}") end++;
    if (end === lines.length) {
      acc.unparsed++;
      break;
    }
    parseBlock(acc, moduleOf(acc, header[1]), lines, i + 1, end, "  ");
    i = end;
  }
  return finish(acc, true);
}

/**
 * Several files' declarations as one: a specifier declared in more than one gets the union of their names (async if
 * any says so; the first kind seen), defaults and re-exports. The limits hold for the result; the counters add up.
 */
export function mergeDeclarations(...parts: readonly ParsedDeclarations[]): ParsedDeclarations {
  const acc = newAcc();
  for (const part of parts) {
    acc.rejected += part.rejected;
    acc.unparsed += part.unparsed;
    for (const m of part.modules) {
      const mod = moduleOf(acc, m.specifier);
      if (mod === null) continue;
      for (const e of m.exports) addExport(acc, mod, e.name, e.kind, e.async);
      if (m.hasDefault) mod.hasDefault = true;
      for (const r of m.reexports) addReexport(acc, mod, r);
    }
  }
  return finish(acc, true);
}
