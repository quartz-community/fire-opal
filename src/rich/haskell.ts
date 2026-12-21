// Rich tokens for Haskell, Elm and PureScript: what their Prism grammars leave uncoloured. Prism colours
// keywords, literals, operators (backtick ones too), builtins (`map`, `show`: `builtin`) and
// capitalised names (types, constructors, modules: `constant`); every other name is a
// `hvariable` token, which Obsidian doesn't colour. The refiner wraps those:
//
//   f :: Int -> Int                    f: function (a signature of a function's type)
//   f x (Just y) = …, x `op` y = …     f: function;  x, y: parameter
//   \x -> …                            x: parameter
//   g x y, M.lookup k m                g, lookup (and its module): function (an application)
//   x + 1                              x: parameter (a parameter's use)
//   data P = P { name :: String }      name: property (a record's field)
//   r { name = "x" }, P { name = n }   name: property
//   model.count, .count (Elm)          count: property-access
//   type alias M = { count : Int }     count: property (Elm)
//   { a: 1 }, ( a :: Int | r ), _.a    a: property, property, property-access (PureScript)
//
// An application's function is the first of the names in a row in an expression, its argument
// on its line or one that goes on with it (`f g x`: `g` is an argument); a name alone (`g`, `x |> g`) stays plain. Names that a pattern
// binds (`let x =`, a case's `Just x ->`, `x <- e`), type variables, export and import lists stay
// plain. A parameter's uses are coloured while no binding hides it: a `where`'s or a `let`'s
// names hide it in all of their scope, also before them, and a generator's (`[x | x <- xs]`) in
// its comprehension's head: those take back the uses already coloured (each use is taken back
// at most once: linear).
//
// The languages are laid out by indentation: one pass over the units with a stack of frames,
// brackets and layout blocks (`where`, `let`, `do`, `of`: a block's items start at its column,
// a line further left closes it), each knowing what its names are (a function's head, a pattern,
// a type, an expression, a record's keys). Every lookahead is the next units or a bracket's
// partner; a column is the text back to its line's start, read once per item of the stream.
import { isIdPart } from "../core/chars";
import type { Token, TokenStream } from "../core/token";
import {
  asciiIdentifiers,
  ID,
  isKeyword,
  isPunct,
  type Lexicon,
  OTHER,
  refiner,
  TOKEN,
  TokenKind,
  type Unit,
} from "./engine";
import { type Binding, Scope } from "./scope";

/** What Haskell, Elm and PureScript differ in. */
interface Dialect {
  elm: boolean;
  /** PureScript: `{ a: 1 }` records, `r.a` fields. */
  ps: boolean;
  /** A signature's operator: `::` (Haskell, PureScript), `:` (Elm). */
  sig: string;
}

const HASKELL_ASCII = asciiIdentifiers();
// (a name goes on over `'`: `x'`)
HASKELL_ASCII[0x27] = 2;

const HASKELL: Lexicon = {
  ascii: HASKELL_ASCII,
  hash: false,
  tokens: { comment: TokenKind.Space },
};

const ELM: Lexicon = {
  ascii: asciiIdentifiers(),
  hash: false,
  tokens: { comment: TokenKind.Space },
};

// ---- helpers

const isOp = (u: Unit | undefined, text: string): boolean =>
  u !== undefined && u.kind === TOKEN && u.type === "operator" && ascii(u.text) === text;

/** PureScript's Unicode operators as their ASCII ones (`∷` is `::`). */
function ascii(t: string): string {
  if (t.length !== 1 || t.charCodeAt(0) < 0x2190) return t;
  switch (t) {
    case "∷":
      return "::";
    case "→":
      return "->";
    case "←":
      return "<-";
    case "⇒":
      return "=>";
  }
  return t;
}

const isSpaceCode = (c: number): boolean => c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d;

const isVar = (u: Unit | undefined): boolean =>
  u !== undefined && u.kind === TOKEN && u.type === "hvariable";

/** A `hvariable`'s name if it is unqualified (`x`, not `M.x`), else undefined. */
function simple(u: Unit, host: TokenStream): string | undefined {
  const c = (host[u.at] as Token).content;
  const s = typeof c === "string" ? c : c.length === 1 && typeof c[0] === "string" ? c[0] : ".";
  // (`_` is a wildcard: no name)
  return s.indexOf(".") < 0 && s !== "_" ? s : undefined;
}

/** The last (or first) character of an item's text; -1 for none. */
function edge(item: string | Token, last: boolean): number {
  let content: string | TokenStream = typeof item === "string" ? item : item.content;
  while (typeof content !== "string") {
    if (!content.length) return -1;
    const x = content[last ? content.length - 1 : 0]!;
    content = typeof x === "string" ? x : x.content;
  }
  return content.length ? content.charCodeAt(last ? content.length - 1 : 0) : -1;
}

/**
 * A token touching a name's character before or after it: a piece of a name Prism split (its
 * `\w` and `\b` are ASCII-only: `fé` is `f` and plain `é`). No name of its own: leave it.
 */
function gluedToken(u: Unit, host: TokenStream): boolean {
  if (u.at > 0) {
    const c = edge(host[u.at - 1]!, true);
    if (c >= 0 && isIdPart(c)) return true;
  }
  if (u.at + 1 < host.length) {
    const c = edge(host[u.at + 1]!, false);
    if (c >= 0 && isIdPart(c)) return true;
  }
  return false;
}

/** The unit ends an atom of an expression: a name or an application's argument after it. */
function endsAtom(u: Unit | undefined): boolean {
  if (u === undefined) return false;
  if (u.kind === ID) return true;
  // (Haskell's `foldl'`: Prism's builtin `foldl` and a plain `'`)
  if (u.kind === OTHER) return u.text === "'";
  if (u.kind !== TOKEN) return false;
  switch (u.type) {
    case "hvariable":
    case "constant":
    case "builtin":
    case "number":
    case "string":
    case "char":
      return true;
    case "punctuation":
      return u.text === ")" || u.text === "]" || u.text === "}";
  }
  return false;
}

// ---- columns: each item of the stream's, where it starts on its line

let cols = new Int32Array(1024);

/** The column after `s[from..to)`, from `col` (a tab goes to the next multiple of 8, as in Haskell). */
function width(s: string, from: number, to: number, col: number): number {
  const tab = s.indexOf("\t", from);
  if (tab < 0 || tab >= to) return col + to - from;
  col += tab - from;
  for (let k = tab; k < to; k++) col = s.charCodeAt(k) === 0x09 ? (col & ~7) + 8 : col + 1;
  return col;
}

/** The column after an item that starts at `col`. */
function after(item: string | Token, col: number): number {
  const c = typeof item === "string" ? item : item.content;
  if (typeof c === "string") {
    const k = c.lastIndexOf("\n");
    return k >= 0 ? width(c, k + 1, c.length, 0) : width(c, 0, c.length, col);
  }
  for (let i = 0; i < c.length; i++) col = after(c[i]!, col);
  return col;
}

function columns(host: TokenStream): Int32Array {
  if (cols.length < host.length) cols = new Int32Array(Math.max(host.length, cols.length * 2));
  let col = 0;
  for (let i = 0; i < host.length; i++) {
    cols[i] = col;
    col = after(host[i]!, col);
  }
  return cols;
}

/** How far back a name's column is looked for in its plain text. */
const BACK = 256;

/** A unit's column (-1: not known, a character of plain text or a long line's name). */
function column(u: Unit, host: TokenStream, cols: Int32Array): number {
  if (u.kind === TOKEN) return cols[u.at]!;
  if (u.kind !== ID) return -1;
  const s = host[u.at] as string;
  const stop = Math.max(0, u.offset - BACK);
  for (let k = u.offset - 1; k >= stop; k--)
    if (s.charCodeAt(k) === 0x0a) return width(s, k + 1, u.offset, 0);
  return stop === 0 ? width(s, 0, u.offset, cols[u.at]!) : -1;
}

// ---- frames

const enum Mode {
  /** A declaration's first unit (in a block of declarations). */
  Start,
  /** A function's head after its name: its patterns' names are parameters. */
  Head,
  /** A pattern's binding (`(a, b) = …`, `x = …`): its names bind. */
  Bind,
  /** A signature's names (`f, g :: …`). */
  Names,
  /** A type: names are type variables. */
  Type,
  /** A type annotation in an expression or a pattern (`(x :: Int)`): to its end. */
  Annot,
  /** A record type's field names (`{ a, b :: Int }`, Elm's `{ a : Int }`). */
  FieldKey,
  /** A record's field names (`r { a = 1 }`, `P { a = p }`, Elm's `{ r | a = 1 }`). */
  RecordKey,
  /** A lambda's patterns (to its `->`): parameters. */
  Lambda,
  /** A case's pattern (to its `->` or `|`): its names bind. */
  Pattern,
  /** An expression. */
  Expr,
  /** Nothing to colour (a module's header, an import, a fixity). */
  Skip,
}

const enum Block {
  /** A bracket: `(`, `[`, `{`. */
  Bracket,
  /** Declarations: the top level, `where`, `let`. */
  Decls,
  /** A `do`'s statements. */
  Stmts,
  /** A `case … of`'s alternatives. */
  Alts,
}

class Frame {
  /** The mode its values go back to (a record's after `=`, an annotation's after its end). */
  base: Mode = Mode.Expr;
  /**
   * Type: a declaration's head or a `forall`'s variables (PureScript's `(a :: Type)` is a kind's
   * annotation there, elsewhere `(a :: Int)` is a row's label).
   */
  kinded = false;
  /** A record type's or a record's braces (`,` starts a key again). */
  fields = false;
  record = false;
  /** The frame its head's and lambda's names belong to (a bracket in a head: the block's). */
  owner: Frame = this;
  // a block's item
  /** Its first unit (-1: none yet). */
  item = -1;
  /** Where the item's bindings start: they end with it. */
  itemMark = 0;
  /** In a guard (`| x > 0, Just y <- e`). */
  guard = false;
  /** A function's name (a unit), or a binding's; -1 for none. */
  head = -1;
  /** A head's parameters, a binding's or a signature's names (units). */
  pending: number[] = [];
  /** A view pattern in the head: no parameters. */
  failed = false;
  /** Type: a signature's names, coloured as functions at the type's first `->`. */
  sig = false;
  /** The names a signature of a function's type declares (in a block of declarations). */
  funcs: Set<string> | undefined = undefined;
  /** A block of declarations' names hide a parameter from this unit on (its scope's start). */
  retro = 0;
  /** A `let`'s block (outside a `do`'s statements: an `in` ends it). */
  let = false;
  /** `let` blocks that ended before their `in` (by the layout). */
  pendingIn = 0;
  /** The scope's mark at the first lambda that ends with this frame's expression, or -1. */
  lambda = -1;
  /** A lambda's parameters being read. */
  params: string[] = [];
  /** The names of a statement or a qualifier so far: a pattern if a `<-` follows. */
  collector: number[] | undefined = undefined;
  /** A statement's `x <-`: the names it binds from the next statement on. */
  binds: string[] = [];
  /** A list comprehension's `[` (its generators hide names in its head). */
  comprehension = false;

  constructor(
    public block: Block,
    /** A bracket's (or an explicit block's) closing unit, -1 for a layout's block. */
    public close: number,
    /** A layout block's column (-1 for a bracket or an explicit block). */
    public col: number,
    /** The scope's mark where it opened. */
    public mark: number,
    public mode: Mode,
    /** Its opening unit. */
    public open: number,
  ) {}
}

interface Uses {
  units: number[];
  bindings: Binding[];
}

/** The names in scope (reused: one classify at a time). */
const scope = new Scope();

/** How far down the frames an `in` looks for its `let`. */
const SEARCH = 64;

/** An operator that a declaration's first name may be the left operand of (`x <+> y = …`). */
function infixDefinition(next: Unit, host: TokenStream): boolean {
  const t = ascii(next.text);
  switch (t) {
    case "=":
    case "|":
    case "::":
    case "@":
    case "<-":
    case "->":
    case "=>":
    case "..":
    case "\\":
      return false;
    case "!":
    case "~":
      // `f !x = …` is a strict pattern, `a ! i = …` defines `!`
      return typeof host[next.at + 1] === "string";
  }
  // `x : xs = …`: a constructor's pattern
  return t.charCodeAt(0) !== 0x3a;
}

function make(d: Dialect) {
  return (units: Unit[], partner: Int32Array, host: TokenStream): void => {
    const n = units.length;
    scope.clear();
    const cols = columns(host);
    /**
     * Each name's uses coloured as a parameter (units, in order) and their bindings: a later
     * binding takes back those of the parameter it hides.
     */
    const uses = new Map<string, Uses>();
    /** The brackets (opening units) a frame was opened for. */
    const opened = new Uint8Array(n);
    const frames: Frame[] = [];
    let brackets = 0;
    /** The frames' depth at each open `if` and `case`. */
    const ifs: number[] = [];
    const cases: number[] = [];
    /** The scope's mark at each: a lambda after it ends at its `then`, `else` or `of`. */
    const ifMarks: number[] = [];
    const caseMarks: number[] = [];

    const first = units[0];
    const root = new Frame(
      Block.Decls,
      -1,
      first ? Math.max(0, column(first, host, cols)) : 0,
      0,
      Mode.Start,
      0,
    );
    root.funcs = new Set();
    // (the top level's names hide no parameter)
    root.retro = Number.MAX_SAFE_INTEGER;
    frames.push(root);
    let frame = root;

    const name = (i: number): string | undefined => simple(units[i]!, host);

    /** Hides a visible parameter (a binding of the same name). */
    const hide = (nm: string): void => {
      if (scope.size === 0) return;
      const b = scope.get(nm);
      if (b !== undefined && b.param) scope.bind(nm, false, 0);
    };
    /** Hides it, and takes back the uses of the parameter it hides from unit `from` on. */
    const hideFrom = (nm: string, from: number): void => {
      const list = uses.get(nm);
      if (list !== undefined) {
        // (a use of a parameter that ended since, a nested function's, keeps its colour)
        const hidden = scope.get(nm);
        const at = list.units;
        while (at.length && at[at.length - 1]! >= from) {
          const k = at.pop()!;
          if (list.bindings.pop() === hidden) units[k]!.cls = undefined;
        }
      }
      hide(nm);
    };

    const startItem = (f: Frame, i: number): void => {
      f.item = i;
      f.itemMark = scope.mark;
      f.guard = false;
      f.head = -1;
      f.pending = [];
      f.failed = false;
      f.sig = false;
      f.lambda = -1;
      f.collector = undefined;
      f.mode =
        f.block === Block.Decls ? Mode.Start : f.block === Block.Alts ? Mode.Pattern : Mode.Expr;
      if (f.block === Block.Stmts) f.collector = [];
    };
    const finishItem = (f: Frame): void => {
      if (f.item < 0) return;
      if (f.block === Block.Stmts) {
        if (f.lambda >= 0) scope.unwind(f.lambda);
        for (const nm of f.binds) hide(nm);
        f.binds = [];
      } else scope.unwind(f.itemMark);
      f.lambda = -1;
      f.collector = undefined;
      f.pending = [];
      f.item = -1;
    };
    /** Closes the top frame (`byIn`: a `let`'s block at its `in`). */
    const closeTop = (byIn: boolean): void => {
      const f = frames.pop()!;
      if (f.block === Block.Bracket) brackets--;
      else finishItem(f);
      frame = frames[frames.length - 1]!;
      if (f.block === Block.Decls) {
        if (f.let && !byIn) frame.pendingIn++;
      } else scope.unwind(f.mark);
    };
    /** Closes the layout blocks above a depth (not past a bracket). */
    const closeAbove = (depth: number): void => {
      while (
        frames.length > depth &&
        frame !== root &&
        frame.block !== Block.Bracket &&
        frame.close < 0
      )
        closeTop(false);
    };
    const endLambdas = (f: Frame): void => {
      if (f.lambda >= 0) {
        scope.unwind(f.lambda);
        f.lambda = -1;
      }
    };

    /** Opens a block after the keyword at `i`: returns the unit to go on from. */
    const openBlock = (block: Block, i: number, retro: number): number => {
      const next = units[i + 1];
      if (next === undefined) return i;
      let f: Frame;
      if (!d.elm && !d.ps && isPunct(next, "{") && partner[i + 1]! > i + 1) {
        // explicit braces: `do { a; b }`
        f = new Frame(block, partner[i + 1]!, -1, scope.mark, Mode.Expr, i + 1);
        opened[i + 1] = 1;
        i++;
      } else {
        const c = column(next, host, cols);
        if (c < 0) return i;
        // (an empty block: the next line is no further right than the block around)
        if (next.nl && frame.block !== Block.Bracket && frame.close < 0 && c <= frame.col) return i;
        f = new Frame(block, -1, c, scope.mark, Mode.Expr, i);
      }
      f.retro = retro;
      if (block === Block.Decls) f.funcs = new Set();
      frames.push(f);
      frame = f;
      return i;
    };

    /** At a declaration's `=` or `|`: its function's name and parameters, or a binding's names. */
    const confirm = (f: Frame, i: number): void => {
      const next = units[i + 1];
      if (f.mode === Mode.Head) {
        if (f.head >= 0) {
          units[f.head]!.cls = "function";
          hideFrom(name(f.head)!, f.retro);
        }
        f.itemMark = scope.mark;
        // (with a view pattern, `f (g -> x) = …`: its names bind, no parameters)
        if (f.failed) for (const p of f.pending) hide(name(p)!);
        else
          for (const p of f.pending) {
            units[p]!.cls = "parameter";
            scope.bind(name(p)!, true, 0);
          }
      } else if (f.mode === Mode.Bind) {
        if (f.head >= 0) {
          const nm = name(f.head)!;
          // `f = \x -> …`, a function's signature before it
          if (
            isOp(next, "\\") ||
            (next !== undefined && next.kind === OTHER && next.text === "\\") ||
            (f.funcs !== undefined && f.funcs.has(nm))
          )
            units[f.head]!.cls = "function";
          hideFrom(nm, f.retro);
        }
        for (const p of f.pending) hideFrom(name(p)!, f.retro);
        f.itemMark = scope.mark;
      }
      f.pending = [];
      f.mode = Mode.Expr;
    };

    /** A name in an expression. */
    const expression = (i: number, u: Unit): void => {
      if (gluedToken(u, host)) return;
      const prev = units[i - 1];
      if (isPunct(prev, ".") && prev!.at === u.at - 1) {
        // Elm, PureScript: `r.field`, Elm's `.field`; Haskell: `f.g` (a composition), `r.field`: plain
        if (d.elm || d.ps) u.cls = "property-access";
        return;
      }
      // Haskell's `f @a`: a type
      if (isOp(prev, "@")) return;
      const nm = simple(u, host);
      if (nm !== undefined && frame.collector !== undefined) frame.collector.push(i);
      // (Elm's `f -x`: `-x` is an argument)
      const head = i === frame.item || (!endsAtom(prev) && !(d.elm && negation(i - 1)));
      if (head && startsArgument(i)) {
        u.cls = "function";
        return;
      }
      if (nm === undefined || scope.size === 0) return;
      const b = scope.get(nm);
      if (b !== undefined && b.param) {
        u.cls = "parameter";
        let list = uses.get(nm);
        if (list === undefined) uses.set(nm, (list = { units: [], bindings: [] }));
        list.units.push(i);
        list.bindings.push(b);
      }
    };

    /**
     * The unit after `i` starts an argument of an application: on the same line, or on a line
     * that goes on with it (further right than its block's column, or in a bracket).
     */
    const startsArgument = (i: number): boolean => {
      const next = units[i + 1];
      if (next === undefined) return false;
      if (next.nl && frame.block !== Block.Bracket && frame.close < 0) {
        const c = column(next, host, cols);
        if (c < 0 || c <= frame.col) return false;
      }
      if (next.kind === ID) return true;
      if (next.kind !== TOKEN) return false;
      switch (next.type) {
        case "constant": {
          // `x M.<*> y`: a qualified operator (Prism's `M` and `.<*>`)
          const op = units[i + 2];
          return !(
            op !== undefined &&
            op.kind === TOKEN &&
            op.type === "operator" &&
            op.at === next.at + 1 &&
            op.text.charCodeAt(0) === 0x2e
          );
        }
        case "hvariable":
        case "builtin":
        case "number":
        case "string":
        case "char":
          return true;
        case "punctuation":
          if (next.text === "(" || next.text === "[") return true;
          if (d.ps && next.text === "{") {
            // `f { a: 1 }` (`r { a = 1 }` updates `r`)
            const close = partner[i + 1]!;
            const key = units[i + 2];
            return (
              close === i + 2 ||
              (key !== undefined && key.kind === TOKEN && isOp(units[i + 3], ":"))
            );
          }
          if (!d.elm) return false;
          if (next.text === "{") return true;
          // Elm's `f .field`: an accessor (`f.field` is a field of `f`)
          if (next.text === ".") {
            const after = units[i + 2];
            return next.at !== units[i]!.at + 1 && isVar(after) && after!.at === next.at + 1;
          }
          return false;
        case "keyword":
          // Haskell's `f do …` (BlockArguments: an application, as nothing else can be)
          return !d.elm && (next.text === "do" || next.text === "ado");
        case "operator":
          if (d.elm) return negation(i + 1);
          if (next.nl) return false;
          // `f \x -> …` (BlockArguments), `f @Int x` (a type application)
          if (next.text === "\\") return true;
          return (
            next.text === "@" &&
            next.at !== units[i]!.at + 1 &&
            typeof host[next.at + 1] !== "string"
          );
      }
      return false;
    };

    /** A name in a mode that binds it (a head's, a binding's, a lambda's, a pattern's). */
    const binder = (i: number, u: Unit, mode: Mode): void => {
      if (mode === Mode.Expr) return expression(i, u);
      if (gluedToken(u, host)) return;
      const nm = simple(u, host);
      if (nm === undefined) return;
      switch (mode) {
        case Mode.Head:
        case Mode.Bind:
          frame.owner.pending.push(i);
          break;
        case Mode.Lambda:
          u.cls = "parameter";
          frame.owner.params.push(nm);
          break;
        case Mode.Pattern:
          hide(nm);
          break;
      }
    };

    /** Opens a bracket's frame at `i` (a pair) in the current mode. */
    const openBracket = (i: number, t: string): void => {
      const close = partner[i]!;
      const outer = frame;
      let mode = outer.mode;
      let base = Mode.Expr;
      let fields = false;
      let record = false;
      switch (mode) {
        case Mode.Start:
          mode = outer.mode = Mode.Bind;
          break;
        case Mode.Names:
          mode = Mode.Skip;
          break;
        case Mode.Annot:
        case Mode.FieldKey:
          mode = Mode.Type;
          break;
        case Mode.RecordKey:
          mode = Mode.Expr;
          break;
      }
      if (t === "{" || (d.ps && t === "(" && mode === Mode.Type && !outer.kinded)) {
        // (PureScript's rows: `( a :: Int | r )`)
        if (mode === Mode.Type) {
          mode = Mode.FieldKey;
          fields = true;
        } else if (t !== "{") {
          // (a bracket that is no row)
        } else if (mode !== Mode.Skip) {
          base = mode;
          mode = Mode.RecordKey;
          record = true;
        }
      }
      const f = new Frame(Block.Bracket, close, -1, scope.mark, mode, i);
      f.base = base;
      f.fields = fields;
      f.record = record;
      f.owner =
        mode === Mode.Lambda ||
        base === Mode.Lambda ||
        mode === Mode.Head ||
        base === Mode.Head ||
        mode === Mode.Bind ||
        base === Mode.Bind
          ? outer.owner
          : f;
      if (mode === Mode.Expr || base === Mode.Expr) f.collector = outer.collector;
      opened[i] = 1;
      brackets++;
      frames.push(f);
      frame = f;
    };

    /** A keyword in an expression (or where a layout keyword may be). Returns the unit to go on from. */
    const keyword = (i: number, t: string): number => {
      switch (t) {
        case "let": {
          const inDo = frame.block === Block.Stmts && frame.item === i;
          const at = openBlock(Block.Decls, i, i);
          if (frame.open === i || frame.open === i + 1) frame.let = !inDo;
          return at;
        }
        case "where": {
          // a `where` at a block's column ends its statements or alternatives
          while (
            frame !== root &&
            (frame.block === Block.Stmts || frame.block === Block.Alts) &&
            frame.close < 0 &&
            frame.item === i
          )
            closeTop(false);
          if (frame.mode === Mode.Start || frame.mode === Mode.Head || frame.mode === Mode.Bind)
            frame.mode = Mode.Expr;
          const retro = frame.block === Block.Bracket ? frame.open : Math.max(frame.item, 0);
          return openBlock(Block.Decls, i, retro);
        }
        case "do":
        case "ado":
          return openBlock(Block.Stmts, i, i);
        case "case":
          if (isOp(units[i - 1], "\\")) {
            // `\case`: alternatives
            frame.mode = Mode.Expr;
            return openBlock(Block.Alts, i, i);
          }
          cases.push(frames.length);
          caseMarks.push(scope.mark);
          return i;
        case "of": {
          while (cases.length && cases[cases.length - 1]! > frames.length) {
            cases.pop();
            caseMarks.pop();
          }
          if (cases.length) {
            closeAbove(cases.pop()!);
            if (frame.lambda >= caseMarks.pop()!) endLambdas(frame);
          }
          return openBlock(Block.Alts, i, i);
        }
        case "if":
          ifs.push(frames.length);
          ifMarks.push(scope.mark);
          return i;
        case "then":
        case "else": {
          while (ifs.length && ifs[ifs.length - 1]! > frames.length) {
            ifs.pop();
            ifMarks.pop();
          }
          if (ifs.length) {
            closeAbove(ifs[ifs.length - 1]!);
            // (a lambda in the `if`'s condition or `then`: not one the `if` is in)
            if (frame.lambda >= ifMarks[ifMarks.length - 1]!) endLambdas(frame);
            if (t === "else") {
              ifs.pop();
              ifMarks.pop();
            }
          }
          return i;
        }
        case "in": {
          if (frame.pendingIn > 0) frame.pendingIn--;
          else {
            const stop = Math.max(1, frames.length - SEARCH);
            for (let k = frames.length - 1; k >= stop; k--) {
              const f = frames[k]!;
              if (f.block === Block.Bracket) break;
              if (f.let) {
                while (frames.length > k + 1) closeTop(false);
                closeTop(true);
                break;
              }
            }
          }
          if (frame.mode === Mode.Start) frame.mode = Mode.Expr;
          return i;
        }
      }
      return i;
    };

    // ---- the layout: a line's first unit
    const layout = (u: Unit, i: number): void => {
      const c = column(u, host, cols);
      if (c < 0) return;
      for (;;) {
        const f = frame;
        if (f.block === Block.Bracket || f.close >= 0) return;
        if (f === root) {
          if (c <= f.col) {
            f.col = c;
            finishItem(f);
            startItem(f, i);
          }
          return;
        }
        if (f.col > c) {
          closeTop(false);
          continue;
        }
        if (f.col === c) {
          // `then` and `else` under a `do`'s `if` go on with it
          if (isKeyword(u, "then") || isKeyword(u, "else")) return;
          finishItem(f);
          startItem(f, i);
        }
        return;
      }
    };

    for (let i = 0; i < n; i++) {
      const u = units[i]!;
      if (u.nl && i > 0) layout(u, i);
      if (frame.block !== Block.Bracket && frame.item < 0) startItem(frame, i);
      i = step(i, u);
    }

    function step(i: number, u: Unit): number {
      const f = frame;
      const mode = f.mode;
      const next = units[i + 1];

      // ---- a name
      if (isVar(u)) {
        switch (mode) {
          case Mode.Start: {
            const nm = simple(u, host);
            if (nm === undefined || gluedToken(u, host)) {
              f.mode = Mode.Expr;
              expression(i, u);
              return i;
            }
            // Elm's `port name : …`, `port module …`
            if (d.elm && nm === "port" && (isVar(next) || isKeyword(next))) return i;
            // PureScript's `foreign import f :: …`, `foreign import data T :: …`
            if (d.ps && nm === "foreign" && isVar(next) && simple(next!, host) === "import")
              return i + 1;
            if (
              !d.elm &&
              (nm === "foreign" ||
                (nm === "pattern" && next?.kind === TOKEN && next.type === "constant"))
            ) {
              f.mode = Mode.Skip;
              return i;
            }
            declaration(i, next);
            return i;
          }
          case Mode.Names:
            if (simple(u, host) !== undefined && !gluedToken(u, host)) f.pending.push(i);
            return i;
          case Mode.Type:
          case Mode.Annot:
          case Mode.Skip:
            return i;
          case Mode.FieldKey:
            if (gluedToken(u, host)) return i;
            // (Elm's `{ a | x : Int }`, PureScript's `{ x :: Int | r }`: `a`, `r` are type variables)
            // (Haskell's `{ a, b :: Int }`)
            if (isOp(next, d.sig) || (!d.ps && isPunct(next, ","))) u.cls = "property";
            return i;
          case Mode.RecordKey:
            if (gluedToken(u, host)) return i;
            // (PureScript's `r { a { b = 1 } }` updates `a`'s `b`)
            if (isOp(next, "=") || (d.ps && (isOp(next, ":") || isPunct(next, "{"))))
              u.cls = "property";
            else if (d.elm && isOp(next, "|")) expression(i, u);
            else if (isPunct(next, ",") || isPunct(next, "}")) {
              // a punned field (`P { x }`, Elm's `{ x, y }` pattern): a field and a name at once
              if (f.base !== Mode.Expr) binder(i, u, f.base);
            }
            return i;
          default:
            binder(i, u, mode);
            return i;
        }
      }

      if (mode === Mode.Start) {
        // a declaration's first unit that is no name
        if (u.kind === TOKEN) {
          if (u.type === "builtin") {
            // (a builtin's name defined again: `lines s = …`)
            declaration(-1, next);
            return i;
          }
          if (u.type === "import-statement") {
            f.mode = Mode.Skip;
            return i;
          }
          if (u.type === "constant") {
            f.mode = Mode.Bind;
            return i;
          }
          if (u.type === "keyword" && !d.elm && primed(i)) {
            // `if' p e = …`
            declaration(-1, units[i + 2]);
            return i + 1;
          }
          if (u.type === "keyword") {
            // (PureScript's instance chains: `else instance …`)
            if (u.text === "else" && isKeyword(next, "instance")) return i;
            switch (u.text) {
              case "data":
              case "newtype":
              case "type":
              case "class":
              case "instance":
                f.mode = Mode.Type;
                f.kinded = true;
                return i;
              case "module":
              case "import":
              case "infixl":
              case "infixr":
              case "deriving":
              case "derive":
              case "primitive":
                f.mode = Mode.Skip;
                return i;
            }
            f.mode = Mode.Expr;
            return keyword(i, u.text);
          }
          if (isPunct(u, "(")) {
            const close = partner[i]!;
            if (close === i + 2 && units[i + 1]!.type === "operator") {
              // `(<+>) a b = …`, `(<+>) :: …`
              declaration(-1, units[i + 3]);
              return close;
            }
            if (close > i) {
              f.mode = Mode.Bind;
              openBracket(i, "(");
            }
            return i;
          }
          if ((isPunct(u, "[") || isPunct(u, "{")) && partner[i]! > i) {
            // `[a, b] = …`, Elm's `{ x, y } = …`
            f.mode = Mode.Bind;
            openBracket(i, u.text);
            return i;
          }
        }
        f.mode = Mode.Expr;
        return step(i, u);
      }

      if (u.kind === OTHER) {
        // Elm's `\` is plain text
        if (d.elm && u.text === "\\" && mode === Mode.Expr) {
          f.mode = Mode.Lambda;
          f.params = [];
        }
        return i;
      }
      if (u.kind !== TOKEN) return i;
      const t = ascii(u.text);
      const type = u.type;

      if (type === "punctuation") {
        if (t === "(" || t === "[" || t === "{") {
          if (partner[i]! > i) {
            openBracket(i, t);
          }
          return i;
        }
        if (t === ")" || t === "]" || t === "}") {
          const o = partner[i]!;
          if (o >= 0 && o < i && opened[o]) {
            for (let k = frames.length - 1; k >= 1; k--) {
              if (frames[k]!.close === i) {
                while (frames.length > k) closeTop(false);
                break;
              }
            }
          }
          return i;
        }
        if (t === ",") {
          // a `,` ends the layout blocks in a bracket that an expression is in
          if (brackets > 0)
            while (
              frame !== root &&
              frame.block !== Block.Bracket &&
              frame.close < 0 &&
              frame.mode === Mode.Expr &&
              !frame.guard
            )
              closeTop(false);
          const g = frame;
          endLambdas(g);
          if (g.mode === Mode.Annot) g.mode = g.base;
          if (g.fields) g.mode = Mode.FieldKey;
          else if (g.record) g.mode = Mode.RecordKey;
          if (g.comprehension || g.guard) g.collector = [];
          if (
            g.owner === g &&
            g.block !== Block.Bracket &&
            (g.mode === Mode.Head || g.mode === Mode.Bind)
          ) {
            // `f x, …`: no declaration
            g.mode = Mode.Skip;
            g.pending = [];
          }
          return i;
        }
        if (t === ".") {
          // (a `forall`'s variables end)
          if (mode === Mode.Type) f.kinded = false;
          return i;
        }
        if (t === ";") {
          endLambdas(f);
          if (f.block !== Block.Bracket) {
            finishItem(f);
          }
          return i;
        }
        return i;
      }

      if (type === "keyword") {
        // `if'`, `type'`: a name (Prism's keyword, then a plain `'`; a declaration's is above)
        if (!d.elm && primed(i)) return i + 1;
        if (mode === Mode.Type || mode === Mode.Skip || mode === Mode.FieldKey) {
          if (t === "where") {
            f.kinded = false;
            return keyword(i, t);
          }
          if (t === "forall" || t === "∀") f.kinded = true;
          if (t === "deriving") f.mode = Mode.Skip;
          return i;
        }
        if (mode === Mode.Annot) f.mode = f.base;
        else if (
          f.owner === f &&
          (mode === Mode.Head ||
            mode === Mode.Bind ||
            mode === Mode.Pattern ||
            mode === Mode.Lambda ||
            mode === Mode.Names)
        ) {
          // (Elm's `as` in a pattern)
          if (t === "as") return i;
          f.mode = Mode.Expr;
          f.pending = [];
        } else if (mode !== Mode.Expr) return i;
        return keyword(i, t);
      }

      if (type !== "operator") return i;

      if (t === "\\" && (mode === Mode.Expr || mode === Mode.RecordKey)) {
        if (!isKeyword(next, "case")) {
          f.mode = Mode.Lambda;
          f.params = [];
        }
        return i;
      }
      if (mode === Mode.Annot) {
        if (t === "=" || t === "|" || t === "<-") {
          f.mode = f.base;
          return step(i, u);
        }
        return i;
      }
      if (
        !d.elm &&
        mode === Mode.Bind &&
        f.owner === f &&
        f.block !== Block.Bracket &&
        f.head < 0 &&
        infixDefinition(u, host)
      ) {
        // `Table l <> Table r = …`: an operator's definition, its operands' names parameters
        f.mode = Mode.Head;
        return i;
      }
      if (d.ps && t === ":" && mode === Mode.RecordKey) {
        // `{ a: 1 }`: the value
        f.mode = f.base;
        return i;
      }
      if (t === d.sig) {
        switch (mode) {
          case Mode.Names:
            f.mode = Mode.Type;
            f.sig = true;
            return i;
          case Mode.FieldKey:
            f.mode = Mode.Type;
            return i;
          case Mode.Bind:
          case Mode.Head:
            if (f.owner === f) {
              f.mode = Mode.Type;
              f.pending = [];
              return i;
            }
          // falls through: an annotation in a pattern's bracket
          case Mode.Pattern:
          case Mode.Lambda:
          case Mode.Expr:
            if (d.elm) return i;
            f.base = mode;
            f.mode = Mode.Annot;
            return i;
        }
        return i;
      }
      switch (t) {
        case "=":
          if (mode === Mode.Type) f.kinded = false;
          if (f.block !== Block.Bracket && (mode === Mode.Head || mode === Mode.Bind))
            confirm(f, i);
          else if (mode === Mode.RecordKey) f.mode = f.base;
          else if (f.guard && f.block === Block.Decls) {
            f.guard = false;
            f.collector = undefined;
            endLambdas(f);
          }
          return i;
        case "|":
          if (d.elm) return i;
          if (f.block === Block.Bracket) {
            if (f.close >= 0 && mode === Mode.Expr && units[f.close]!.text === "]") {
              f.comprehension = true;
              f.collector = [];
              endLambdas(f);
            }
            return i;
          }
          if (mode === Mode.Head || mode === Mode.Bind) confirm(f, i);
          else if (mode === Mode.Pattern) f.mode = Mode.Expr;
          else if (mode !== Mode.Expr) return i;
          endLambdas(f);
          f.guard = true;
          f.collector = [];
          return i;
        case "->":
          if (mode === Mode.Lambda) {
            if (f.owner === f) {
              if (f.lambda < 0) f.lambda = scope.mark;
              for (const p of f.params) scope.bind(p, true, 0);
              f.params = [];
              f.mode = Mode.Expr;
            }
            return i;
          }
          if (mode === Mode.Type) {
            if (f.sig && f.block !== Block.Bracket) {
              for (const p of f.pending) {
                units[p]!.cls = "function";
                f.funcs?.add(name(p)!);
              }
              f.pending = [];
              f.sig = false;
            }
            return i;
          }
          if (mode === Mode.Head && f.owner !== f) {
            // a view pattern (`f (g -> x) = …`): no parameters
            f.owner.failed = true;
            return i;
          }
          if (f.block === Block.Alts && (mode === Mode.Pattern || f.guard)) {
            f.mode = Mode.Expr;
            f.guard = false;
            f.collector = undefined;
            endLambdas(f);
          }
          return i;
        case "<-":
          if (
            f.collector !== undefined &&
            mode === Mode.Expr &&
            (f.block !== Block.Bracket || f.comprehension)
          ) {
            const from = f.comprehension ? f.open : Number.MAX_SAFE_INTEGER;
            for (const k of f.collector) {
              const v = units[k]!;
              if (v.cls === "parameter" || v.cls === "function") v.cls = undefined;
              const nm = name(k)!;
              if (f.comprehension) hideFrom(nm, from);
              else if (f.block === Block.Stmts) f.binds.push(nm);
              else hide(nm);
            }
            f.collector = undefined;
          } else if (f.owner === f && (mode === Mode.Head || mode === Mode.Bind)) {
            f.mode = Mode.Expr;
            f.pending = [];
          }
          return i;
      }
      return i;
    }

    /**
     * Elm's `-` at `i` negates what it touches (`f -x 1`: `f (-x) 1`), a space before it: an
     * argument starts there (`a - x`, `a-x` subtract).
     */
    function negation(i: number): boolean {
      const m = units[i];
      if (m === undefined || !isOp(m, "-") || m.nl) return false;
      const x = units[i + 1];
      if (x === undefined || x.kind !== TOKEN || x.at !== m.at + 1) return false;
      if (x.type !== "hvariable" && x.type !== "number" && !isPunct(x, "(")) return false;
      const before = host[m.at - 1];
      return (
        before === undefined ||
        (typeof before === "string" && isSpaceCode(before.charCodeAt(before.length - 1)))
      );
    }

    /** A keyword glued to a `'` after it: a name's piece (`if'`). */
    function primed(i: number): boolean {
      const q = units[i + 1];
      if (q === undefined || q.kind !== OTHER || q.text !== "'") return false;
      const after = host[units[i]!.at + 1];
      return typeof after === "string" && after.charCodeAt(0) === 0x27;
    }

    /** A declaration whose first name is unit `i` (-1: an operator's or a builtin's name). */
    function declaration(i: number, next: Unit | undefined): void {
      const f = frame;
      f.head = i;
      if (isOp(next, d.sig) || (!d.elm && isPunct(next, ","))) {
        f.mode = Mode.Names;
        f.head = -1;
        if (i >= 0) f.pending.push(i);
        return;
      }
      if (isOp(next, "=") || (!d.elm && isOp(next, "|"))) {
        f.mode = Mode.Bind;
        return;
      }
      if (!d.elm && next !== undefined && next.kind === TOKEN && next.type === "operator") {
        if (infixDefinition(next, host)) {
          // `x <+> y = …`, ``x `op` y = …``: the operands are parameters
          f.mode = Mode.Head;
          f.head = -1;
          if (i >= 0) f.pending.push(i);
          return;
        }
        if (next.text !== "!" && next.text !== "~") {
          f.mode = Mode.Bind;
          f.head = -1;
          if (i >= 0) f.pending.push(i);
          return;
        }
      }
      f.mode = Mode.Head;
    }
  };
}

export const haskell = refiner(HASKELL, make({ elm: false, ps: false, sig: "::" }));
export const elm = refiner(ELM, make({ elm: true, ps: false, sig: ":" }));
export const purescript = refiner(HASKELL, make({ elm: false, ps: true, sig: "::" }));
