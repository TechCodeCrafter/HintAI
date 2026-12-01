/**
 * The whole function around a line or a name, for a question that asks what a
 * piece of code does.
 *
 * A search chunk is a 28-line window cut without regard to where a function
 * starts or ends. That is enough to quote one line from. It is not enough to
 * explain a function, which needs the body from its first line to its last.
 * `extractCodeWindow` is given a file and a line in it, or a name, and returns
 * the declaration that holds it: the function, the class method, the class,
 * the type, or the top-level statement, with its doc comment, its exact line
 * range, and a citation for that range.
 *
 * Three ways to read a file, tried in this order:
 *
 * 1. `ast`: JavaScript and TypeScript are parsed with `@babel/parser`. The
 *    range is the syntax node's own, so a brace in a string, a template, a
 *    regular expression or JSX text cannot move it.
 * 2. `scan`: any file the parser refuses (a syntax error, a language it does
 *    not read) goes to the regex parser the structured chunker uses, which
 *    matches declarations by pattern and bodies by bracket or indentation. Its
 *    ranges are approximate and the window says which reader produced it.
 * 3. `none`: when neither finds a declaration, the window is a plain run of
 *    lines around the place asked for, longer than a search chunk.
 *
 * A declaration longer than `maxLines` is cut to that many lines around the
 * line asked for, and the window says it is not the whole declaration.
 *
 * Nothing here is on the search path. It reads a file's text when called, and
 * does not build, change or rank chunks. The parser is loaded on first use.
 */
import { computeLineOffsets, inferLanguage } from "../repo/parser.ts";
import { createRegexParser } from "../repo/parsers/regex-parser.ts";
import type { FileCitation } from "../repo/types.ts";

/** The most lines a window holds. A longer declaration is cut to this. */
export const CODE_WINDOW_MAX_LINES = 120;
/** How many lines a plain window holds when no declaration was found. */
export const CODE_WINDOW_FALLBACK_LINES = 80;
/** The most characters a window holds. Lines are dropped from its end to fit. */
export const CODE_WINDOW_MAX_CHARS = 16_000;

export type CodeWindowOptions = {
  maxLines?: number;
  fallbackLines?: number;
  maxChars?: number;
};

export type CodeWindowRequest = {
  path: string;
  /** The whole file. */
  content: string;
  /** A 1-based line the window must hold. */
  line?: number;
  /**
   * A name the file declares or uses: `retryFailedEvent`, `SidebarListItem`,
   * `EventQueue.load`. With `line` as well, the line picks between two
   * declarations of the same name.
   */
  symbol?: string;
  sourceId?: string;
};

export type WindowKind = "function" | "method" | "class" | "type" | "variable" | "statement" | "file" | "lines";

export type CodeWindow = {
  path: string;
  sourceId?: string;
  language: string;
  /** 1-based, inclusive. The window is always whole lines. */
  startLine: number;
  endLine: number;
  /** Offset of `text` in the file, as on a search chunk. */
  startOffset: number;
  text: string;
  /** What the window holds, as the code names it: `retry`, `EventQueue.load`. Null for a run of lines. */
  symbol: string | null;
  kind: WindowKind;
  /** What read the file's structure. `scan` ranges are approximate. */
  parser: "ast" | "scan" | "none";
  /**
   * How the request led here: the name is declared here, the name is used
   * inside this declaration, the line is inside it, or the file was asked for.
   */
  found: "declaration" | "use" | "line" | "file";
  /** True when the window is the whole declaration, first line to last. */
  complete: boolean;
  /** The declaration's own lines, when the window is a declaration or part of one. */
  declared: { startLine: number; endLine: number } | null;
  /** The file and the line range, ready to cite. */
  citation: FileCitation;
};

type Kind = Exclude<WindowKind, "file" | "lines">;

type Decl = {
  name: string | null;
  /** `EventQueue.load`. The name alone when nothing owns it. */
  qualified: string | null;
  kind: Kind;
  /** Offsets in the file, end exclusive. */
  start: number;
  end: number;
  /** How many declarations hold this one. */
  depth: number;
  /** False for a signature with no body: an overload, an abstract method. */
  body: boolean;
  /** Where the doc comment above it starts, when it has one. */
  docStart?: number;
};

type Span = { start: number; end: number };

type Structure = {
  parser: "ast" | "scan";
  decls: Decl[];
  /** Import and re-export statements. A name there is not a use of it. */
  imports: Span[];
  comments: Span[];
};

// ---------------------------------------------------------------- the parser

type AstNode = { type: string; start: number; end: number; [key: string]: unknown };
type AstFile = { program: AstNode; comments?: Array<{ type: string; start: number; end: number }> | null };
type Parse = (code: string, options: Record<string, unknown>) => AstFile;

let parserLoad: Promise<Parse | null> | null = null;

/**
 * Loads the parser, once. It is a separate file of about 80 KB compressed,
 * fetched from this origin the first time a window is asked for. Call this
 * earlier to have it ready.
 *
 * Resolves to null when it cannot be loaded (the tab is offline and the file
 * is not cached). Files are then read by `scan`, and the next call tries again.
 */
export function loadCodeParser(): Promise<Parse | null> {
  parserLoad ??= import("@babel/parser")
    .then((mod) => {
      const loaded = mod as unknown as { parse?: Parse; default?: { parse?: Parse } };
      return loaded.parse ?? loaded.default?.parse ?? null;
    })
    .catch(() => null)
    .then((parse) => {
      if (!parse) parserLoad = null;
      return parse;
    });
  return parserLoad;
}

const SCRIPT = /\.(?:[cm]?tsx?|[cm]?jsx?)$/i;

/** The plugin sets to try for a path, most likely first. */
function pluginSets(path: string): unknown[][] {
  const lower = path.toLowerCase();
  if (/\.d\.[cm]?ts$/.test(lower)) return [[["typescript", { dts: true }]]];
  if (/\.tsx$/.test(lower)) return [["typescript", "jsx", "decorators-legacy"]];
  if (/\.[cm]?ts$/.test(lower)) return [["typescript", "decorators-legacy"]];
  // Plain JavaScript, then JavaScript with Flow types.
  return [
    ["jsx", "decorators-legacy"],
    ["jsx", "flow", "decorators-legacy"],
  ];
}

function parseScript(parse: Parse, path: string, content: string): AstFile | null {
  for (const plugins of pluginSets(path)) {
    try {
      return parse(content, {
        sourceType: "unambiguous",
        errorRecovery: true,
        allowReturnOutsideFunction: true,
        allowAwaitOutsideFunction: true,
        allowSuperOutsideMethod: true,
        allowUndeclaredExports: true,
        allowNewTargetOutsideFunction: true,
        plugins,
      });
    } catch {
      // A syntax error, or a nesting too deep to parse. The next reader gets it.
    }
  }
  return null;
}

// ------------------------------------------------------- reading the syntax

const NOT_CHILDREN = new Set([
  "type",
  "start",
  "end",
  "loc",
  "range",
  "extra",
  "leadingComments",
  "trailingComments",
  "innerComments",
  // Types hold no code to explain and are never walked into.
  "typeAnnotation",
  "typeParameters",
  "typeArguments",
  "returnType",
  "superTypeParameters",
  "implements",
]);

/** Statements that declare a name, as against expressions that can follow `export default`. */
const DECLARATION = /Declaration$|^TSDeclareFunction$|^TypeAlias$|^OpaqueType$/;

function isNode(value: unknown): value is AstNode {
  return typeof value === "object" && value !== null && typeof (value as AstNode).type === "string";
}

function childrenOf(node: AstNode): AstNode[] {
  const out: AstNode[] = [];
  for (const key in node) {
    if (NOT_CHILDREN.has(key)) continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) if (isNode(item)) out.push(item);
    } else if (isNode(value)) {
      out.push(value);
    }
  }
  return out;
}

const WRAPPERS = new Set([
  "ParenthesizedExpression",
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "TSTypeAssertion",
  "TypeCastExpression",
]);

function unwrap(node: AstNode | null | undefined): AstNode | null {
  let current = node ?? null;
  while (current && WRAPPERS.has(current.type)) {
    const inner: unknown = current.expression ?? current.argument;
    current = isNode(inner) ? inner : null;
  }
  return current;
}

function isFunction(node: AstNode): boolean {
  return node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression";
}

/**
 * Calls that hand back the function they are given, so that the name bound to
 * the call is a function: `useCallback(() => …, [])`, `memo(function Row() {…})`,
 * `debounce(save, 200)`, `createServerFn().handler(async () => …)`.
 */
const HANDS_BACK =
  /^(?:use(?:Callback|Event|EffectEvent|EventCallback|MemoizedFn)|memo|forwardRef|observer|debounce|throttle|once|memoize|cache|asyncHandler|catchAsync|handler|action|wrap\w*)$/;

function calleeName(call: AstNode): string | null {
  const callee = unwrap(isNode(call.callee) ? call.callee : null);
  if (!callee) return null;
  if (callee.type === "Identifier") return String(callee.name);
  if (callee.type === "MemberExpression" || callee.type === "OptionalMemberExpression") return nameOf(callee.property);
  return null;
}

/**
 * The function a value is, or is a wrapper around.
 *
 * `const sent = await retry(() => send(event))` and `const rows = items.map((item) => …)`
 * are values that a function helped compute, and inside a function they are
 * just its lines. So inside a function only the wrappers in `HANDS_BACK`
 * count. At the top of a file (`anyCall`) every call given a function does:
 * `export const useEvents = create((set) => …)`, `export const GET = withAuth(async (req) => …)`.
 */
function functionIn(value: AstNode | null | undefined, anyCall: boolean): AstNode | null {
  const node = unwrap(value);
  if (!node) return null;
  if (isFunction(node)) return node;
  if (node.type !== "CallExpression" && node.type !== "OptionalCallExpression") return null;
  if (!anyCall && !HANDS_BACK.test(calleeName(node) ?? "")) return null;
  const args = Array.isArray(node.arguments) ? (node.arguments as unknown[]) : [];
  for (const arg of args) {
    const inner = unwrap(isNode(arg) ? arg : null);
    if (inner && isFunction(inner)) return inner;
  }
  // `memo(forwardRef((props, ref) => …))`
  for (const arg of args) {
    const nested = functionIn(isNode(arg) ? arg : null, anyCall);
    if (nested) return nested;
  }
  return null;
}

function nameOf(node: unknown): string | null {
  if (!isNode(node)) return null;
  if (node.type === "Identifier") return String(node.name);
  if (node.type === "PrivateName") return `#${nameOf(node.id) ?? ""}`;
  if (node.type === "StringLiteral" || node.type === "NumericLiteral") return String(node.value);
  return null;
}

type Scope = {
  /** The class, object or namespace that owns what is declared here. */
  owner: string | null;
  depth: number;
  /** True at the top of the file, and at the top of a namespace there. */
  top: boolean;
};

function readSyntax(file: AstFile, content: string): Structure {
  const decls: Decl[] = [];
  const imports: Span[] = [];

  const add = (
    name: string | null,
    kind: Kind,
    extent: Span,
    scope: Scope,
    body = true,
  ): Decl => {
    const decl: Decl = {
      name,
      qualified: name && scope.owner ? `${scope.owner}.${name}` : name,
      kind,
      start: extent.start,
      end: extent.end,
      depth: scope.depth,
      body,
    };
    decls.push(decl);
    return decl;
  };

  const inside = (scope: Scope, owner: string | null = null): Scope => ({ owner, depth: scope.depth + 1, top: false });

  /** A property or member key as written: `load`, `#secret`, `[Symbol.iterator]`. */
  const keyOf = (member: AstNode): string | null => {
    const key = member.key;
    if (!isNode(key)) return null;
    if (member.computed === true) return `[${content.slice(key.start, key.end)}]`;
    return nameOf(key);
  };

  /** Declarations one after another. An overload's signatures join the body below them. */
  const sequence = (items: AstNode[], each: (item: AstNode) => Decl | null): void => {
    let above: Decl | null = null;
    for (const item of items) {
      const decl = each(item);
      if (decl && above && !above.body && above.name !== null && above.name === decl.name) decl.start = above.start;
      above = decl;
    }
  };

  const statements = (body: unknown, scope: Scope): void => {
    if (!Array.isArray(body)) return;
    sequence(body.filter(isNode), (statement) => declare(statement, statement, scope));
  };

  const members = (body: unknown, scope: Scope): void => {
    if (!Array.isArray(body)) return;
    sequence(body.filter(isNode), (member) => {
      const name = keyOf(member);
      switch (member.type) {
        case "ClassMethod":
        case "ClassPrivateMethod":
        case "TSDeclareMethod": {
          const decl = add(name, "method", member, scope, member.type !== "TSDeclareMethod");
          if (isNode(member.body)) walk(member.body, inside(scope));
          return decl;
        }
        case "ClassProperty":
        case "ClassPrivateProperty":
        case "ClassAccessorProperty": {
          const value = isNode(member.value) ? member.value : null;
          const fn = functionIn(value, true);
          if (fn) {
            const decl = add(name, "method", member, scope);
            walk(fn.body, inside(scope));
            return decl;
          }
          if (value) walk(value, inside(scope, name && scope.owner ? `${scope.owner}.${name}` : name));
          return null;
        }
        default:
          walk(member, inside(scope));
          return null;
      }
    });
  };

  const properties = (list: unknown, scope: Scope): void => {
    if (!Array.isArray(list)) return;
    for (const property of list.filter(isNode)) {
      const name = keyOf(property);
      if (property.type === "ObjectMethod") {
        add(name, "method", property, scope);
        if (isNode(property.body)) walk(property.body, inside(scope));
        continue;
      }
      if (property.type === "ObjectProperty") {
        const value = isNode(property.value) ? property.value : null;
        const fn = functionIn(value, false);
        if (fn) {
          add(name, "function", property, scope);
          walk(fn.body, inside(scope));
        } else if (value) {
          walk(value, inside(scope, name && scope.owner ? `${scope.owner}.${name}` : name));
        }
        continue;
      }
      walk(property, inside(scope));
    }
  };

  /** A class's members, under the class's name. */
  const classBody = (node: AstNode, name: string | null, scope: Scope): void => {
    const body = isNode(node.body) ? node.body.body : null;
    members(body, inside(scope, name));
  };

  /** What a name is bound to: a function, a class, an object of functions, or a plain value. */
  const bind = (name: string | null, value: AstNode | null, extent: Span, scope: Scope): Decl | null => {
    const node = unwrap(value);
    const fn = functionIn(value, scope.top);
    if (fn) {
      const decl = add(name, "function", extent, scope);
      walk(fn.body, inside(scope));
      return decl;
    }
    if (node && node.type === "ClassExpression") {
      const decl = add(name, "class", extent, scope);
      classBody(node, name, scope);
      return decl;
    }
    // A plain value is a declaration at the top of the file. Inside a
    // function it is one of the function's lines.
    const decl = scope.top ? add(name, name ? "variable" : "statement", extent, scope) : null;
    if (node && node.type === "ObjectExpression") properties(node.properties, inside(scope, name));
    else if (node) walk(node, inside(scope));
    return decl;
  };

  /** `exports.send`, `Queue.prototype.drain`, `this.retry`: the name, and what owns it. */
  const assigned = (left: AstNode): { name: string | null; owner: string | null } => {
    if (left.type === "Identifier") return { name: String(left.name), owner: null };
    if (left.type !== "MemberExpression") return { name: null, owner: null };
    const name = left.computed === true ? null : nameOf(left.property);
    const parts: string[] = [];
    let object: unknown = left.object;
    while (isNode(object) && object.type === "MemberExpression") {
      const part = nameOf(object.property);
      if (part) parts.unshift(part);
      object = object.object;
    }
    if (isNode(object) && object.type === "Identifier") parts.unshift(String(object.name));
    const owner = parts.filter((part) => !["module", "exports", "prototype", "this", "window", "globalThis"].includes(part));
    if (parts.join(".") === "module" && name === "exports") return { name: "default", owner: null };
    return { name, owner: owner.length > 0 ? owner.join(".") : null };
  };

  /**
   * One statement. `extent` is the statement as written, with its `export`.
   * Returns the declaration it makes, so that an overload's signatures can be
   * joined to it.
   */
  const declare = (node: AstNode, extent: Span, scope: Scope): Decl | null => {
    switch (node.type) {
      case "ImportDeclaration":
      case "TSImportEqualsDeclaration":
      case "ExportAllDeclaration":
        imports.push({ start: node.start, end: node.end });
        return null;

      case "ExportNamedDeclaration":
      case "ExportDefaultDeclaration": {
        const declaration = isNode(node.declaration) ? node.declaration : null;
        if (!declaration) {
          // `export { a, b }`, `export { a } from "./a"`
          imports.push({ start: node.start, end: node.end });
          return null;
        }
        // A decorator may sit above the `export` and belong to the class under it.
        const whole = { start: Math.min(node.start, declaration.start), end: Math.max(node.end, declaration.end) };
        if (node.type === "ExportNamedDeclaration" || DECLARATION.test(declaration.type)) {
          return declare(declaration, whole, scope);
        }
        // `export default () => …`, `export default { … }`, `export default memo(Row)`
        return bind("default", declaration, whole, scope);
      }

      case "FunctionDeclaration":
      case "TSDeclareFunction": {
        const name = nameOf(node.id) ?? "default";
        const decl = add(name, "function", extent, scope, node.type === "FunctionDeclaration");
        if (isNode(node.body)) walk(node.body, inside(scope));
        return decl;
      }

      case "ClassDeclaration": {
        const name = nameOf(node.id) ?? "default";
        const decl = add(name, "class", extent, scope);
        classBody(node, name, scope);
        return decl;
      }

      case "TSInterfaceDeclaration":
      case "TSTypeAliasDeclaration":
      case "TSEnumDeclaration":
      case "InterfaceDeclaration":
      case "TypeAlias":
      case "OpaqueType":
      case "EnumDeclaration":
        return add(nameOf(node.id), "type", extent, scope);

      case "TSModuleDeclaration": {
        const name = nameOf(node.id);
        const decl = add(name, "type", extent, scope);
        const owner = name && scope.owner ? `${scope.owner}.${name}` : name;
        if (isNode(node.body)) walk(node.body, { owner, depth: scope.depth + 1, top: scope.top });
        return decl;
      }

      case "VariableDeclaration": {
        const declarators = Array.isArray(node.declarations) ? node.declarations.filter(isNode) : [];
        let first: Decl | null = null;
        for (const declarator of declarators) {
          const made = bind(
            nameOf(declarator.id),
            isNode(declarator.init) ? declarator.init : null,
            // `const a = 1, b = () => …`: each name has its own part of the statement.
            declarators.length === 1 ? extent : declarator,
            scope,
          );
          first ??= made;
        }
        return first;
      }

      case "ExpressionStatement": {
        const expression = unwrap(isNode(node.expression) ? node.expression : null);
        if (expression && expression.type === "AssignmentExpression" && isNode(expression.left)) {
          const right = isNode(expression.right) ? expression.right : null;
          const target = assigned(expression.left);
          const unwrapped = unwrap(right);
          if (target.name && (functionIn(right, scope.top) || (unwrapped && unwrapped.type === "ClassExpression"))) {
            return bind(target.name, right, extent, { ...scope, owner: target.owner });
          }
          if (unwrapped && unwrapped.type === "ObjectExpression") {
            const decl = scope.top ? add(target.name, target.name ? "variable" : "statement", extent, scope) : null;
            properties(unwrapped.properties, inside(scope, target.name === "default" ? null : target.name));
            return decl;
          }
        }
        break;
      }

      default:
        break;
    }

    // Any other statement at the top of the file: a route registration, a
    // test block, an `if`. It has no name, and the code in it is still code.
    const decl = scope.top ? add(null, "statement", extent, scope) : null;
    for (const child of childrenOf(node)) walk(child, inside(scope));
    return decl;
  };

  /** Anything that is not a statement in a list: an expression, a body, an argument. */
  const walk = (node: unknown, scope: Scope): void => {
    if (!isNode(node)) return;
    switch (node.type) {
      case "Program":
      case "BlockStatement":
      case "StaticBlock":
      case "TSModuleBlock":
        statements(node.body, scope);
        return;
      case "ObjectExpression":
        properties(node.properties, scope);
        return;
      case "ClassExpression":
      case "ClassDeclaration": {
        const name = nameOf(node.id);
        if (name) add(name, "class", node, scope);
        classBody(node, name ?? scope.owner, scope);
        return;
      }
      case "FunctionExpression": {
        // `app.use(function errorHandler(err, req, res, next) {…})`
        const name = nameOf(node.id);
        if (name) add(name, "function", node, { ...scope, owner: null });
        walk(node.body, inside(scope));
        return;
      }
      case "ArrowFunctionExpression":
        walk(node.body, inside(scope));
        return;
      // A declaration that is not in a statement list: under a `case`, a label, an `if` with no braces.
      case "FunctionDeclaration":
      case "VariableDeclaration":
      case "ExpressionStatement":
        declare(node, node, { ...scope, top: false });
        return;
      default:
        for (const child of childrenOf(node)) walk(child, scope);
    }
  };

  walk(file.program, { owner: null, depth: 0, top: true });

  const comments = (file.comments ?? []).map((comment) => ({ start: comment.start, end: comment.end }));
  for (const decl of decls) decl.docStart = docAbove(content, decl.start, comments);
  return { parser: "ast", decls, imports, comments };
}

/**
 * Where the comment directly above `start` begins: a doc block, or a run of
 * `//` lines, with no blank line between it and the declaration. A comment
 * that trails other code on its line belongs to that code.
 */
function docAbove(content: string, start: number, comments: Span[]): number | undefined {
  let top = start;
  // Binary search for the last comment that ends at or before `top`.
  let lo = 0;
  let hi = comments.length - 1;
  let at = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (comments[mid]!.end <= top) {
      at = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  let found: number | undefined;
  for (let index = at; index >= 0; index -= 1) {
    const comment = comments[index]!;
    const gap = content.slice(comment.end, top);
    if (gap.trim() !== "" || (gap.match(/\n/g)?.length ?? 0) > 1) break;
    const lineStart = content.lastIndexOf("\n", comment.start - 1) + 1;
    if (content.slice(lineStart, comment.start).trim() !== "") break;
    found = comment.start;
    top = comment.start;
  }
  return found;
}

type Lines = {
  starts: number[];
  count: number;
  /** 1-based line of an offset. */
  of: (offset: number) => number;
};

function linesOf(content: string): Lines {
  const starts = computeLineOffsets(content);
  // A final newline ends the last line. It does not start another.
  const count = Math.max(1, content.endsWith("\n") ? starts.length - 1 : starts.length);
  const of = (offset: number): number => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid]! <= offset) lo = mid;
      else hi = mid - 1;
    }
    return Math.min(lo + 1, count);
  };
  return { starts, count, of };
}

// ------------------------------------------------- reading by pattern (scan)

const SCANNER = createRegexParser();

const IMPORT_LINE = /^[ \t]*(?:import\b|from\s+\S+\s+import\b|use\s|#include\b|(?:const|let|var)\s[^=\n]*=\s*require\()/;

/**
 * Where a declaration ends by its indentation: the lines under its first line
 * that are indented further, and the closing line that follows them. Formatted
 * code is laid out this way in every brace language.
 *
 * The scanner ends a body at the bracket that closes the first one it opened,
 * which for `function Row({ label }) {` is the `)` of the parameters.
 */
function indentedEnd(content: string, lines: Lines, start: number): number {
  const text = (line: number): string => {
    const from = lines.starts[line - 1]!;
    const to = line < lines.starts.length ? lines.starts[line]! - 1 : content.length;
    return content.slice(from, Math.max(from, to));
  };
  const indentOf = (line: string): number => {
    let width = 0;
    for (const ch of line) {
      if (ch === " ") width += 1;
      else if (ch === "\t") width += 2;
      else break;
    }
    return width;
  };
  const first = lines.of(start);
  const indent = indentOf(text(first));
  let last = first;
  for (let line = first + 1; line <= lines.count; line += 1) {
    const here = text(line);
    const trimmed = here.trim();
    if (trimmed === "") continue;
    if (indentOf(here) > indent) {
      last = line;
      continue;
    }
    if (!/^[)\]}]/.test(trimmed)) break;
    last = line;
    // `) {`, `} else {`, `} catch (error) {`: the declaration goes on.
    if (!/(?:[{([,=?:]|=>|&&|\|\|)\s*(?:\/\/.*)?$/.test(trimmed)) break;
  }
  const end = last < lines.starts.length ? lines.starts[last]! - 1 : content.length;
  return Math.max(start, Math.min(end, content.length));
}

function scanFile(path: string, content: string, lines: Lines): Structure | null {
  let symbols: ReturnType<typeof SCANNER.parse>;
  try {
    symbols = SCANNER.parse({ path, content });
  } catch {
    return null;
  }
  if (!symbols) return null;
  // Python bodies are found by indentation already.
  const braces = !/\.py$/i.test(path);
  const decls: Decl[] = [];
  for (const symbol of symbols) {
    if (symbol.kind === "comment") continue;
    if (symbol.startOffset < 0 || symbol.endOffset > content.length || symbol.endOffset <= symbol.startOffset) continue;
    const kind: Kind =
      symbol.kind === "function" || symbol.kind === "method" || symbol.kind === "class"
        ? symbol.kind
        : symbol.kind === "interface" || symbol.kind === "type"
          ? "type"
          : "variable";
    decls.push({
      name: symbol.name,
      qualified: symbol.name,
      kind,
      start: symbol.startOffset,
      end: braces ? Math.max(symbol.endOffset, indentedEnd(content, lines, symbol.startOffset)) : symbol.endOffset,
      depth: 0,
      body: true,
      docStart:
        symbol.docstring && symbol.docstring.endOffset <= symbol.startOffset ? symbol.docstring.startOffset : undefined,
    });
  }
  if (decls.length === 0) return null;
  // How deep each one sits, and the name of the class a method sits in.
  for (const decl of decls) {
    let owner: Decl | null = null;
    for (const other of decls) {
      if (other === decl || other.start > decl.start || other.end < decl.end) continue;
      if (other.start === decl.start && other.end === decl.end) continue;
      decl.depth += 1;
      if (other.kind === "class" && (!owner || other.start >= owner.start)) owner = other;
    }
    if (owner?.name && decl.name && (decl.kind === "method" || decl.kind === "function")) {
      decl.qualified = `${owner.name}.${decl.name}`;
    }
  }
  const imports: Span[] = [];
  let offset = 0;
  for (const line of content.split("\n")) {
    if (IMPORT_LINE.test(line)) imports.push({ start: offset, end: offset + line.length });
    offset += line.length + 1;
  }
  return { parser: "scan", decls, imports, comments: [] };
}

// ------------------------------------------------------------------- lookup

const CACHE_SIZE = 12;
const cache = new Map<string, { content: string; structure: Structure | null }>();

async function structureOf(request: CodeWindowRequest, lines: Lines): Promise<Structure | null> {
  const key = `${request.sourceId ?? ""}\u0000${request.path}`;
  const kept = cache.get(key);
  if (kept && kept.content === request.content) return kept.structure;

  let structure: Structure | null = null;
  if (SCRIPT.test(request.path)) {
    const parse = await loadCodeParser();
    // Without the parser this reading is second best. It is not kept, so the
    // file is parsed properly once the parser has loaded.
    if (!parse) return scanFile(request.path, request.content, lines);
    const file = parseScript(parse, request.path, request.content);
    if (file) {
      try {
        structure = readSyntax(file, request.content);
      } catch {
        structure = null;
      }
    }
  }
  structure ??= scanFile(request.path, request.content, lines);

  cache.delete(key);
  cache.set(key, { content: request.content, structure });
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
  return structure;
}

/** For tests: forget every parsed file. */
export function clearCodeWindowCache(): void {
  cache.clear();
}

/** Kinds a line can be said to be inside. A short top-level value is just a line. */
function holdsLines(decl: Decl, lines: Lines): boolean {
  if (decl.kind === "function" || decl.kind === "method" || decl.kind === "class" || decl.kind === "type") return true;
  return lines.of(Math.max(decl.start, decl.end - 1)) - lines.of(decl.start) >= 2;
}

/** The smallest declaration that holds a line. */
function declAtLine(structure: Structure, lines: Lines, line: number): Decl | null {
  let best: Decl | null = null;
  for (const decl of structure.decls) {
    if (!holdsLines(decl, lines)) continue;
    if (lines.of(decl.start) > line || lines.of(Math.max(decl.start, decl.end - 1)) < line) continue;
    if (!best || decl.end - decl.start < best.end - best.start || (best.name === null && decl.name !== null && decl.end - decl.start === best.end - best.start)) {
      best = decl;
    }
  }
  return best;
}

const KIND_ORDER: Record<Kind, number> = { function: 0, method: 0, class: 1, type: 2, variable: 3, statement: 4 };

/** The declaration of a name. With several, the one holding `line`, then the one with a body, then the outermost. */
function declNamed(structure: Structure, lines: Lines, symbol: string, line: number | undefined): Decl | null {
  // The scanner matches `const` at any depth. A value declared inside a
  // function is one of that function's lines, not a declaration to return.
  const local = (decl: Decl): boolean => structure.parser === "scan" && decl.kind === "variable" && decl.depth > 0;
  const named = structure.decls.filter((decl) => decl.name !== null && !local(decl));
  const wanted = symbol.trim();
  const lower = wanted.toLowerCase();
  const last = wanted.includes(".") ? wanted.slice(wanted.lastIndexOf(".") + 1) : null;
  const tries: Array<(decl: Decl) => boolean> = [
    (decl) => decl.qualified === wanted,
    (decl) => decl.name === wanted,
    (decl) => decl.qualified?.toLowerCase() === lower,
    (decl) => decl.name?.toLowerCase() === lower,
  ];
  if (last) {
    // `events.EventQueue.load` when only `EventQueue.load` is known here.
    tries.push((decl) => Boolean(decl.qualified && wanted.endsWith(`.${decl.qualified}`)));
    tries.push((decl) => decl.name === last && decl.qualified !== decl.name);
  }
  for (const matches of tries) {
    const found = named.filter(matches);
    if (found.length === 0) continue;
    const holds = (decl: Decl): boolean =>
      line !== undefined && lines.of(decl.start) <= line && lines.of(Math.max(decl.start, decl.end - 1)) >= line;
    return found.sort(
      (a, b) =>
        Number(holds(b)) - Number(holds(a)) ||
        Number(b.body) - Number(a.body) ||
        KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
        a.depth - b.depth ||
        a.start - b.start,
    )[0]!;
  }
  return null;
}

function within(spans: Span[], offset: number): boolean {
  return spans.some((span) => span.start <= offset && offset < span.end);
}

/**
 * The line where a name is used: the first use that is code, else the first
 * mention of any kind. Null when the file does not have the name.
 */
function lineOfUse(content: string, lines: Lines, symbol: string, structure: Structure | null): number | null {
  const name = symbol.includes(".") ? symbol.slice(symbol.lastIndexOf(".") + 1) : symbol;
  const escaped = name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!escaped) return null;
  for (const flags of ["g", "gi"]) {
    const token = new RegExp(`(?<![\\w$])${escaped}(?![\\w$])`, flags);
    let first: number | null = null;
    for (let match = token.exec(content); match; match = token.exec(content)) {
      first ??= match.index;
      if (structure && (within(structure.imports, match.index) || within(structure.comments, match.index))) continue;
      return lines.of(match.index);
    }
    if (first !== null) return lines.of(first);
  }
  return null;
}

// --------------------------------------------------------------- the window

type Limits = Required<CodeWindowOptions>;

function limitsOf(options: CodeWindowOptions | undefined): Limits {
  const whole = (value: number | undefined, fallback: number): number =>
    value !== undefined && Number.isFinite(value) && value >= 1 ? Math.floor(value) : fallback;
  return {
    maxLines: whole(options?.maxLines, CODE_WINDOW_MAX_LINES),
    fallbackLines: whole(options?.fallbackLines, CODE_WINDOW_FALLBACK_LINES),
    maxChars: whole(options?.maxChars, CODE_WINDOW_MAX_CHARS),
  };
}

type Cut = { startLine: number; endLine: number; whole: boolean };

/** Whole lines `startLine..endLine` of the file, shortened from the end to fit `maxChars`. */
function cutLines(content: string, lines: Lines, startLine: number, endLine: number, maxChars: number): Cut | null {
  const startOffset = lines.starts[startLine - 1]!;
  const endOffset = (line: number): number => {
    const next = line < lines.starts.length ? lines.starts[line]! - 1 : content.length;
    return Math.max(startOffset, Math.min(next, content.length));
  };
  let end = endLine;
  while (end > startLine && endOffset(end) - startOffset > maxChars) end -= 1;
  // One line longer than the limit is minified or generated. There is no window to give.
  if (endOffset(end) - startOffset > maxChars) return null;
  return { startLine, endLine: end, whole: end === endLine };
}

function build(
  request: CodeWindowRequest,
  lines: Lines,
  cut: Cut,
  fields: Pick<CodeWindow, "symbol" | "kind" | "parser" | "found" | "declared"> & { complete: boolean },
): CodeWindow {
  const { content, path, sourceId } = request;
  const startOffset = lines.starts[cut.startLine - 1]!;
  const next = cut.endLine < lines.starts.length ? lines.starts[cut.endLine]! - 1 : content.length;
  const text = content.slice(startOffset, Math.max(startOffset, next)).replace(/\r$/, "");
  return {
    path,
    ...(sourceId ? { sourceId } : {}),
    language: inferLanguage(path),
    startLine: cut.startLine,
    endLine: cut.endLine,
    startOffset,
    text,
    ...fields,
    complete: fields.complete && cut.whole,
    citation: {
      kind: "file",
      path,
      line: cut.startLine,
      ...(cut.endLine > cut.startLine ? { endLine: cut.endLine } : {}),
      ...(sourceId ? { sourceId } : {}),
      label: "",
    },
  };
}

/** The window for one declaration: all of it when it fits, else `maxLines` of it around `anchor`. */
function declWindow(
  request: CodeWindowRequest,
  lines: Lines,
  structure: Structure,
  decl: Decl,
  found: CodeWindow["found"],
  anchor: number | undefined,
  limits: Limits,
): CodeWindow | null {
  const first = lines.of(decl.start);
  const last = lines.of(Math.max(decl.start, decl.end - 1));
  const docLine = decl.docStart !== undefined ? lines.of(decl.docStart) : first;
  const fields = {
    symbol: decl.qualified,
    kind: decl.kind,
    parser: structure.parser,
    found,
    declared: { startLine: first, endLine: last },
  } as const;

  // With its comment when both fit, without it when only the code does.
  for (const from of docLine < first ? [docLine, first] : [first]) {
    if (last - from + 1 > limits.maxLines) continue;
    const cut = cutLines(request.content, lines, from, last, limits.maxChars);
    if (!cut) return null;
    if (cut.whole || from === first) return build(request, lines, cut, { ...fields, complete: true });
  }

  // Longer than the limit: the declaration's first lines when they reach the
  // line asked for, else the lines around it.
  const size = limits.maxLines;
  const at = anchor !== undefined && anchor >= first && anchor <= last ? anchor : first;
  const from = at - first < size ? first : Math.min(at - Math.floor(size / 2), last - size + 1);
  const cut = cutLines(request.content, lines, from, Math.min(last, from + size - 1), limits.maxChars);
  return cut ? build(request, lines, cut, { ...fields, complete: false }) : null;
}

/** A plain run of lines around `line`: a quarter above it, the rest below. */
function plainWindow(
  request: CodeWindowRequest,
  lines: Lines,
  line: number,
  parser: CodeWindow["parser"],
  found: CodeWindow["found"],
  limits: Limits,
): CodeWindow | null {
  const size = limits.fallbackLines;
  let from = Math.max(1, line - Math.floor(size / 4));
  const to = Math.min(lines.count, from + size - 1);
  from = Math.max(1, to - size + 1);
  // Blank lines at either end are not part of anything.
  const blank = (n: number): boolean => {
    const end = n < lines.starts.length ? lines.starts[n]! : request.content.length;
    return request.content.slice(lines.starts[n - 1]!, end).trim() === "";
  };
  let top = from;
  let bottom = to;
  while (top < line && blank(top)) top += 1;
  while (bottom > line && blank(bottom)) bottom -= 1;
  const cut = cutLines(request.content, lines, top, bottom, limits.maxChars);
  if (!cut) return null;
  return build(request, lines, cut, { symbol: null, kind: "lines", parser, found, declared: null, complete: false });
}

/**
 * The declaration that holds a line or a name in a file, as a window of whole
 * lines with its citation. Null when there is nothing to give: an empty file,
 * a line past its end, a name the file does not have, or a line too long to
 * be source.
 *
 * - `symbol`: the declaration of that name. When the file only uses the name,
 *   the declaration around its first use (`found: "use"`).
 * - `line`: the smallest function, method, class or type around that line.
 *   When the line is in none, a plain run of lines around it (`kind: "lines"`).
 * - Both: the declaration of the name. The line chooses between two.
 */
export async function extractCodeWindow(
  request: CodeWindowRequest,
  options?: CodeWindowOptions,
): Promise<CodeWindow | null> {
  const { content } = request;
  if (!content.trim()) return null;
  const symbol = request.symbol?.trim() || undefined;
  if (symbol === undefined && request.line === undefined) return null;
  const limits = limitsOf(options);
  const lines = linesOf(content);
  const line =
    request.line !== undefined && Number.isInteger(request.line) && request.line >= 1 && request.line <= lines.count
      ? request.line
      : undefined;
  if (symbol === undefined && line === undefined) return null;

  const structure = await structureOf(request, lines);
  const parser = structure?.parser ?? "none";

  let at = line;
  let found: CodeWindow["found"] = "line";
  if (symbol !== undefined) {
    const declared = structure ? declNamed(structure, lines, symbol, line) : null;
    if (declared && structure) return declWindow(request, lines, structure, declared, "declaration", line, limits);
    const used = lineOfUse(content, lines, symbol, structure);
    if (used !== null) {
      at = used;
      found = "use";
    } else if (line === undefined) {
      return null;
    }
  }
  if (at === undefined) return null;

  const around = structure ? declAtLine(structure, lines, at) : null;
  if (around && structure) return declWindow(request, lines, structure, around, found, at, limits);
  return plainWindow(request, lines, at, parser, found, limits);
}

/**
 * A file as a window: all of it when it fits in `maxLines`. A longer file
 * gives the declaration around `line` when one is given, else its first
 * `maxLines` lines.
 */
export async function extractFileWindow(
  request: Omit<CodeWindowRequest, "symbol">,
  options?: CodeWindowOptions,
): Promise<CodeWindow | null> {
  const { content } = request;
  if (!content.trim()) return null;
  const limits = limitsOf(options);
  const lines = linesOf(content);
  const name = request.path.split("/").pop() ?? request.path;
  const fields = { symbol: name, kind: "file", parser: "none", found: "file", declared: null } as const;
  if (lines.count <= limits.maxLines) {
    const cut = cutLines(content, lines, 1, lines.count, limits.maxChars);
    return cut ? build(request, lines, cut, { ...fields, complete: true }) : null;
  }
  if (request.line !== undefined) {
    const inside = await extractCodeWindow(request, options);
    if (inside) return inside;
  }
  const cut = cutLines(content, lines, 1, limits.maxLines, limits.maxChars);
  return cut ? build(request, lines, cut, { ...fields, complete: false }) : null;
}
