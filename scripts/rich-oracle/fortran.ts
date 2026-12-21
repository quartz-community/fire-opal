// Fortran, labelled by tree-sitter-fortran's syntax tree (stadelmanma's grammar, built from source
// at the revision nvim-treesitter pins): each name's row is what the tree says it is (a type, a
// call, a parameter, a component, a member, …), and the colour it should have is the one Opal
// gives that kind in JavaScript and Python: types, calls and members the function colour
// (`class-name`, `function`, `property-access`), parameters, keyword arguments and components the
// property colour. nvim-treesitter's highlight query over the same tree is scored too, for
// comparison with an editor.
//
// `a(i)` is a call or an array's element: the tree can't tell them apart (both are a
// `call_expression`), so the labeller does, as a compiler would: an element where a declaration
// in its unit or a unit around it makes the name a variable (or where it is its own function's
// result), a call where the name is a function or subroutine of the file, an `external` or an
// intrinsic function, and either where neither is known (a name a `use` may bring).
//
// Parameters' uses come from a resolver of Fortran's own scopes (not scopes.ts: Fortran's names
// are case-insensitive): a function's or subroutine's dummy arguments are visible in it and in the
// procedures it contains, unless one of those declares the name. Fixed-form files' comment lines
// (`C` or `*` in the first column), which the grammar doesn't know, are a row of their own: their
// words must stay plain.
import type { Node } from "web-tree-sitter";
import { corpus } from "../../test/parity/corpus";
import { type Label, nvimHighlighter, type OracleLanguage, parser, sourceWasm } from "./lib";

const REPO = "https://github.com/stadelmanma/tree-sitter-fortran";
const REV = "d05165a6f0bd044ba1f89865927a752dd5168e66";
const SHA256 = "c3882584a5976cc971290f001cb2df56d2875bf4f5b3c7001564b77dd0766f3c";
const wasm = () => sourceWasm("fortran", REPO, REV, SHA256);

const F = ["function"];
const P = ["property"];

const same = (a: Node | null | undefined, b: Node | null | undefined) =>
  !!a && !!b && a.id === b.id;
const lower = (n: Node) => n.text.toLowerCase();

const PROCEDURES = new Set(["function", "subroutine", "module_procedure"]);
const UNITS = new Set([...PROCEDURES, "program", "module", "submodule", "block_data"]);

/** Intrinsic functions (as the refiner's list: the standard's, and old specific names). */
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

/** A unit's names: its parameters, its declared variables, its externals, its own name. */
interface Info {
  params: Set<string>;
  declared: Set<string>;
  externals: Set<string>;
  name: string;
}

/** The identifier a declarator declares (`x`, `x(10)`, `x = 1`, `x*8`). */
function declaredName(d: Node): Node | undefined {
  if (d.type === "identifier") return d;
  if (
    d.type === "sized_declarator" ||
    d.type === "init_declarator" ||
    d.type === "array_declarator"
  )
    return (
      d.childForFieldName("left") ??
      d.namedChildren.find((c) => c?.type === "identifier") ??
      undefined
    );
  return d.namedChildren.find((c) => c?.type === "identifier") ?? undefined;
}

/** What a unit declares, in its own statements (not in the units it contains). */
function infoOf(unit: Node, cache: Map<number, Info>): Info {
  let info = cache.get(unit.id);
  if (info) return info;
  info = { params: new Set(), declared: new Set(), externals: new Set(), name: "" };
  cache.set(unit.id, info);
  const header = unit.namedChildren.find(
    (c) => c?.type === "function_statement" || c?.type === "subroutine_statement",
  );
  const nameNode =
    header?.childForFieldName("name") ??
    unit.namedChildren
      .find((c) => c?.type.endsWith("_statement"))
      ?.namedChildren.find((c) => c?.type === "name");
  if (nameNode) info.name = lower(nameNode);
  for (const p of header?.childForFieldName("parameters")?.namedChildren ?? [])
    if (p?.type === "identifier") info.params.add(lower(p));
  const walk = (n: Node) => {
    for (const c of n.namedChildren) {
      if (!c || UNITS.has(c.type) || c.type === "internal_procedures" || c.type === "interface")
        continue;
      if (c.type === "derived_type_definition") continue;
      if (c.type === "variable_declaration") {
        for (const d of c.childrenForFieldName("declarator")) {
          const id = d && declaredName(d);
          if (id) info!.declared.add(lower(id));
        }
        // `real, external :: f`
        if (c.childrenForFieldName("attribute").some((a) => /^external$/i.test(a?.text ?? "")))
          for (const d of c.childrenForFieldName("declarator")) {
            const id = d && declaredName(d);
            if (id) info!.externals.add(lower(id));
          }
        continue;
      }
      if (c.type === "variable_modification") {
        // `external f`, `intrinsic max`, `dimension a(5)`, `save x`
        const q = c.namedChildren.find((x) => x?.type === "type_qualifier")?.text.toLowerCase();
        for (const d of c.childrenForFieldName("declarator")) {
          const id = d && declaredName(d);
          if (!id) continue;
          if (q === "external" || q === "intrinsic") info!.externals.add(lower(id));
          else info!.declared.add(lower(id));
        }
        continue;
      }
      if (c.type === "use_statement") {
        for (const id of c.descendantsOfType("identifier")) if (id) info!.declared.add(lower(id));
        continue;
      }
      if (
        c.type === "parameter_statement" ||
        c.type === "common_statement" ||
        c.type === "dimension_statement" ||
        c.type === "allocatable_statement" ||
        c.type === "pointer_statement" ||
        c.type === "target_statement" ||
        c.type === "data_statement" ||
        c.type === "equivalence_statement"
      ) {
        for (const id of c.descendantsOfType("identifier")) if (id) info!.declared.add(lower(id));
        continue;
      }
      walk(c);
    }
  };
  walk(unit);
  return info;
}

/** The units around a node, innermost first. */
function unitsAround(node: Node): Node[] {
  const out: Node[] = [];
  for (let n = node.parent; n; n = n.parent) if (UNITS.has(n.type)) out.push(n);
  return out;
}

/** Whether a name is a parameter where `node` is: the innermost unit that declares it has it. */
function parameterAt(name: string, units: Node[], cache: Map<number, Info>): boolean {
  for (const u of units) {
    const info = infoOf(u, cache);
    if (info.params.has(name)) return true;
    if (info.declared.has(name) || info.name === name) return false;
  }
  return false;
}

function kind(
  node: Node,
  cache: Map<number, Info>,
  functions: Set<string>,
): [string, Array<string | null>] {
  const p = node.parent!;
  const t = p.type;
  const field = (name: string) => same(p.childForFieldName(name), node);
  if (node.type === "type_member") return ["member", ["property", "function"]];
  if (node.type === "method_name") return ["binding", [null, "function"]];
  if (node.type === "type_name") {
    if (t === "derived_type_statement") return ["type decl", F];
    return ["type", F];
  }
  if (node.type === "name") {
    if ((t === "function_statement" || t === "subroutine_statement") && field("name"))
      return ["function decl", F];
    if (t === "end_function_statement" || t === "end_subroutine_statement")
      return ["end name", [null, "function"]];
    if (t === "end_type_statement") return ["end name", [null, "function"]];
    if (t === "interface_statement") return ["interface name", [null, "function"]];
    return ["unit name", [null, "function"]];
  }
  // identifiers
  const units = unitsAround(node);
  const name = lower(node);
  for (let n: Node | null = p; n; n = n.parent) {
    if (n.type === "use_statement") return ["import", [null, "function"]];
    if (UNITS.has(n.type)) break;
  }
  if (t === "parameters") return ["parameter decl", P];
  if (t === "base_type_specifier") return ["type", F];
  if (t === "subroutine_call" && field("subroutine")) return ["call", F];
  if (t === "keyword_argument" && field("name")) return ["keyword argument", P];
  if (t === "function_result") return ["result", [null]];
  if (t === "binding_name" || t === "binding") return ["binding", [null, "function"]];
  // a declaration's name: a component's, a parameter's type, a variable's
  let decl: Node | null = p;
  if (decl.type !== "variable_declaration" && decl.type !== "variable_modification")
    decl = decl.parent;
  if (
    (decl?.type === "variable_declaration" || decl?.type === "variable_modification") &&
    decl.childrenForFieldName("declarator").some((d) => d && same(declaredName(d), node))
  ) {
    for (let n: Node | null = decl.parent; n; n = n.parent) {
      if (n.type === "derived_type_definition") return ["component decl", P];
      if (UNITS.has(n.type)) break;
    }
    if (units[0] && infoOf(units[0], cache).params.has(name)) return ["parameter use", P];
    return ["variable decl", [null]];
  }
  if (t === "call_expression" && same(p.namedChild(0), node)) {
    if (parameterAt(name, units, cache)) return ["parameter use", P];
    let variable = false;
    let external = false;
    for (const u of units) {
      const info = infoOf(u, cache);
      if (info.externals.has(name)) {
        external = true;
        break;
      }
      if (info.declared.has(name) || info.name === name) {
        variable = true;
        break;
      }
    }
    if (external) return ["call", F];
    if (variable) return ["array element", [null]];
    if (functions.has(name) || INTRINSICS.has(name)) return ["call", F];
    return ["call or element", [null, "function"]];
  }
  if (parameterAt(name, units, cache)) return ["parameter use", P];
  return ["other", [null]];
}

/** Whether code is fixed-form: a `*` or a lone `C` in the first column of a line. */
const isFixed = (lines: string[]) =>
  lines.some((l) => /^\*|^[cC](?:\s|$)(?!\s*=)/.test(l) && !/^[cC]\s*[=(%]/.test(l));

/** The spans of fixed-form comment lines (not their line breaks). */
function commentSpans(code: string): Array<[number, number]> {
  const lines = code.split("\n");
  const fixed = isFixed(lines);
  const out: Array<[number, number]> = [];
  let at = 0;
  for (const line of lines) {
    if (/^\*/.test(line) || (fixed && /^[^\s\d#!]/.test(line))) out.push([at, at + line.length]);
    at += line.length + 1;
  }
  return out;
}

/** The words of fixed-form comment lines (`C`, `*` or anything but a label in the first column). */
function commentLines(code: string): Label[] {
  const lines = code.split("\n");
  const fixed = lines.some((l) => /^\*|^[cC](?:\s|$)(?!\s*=)/.test(l) && !/^[cC]\s*[=(%]/.test(l));
  const out: Label[] = [];
  let at = 0;
  for (const line of lines) {
    if (/^\*/.test(line) || (fixed && /^[^\s\d#!]/.test(line)))
      for (const m of line.matchAll(/[A-Za-z_][A-Za-z0-9_]*/g))
        out.push({
          from: at + m.index!,
          to: at + m.index! + m[0].length,
          row: "fixed-form comment",
          expect: [null],
        });
    at += line.length + 1;
  }
  return out;
}

const NAMES = new Set(["identifier", "name", "type_name", "type_member", "method_name"]);

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "Fortran",
  reference: `tree-sitter-fortran ${REV.slice(0, 7)}'s syntax tree`,
  inputs: (only) => (only ?? corpus("fortran")).map((file) => ({ file, language: "fortran" })),
  async setup() {
    const { parser: p } = await parser(await wasm());
    parse = (code) => {
      const comments = commentLines(code);
      const inComment = new Set(comments.map((l) => l.from));
      // (the grammar is free-form: fixed-form comment lines, blanked, are spaces to it)
      let blank = code;
      if (comments.length) {
        const chars = code.split("");
        for (const line of commentSpans(code)) chars.fill(" ", line[0], line[1]);
        blank = chars.join("");
        // a continuation line (a mark in the sixth column): free form's `&` at the end of the
        // line before, in as many characters (the offsets stay)
        if (isFixed(code.split("\n"))) blank = blank.replace(/\n {5}[^ 0\n]/g, "&\n     ");
      }
      const tree = p.parse(blank)!;
      const cache = new Map<number, Info>();
      // the file's functions and subroutines, and interfaces' names
      const functions = new Set<string>();
      for (const s of tree.rootNode.descendantsOfType([
        "function_statement",
        "subroutine_statement",
        "interface_statement",
      ])) {
        const n = s?.childForFieldName("name") ?? s?.namedChildren.find((c) => c?.type === "name");
        if (n) functions.add(lower(n));
      }
      const out: Label[] = [...comments];
      const cursor = tree.walk();
      let errors = 0;
      for (;;) {
        const n = cursor.currentNode;
        if (n.type === "ERROR") errors++;
        if (NAMES.has(n.type) && n.parent && errors === 0 && !inComment.has(n.startIndex)) {
          const [row, expect] = kind(n, cache, functions);
          out.push({ from: n.startIndex, to: n.endIndex, row, expect });
        }
        if (cursor.gotoFirstChild()) continue;
        let done = false;
        for (;;) {
          if (cursor.currentNode.type === "ERROR") errors--;
          if (cursor.gotoNextSibling()) break;
          if (!cursor.gotoParent()) {
            done = true;
            break;
          }
        }
        if (done) break;
      }
      cursor.delete();
      tree.delete();
      // (a name the tree has on a comment line: the comment's label only)
      const seen = new Set<number>();
      return out.filter((l) => (seen.has(l.from) ? false : (seen.add(l.from), true)));
    };
  },
  labels: (code) => parse!(code),
  async engines() {
    return { "tree-sitter": await nvimHighlighter(await wasm(), "fortran") };
  },
  rows: [
    "type decl",
    "type",
    "function decl",
    "call",
    "member",
    "component decl",
    "parameter decl",
    "keyword argument",
    "parameter use",
    "array element",
    "call or element",
    "end name",
    "interface name",
    "unit name",
    "binding",
    "result",
    "variable decl",
    "import",
    "fixed-form comment",
    "other",
  ],
  thresholds: {
    "type decl": 0.98,
    type: 0.99,
    "function decl": 0.99,
    call: 0.98,
    member: 0.99,
    "component decl": 0.98,
    "parameter decl": 0.99,
    "keyword argument": 0.98,
    // (the misses: `bind(c)` after a parameter named `c`, a `data` array taken for the statement)
    "parameter use": 0.99,
    // names that aren't any of these keep Obsidian's colour (none), or (`call or element`) may be
    // a call: precision (the misses: parameters the grammar loses in files it can't parse)
    "array element": 0.99,
    "call or element": 0.98,
    "end name": 0.99,
    "interface name": 0.99,
    "unit name": 0.99,
    binding: 0.99,
    result: 0.99,
    "variable decl": 0.99,
    import: 0.99,
    "fixed-form comment": 0.999,
    other: 0.98,
  },
};

export default language;
