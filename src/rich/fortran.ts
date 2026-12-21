// Rich tokens for Fortran: what Prism's Fortran grammar leaves as plain text (it has keywords,
// operators and literals, and colours no names).
//
//   call solve(a, n=3)                solve: function;  n: parameter (it names the callee's)
//   x = sqrt(y) + f(y)                sqrt, f: function (an intrinsic, a function of the code)
//   a(i) = b(i)                       plain: an array (declared) or a call, unsure
//   p%x, p%norm()                     x, norm: property-access (as JavaScript's `.x`)
//   subroutine s(a, b) … end          s: function;  a, b: parameter (and their uses)
//   type(point) :: p, class(shape)    point, shape: class-name
//   type, extends(shape) :: circle    shape, circle: class-name
//     real :: r                       r: property (a component)
//
// Prism's keywords are case-insensitive, and so are Fortran's names: they compare in lower case.
// Fixed-form code's comment lines (`C`, `*` in the first column: Prism has them as code) and
// `use`, `implicit`, `format` and `include` statements stay plain, as do variables, modules,
// common blocks, labels and a name before `(` that may be an array.
//
// A call and an array's element look alike (`a(i)`): a name before `(` is a function only where
// the code says so, as a compiler would know it: a function or `external` of the code (a
// function statement anywhere in it, an `interface` name), or an intrinsic function, unless a
// declaration in its unit or a unit around it makes it a variable (`real :: sum(10)`) or a `use`
// may bring it (`use m, only: f`).
//
// One pass over the units with a stack of brackets, a stack of program units (each with the
// names its declarations make variables) and the kind of the statement each unit is in; a pass
// before it finds the fixed-form comment lines and the code's function names. Every lookahead is
// the next unit or a bracket's partner: linear.
import type { TokenStream } from "../core/token";
import {
  asciiIdentifiers,
  glued,
  ID,
  identifier,
  type Lexicon,
  OTHER,
  refiner,
  TOKEN,
  TokenKind,
  type Unit,
} from "./engine";
import { Scope } from "./scope";

const LEXICON: Lexicon = {
  ascii: asciiIdentifiers(),
  hash: false,
  tokens: {
    comment: TokenKind.LineSpace,
  },
};

const enum Stmt {
  /** executable code */
  Code,
  /** a function's or subroutine's statement: its name, parameters, result */
  Header,
  /** `program`, `module`, `block data`, `end …`: names plain, but `end function f` */
  Unit,
  /** a type's declaration (`real :: x`, `real x(10)`), an attribute's (`dimension a(5)`) */
  Decl,
  /** `parameter (n = 10)`: its names are constants */
  Parameter,
  /** `external f`, `intrinsic max`: functions */
  External,
  /** a derived type's definition: `type, extends(a) :: b` */
  TypeDef,
  /** `type is (t)`, `class is (t)` */
  TypeIs,
  /** `interface name` */
  Interface,
  /** `use`, `implicit`, `format`, `include`, `public`, `private`, `data`, …: plain */
  Plain,
}

/** A program unit: a program, module, function, subroutine (or an interface's). */
interface ProgramUnit {
  /** Its name, in lower case. */
  name: string;
  /** The names its declarations make variables (and those a `use` may bring), in lower case. */
  declared: Set<string> | undefined;
  /** Its `external` and `intrinsic` names. */
  externals: Set<string> | undefined;
  /** Where its bindings start. */
  mark: number;
  /** Its id (a binding's owner). */
  id: number;
}

/** The names in scope, in lower case (reused: one classify at a time). */
const scope = new Scope();

/** Keywords' texts in lower case without spaces (`END FUNCTION`: `endfunction`). */
const NORMAL = new Map<string, string>();
function normal(s: string): string {
  let l = NORMAL.get(s);
  if (l === undefined) {
    l = s.toLowerCase();
    if (l.indexOf(" ") >= 0) l = l.split(" ").join("");
    if (NORMAL.size < 4096) NORMAL.set(s, l);
  }
  return l;
}

/** A keyword's normalized text ("" for anything else). */
function kw(u: Unit | undefined): string {
  return u !== undefined && u.kind === TOKEN && u.type === "keyword" ? normal(u.text) : "";
}

const isPunct = (u: Unit | undefined, text: string): boolean =>
  u !== undefined && u.kind === TOKEN && u.type === "punctuation" && u.text === text;
const isOp = (u: Unit | undefined, text: string): boolean =>
  u !== undefined && u.kind === TOKEN && u.type === "operator" && u.text === text;

/** Type keywords that start a declaration. */
const TYPES = new Set(["character", "complex", "doubleprecision", "integer", "logical", "real"]);

/** Attribute keywords that start a declaration of the names after them. */
const ATTRIBUTE_STATEMENTS = new Set([
  "allocatable",
  "dimension",
  "pointer",
  "target",
  "optional",
  "intent",
  "common",
]);

/** Keywords that start a statement left plain. */
const PLAIN_STATEMENTS = new Set([
  "use",
  "implicit",
  "implicitnone",
  "format",
  "include",
  "public",
  "private",
  "save",
  "data",
  "equivalence",
  "namelist",
  "moduleprocedure",
  "sequence",
  "entry",
]);

/** Words Prism leaves plain that are no names: attributes, statements' and clauses' words. */
const WORDS = new Set([
  "abstract",
  "associate",
  "asynchronous",
  "bind",
  "block",
  "class",
  "concurrent",
  "contiguous",
  "critical",
  "deferred",
  "elemental",
  "endassociate",
  "endblock",
  "endcritical",
  "endenum",
  "endsubmodule",
  "endprocedure",
  "enum",
  "enumerator",
  "error",
  "extends",
  "final",
  "flush",
  "generic",
  "impure",
  "import",
  "is",
  "non_overridable",
  "nopass",
  "pass",
  "pause",
  "procedure",
  "protected",
  "submodule",
  "sync",
  "volatile",
  "wait",
  "none",
]);

/** Intrinsic functions (calls where no declaration makes the name a variable). */
const INTRINSICS = new Set(
  (
    "abs achar acos acosh adjustl adjustr aimag aint all allocated anint any asin asinh associated " +
    "atan atan2 atanh bessel_j0 bessel_j1 bessel_jn bessel_y0 bessel_y1 bessel_yn bge bgt bit_size " +
    "ble blt btest ceiling char cmplx command_argument_count conjg cos cosh count cshift dble " +
    "digits dim dot_product dprod dshiftl dshiftr eoshift epsilon erf erfc erfc_scaled exp " +
    "exponent extends_type_of findloc floor fraction gamma huge hypot iachar iall iand iany ibclr " +
    "ibits ibset ichar ieor index int ior iparity ishft ishftc is_contiguous is_iostat_end " +
    "is_iostat_eor kind lbound leadz len len_trim lge lgt lle llt log log10 log_gamma logical " +
    "maskl maskr matmul max maxexponent maxloc maxval merge merge_bits min minexponent minloc " +
    "minval mod modulo nearest new_line nint norm2 not null num_images pack parity popcnt poppar " +
    "precision present product radix range rank repeat reshape rrspacing same_type_as scale " +
    "scan selected_char_kind selected_int_kind selected_real_kind set_exponent shape shifta " +
    "shiftl shiftr sign sin sinh size spacing spread sqrt storage_size sum tan tanh tiny trailz " +
    "transfer transpose trim ubound unpack verify dabs dsqrt dexp dlog dlog10 dsin dcos dtan " +
    "datan datan2 dmax1 dmin1 dmod dsign amax1 amin1 amax0 amin0 max0 min0 float ifix idint " +
    "iabs isign alog alog10 cabs csqrt cexp clog csin ccos sngl dfloat dcmplx dconjg dimag loc"
  ).split(" "),
);

/** Keywords whose `(…)` holds keyword arguments (`open(unit=10, file=f)`, `character(len=8)`). */
const CONTROL = new Set([
  "open",
  "close",
  "read",
  "write",
  "print",
  "inquire",
  "rewind",
  "backspace",
  "allocate",
  "deallocate",
  "character",
  "integer",
  "real",
  "logical",
  "complex",
  "call",
]);

/** Whether a unit starts its line at the first column (`\n` or the stream's start before it). */
function columnZero(u: Unit, host: TokenStream): boolean {
  if (u.kind === ID) {
    const s = host[u.at] as string;
    if (u.offset > 0) {
      const c = s.charCodeAt(u.offset - 1);
      return c === 0x0a || c === 0x0d;
    }
    return u.at === 0 || endsLine(host[u.at - 1]!);
  }
  if (u.kind === TOKEN) return u.at === 0 || endsLine(host[u.at - 1]!);
  return false;
}

/** Whether an item ends with a line break (a string; a token: no). */
function endsLine(item: string | object): boolean {
  if (typeof item !== "string" || !item.length) return false;
  const c = item.charCodeAt(item.length - 1);
  return c === 0x0a || c === 0x0d;
}

/** The column of a unit that starts a line (spaces only), or -1. */
function column(u: Unit, host: TokenStream): number {
  let s: string;
  let k: number;
  if (u.kind === ID) {
    s = host[u.at] as string;
    k = u.offset;
  } else if (u.kind === TOKEN) {
    const before = host[u.at - 1];
    if (typeof before !== "string") return u.at === 0 ? 0 : -1;
    s = before;
    k = s.length;
  } else return -1;
  let col = 0;
  while (k > 0) {
    const c = s.charCodeAt(k - 1);
    if (c === 0x20) {
      col++;
      k--;
    } else if (c === 0x0a || c === 0x0d) return col;
    else return -1;
  }
  return u.at === 0 ? col : -1;
}

/** An identifier's name in lower case. */
function nameOf(u: Unit, host: TokenStream): string {
  return identifier(u, host).toLowerCase();
}

function classify(units: Unit[], partner: Int32Array, host: TokenStream): void {
  const n = units.length;
  scope.clear();

  // ---- before: fixed form's comment lines (`flag`), the code's function names
  //
  // Fixed form: a line with `*` in the first column, or `C`/`c` alone there (not `c = …`). Its
  // comment lines are those with anything but a label or a space in the first column.
  let fixed = false;
  const functions = new Set<string>();
  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    if ((i === 0 || u.nl) && columnZero(u, host)) {
      if (u.kind === TOKEN && u.type === "operator" && u.text.charCodeAt(0) === 0x2a) fixed = true;
      else if (u.kind === ID && u.end - u.offset === 1) {
        const c = (host[u.at] as string).charCodeAt(u.offset) | 0x20;
        const nx = units[i + 1];
        if (
          c === 0x63 &&
          !(nx !== undefined && !nx.nl && (isOp(nx, "=") || isPunct(nx, "(") || isOp(nx, "%")))
        )
          fixed = true;
      }
    }
    const k = kw(u);
    if ((k === "function" || k === "subroutine") && units[i + 1]?.kind === ID)
      functions.add(nameOf(units[i + 1]!, host));
  }
  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    if (!(i === 0 || u.nl) || !columnZero(u, host)) continue;
    let comment = false;
    if (u.kind === TOKEN && u.type === "operator" && u.text.charCodeAt(0) === 0x2a) comment = true;
    else if (fixed && u.kind === ID) comment = true;
    else if (fixed && u.kind === OTHER) comment = u.text !== "#";
    else if (fixed && u.kind === TOKEN)
      comment = u.type !== "number" && u.type !== "comment" && u.text !== "#";
    if (!comment) continue;
    u.flag = true;
    for (let k = i + 1; k < n && !units[k]!.nl; k++) units[k]!.flag = true;
  }

  // ---- the pass
  // (the code outside any unit is one: a fragment's declarations and `use`s)
  const programUnits: ProgramUnit[] = [
    { name: "", declared: undefined, externals: undefined, mark: 0, id: 0 },
  ];
  let ids = 0;
  /** Open brackets: the index of each `(`, and whether it holds keyword arguments. */
  const brackets: number[] = [];
  const keywordArgs: boolean[] = [];
  let stmt = Stmt.Code;
  /** The statement's first unit. */
  let first = 0;
  /** Decl: `::` seen (names after it are declared); the type's parentheses. */
  let colons = false;
  /** In a derived type's definition (its components: `property`). */
  let typeDef = 0;
  /** Decl: the statement has a `::`. */
  let later = false;
  /** After a function's or subroutine's name: its `(` of parameters comes. */
  let awaitingParams = false;
  /** A function's or subroutine's `(` of parameters. */
  let paramOpen = -1;
  /** Decl: in a name's initial value (`= …`, to the next `,`). */
  let init = false;
  /** A `use … only:` list: its names may be anything. */
  let only = false;
  /** The statement starts at the next unit (after a label). */
  let labelled = false;
  /** At an item's start in a bracket (after `(` or `,`). */
  let itemStart = false;
  let prev: Unit | undefined;

  const current = (): ProgramUnit | undefined => programUnits[programUnits.length - 1];
  const declare = (name: string): void => {
    const p = current();
    if (p !== undefined) (p.declared ??= new Set()).add(name);
  };
  /** Whether a declaration around makes the name a variable (it isn't a function then). */
  const variable = (name: string): boolean => {
    for (let k = programUnits.length - 1; k >= 0; k--) {
      const p = programUnits[k]!;
      if (p.externals?.has(name)) return false;
      if (p.declared?.has(name) || p.name === name) return true;
    }
    return false;
  };
  const external = (name: string): boolean => {
    for (let k = programUnits.length - 1; k >= 0; k--)
      if (programUnits[k]!.externals?.has(name)) return true;
    return false;
  };
  const endUnit = (): void => {
    if (programUnits.length < 2) return;
    scope.unwind(programUnits.pop()!.mark);
  };

  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    if (u.flag) continue;
    const next = units[i + 1];

    // ---- a new statement: a line that doesn't carry one over (`&` at the end of the line
    // before; fixed form: a mark in the sixth column), or after `;`
    let starts = labelled;
    labelled = false;
    if (i === 0 || (prev !== undefined && isPunct(prev, ";") && brackets.length === 0)) {
      starts = true;
    } else if (u.nl) {
      if (isPunct(prev, "&") || isPunct(u, "&")) starts = false;
      else if (
        fixed &&
        (u.kind === OTHER || (u.kind === TOKEN && u.type !== "keyword" && column(u, host) === 5))
      ) {
        // fixed form's continuation mark (in the sixth column): skipped
        continue;
      } else starts = true;
    }
    if (starts) {
      if (u.kind === TOKEN && u.type === "number") {
        // a label: the statement starts after it
        labelled = true;
        prev = u;
        continue;
      }
      brackets.length = 0;
      keywordArgs.length = 0;
      first = i;
      colons = false;
      init = false;
      only = false;
      paramOpen = -1;
      awaitingParams = false;
      stmt = statementKind(i);
      // a declaration with `::`: the names before it are attributes (`integer, value :: x`)
      if (stmt === Stmt.Decl) {
        later = false;
        for (let k = i + 1; k < n; k++) {
          const x = units[k]!;
          if (x.nl && !isPunct(units[k - 1], "&")) break;
          if (isOp(x, "::")) {
            later = true;
            break;
          }
        }
      }
    }

    if (u.kind === ID) {
      let cls: string | undefined;
      const k = nameOf(u, host);
      const call = isPunct(next, "(") && !next!.nl;
      const depth = brackets.length;
      if (stmt === Stmt.Plain || WORDS.has(k)) {
        // plain (`class(t)`, `extends(t)`: the type inside is coloured); `use m, only: a, b`
        if (only) declare(k);
      } else if (isOp(prev, "%")) {
        cls = "property-access";
      } else if (depth > 0 && typeParen(brackets[depth - 1]!)) {
        cls = "class-name";
      } else if (
        depth > 0 &&
        itemStart &&
        keywordArgs[depth - 1] === true &&
        isOp(next, "=") &&
        stmt !== Stmt.Parameter
      ) {
        // a keyword argument (`f(n=3)`, `bind(c, name="f")`, `open(status="old")`)
        cls = "parameter";
      } else if (stmt === Stmt.Header) {
        const pk = kw(prev);
        if (pk === "function" || pk === "subroutine") {
          cls = "function";
          const id = ++ids;
          programUnits.push({
            name: k,
            declared: undefined,
            externals: undefined,
            mark: scope.mark,
            id,
          });
          awaitingParams = true;
        } else if (depth === 1 && brackets[0] === paramOpen) {
          cls = "parameter";
          const p = current();
          if (p !== undefined) scope.bind(k, true, p.id);
        }
      } else if (stmt === Stmt.Unit) {
        // `end function f`, `end subroutine f`
        const pk = kw(prev);
        if (pk === "endfunction" || pk === "endsubroutine") cls = "function";
        else if (pk === "endtype") cls = "class-name";
      } else if (stmt === Stmt.TypeDef) {
        if (depth === 0 && !isOp(next, "=")) cls = "class-name";
      } else if (stmt === Stmt.Interface) {
        if (depth === 0 && kw(prev) === "interface") {
          cls = "function";
          functions.add(k);
        }
      } else if (stmt === Stmt.External) {
        if (depth === 0) {
          const p = current();
          if (p !== undefined) (p.externals ??= new Set()).add(k);
          // a parameter that is a procedure: `external f`
          const b = scope.size > 0 ? scope.get(k) : undefined;
          if (b !== undefined && b.param) cls = "parameter";
        }
      } else if (stmt === Stmt.Parameter) {
        if (depth === 1 && isOp(next, "=") && itemStart) declare(k);
      } else if (stmt === Stmt.Decl && depth === 0 && !init && declares(i)) {
        // a declared name: a component's, a parameter's (its type), a variable's
        if (typeDef > 0) cls = "property";
        else {
          const b = scope.size > 0 ? scope.get(k) : undefined;
          const p = current();
          if (b !== undefined && b.param && p !== undefined && b.owner === p.id) cls = "parameter";
          else {
            if (b !== undefined) scope.bind(k, false, p?.id ?? 0);
            declare(k);
          }
        }
      } else if (
        kw(prev) === "call" &&
        !isOp(next, "%") &&
        !(call && partner[i + 1]! > i && isOp(units[partner[i + 1]! + 1], "%"))
      ) {
        cls = "function";
      } else if (
        depth > 0 &&
        itemStart &&
        keywordArgs[depth - 1] === true &&
        isOp(next, "=") &&
        !isOp(units[i + 2], "=")
      ) {
        cls = "parameter";
      } else if (call && typeDef === 0) {
        if (external(k) || ((functions.has(k) || INTRINSICS.has(k)) && !variable(k))) {
          // a call (a parameter may be a function: its use stays a parameter's)
          const b = scope.size > 0 ? scope.get(k) : undefined;
          cls = b !== undefined && b.param ? "parameter" : "function";
        } else if (scope.size > 0) {
          const b = scope.get(k);
          if (b !== undefined && b.param) cls = "parameter";
        }
      } else if (scope.size > 0) {
        const b = scope.get(k);
        if (b !== undefined && b.param) cls = "parameter";
      }
      if (cls !== undefined && !glued(u, host)) u.cls = cls;
      itemStart = false;
      prev = u;
      continue;
    }

    if (u.kind === TOKEN) {
      const t = u.text;
      if (u.type === "punctuation") {
        if (t === "(" || t === "(/") {
          const close = partner[i]!;
          if (t === "(" && close >= 0) {
            // a function's or subroutine's parameters (maybe on the next line: fixed form)
            if (awaitingParams && brackets.length === 0) paramOpen = i;
            awaitingParams = false;
            brackets.push(i);
            keywordArgs.push(argumentList(i));
            itemStart = true;
            prev = u;
            continue;
          }
        } else if (t === ")" || t === "/)") {
          if (t === ")" && partner[i]! >= 0 && brackets.length > 0) {
            brackets.pop();
            keywordArgs.pop();
          }
        } else if (t === ",") {
          if (brackets.length === 0) init = false;
          itemStart = true;
          prev = u;
          continue;
        }
      } else if (u.type === "operator") {
        if (t === "::") colons = true;
        else if ((t === "=" || t === "=>") && stmt === Stmt.Decl && brackets.length === 0)
          init = true;
      } else if (u.type === "keyword") {
        const k = kw(u);
        if (k === "only" && stmt === Stmt.Plain) only = true;
        if (stmt === Stmt.Header && (kw(prev) === "function" || kw(prev) === "subroutine")) {
          // a name Prism has as a keyword (`function contains(…)`)
          programUnits.push({
            name: k,
            declared: undefined,
            externals: undefined,
            mark: scope.mark,
            id: ++ids,
          });
          awaitingParams = true;
          prev = u;
          continue;
        }
        if (k === "endtype" && typeDef > 0) typeDef--;
        else if (
          k === "endfunction" ||
          k === "endsubroutine" ||
          k === "endprogram" ||
          k === "endmodule" ||
          k === "endblockdata"
        ) {
          endUnit();
        } else if (k === "end" && i === first) {
          // `end` alone ends a unit (`end associate`, `end block`: no)
          const nx = next;
          if (nx === undefined || nx.nl || isPunct(nx, ";") || nx.flag) endUnit();
          else if (nx.kind === ID) {
            const w = nameOf(nx, host);
            if (w === "submodule" || w === "procedure") endUnit();
          }
        } else if (
          (k === "program" || k === "module" || k === "blockdata") &&
          i === first &&
          !(k === "module" && (kw(next) === "function" || kw(next) === "subroutine"))
        ) {
          const id = ++ids;
          programUnits.push({
            name: next?.kind === ID ? nameOf(next, host) : "",
            declared: undefined,
            externals: undefined,
            mark: scope.mark,
            id,
          });
        } else if (k === "type" && stmt === Stmt.TypeDef && i === first) {
          typeDef++;
        }
      }
    }
    // (a line's `&` carries the argument's start over)
    if (!isPunct(u, "&")) itemStart = false;
    prev = u;
  }

  /** What the statement starting at unit `i` is. */
  function statementKind(i: number): Stmt {
    const u = units[i]!;
    const k = kw(u);
    const next = units[i + 1];
    if (k !== "") {
      if (k === "function" || k === "subroutine") return Stmt.Header;
      if (k === "program" || k === "module" || k === "blockdata" || k.startsWith("end")) {
        if (k === "module" && (kw(next) === "function" || kw(next) === "subroutine"))
          return Stmt.Header;
        return Stmt.Unit;
      }
      if (k === "recursive" || k === "pure" || k === "elemental") return Stmt.Header;
      if (TYPES.has(k)) return prefixOfFunction(i) ? Stmt.Header : Stmt.Decl;
      if (k === "type") {
        if (isPunct(next, "(")) return prefixOfFunction(i) ? Stmt.Header : Stmt.Decl;
        if (next?.kind === ID && nameOf(next, host) === "is") return Stmt.TypeIs;
        return Stmt.TypeDef;
      }
      if (ATTRIBUTE_STATEMENTS.has(k)) return Stmt.Decl;
      if (k === "parameter") return Stmt.Parameter;
      if (k === "external" || k === "intrinsic") return Stmt.External;
      if (k === "interface") return Stmt.Interface;
      if (PLAIN_STATEMENTS.has(k)) return Stmt.Plain;
      return Stmt.Code;
    }
    if (u.kind === ID) {
      const w = nameOf(u, host);
      if (w === "class" && next?.kind === ID && nameOf(next, host) === "is") return Stmt.TypeIs;
      if ((w === "class" || w === "procedure") && isPunct(next, "(")) return Stmt.Decl;
      if (w === "impure" || w === "module") return Stmt.Header;
      if (
        (w === "value" ||
          w === "contiguous" ||
          w === "volatile" ||
          w === "asynchronous" ||
          w === "protected") &&
        (isOp(next, "::") || next?.kind === ID)
      )
        return Stmt.Decl;
      if (w === "abstract" && kw(next) === "interface") return Stmt.Plain;
      if (w === "procedure" || w === "generic" || w === "final" || w === "import")
        return Stmt.Plain;
    }
    return Stmt.Code;
  }

  /** A type before `function` (`real function f(x)`, `integer(8) function g()`): a header. */
  function prefixOfFunction(i: number): boolean {
    let k = i + 1;
    if (isPunct(units[k], "(") && partner[k]! > k) k = partner[k]! + 1;
    else if (isOp(units[k], "*")) {
      k++;
      if (isPunct(units[k], "(") && partner[k]! > k) k = partner[k]! + 1;
      else k++;
    }
    const w = kw(units[k]);
    return w === "function" || w === "recursive" || w === "pure" || w === "elemental";
  }

  /** Whether the `(` at `i` holds types: `type(t)`, `class(t)`, `extends(t)`, `type is (t)`. */
  function typeParen(i: number): boolean {
    const b = units[i - 1];
    if (b === undefined) return false;
    if (b.kind === TOKEN) return kw(b) === "type" && i - 1 === first;
    if (b.kind !== ID) return false;
    const w = nameOf(b, host);
    if (w === "is") return stmt === Stmt.TypeIs;
    if (w === "extends") return stmt === Stmt.TypeDef;
    return w === "class" && i - 1 === first;
  }

  /** Whether the `(` at `i` holds keyword arguments: a call's, an I/O statement's, a kind's. */
  function argumentList(i: number): boolean {
    const b = units[i - 1];
    if (b === undefined) return false;
    if (b.kind === ID) {
      const w = nameOf(b, host);
      return w !== "concurrent" && w !== "forall" && stmt !== Stmt.Parameter;
    }
    return CONTROL.has(kw(b));
  }

  /** In a declaration, whether the name at `i` is declared (not a type's or attribute's). */
  function declares(i: number): boolean {
    if (colons) return true;
    if (later) return false;
    // `real x, y(10)`, `dimension a(5)`, `common /b/ x`: after the type or attribute
    const p = units[i - 1];
    if (p === undefined) return false;
    if (isPunct(p, ",")) return true;
    if (p.kind === TOKEN && (p.type === "keyword" || p.type === "number")) return i - 1 >= first;
    if (isPunct(p, ")")) {
      // `real(8) x`, `type(t) x`, `character*(*) s`
      const o = partner[i - 1]!;
      if (o < 0) return false;
      return o - 1 === first || (isOp(units[o - 1], "*") && o - 2 === first);
    }
    if (isOp(p, "/")) return true;
    return false;
  }
}

export const fortran = refiner(LEXICON, classify);
