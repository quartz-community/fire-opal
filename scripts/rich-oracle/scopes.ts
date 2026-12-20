// Which names are a parameter's uses, for the rich-token oracle's languages that label with a
// tree-sitter grammar (scripts/rich-oracle/<language>.ts): one resolver, driven by a small table
// per language (`ScopeRules`). It walks the syntax tree in order with a stack of scopes: a
// parameter binds in the scope its declaration is in, a variable's declaration binds a name from
// where the language makes it visible (`let x = x`: after its declaration, so the `x` on the right
// is still the parameter), and every other name is looked up from the innermost scope out. A name
// that finds a parameter is a parameter's use: its label (row "other", the labeller's "any other
// name") becomes "parameter use".
//
// The parameters are the labeller's own ("parameter decl" and its other rows for them), so a
// parameter's use is a use of what the table calls a parameter. Python has its own resolver
// (python.ts: a function's names are its own wherever they are bound, which an in-order walk
// can't see before the use).
import type { Node, Tree } from "web-tree-sitter";
import type { Label, Step } from "./lib";

/**
 * What a scope is to the names looked up from inside it:
 * - `block`: its names are visible inside it (a function's body, a block, a loop);
 * - `function`: as a block (its parameters bind in it), and a `class` scope around it is skipped;
 * - `class`: its names are visible in its own code, not inside the functions it has (Kotlin's
 *   class parameters: visible in property initializers and `init`, not in methods);
 * - `gate`: a function whose code sees none of the names around it (Ruby's `def`, `class`).
 */
export type ScopeKind = "block" | "function" | "class" | "gate";

/** A variable's declaration (a name that binds, not a parameter). */
export interface Declaration {
  /** The name becomes visible at this node's end (default: right after the name). */
  after?: Node;
  /**
   * Not a new variable when the name is already bound: in the same scope (`scope`: Go's `:=`) or
   * visible at all (`visible`: Ruby's `x = …`, which assigns a parameter named `x`).
   */
  reuse?: "scope" | "visible";
  /**
   * The scope it binds in, as a number of scopes out from the innermost (default 0). Swift's
   * `guard let x`: the scope around the `guard`.
   */
  out?: number;
}

export interface ScopeRules {
  /** The name nodes (identifiers) the resolver looks at. */
  names: ReadonlySet<string>;
  /** The labeller's rows that declare a parameter (its "parameter decl"…). */
  parameterRows: ReadonlySet<string>;
  /** Labels with these rows become the mapped row when they're a parameter's use. */
  uses: Readonly<Record<string, string>>;
  /** The scope a node opens: its kind, and the later sibling it lasts through (Dart). */
  scope(node: Node): ScopeKind | [ScopeKind, Node] | undefined;
  /**
   * A name the labeller calls a parameter that isn't one here (Swift's argument label, which binds
   * nothing; Ruby's block-local `|x; y|`, a variable): it goes through `declares` and `ignore`.
   */
  notParameter?(path: Step[]): boolean;
  /** Parameters a scope has without declaring them (Kotlin's `it`, Lua's `self`). */
  implicit?(scope: Node): readonly string[];
  /** A name that declares a variable (true: visible right after the name). */
  declares(path: Step[]): Declaration | boolean | undefined;
  /** A name that is neither a variable's use nor a declaration: never looked up (a label). */
  ignore?(path: Step[]): boolean;
}

interface Frame {
  node: Node;
  kind: ScopeKind;
  /** Each name's binding here: a parameter (true) or a variable (false). */
  names: Map<string, boolean>;
  open: boolean;
}

/** A name's use of a parameter: where, and whether the parameter is implicit. */
export interface Use {
  from: number;
  to: number;
  implicit: boolean;
}

/** The names that are a parameter's uses, given the labeller's labels (for its parameters). */
export function resolve(tree: Tree, labels: readonly Label[], rules: ScopeRules): Use[] {
  const params = new Set<number>();
  for (const l of labels) if (rules.parameterRows.has(l.row)) params.add(l.from);
  const frames: Frame[] = [];
  /** Bindings made at a node's end (node id -> them). */
  const pending = new Map<number, Array<[Frame, string]>>();
  /** Frames that end at a node's end (node id -> how many). */
  const closing = new Map<number, number>();
  const uses: Use[] = [];
  const implicitNames = new Set<string>();

  const lookup = (name: string): boolean | "implicit" | undefined => {
    let fromFunction = false;
    for (let i = frames.length - 1; i >= 0; i--) {
      const f = frames[i]!;
      if (!(f.kind === "class" && fromFunction)) {
        const b = f.names.get(name);
        if (b !== undefined) return b && implicitNames.has(`${f.node.id}:${name}`) ? "implicit" : b;
      }
      if (f.kind === "gate") return undefined;
      if (f.kind === "function") fromFunction = true;
    }
    return undefined;
  };

  const visit = (path: Step[]) => {
    const node = path.at(-1)!.node;
    const name = node.text;
    const top = frames.at(-1)!;
    if (params.has(node.startIndex) && !rules.notParameter?.(path)) {
      top.names.set(name, true);
      return;
    }
    const d = rules.declares(path);
    if (d) {
      const decl: Declaration = d === true ? {} : d;
      const frame = frames[Math.max(0, frames.length - 1 - (decl.out ?? 0))]!;
      // (a name it reuses is assigned: a use, as `x = 1` is)
      const reused =
        (decl.reuse === "scope" && frame.names.has(name)) ||
        (decl.reuse === "visible" && lookup(name) !== undefined);
      if (!reused) {
        if (!decl.after || decl.after.id === node.id) frame.names.set(name, false);
        else {
          const list = pending.get(decl.after.id) ?? [];
          list.push([frame, name]);
          pending.set(decl.after.id, list);
        }
        return;
      }
    } else if (rules.ignore?.(path)) return;
    const b = lookup(name);
    if (b) uses.push({ from: node.startIndex, to: node.endIndex, implicit: b === "implicit" });
  };

  const cursor = tree.walk();
  const path: Step[] = [];
  let errors = 0;
  for (;;) {
    const node = cursor.currentNode;
    path.push({ node, type: node.type, field: cursor.currentFieldName });
    if (node.type === "ERROR") errors++;
    const s = path.length === 1 ? "block" : rules.scope(node);
    if (s) {
      const [kind, through] = typeof s === "string" ? [s, node] : s;
      const frame: Frame = { node, kind, names: new Map(), open: true };
      frames.push(frame);
      closing.set(through.id, (closing.get(through.id) ?? 0) + 1);
      for (const n of rules.implicit?.(node) ?? []) {
        frame.names.set(n, true);
        implicitNames.add(`${node.id}:${n}`);
      }
    }
    // (`_` is a placeholder in every language here: it never names anything)
    if (rules.names.has(node.type) && errors === 0 && node.startIndex < node.endIndex)
      if (node.text !== "_") visit(path);
    if (cursor.gotoFirstChild()) continue;
    for (;;) {
      const left = path.pop()!;
      const id = left.node.id;
      for (const [frame, name] of pending.get(id) ?? [])
        if (frame.open) frame.names.set(name, false);
      pending.delete(id);
      for (let n = closing.get(id) ?? 0; n > 0; n--) frames.pop()!.open = false;
      closing.delete(id);
      if (left.type === "ERROR") errors--;
      if (cursor.gotoNextSibling()) break;
      if (!cursor.gotoParent()) {
        cursor.delete();
        return uses;
      }
    }
  }
}

/**
 * The labels with each parameter's use relabelled (`rules.uses`); an implicit parameter's use
 * the labeller left out (Kotlin's `it`) gets a label of its own.
 */
export function withParameterUses(tree: Tree, labels: Label[], rules: ScopeRules): Label[] {
  const uses = resolve(tree, labels, rules);
  const byStart = new Map<number, Label>();
  for (const l of labels) byStart.set(l.from, l);
  const P = ["property"];
  for (const u of uses) {
    const l = byStart.get(u.from);
    if (l) {
      const row = rules.uses[l.row];
      if (row) [l.row, l.expect] = [row, P];
    } else if (u.implicit) labels.push({ from: u.from, to: u.to, row: "parameter use", expect: P });
  }
  return labels;
}

/** Helpers for the tables. */

/** Whether a node is its parent's child in this field. */
export function inField(node: Node, field: string): boolean {
  const p = node.parent;
  return !!p && p.childrenForFieldName(field).some((c) => c.id === node.id);
}

/** The ancestor `up` steps above the name in a path (0: the name's parent). */
export const up = (path: Step[], n = 0): Step | undefined => path[path.length - 2 - n];
