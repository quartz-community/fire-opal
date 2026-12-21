// Shared by the rich-token oracle's languages (scripts/rich-oracle.ts): colours from a token
// stream, tree-sitter grammars and nvim-treesitter's highlight queries at pinned versions.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { category, type TokenStream } from "../../src/index";

export const root = path.join(import.meta.dirname, "../..");

/** An identifier the reference labels: its span, its row in the table and the colours it may get. */
export interface Label {
  from: number;
  to: number;
  row: string;
  /** `category()` names; null for no colour. */
  expect: Array<string | null>;
}

/** The colour of each character of the code (a `category()` name, or null). */
export type Colours = Array<string | null>;

/** Colours code: an engine to score (Obsidian's tokens, the rich tokens, an editor's highlighter). */
export type Engine = (code: string, language: string) => Colours;

/** One language family the oracle scores: scripts/rich-oracle/<language>.ts default-exports it. */
export interface OracleLanguage {
  /** For the report, e.g. "Python". */
  name: string;
  /** What the labels come from, for the report. */
  reference: string;
  /** The files to score, with the Opal language to tokenize each as (`--files` overrides). */
  inputs(only?: string[]): Array<{ file: string; language: string }>;
  /** Loads what `labels` needs (a parser). */
  setup?(): Promise<void>;
  /** The identifiers of a file, labelled. `index` is the file's number (for virtual names). */
  labels(code: string, language: string, index: number): Label[];
  /** Other highlighters to compare with (an editor's): a column each. */
  engines?(): Promise<Record<string, Engine>>;
  /** The table's rows, in order. */
  rows: string[];
  /**
   * The lowest share (of identifiers of a row that Obsidian leaves plain) the rich tokens must
   * colour as expected: the oracle exits 1 under it.
   */
  thresholds: Record<string, number>;
}

/** The colour of each character, from a token stream. */
export function colours(code: string, stream: TokenStream, inCss = false): Colours {
  const out: Colours = new Array(code.length).fill(null);
  let pos = 0;
  const walk = (items: TokenStream, inherited: string | null) => {
    for (const t of items) {
      if (typeof t === "string") {
        out.fill(inherited, pos, pos + t.length);
        pos += t.length;
        continue;
      }
      const classes = [t.type, ...(t.alias === undefined ? [] : [t.alias].flat())];
      const c = category(classes, inCss) ?? inherited;
      if (typeof t.content === "string") {
        out.fill(c, pos, pos + t.content.length);
        pos += t.content.length;
      } else walk(t.content, c);
    }
  };
  walk(stream, null);
  return out;
}

/** A file fetched once into .corpus (git-ignored), checked against its SHA-256. */
export async function pinned(url: string, file: string, sha256?: string): Promise<string> {
  const target = path.join(root, ".corpus", file);
  if (!fs.existsSync(target)) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    fs.writeFileSync(target, Buffer.from(await res.arrayBuffer()));
  }
  if (sha256) {
    const got = crypto.createHash("sha256").update(fs.readFileSync(target)).digest("hex");
    if (got !== sha256) {
      fs.rmSync(target);
      throw new Error(`${url}: SHA-256 ${got}, want ${sha256}`);
    }
  }
  return target;
}

/** A tree-sitter grammar's wasm from its GitHub release: `tree-sitter/tree-sitter-<name>`. */
export function releaseWasm(name: string, tag: string, sha256: string): Promise<string> {
  return pinned(
    `https://github.com/tree-sitter/tree-sitter-${name}/releases/download/${tag}/tree-sitter-${name}.wasm`,
    `tree-sitter/tree-sitter-${name}-${tag}.wasm`,
    sha256,
  );
}

/**
 * A tree-sitter grammar built from source at a pinned revision (for grammars without a release
 * wasm): `rev` is shallow-fetched into .corpus/tree-sitter-src/<name>-<rev>, built with the
 * tree-sitter CLI (`tree-sitter build --wasm`, 0.26.11; byte-reproducible) and kept as
 * .corpus/tree-sitter/tree-sitter-<name>-<rev>.wasm. The wasm embeds its file's basename, so it
 * is built as `<name>.wasm` in a temporary directory and copied: `sha256` is that file's (as a
 * build of `<name>.wasm` anywhere gives), not a hash for the copy's own name.
 */
export async function sourceWasm(
  name: string,
  repoUrl: string,
  rev: string,
  sha256: string,
  subdir?: string,
): Promise<string> {
  const target = path.join(root, ".corpus/tree-sitter", `tree-sitter-${name}-${rev}.wasm`);
  const hash = (f: string) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
  if (fs.existsSync(target) && hash(target) === sha256) return target;
  const { execFileSync } = await import("node:child_process");
  const os = await import("node:os");
  const run = (cmd: string, args: string[], cwd?: string) =>
    execFileSync(cmd, args, { cwd, stdio: "pipe", timeout: 600_000 });
  const src = path.join(root, ".corpus/tree-sitter-src", `${name}-${rev}`);
  if (!fs.existsSync(path.join(src, ".git", "FETCH_DONE"))) {
    fs.rmSync(src, { recursive: true, force: true });
    fs.mkdirSync(src, { recursive: true });
    run("git", ["init", "-q"], src);
    run("git", ["fetch", "-q", "--depth", "1", repoUrl, rev], src);
    run("git", ["checkout", "-q", "FETCH_HEAD"], src);
    fs.writeFileSync(path.join(src, ".git", "FETCH_DONE"), rev);
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `tree-sitter-${name}-`));
  try {
    const out = path.join(tmp, `${name}.wasm`);
    run("tree-sitter", ["build", "--wasm", "-o", out, subdir ? path.join(src, subdir) : src]);
    const got = hash(out);
    if (got !== sha256) throw new Error(`${repoUrl}@${rev}: SHA-256 ${got}, want ${sha256}`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(out, target);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return target;
}

// ---- nvim-treesitter's queries

/** nvim-treesitter's queries: this commit (2026-12-19). */
export const NVIM_COMMIT = "ac130d8d0b6bbcd7e1bb77c350790739557b224b";

/** nvim-treesitter's highlight query for a language (with those it inherits), as tree-sitter's. */
export async function nvimQuery(language: string): Promise<string> {
  const get = async (name: string): Promise<string> => {
    const file = await pinned(
      `https://raw.githubusercontent.com/nvim-treesitter/nvim-treesitter/${NVIM_COMMIT}/runtime/queries/${name}/highlights.scm`,
      `nvim-treesitter/${NVIM_COMMIT}/${name}.scm`,
    );
    const src = fs.readFileSync(file, "utf8");
    const inherits = /^; inherits: *([\w,]+)/m.exec(src);
    const parents = inherits
      ? await Promise.all(inherits[1]!.split(",").map((p) => get(p.trim())))
      : [];
    return [...parents, src].join("\n");
  };
  const lua = (p: string) =>
    p.replace(
      /%([udlwsapx.%_\-[\]()*+?^$])/g,
      (_, c: string) =>
        ({
          u: "[A-Z]",
          d: "[0-9]",
          l: "[a-z]",
          w: "[A-Za-z0-9]",
          s: "\\s",
          a: "[A-Za-z]",
          p: "[!-/:-@\\[-`{-~]",
          x: "[0-9A-Fa-f]",
        })[c] ?? "\\" + c,
    );
  return (await get(language))
    .replace(/\(#set! @\w+ [\w.]+ "[^"]*"\)/g, "")
    .replace(
      /#(not-)?lua-match\? (@[\w.]+) "((?:[^"\\]|\\.)*)"/g,
      (_, not: string | undefined, cap: string, pat: string) =>
        `#${not ?? ""}match? ${cap} "${lua(pat).replace(/\\/g, "\\\\")}"`,
    );
}

/** nvim-treesitter's capture names -> Obsidian's colours (the longest prefix wins). */
const CAPTURES: Array<[string, string | null]> = [
  ["comment", "comment"],
  ["string.regexp", "important"],
  ["string.escape", "string"],
  ["string", "string"],
  ["character", "string"],
  ["number", "value"],
  ["boolean", "value"],
  ["constant.builtin", "value"],
  ["constant", "tag"],
  ["keyword", "keyword"],
  ["variable.builtin", "keyword"],
  ["operator", "operator"],
  ["punctuation", "punctuation"],
  ["tag.attribute", "string"],
  ["tag.delimiter", "punctuation"],
  ["tag", "tag"],
  ["type", "function"],
  ["constructor", "function"],
  ["module", "function"],
  ["function", "function"],
  ["attribute", "function"],
  ["property", "property"],
  ["variable.member", "property"],
  ["variable.parameter", "property"],
  ["variable", null],
  ["label", null],
];
function captureColour(name: string): string | null {
  let best: string | null = null;
  let len = -1;
  for (const [p, c] of CAPTURES)
    if ((name === p || name.startsWith(p + ".")) && p.length > len) [best, len] = [c, p.length];
  return best;
}

// ---- tree-sitter

type TreeSitter = typeof import("web-tree-sitter");
let ts: TreeSitter | undefined;
/** web-tree-sitter, initialised. */
export async function treeSitter(): Promise<TreeSitter> {
  if (!ts) {
    ts = await import("web-tree-sitter");
    await ts.Parser.init();
  }
  return ts;
}

/** A parser for a grammar's wasm. */
export async function parser(wasm: string) {
  const { Parser, Language } = await treeSitter();
  const language = await Language.load(wasm);
  const p = new Parser();
  p.setLanguage(language);
  return { parser: p, language };
}

/**
 * tree-sitter with nvim-treesitter's highlight query as an engine (later patterns win, as in
 * tree-sitter-highlight; then priorities): an editor-grade highlighter to compare with.
 */
export async function nvimHighlighter(wasm: string, query: string): Promise<Engine> {
  const { Query } = await treeSitter();
  const { parser: p, language } = await parser(wasm);
  const q = new Query(language, await nvimQuery(query));
  return (code) => {
    const tree = p.parse(code)!;
    const best = new Map<
      string,
      { from: number; to: number; name: string; pr: number; pi: number }
    >();
    for (const c of q.captures(tree.rootNode)) {
      if (/^(spell|nospell|conceal|none|_)/.test(c.name)) continue;
      const key = `${c.node.startIndex}:${c.node.endIndex}`;
      const pr = Number(
        c.setProperties?.priority ?? q.setProperties[c.patternIndex]?.priority ?? 100,
      );
      const b = best.get(key);
      if (!b || pr > b.pr || (pr === b.pr && c.patternIndex >= b.pi))
        best.set(key, {
          from: c.node.startIndex,
          to: c.node.endIndex,
          name: c.name,
          pr,
          pi: c.patternIndex,
        });
    }
    tree.delete();
    const out: Colours = new Array(code.length).fill(null);
    for (const s of [...best.values()].sort((a, b) => b.to - b.from - (a.to - a.from)))
      out.fill(captureColour(s.name), s.from, s.to);
    return out;
  };
}

/** A node on the path from a syntax tree's root to a node: its type and its field in its parent. */
export interface Step {
  node: import("web-tree-sitter").Node;
  type: string;
  field: string | null;
}

/**
 * Labels every node of the given types (identifiers) by its path from the root (`path.at(-1)` is
 * the node), walking iteratively (deep trees overflow a recursion). Nodes inside an `ERROR` are
 * left out: tree-sitter couldn't parse them, so their roles are guesses.
 */
export function labelTree(
  tree: import("web-tree-sitter").Tree,
  types: ReadonlySet<string>,
  kind: (path: Step[]) => [string, Array<string | null>] | undefined,
): Label[] {
  const out: Label[] = [];
  const cursor = tree.walk();
  const path: Step[] = [];
  let errors = 0;
  for (;;) {
    const node = cursor.currentNode;
    path.push({ node, type: node.type, field: cursor.currentFieldName });
    if (node.type === "ERROR") errors++;
    if (types.has(node.type) && errors === 0) {
      const k = kind(path);
      if (k) out.push({ from: node.startIndex, to: node.endIndex, row: k[0], expect: k[1] });
    }
    if (cursor.gotoFirstChild()) continue;
    for (;;) {
      const left = path.pop()!;
      if (left.type === "ERROR") errors--;
      if (cursor.gotoNextSibling()) break;
      if (!cursor.gotoParent()) {
        cursor.delete();
        return out;
      }
    }
  }
}
