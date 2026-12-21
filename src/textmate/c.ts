// C's TextMate scopes, as VS Code's (and Shiki's) C grammar gives them, from Opal's rich tokens.
// That grammar is mostly lexical: words get their scopes from word lists and from what follows
// them (`name(` is a function's definition outside braces and a call inside them, `a.b` / `a->b`
// a member, `a[` an indexed object), and preprocessor lines are scoped by directive. One pass over
// the segments with a stack of brackets (each knowing which of the grammar's contexts it opens);
// the text around a segment (for lookbehinds and same-line lookaheads) comes from offsets.
import { type Emitter, nextSignificant, type Scoper, wordSet } from "./emit";
import { CHAR, type Segment, SPACE, TOKEN, WORD } from "./segments";
import { cDoc, cNumber, cOperator, cString, isWordCode } from "./c-helpers";

const CONTROL = wordSet("break continue do else for goto if _Pragma return while");
const PRIMITIVE = wordSet("unsigned signed double _Bool short float long void char bool int");
const MODIFIERS = wordSet("const extern register restrict static volatile inline");
const CONSTANTS = wordSet("NULL true false TRUE FALSE");
const BUILTIN = wordSet(
  "atomic_uint_least64_t atomic_uint_least16_t atomic_uint_least32_t pthread_rwlockattr_t atomic_uint_fast64_t atomic_uint_fast32_t atomic_uint_fast16_t atomic_int_least64_t atomic_int_least32_t atomic_int_least16_t atomic_uint_least8_t atomic_uint_fast8_t atomic_int_least8_t atomic_int_fast16_t pthread_mutexattr_t atomic_int_fast32_t atomic_int_fast64_t atomic_int_fast8_t pthread_condattr_t atomic_ptrdiff_t pthread_rwlock_t atomic_uintptr_t atomic_uintmax_t atomic_intmax_t atomic_intptr_t atomic_char32_t atomic_char16_t pthread_mutex_t pthread_cond_t atomic_wchar_t uint_least64_t uint_least32_t uint_least16_t pthread_once_t pthread_attr_t int_least32_t pthread_key_t int_least16_t int_least64_t uint_least8_t uint_fast16_t uint_fast32_t uint_fast64_t atomic_ushort atomic_ullong atomic_size_t int_fast16_t int_fast64_t uint_fast8_t atomic_short atomic_uchar atomic_schar int_least8_t memory_order atomic_llong atomic_ulong int_fast32_t atomic_long atomic_uint atomic_char int_fast8_t suseconds_t atomic_bool atomic_int _Imaginary useconds_t in_port_t uintmax_t pthread_t blksize_t in_addr_t uintptr_t blkcnt_t uint16_t uint32_t uint64_t u_quad_t _Complex intptr_t intmax_t segsz_t u_short nlink_t uint8_t int64_t int32_t int16_t fixpt_t daddr_t caddr_t qaddr_t ssize_t clock_t swblk_t u_long mode_t int8_t time_t ushort u_char quad_t size_t pid_t gid_t uid_t dev_t div_t off_t u_int key_t ino_t uint id_t",
);
const SYS_TYPES = wordSet(
  "u_char u_short u_int u_long ushort uint u_quad_t quad_t qaddr_t caddr_t daddr_t div_t dev_t fixpt_t blkcnt_t blksize_t gid_t in_addr_t in_port_t ino_t key_t mode_t nlink_t id_t pid_t off_t segsz_t swblk_t uid_t clock_t size_t ssize_t time_t useconds_t suseconds_t",
);
const MAC_CONSTANTS = wordSet("noErr kNilOptions kInvalidID kVariableLengthArray");
const MAC_TYPES = wordSet(
  "AbsoluteTime Boolean Byte ByteCount ByteOffset BytePtr CompTimeValue ConstLogicalAddress ConstStrFileNameParam ConstStringPtr Duration Fixed FixedPtr Float32 Float32Point Float64 Float80 Float96 FourCharCode Fract FractPtr Handle ItemCount LogicalAddress OptionBits OSErr OSStatus OSType OSTypePtr PhysicalAddress ProcessSerialNumber ProcessSerialNumberPtr ProcHandle Ptr ResType ResTypePtr ShortFixed ShortFixedPtr SignedByte SInt16 SInt32 SInt64 SInt8 Size StrFileName StringHandle StringPtr TimeBase TimeRecord TimeScale TimeValue TimeValue64 UInt16 UInt32 UInt64 UInt8 UniChar UniCharCount UniCharCountPtr UniCharPtr UnicodeScalarValue UniversalProcHandle UniversalProcPtr UnsignedFixed UnsignedFixedPtr UnsignedWide UTF16Char UTF32Char UTF8Char",
);
export const PREDEFINED = wordSet(
  "__cplusplus __DATE__ __FILE__ __LINE__ __STDC__ __STDC_HOSTED__ __STDC_NO_COMPLEX__ __STDC_VERSION__ __STDCPP_THREADS__ __TIME__ NDEBUG __OBJC__ __ASSEMBLER__ __ATOM__ __AVX__ __AVX2__ _CHAR_UNSIGNED __CLR_VER _CONTROL_FLOW_GUARD __COUNTER__ __cplusplus_cli __cplusplus_winrt _CPPRTTI _CPPUNWIND _DEBUG _DLL __FUNCDNAME__ __FUNCSIG__ __FUNCTION__ _INTEGRAL_MAX_BITS __INTELLISENSE__ _ISO_VOLATILE _KERNEL_MODE _M_AMD64 _M_ARM _M_ARM_ARMV7VE _M_ARM_FP _M_ARM64 _M_CEE _M_CEE_PURE _M_CEE_SAFE _M_FP_EXCEPT _M_FP_FAST _M_FP_PRECISE _M_FP_STRICT _M_IX86 _M_IX86_FP _M_X64 _MANAGED _MSC_BUILD _MSC_EXTENSIONS _MSC_FULL_VER _MSC_VER _MSVC_LANG __MSVC_RUNTIME_CHECKS _MT _NATIVE_WCHAR_T_DEFINED _OPENMP _PREFAST __TIMESTAMP__ _VC_NO_DEFAULTLIB _WCHAR_T_DEFINED _WIN32 _WIN64 _WINRT_DLL _ATL_VER _MFC_VER __GFORTRAN__ __GNUC__ __GNUC_MINOR__ __GNUC_PATCHLEVEL__ __GNUG__ __STRICT_ANSI__ __BASE_FILE__ __INCLUDE_LEVEL__ __ELF__ __VERSION__ __OPTIMIZE__ __OPTIMIZE_SIZE__ __NO_INLINE__ __GNUC_STDC_INLINE__ __CHAR_UNSIGNED__ __WCHAR_UNSIGNED__ __REGISTER_PREFIX__ __SIZE_TYPE__ __PTRDIFF_TYPE__ __WCHAR_TYPE__ __WINT_TYPE__ __INTMAX_TYPE__ __UINTMAX_TYPE__ __SIG_ATOMIC_TYPE__ __INT8_TYPE__ __INT16_TYPE__ __INT32_TYPE__ __INT64_TYPE__ __UINT8_TYPE__ __UINT16_TYPE__ __UINT32_TYPE__ __UINT64_TYPE__ __INT_LEAST8_TYPE__ __INT_LEAST16_TYPE__ __INT_LEAST32_TYPE__ __INT_LEAST64_TYPE__ __UINT_LEAST8_TYPE__ __UINT_LEAST16_TYPE__ __UINT_LEAST32_TYPE__ __UINT_LEAST64_TYPE__ __INT_FAST8_TYPE__ __INT_FAST16_TYPE__ __INT_FAST32_TYPE__ __INT_FAST64_TYPE__ __UINT_FAST8_TYPE__ __UINT_FAST16_TYPE__ __UINT_FAST32_TYPE__ __UINT_FAST64_TYPE__ __INTPTR_TYPE__ __UINTPTR_TYPE__ __CHAR_BIT__ __SCHAR_MAX__ __WCHAR_MAX__ __SHRT_MAX__ __INT_MAX__ __LONG_MAX__ __LONG_LONG_MAX__ __WINT_MAX__ __SIZE_MAX__ __PTRDIFF_MAX__ __INTMAX_MAX__ __UINTMAX_MAX__ __SIG_ATOMIC_MAX__ __INT8_MAX__ __INT16_MAX__ __INT32_MAX__ __INT64_MAX__ __UINT8_MAX__ __UINT16_MAX__ __UINT32_MAX__ __UINT64_MAX__ __INT_LEAST8_MAX__ __INT_LEAST16_MAX__ __INT_LEAST32_MAX__ __INT_LEAST64_MAX__ __UINT_LEAST8_MAX__ __UINT_LEAST16_MAX__ __UINT_LEAST32_MAX__ __UINT_LEAST64_MAX__ __INT_FAST8_MAX__ __INT_FAST16_MAX__ __INT_FAST32_MAX__ __INT_FAST64_MAX__ __UINT_FAST8_MAX__ __UINT_FAST16_MAX__ __UINT_FAST32_MAX__ __UINT_FAST64_MAX__ __INTPTR_MAX__ __UINTPTR_MAX__ __WCHAR_MIN__ __WINT_MIN__ __SIG_ATOMIC_MIN__ __SCHAR_WIDTH__ __SHRT_WIDTH__ __INT_WIDTH__ __LONG_WIDTH__ __LONG_LONG_WIDTH__ __PTRDIFF_WIDTH__ __SIG_ATOMIC_WIDTH__ __SIZE_WIDTH__ __WCHAR_WIDTH__ __WINT_WIDTH__ __INT_LEAST8_WIDTH__ __INT_LEAST16_WIDTH__ __INT_LEAST32_WIDTH__ __INT_LEAST64_WIDTH__ __INT_FAST8_WIDTH__ __INT_FAST16_WIDTH__ __INT_FAST32_WIDTH__ __INT_FAST64_WIDTH__ __INTPTR_WIDTH__ __INTMAX_WIDTH__ __SIZEOF_INT__ __SIZEOF_LONG__ __SIZEOF_LONG_LONG__ __SIZEOF_SHORT__ __SIZEOF_POINTER__ __SIZEOF_FLOAT__ __SIZEOF_DOUBLE__ __SIZEOF_LONG_DOUBLE__ __SIZEOF_SIZE_T__ __SIZEOF_WCHAR_T__ __SIZEOF_WINT_T__ __SIZEOF_PTRDIFF_T__ __BYTE_ORDER__ __ORDER_LITTLE_ENDIAN__ __ORDER_BIG_ENDIAN__ __ORDER_PDP_ENDIAN__ __FLOAT_WORD_ORDER__ __DEPRECATED __EXCEPTIONS __GXX_RTTI __USING_SJLJ_EXCEPTIONS__ __GXX_EXPERIMENTAL_CXX0X__ __GXX_WEAK__ __NEXT_RUNTIME__ __LP64__ _LP64 __SSP__ __SSP_ALL__ __SSP_STRONG__ __SSP_EXPLICIT__ __SANITIZE_ADDRESS__ __SANITIZE_THREAD__ __GCC_HAVE_SYNC_COMPARE_AND_SWAP_1 __GCC_HAVE_SYNC_COMPARE_AND_SWAP_2 __GCC_HAVE_SYNC_COMPARE_AND_SWAP_4 __GCC_HAVE_SYNC_COMPARE_AND_SWAP_8 __GCC_HAVE_SYNC_COMPARE_AND_SWAP_16 __HAVE_SPECULATION_SAFE_VALUE __GCC_HAVE_DWARF2_CFI_ASM __FP_FAST_FMA __FP_FAST_FMAF __FP_FAST_FMAL __FP_FAST_FMAF16 __FP_FAST_FMAF32 __FP_FAST_FMAF64 __FP_FAST_FMAF128 __FP_FAST_FMAF32X __FP_FAST_FMAF64X __FP_FAST_FMAF128X __GCC_IEC_559 __GCC_IEC_559_COMPLEX __NO_MATH_ERRNO__ __has_builtin __has_feature __has_extension __has_cpp_attribute __has_c_attribute __has_attribute __has_declspec_attribute __is_identifier __has_include __has_include_next __has_warning __FILE_NAME__ __clang__ __clang_major__ __clang_minor__ __clang_patchlevel__ __clang_version__ __fp16 _Float16",
);
/** Words a call can't start with (`if (`, `sizeof(`): the grammar's lookahead for calls. */
const NOT_CALLED = wordSet(
  "while for do if else switch catch enumerate return typeid alignof alignas sizeof iterate citerate riterate and and_eq bitand bitor compl not not_eq or or_eq xor xor_eq",
);
/** Words a function's definition (outside braces) can't start with. */
const NOT_DEFINED = wordSet(
  "volatile continue unsigned restrict register alignas default typedef alignof struct double signed static extern inline return switch xor_eq and_eq bitand not_eq sizeof bitor union compl short const false while float break _Bool or_eq long case goto else bool auto enum true NULL void char for not int and xor do or if _Noreturn _Alignof _Alignas _Atomic thread_local _Imaginary _Complex",
);
/** Words a function-like name in a `#define`'s body can't be. */
const NOT_MACRO_CALLED = wordSet(
  "asm __asm__ auto bool _Bool char _Complex double enum float _Imaginary int long short signed struct typedef union unsigned void",
);

/** A word's scope by the grammar's word lists (`$self`'s order), or "" for none. */
function lexical(t: string): string {
  if (PREDEFINED.has(t)) return "entity.name.other.preprocessor.macro.predefined." + t + ".c";
  if (t.length > 4 && t.startsWith("__") && t.endsWith("__") && /^__[A-Z_]+__$/.test(t))
    return "entity.name.other.preprocessor.macro.predefined.probably." + t.slice(2, -2) + ".c";
  if (CONTROL.has(t)) return "keyword.control.c";
  if (t === "switch") return "keyword.control.switch.c";
  if (PRIMITIVE.has(t)) return "storage.type.built-in.primitive.c";
  if (BUILTIN.has(t)) return "storage.type.built-in.c";
  if (t === "struct" || t === "enum" || t === "union") return "storage.type." + t + ".c";
  if (t === "typedef") return "keyword.other.typedef.c";
  if (MODIFIERS.has(t)) return "storage.modifier.c";
  const c0 = t.charCodeAt(0);
  const c1 = t.charCodeAt(1);
  if (c1 >= 0x41 && c1 <= 0x5a) {
    if (c0 === 0x6b) return "constant.other.variable.mac-classic.c"; // kName
    if (c0 === 0x67) return "variable.other.readwrite.global.mac-classic.c"; // gName
    if (c0 === 0x73) return "variable.other.readwrite.static.mac-classic.c"; // sName
  }
  if (CONSTANTS.has(t)) return "constant.language.c";
  if (t === "sizeof") return "keyword.operator.sizeof.c";
  if (SYS_TYPES.has(t)) return "support.type.sys-types.c";
  if (
    t.startsWith("pthread_") &&
    /^pthread_(?:attr_|cond_|condattr_|mutex_|mutexattr_|once_|rwlock_|rwlockattr_|key_)?t$/.test(t)
  )
    return "support.type.pthread.c";
  if (
    t.endsWith("_t") &&
    /^(?:u?int(?:8|16|32|64)|u?int_least(?:8|16|32|64)|u?int_fast(?:8|16|32|64)|u?intptr|u?intmax)_t$/.test(
      t,
    )
  )
    return "support.type.stdint.c";
  if (MAC_CONSTANTS.has(t)) return "support.constant.mac-classic.c";
  if (MAC_TYPES.has(t)) return "support.type.mac-classic.c";
  if (t.length > 2 && t.endsWith("_t")) return "support.type.posix-reserved.c";
  return "";
}

/** The storage types the grammar's `storage_types` names (in parameter lists, before calls). */
function storageType(t: string): string {
  if (PRIMITIVE.has(t)) return "storage.type.built-in.primitive.c";
  if (BUILTIN.has(t)) return "storage.type.built-in.c";
  if (t === "struct" || t === "enum" || t === "union") return "storage.type." + t + ".c";
  return "";
}

const enum K {
  /** `{` at the top (meta.block) or inside braces (unnamed); `(` inside braces (meta.parens.block). */
  Block,
  ParensBlock,
  /** `(` outside braces: meta.parens. */
  Parens,
  /** A definition's parameters: `name(` outside braces; `(` inside them. */
  Def,
  DefParens,
  /** A call's arguments (`name(` inside braces, or in another call), `(` inside them. */
  Call,
  CallParens,
  MemberCall,
  Bracket,
  /** In a `#define`'s body: `{`, a function-like name's `(`, `(` inside one. */
  DBlock,
  DCall,
  DParens,
}

interface Frame {
  kind: K;
  /** The meta scopes inside it, and around it. */
  meta: string;
  outer: string;
  /** Its closing bracket's scope. */
  end: string;
  close: string;
  /** Open `?` (a `:` ends one). */
  ternary: number;
}

/**
 * `outer` and `own` meta scopes; past a few hundred characters of nesting the stack stops
 * growing (no theme tells such depths apart, and deep nesting stays linear).
 */
const nest = (outer: string, own: string): string =>
  !own ? outer : !outer ? own : outer.length > 600 ? outer : outer + " " + own;

const isComment = (s: Segment) => s.type === "comment";
const inMacro = (s: Segment) =>
  s.type === "macro" || s.outer === "macro" || s.outer.startsWith("macro ");

export const c: Scoper = (segs, out) => {
  const n = segs.length;
  const off = new Int32Array(n + 1);
  for (let k = 0; k < n; k++) off[k + 1] = off[k]! + segs[k]!.text.length;
  let code = "";
  for (const s of segs) code += s.text;
  const next = nextSignificant(segs, isComment);
  const frames: Frame[] = [];
  let topTernary = 0;
  /** After `.` / `->` of a member access: the next word is a member. */
  let member = false;
  /** After `case` / `default`, up to its `:`. */
  let caseLabel = false;
  /** In a `#define`'s body (its frames are dropped at its end). */
  let define = false;
  /** Set by a word or symbol that consumed segments up to this index. */
  let skipTo = -1;
  /** After `#if 1`: its `#else` branch is disabled. */
  let enabledIf = false;
  /** The number of brackets open at each open `#if`: braces opened since end at its `#else`. */
  const conditions: number[] = [];

  const top = () => frames[frames.length - 1];
  const meta = () => top()?.meta ?? "";
  /** The next significant segment from `k`, if on the same line (spaces only between). */
  const sameLine = (k: number): Segment | undefined => {
    for (let j = k; j < n; j++) {
      const s = segs[j]!;
      if (s.kind === SPACE) {
        if (s.text.includes("\n")) return undefined;
        continue;
      }
      return s;
    }
    return undefined;
  };
  const sameLineIndex = (k: number): number => {
    for (let j = k; j < n; j++) {
      const s = segs[j]!;
      if (s.kind === SPACE) {
        if (s.text.includes("\n")) return -1;
        continue;
      }
      return j;
    }
    return -1;
  };
  const push = (kind: K, own: string, end: string, close: string) => {
    const outer = meta();
    frames.push({
      kind,
      meta: nest(outer, own),
      outer,
      end,
      close,
      ternary: 0,
    });
  };
  const isWord = (s: Segment | undefined) =>
    s !== undefined && (s.kind === WORD || (s.kind === TOKEN && isIdent(s.text)));

  /** Which of the grammar's contexts the innermost bracket is. */
  const mode = (): K | -1 => (frames.length ? top()!.kind : -1);

  for (let i = 0; i < n; i++) {
    const s = segs[i]!;
    const text = s.text;
    out.meta = meta();
    if (s.kind === SPACE) {
      out.space(text);
      continue;
    }
    if (isComment(s)) {
      comment(text, out, lineStart(i));
      continue;
    }
    if (s.type === "directive-hash" || (inMacro(s) && !define && text === "#")) {
      i = directive(i) - 1;
      continue;
    }
    if (define && !inMacro(s)) endDefine();
    if (s.type === "string") {
      cString(text, "string.quoted.double.c", out, code, off[i + 1]!);
      member = false;
      continue;
    }
    if (s.type === "char") {
      cString(text, "string.quoted.single.c", out, code, off[i + 1]!);
      member = false;
      continue;
    }
    if (s.type === "number") {
      cNumber(text, out, ".c");
      member = false;
      continue;
    }
    skipTo = -1;
    if (isWord(s)) word(i);
    else symbol(i);
    if (skipTo >= 0) i = skipTo;
  }

  function lineStart(i: number): boolean {
    if (i === 0) return true;
    const p = segs[i - 1]!;
    return p.kind === SPACE && (i === 1 || p.text.includes("\n"));
  }

  function endDefine(): void {
    define = false;
    while (frames.length && top()!.kind >= K.DBlock) frames.pop();
    out.meta = meta();
  }

  function isIdent(t: string): boolean {
    const ch = t.charCodeAt(0);
    if (!((ch >= 0x61 && ch <= 0x7a) || (ch >= 0x41 && ch <= 0x5a) || ch === 0x5f)) return false;
    for (let k = 1; k < t.length; k++) if (!isWordCode(t.charCodeAt(k))) return false;
    return true;
  }

  /** Whether `.` / `->` at `k` starts a member access: a name follows on the line. */
  function accessAt(k: number): boolean {
    const s = segs[k];
    if (s === undefined || (s.text !== "." && s.text !== "->") || s.kind === SPACE) return false;
    return isWord(sameLine(k + 1));
  }

  function word(i: number): void {
    const s = segs[i]!;
    const t = s.text;
    const m = mode();
    const nxi = sameLineIndex(i + 1);
    const nx = nxi >= 0 ? segs[nxi] : undefined;
    const adjacent = nxi === i + 1;
    const inner =
      m === K.Block ||
      m === K.ParensBlock ||
      m === K.Call ||
      m === K.CallParens ||
      m === K.MemberCall ||
      m === K.Bracket ||
      define;
    if (member) {
      member = false;
      if (nxi >= 0 && accessAt(nxi)) return out.emit(t, "variable.other.object.access.c");
      if (adjacent && nx!.text === "(") {
        out.emit(t, "entity.name.function.member.c");
        out.emit("(", "punctuation.section.arguments.begin.bracket.round.function.member.c");
        push(
          K.MemberCall,
          "meta.function-call.member.c",
          "punctuation.section.arguments.end.bracket.round.function.member.c",
          ")",
        );
        skipTo = i + 1;
        return;
      }
      if (!PRIMITIVE.has(t) && !BUILTIN.has(t)) return out.emit(t, "variable.other.member.c");
    }
    if (inner && nxi >= 0 && accessAt(nxi)) return out.emit(t, "variable.other.object.access.c");
    const called =
      nx !== undefined &&
      nx.text === "(" &&
      t !== "asm" &&
      t !== "__asm__" &&
      !(
        t === "volatile" &&
        /\b(?:asm|__asm__)\s*$/.test(code.slice(Math.max(0, off[i]! - 12), off[i]!))
      );
    if (define && !frames.some((f) => f.kind === K.DCall)) {
      if (called && !NOT_CALLED.has(t) && !NOT_MACRO_CALLED.has(t)) {
        out.meta = nest(meta(), "meta.function.c");
        out.emit(t, "entity.name.function.c");
        return callOpen(i, nxi, K.DCall, "meta.function.c", "punctuation.section.arguments");
      }
    } else if (define) {
      if (called && !NOT_CALLED.has(t) && !storageType(t)) {
        out.emit(t, "entity.name.function.c");
        return callOpen(i, nxi, K.DParens, "", "punctuation.section.arguments");
      }
    } else if (inner && !called && adjacent && nx!.text === "::") {
      // `a::b(`: the whole path is the function's name
      let j = nxi;
      while (segs[j]?.text === "::" && isWord(segs[j + 1]) && segs[j + 2]?.text === "::") j += 2;
      const last = j + 1;
      const p = segs[j]?.text === "::" && isWord(segs[last]) ? sameLineIndex(last + 1) : -1;
      if (p >= 0 && segs[p]!.text === "(" && !NOT_CALLED.has(segs[last]!.text)) {
        const own = m === K.Block || m === K.ParensBlock ? "meta.function-call.c" : "";
        if (own) out.meta = nest(meta(), own);
        for (let k = i; k <= last; k++) out.emit(segs[k]!.text, "entity.name.function.c");
        return callOpen(last, p, K.Call, own, "punctuation.section.arguments");
      }
    } else if (inner && called && !NOT_CALLED.has(t)) {
      const lex =
        m === K.Call || m === K.CallParens || m === K.MemberCall || m === K.Bracket
          ? storageType(t)
          : "";
      if (lex) return out.emit(t, lex);
      if (m === K.Block || m === K.ParensBlock) {
        out.meta = nest(meta(), "meta.function-call.c");
        const st = storageType(t);
        if (st) {
          // `int (*f)(…)`: the call's own rules see a type, then parentheses
          out.emit(t, st);
          return callOpen(
            i,
            nxi,
            K.CallParens,
            "meta.function-call.c",
            "punctuation.section.parens",
          );
        }
        out.emit(t, "entity.name.function.c");
        return callOpen(i, nxi, K.Call, "meta.function-call.c", "punctuation.section.arguments");
      }
      out.emit(t, "entity.name.function.c");
      return callOpen(i, nxi, K.Call, "", "punctuation.section.arguments");
    }
    if (m === K.Def && probablyParameter(i)) return out.emit(t, "variable.parameter.probably.c");
    if (m === K.Def || m === K.DefParens) {
      const st = storageType(t);
      if (st) return out.emit(t, st);
      if (called && !NOT_CALLED.has(t)) {
        out.emit(t, "entity.name.function.c");
        return callOpen(
          i,
          nxi,
          K.Def,
          "meta.function.definition.parameters.c",
          "punctuation.section.parameters",
        );
      }
    }
    if (t === "asm" || t === "__asm__") return out.emit(t, "storage.type.asm.c");
    if (
      t === "volatile" &&
      /\b(?:asm|__asm__)\s*$/.test(code.slice(Math.max(0, off[i]! - 12), off[i]!))
    )
      return out.emit(t, "storage.modifier.c");
    if (t === "case" || t === "default") {
      if (t === "default" && !(nx && nx.text === ":")) return out.emit(t);
      caseLabel = true;
      return out.emit(t, "keyword.control." + t + ".c");
    }
    const lex = lexical(t);
    if (lex) return out.emit(t, lex);
    if (!inner && m !== K.Def && m !== K.DefParens && called && !NOT_DEFINED.has(t)) {
      // a function's definition (or declaration): meta.function from its name to its `)`
      const own = "meta.function.c meta.function.definition.parameters.c";
      out.meta = nest(meta(), own);
      out.emit(t, "entity.name.function.c");
      return callOpen(i, nxi, K.Def, own, "punctuation.section.parameters");
    }
    if (adjacent && nx!.text === "[" && segs[next[nxi + 1]!]?.text !== "]") {
      out.meta = nest(meta(), "meta.bracket.square.access.c");
      out.emit(t, "variable.object.c");
      out.emit("[", "punctuation.definition.begin.bracket.square.c");
      push(
        K.Bracket,
        "meta.bracket.square.access.c",
        "punctuation.definition.end.bracket.square.c",
        "]",
      );
      skipTo = nxi;
      return;
    }
    out.emit(t);
  }

  /** Opens a call's (or definition's) `(` at `p` after its name at `i`: spaces between are emitted. */
  function callOpen(i: number, p: number, kind: K, own: string, punct: string): void {
    for (let k = i + 1; k < p; k++) out.emit(segs[k]!.text);
    out.emit("(", punct + ".begin.bracket.round.c");
    const outer = meta();
    frames.push({
      kind,
      meta: nest(outer, own),
      outer,
      end: punct + ".end.bracket.round.c",
      close: ")",
      ternary: 0,
    });
    skipTo = p;
  }

  /** `probably_a_parameter`: a name after `word ` or `]&)*>`, before `)` / `,` (or `[]`). */
  function probablyParameter(i: number): boolean {
    let r = off[i]!;
    while (r > 0 && (code.charCodeAt(r - 1) === 32 || code.charCodeAt(r - 1) === 9)) r--;
    const before = code.charCodeAt(r - 1);
    const ok =
      before === 0x5d ||
      before === 0x26 ||
      before === 0x29 ||
      before === 0x2a ||
      before === 0x3e ||
      (r < off[i]! && code.charCodeAt(r) === 32 && isWordCode(before));
    if (!ok) return false;
    let j = next[i + 1]!;
    let s = segs[j];
    if (s && s.text === "[" && segs[next[j + 1]!]?.text === "]") {
      j = next[next[j + 1]! + 1]!;
      s = segs[j];
    }
    return (
      s !== undefined &&
      (s.text === ")" || s.text === ",") &&
      !code.slice(off[i + 1]!, off[j]!).includes("\n")
    );
  }

  function symbol(i: number): void {
    const s = segs[i]!;
    const t = s.text;
    const m = mode();
    const inner =
      m === K.Block ||
      m === K.ParensBlock ||
      m === K.Call ||
      m === K.CallParens ||
      m === K.MemberCall ||
      m === K.Bracket ||
      define;
    member = false;
    switch (t) {
      case "{": {
        caseLabel = false;
        if (define) {
          out.emit(t, "meta.block.c punctuation.section.block.begin.bracket.curly.c");
          push(K.DBlock, "meta.block.c", "punctuation.section.block.end.bracket.curly.c", "}");
          return;
        }
        const named = m === -1 || m === K.Parens || m === K.Def || m === K.DefParens;
        push(
          K.Block,
          named ? "meta.block.c" : "",
          "punctuation.section.block.end.bracket.curly.c",
          "}",
        );
        out.meta = meta();
        out.emit(t, "punctuation.section.block.begin.bracket.curly.c");
        return;
      }
      case "(": {
        if (define && m !== K.DCall && m !== K.DParens) {
          out.emit(t, "punctuation.section.parens.begin.bracket.round.c");
          return;
        }
        if (m === K.Block || m === K.ParensBlock) {
          push(
            K.ParensBlock,
            "meta.parens.block.c",
            "punctuation.section.parens.end.bracket.round.c",
            ")",
          );
          out.meta = meta();
        } else if (m === K.Def || m === K.DefParens)
          push(K.DefParens, "", "punctuation.section.parens.end.bracket.round.c", ")");
        else if (inner)
          push(
            m >= K.DBlock ? K.DParens : K.CallParens,
            "",
            "punctuation.section.parens.end.bracket.round.c",
            ")",
          );
        else {
          push(K.Parens, "meta.parens.c", "punctuation.section.parens.end.bracket.round.c", ")");
          out.meta = meta();
        }
        out.emit(t, "punctuation.section.parens.begin.bracket.round.c");
        return;
      }
      case "[": {
        if (segs[next[i + 1]!]?.text === "]") {
          const j = next[i + 1]!;
          for (let k = i; k <= j; k++)
            out.emit(segs[k]!.text, "storage.modifier.array.bracket.square.c");
          skipTo = j;
          return;
        }
        push(
          K.Bracket,
          "meta.bracket.square.access.c",
          "punctuation.definition.end.bracket.square.c",
          "]",
        );
        out.meta = meta();
        out.emit(t, "punctuation.definition.begin.bracket.square.c");
        return;
      }
      case ")":
      case "}":
      case "]": {
        if (define && t === ")" && m !== K.DCall && m !== K.DParens) {
          out.emit(t, "punctuation.section.parens.end.bracket.round.c");
          return;
        }
        // like the grammar: only the innermost bracket can end here
        const f = top();
        if (!f || f.close !== t) return out.emit(t);
        frames.pop();
        out.meta = f.kind === K.MemberCall ? f.outer : f.meta;
        out.emit(t, f.end);
        out.meta = meta();
        return;
      }
      case ";":
        caseLabel = false;
        return out.emit(t, "punctuation.terminator.statement.c");
      case ",":
        return out.emit(
          t,
          m === -1 && define
            ? "punctuation.separator.delimiter.c"
            : "punctuation.separator.delimiter.c",
        );
      case ".":
      case "->":
        if (inner && accessAt(i) && prevIsObject(i)) {
          member = true;
          return out.emit(
            t,
            t === "."
              ? "punctuation.separator.dot-access.c"
              : "punctuation.separator.pointer-access.c",
          );
        }
        if (t === ".") return out.emit(t);
        break;
      case "...":
        return out.emit(t, "punctuation.vararg-ellipses.c");
      case "?": {
        const f = top();
        if (f) f.ternary++;
        else topTernary++;
        return out.emit(t, "keyword.operator.ternary.c");
      }
      case ":": {
        const f = top();
        if (f ? f.ternary > 0 : topTernary > 0) {
          if (f) f.ternary--;
          else topTernary--;
          return out.emit(t, "keyword.operator.ternary.c");
        }
        if (caseLabel) {
          caseLabel = false;
          const kw =
            segs[prevSignificant(i)]?.text === "default"
              ? "punctuation.separator.colon.case.default.c"
              : "punctuation.separator.colon.case.c";
          return out.emit(t, kw);
        }
        if (m === K.ParensBlock) return out.emit(t, "punctuation.range-based.c");
        return out.emit(t);
      }
      case "\\":
        if (segs[i + 1]?.kind === SPACE && segs[i + 1]!.text.startsWith("\n"))
          return out.emit(t, "constant.character.escape.line-continuation.c");
        return out.emit(t);
    }
    cOperator(t, out, ".c");
  }

  function prevSignificant(i: number): number {
    let k = i - 1;
    while (k >= 0 && (segs[k]!.kind === SPACE || isComment(segs[k]!))) k--;
    return k;
  }

  /** Whether what's before `.` / `->` at `i` is a member access's object: a name, `)` or `]`. */
  function prevIsObject(i: number): boolean {
    let k = i - 1;
    while (k >= 0 && segs[k]!.kind === SPACE && !segs[k]!.text.includes("\n")) k--;
    if (k < 0) return false;
    const p = segs[k]!;
    return isWord(p) || p.text === ")" || p.text === "]";
  }

  // ---- the preprocessor ----

  /** A directive from its `#` at `i`: returns the index after it. */
  function directive(i: number): number {
    let end = i + 1;
    while (end < n && inMacro(segs[end]!)) end++;
    let k = i + 1;
    while (k < end && segs[k]!.kind === SPACE) k++;
    const name = k < end ? segs[k]!.text : "";
    const base = meta();
    const m = (own: string) => (base ? base + " " + own : own);
    switch (name) {
      case "include":
      case "include_next":
      case "import": {
        out.meta = m("meta.preprocessor.include.c");
        hashAndName(i, k, "keyword.control.directive.include.c");
        for (let j = k + 1; j < end; j++) {
          const s = segs[j]!;
          if (s.type === "string") {
            const angle = s.text[0] === "<";
            const kind = angle
              ? "string.quoted.other.lt-gt.include.c"
              : "string.quoted.double.include.c";
            out.emit(s.text[0]!, kind + " punctuation.definition.string.begin.c");
            const closed = s.text.length > 1 && s.text.endsWith(angle ? ">" : '"');
            out.emit(s.text.slice(1, closed ? -1 : undefined), kind);
            if (closed) out.emit(s.text.slice(-1), kind + " punctuation.definition.string.end.c");
          } else rest(j);
        }
        break;
      }
      case "define":
        out.meta = m("meta.preprocessor.macro.c");
        hashAndName(i, k, "keyword.control.directive.define.c");
        defineLine(k + 1, end, m("meta.preprocessor.macro.c"));
        break;
      case "if":
      case "ifdef":
      case "ifndef":
      case "elif": {
        if (name === "elif") endBlocks();
        else conditions.push(frames.length);
        out.meta = m("meta.preprocessor.c");
        hashAndName(i, k, "keyword.control.directive.conditional.c");
        conditionLine(k + 1, end);
        out.meta = meta();
        if (name === "if") {
          const cond = code.slice(off[k + 1]!, off[end]!);
          if (/^\s*\(*\b0+\b\)*\s*(?:$|\/\/|\/\*)/.test(cond))
            return disabled(end, "comment.block.preprocessor.if-branch.c", true);
          if (/^\s*\(*\b0*1\b\)*\s*(?:$|\/\/|\/\*)/.test(cond)) enabledIf = true;
        }
        return conditionContinues(end, m("meta.preprocessor.c"));
      }
      case "else":
      case "endif": {
        endBlocks();
        if (name === "endif") conditions.pop();
        out.meta = m("meta.preprocessor.c");
        hashAndName(i, k, "keyword.control.directive.conditional.c");
        for (let j = k + 1; j < end; j++) rest(j);
        out.meta = meta();
        if (name === "else" && enabledIf) {
          enabledIf = false;
          return disabled(end, "comment.block.preprocessor.else-branch.c", false);
        }
        return end;
      }
      case "undef":
        out.meta = m("meta.preprocessor.c");
        hashAndName(i, k, "keyword.control.directive.undef.c");
        for (let j = k + 1; j < end; j++) {
          const s = segs[j]!;
          if (isWord(s)) out.emit(s.text, "entity.name.function.preprocessor.c");
          else rest(j);
        }
        break;
      case "pragma":
        out.meta = m("meta.preprocessor.pragma.c");
        hashAndName(i, k, "keyword.control.directive.pragma.c");
        for (let j = k + 1; j < end; j++) {
          const s = segs[j]!;
          if (isComment(s)) {
            out.meta = base;
            comment(s.text, out, false);
          } else if (s.type === "string")
            cString(s.text, "string.quoted.double.c", out, code, off[j + 1]!);
          else if (s.type === "number") cNumber(s.text, out, ".c");
          else if (isWord(s) || (s.text === "-" && isWord(segs[j - 1]) && isWord(segs[j + 1])))
            out.emit(s.text, "entity.other.attribute-name.pragma.preprocessor.c");
          else rest(j);
        }
        break;
      case "error":
      case "warning": {
        out.meta = m("meta.preprocessor.diagnostic.c");
        hashAndName(i, k, "keyword.control.directive.diagnostic." + name + ".c");
        let j = k + 1;
        while (j < end && segs[j]!.kind === SPACE) out.emit(segs[j++]!.text);
        const first = segs[j];
        if (first && first.type === "string") {
          for (; j < end; j++) {
            const s = segs[j]!;
            if (s.type === "string")
              cString(s.text, "string.quoted.double.c", out, code, off[j + 1]!);
            else rest(j);
          }
        } else
          for (; j < end; j++) {
            const s = segs[j]!;
            if (isComment(s)) comment(s.text, out, false);
            else
              out.emit(
                s.text,
                s.kind === SPACE ? "string.unquoted.single.c" : "string.unquoted.single.c",
              );
          }
        break;
      }
      case "line":
        out.meta = m("meta.preprocessor.c");
        hashAndName(i, k, "keyword.control.directive.line.c");
        for (let j = k + 1; j < end; j++) {
          const s = segs[j]!;
          if (s.type === "string")
            cString(s.text, "string.quoted.double.c", out, code, off[j + 1]!);
          else if (s.type === "number") cNumber(s.text, out, ".c");
          else rest(j);
        }
        break;
      default:
        // not a directive the grammar knows: its text as code
        out.meta = base;
        for (let j = i; j < end; j++) {
          const s = segs[j]!;
          if (isComment(s)) comment(s.text, out, false);
          else out.emit(s.text);
        }
    }
    out.meta = meta();
    return end;
  }

  /**
   * The grammar's quirk: when a condition's line ends with a `//` comment, the next line that
   * isn't empty is a condition too (its region restarts at the line's start), and so on.
   */
  function conditionContinues(end: number, own: string): number {
    let last = end - 1;
    while (last > 0 && segs[last]!.kind === SPACE) last--;
    while (isComment(segs[last]!) && segs[last]!.text.startsWith("//")) {
      let j = end;
      while (j < n && segs[j]!.kind === SPACE) j++;
      if (j >= n || isComment(segs[j]!)) return end;
      let k = j;
      while (k < n && !(segs[k]!.kind === SPACE && segs[k]!.text.includes("\n"))) k++;
      for (let q = end; q < j; q++) out.space(segs[q]!.text);
      out.meta = own;
      conditionLine(j, k);
      out.meta = meta();
      end = k;
      last = k - 1;
      while (last > j && segs[last]!.kind === SPACE) last--;
    }
    return end;
  }

  /** Braces opened since the innermost `#if` end at its `#else` / `#elif` / `#endif`. */
  function endBlocks(): void {
    const d = conditions.length ? conditions[conditions.length - 1]! : 0;
    while (frames.length > d && top()!.close === "}") frames.pop();
  }

  function hashAndName(i: number, k: number, scope: string): void {
    out.emit(segs[i]!.text, scope + " punctuation.definition.directive.c");
    for (let j = i + 1; j < k; j++) out.emit(segs[j]!.text, scope);
    if (k > i) out.emit(segs[k]!.text, scope);
  }

  /** A segment inside a directive that no rule there scopes (comments, `\` line ends, spaces). */
  function rest(j: number): void {
    const s = segs[j]!;
    if (isComment(s)) {
      const save = out.meta;
      comment(s.text, out, false);
      out.meta = save;
    } else if (s.text === "\\" && segs[j + 1]?.kind === SPACE && segs[j + 1]!.text.startsWith("\n"))
      out.emit(s.text, "constant.character.escape.line-continuation.c");
    else out.emit(s.text);
  }

  /** `#if`'s (and `#elif`'s, `#ifdef`'s) condition. */
  function conditionLine(from: number, end: number): void {
    let ternary = 0;
    let inComment = false;
    for (let j = from; j < end; j++) {
      const s = segs[j]!;
      const t = s.text;
      if (isComment(s)) {
        // a comment ends the line's meta.preprocessor (unless continued)
        const save = out.meta;
        out.meta = meta();
        comment(t, out, false);
        out.meta = save;
        inComment = true;
        continue;
      }
      if (inComment && s.kind === SPACE) {
        const save = out.meta;
        out.meta = meta();
        out.emit(t);
        out.meta = save;
        continue;
      }
      if (s.kind === SPACE) out.emit(t);
      else if (t === "defined" && s.kind !== CHAR) {
        const after = code.slice(off[j + 1]!, Math.min(code.length, off[j + 1]! + 200));
        out.emit(
          t,
          /^(?:\s*$|(?=\s*\(*\s*(?!defined\b)[$A-Z_a-z][$\w]*\b\s*\)*\s*(?:\n|\/\/|\/\*|[:?]|&&|\|\||\\\s*\n)))/.test(
            after,
          )
            ? "keyword.control.directive.conditional.c"
            : "invalid.illegal.macro-name.c",
        );
      } else if (s.type === "string" || s.type === "char")
        cString(
          t,
          s.type === "char" ? "string.quoted.single.c" : "string.quoted.double.c",
          out,
          code,
          off[j + 1]!,
        );
      else if (s.type === "number") cNumber(t, out, ".c");
      else if (isWord(s))
        out.emit(
          t,
          CONSTANTS.has(t) ? "constant.language.c" : "entity.name.function.preprocessor.c",
        );
      else if (t === "(") out.emit(t, "punctuation.section.parens.begin.bracket.round.c");
      else if (t === ")") out.emit(t, "punctuation.section.parens.end.bracket.round.c");
      else if (t === "?") {
        ternary++;
        out.emit(t, "keyword.operator.ternary.c");
      } else if (t === ":" && ternary > 0) {
        ternary--;
        out.emit(t, "keyword.operator.ternary.c");
      } else if (t === "\\") rest(j);
      else cOperator(t, out, ".c");
    }
  }

  /** `#define`'s name, parameters and body (as code, until the line's end). */
  function defineLine(from: number, end: number, own: string): void {
    let j = from;
    while (j < end && segs[j]!.kind === SPACE) out.emit(segs[j++]!.text);
    if (j < end && isWord(segs[j])) {
      out.emit(segs[j]!.text, "entity.name.function.preprocessor.c");
      j++;
      if (j < end && segs[j]!.text === "(") {
        // parameters, when nothing in them is `(` or `\`
        let close = j + 1;
        while (
          close < end &&
          segs[close]!.text !== ")" &&
          segs[close]!.text !== "(" &&
          segs[close]!.text !== "\\"
        )
          close++;
        if (close < end && segs[close]!.text === ")") {
          out.emit("(", "punctuation.definition.parameters.begin.c");
          for (let k = j + 1; k < close; k++) {
            const s = segs[k]!;
            if (isWord(s)) out.emit(s.text, "variable.parameter.preprocessor.c");
            else if (s.text === ",") out.emit(s.text, "punctuation.separator.parameters.c");
            else if (s.text === "...")
              out.emit(
                s.text,
                "ellipses.c punctuation.vararg-ellipses.variable.parameter.preprocessor.c",
              );
            else out.emit(s.text);
          }
          out.emit(")", "punctuation.definition.parameters.end.c");
          j = close + 1;
        }
      }
    }
    // the body: code in the define's own context
    const saveFrames = frames.length;
    frames.push({ kind: K.DBlock, meta: own, outer: own, end: "", close: "\u0000", ternary: 0 });
    define = true;
    const saveSkip = skipTo;
    for (; j < end; j++) {
      out.meta = meta();
      const s = segs[j]!;
      const t = s.text;
      if (s.kind === SPACE) {
        out.space(t);
        continue;
      }
      if (isComment(s)) {
        comment(t, out, false);
        continue;
      }
      if (s.type === "string") cString(t, "string.quoted.double.c", out, code, off[j + 1]!);
      else if (s.type === "char") cString(t, "string.quoted.single.c", out, code, off[j + 1]!);
      else if (s.type === "number") cNumber(t, out, ".c");
      else if (isWord(s)) {
        skipTo = -1;
        word(j);
        if (skipTo >= 0) j = skipTo;
      } else {
        skipTo = -1;
        symbol(j);
        if (skipTo >= 0) j = skipTo;
      }
    }
    skipTo = saveSkip;
    define = false;
    frames.length = saveFrames;
    member = false;
  }

  /** A disabled branch from `from` (after its directive) up to its `#else` / `#elif` / `#endif`. */
  function disabled(from: number, scope: string, ifBranch: boolean): number {
    let depth = 0;
    let j = from;
    // the directive line's end is outside the comment
    while (j < n && segs[j]!.kind === SPACE && !segs[j]!.text.includes("\n"))
      out.emit(segs[j++]!.text);
    for (; j < n; j++) {
      const s = segs[j]!;
      if (s.type === "directive-hash") {
        let k = j + 1;
        while (k < n && segs[k]!.kind === SPACE && inMacro(segs[k]!)) k++;
        const d = segs[k]?.text ?? "";
        if (d === "if" || d === "ifdef" || d === "ifndef") depth++;
        else if (d === "endif" && depth > 0) depth--;
        else if (depth === 0 && (d === "endif" || (ifBranch && (d === "else" || d === "elif"))))
          return j;
      }
      if (s.kind === SPACE) {
        // the spaces before the directive's line are outside the comment
        const nl = s.text.lastIndexOf("\n");
        const after = segs[j + 1];
        if (nl >= 0 && after && after.type === "directive-hash" && closes(j + 1, depth, ifBranch)) {
          out.emit(s.text.slice(0, nl + 1), scope);
          out.emit(s.text.slice(nl + 1));
          continue;
        }
      }
      out.emit(s.text, scope);
    }
    return n;
  }

  function closes(j: number, depth: number, ifBranch: boolean): boolean {
    let k = j + 1;
    while (k < n && segs[k]!.kind === SPACE && inMacro(segs[k]!)) k++;
    const d = segs[k]?.text ?? "";
    return depth === 0 && (d === "endif" || (ifBranch && (d === "else" || d === "elif")));
  }
};

function comment(t: string, out: Emitter, lineStart: boolean): void {
  if (t.startsWith("//")) {
    if (lineStart && (t.startsWith("///") || t.startsWith("//!"))) {
      let k = 2;
      while (t[k] === "/" || t[k] === "!") k++;
      out.emit(
        t.slice(0, k),
        "comment.line.double-slash.documentation.c punctuation.definition.comment.documentation.c",
      );
      cDoc(t.slice(k), "comment.line.double-slash.documentation.c", out, ".c");
      return;
    }
    out.emit("//", "comment.line.double-slash.c punctuation.definition.comment.c");
    out.emit(t.slice(2), "comment.line.double-slash.c");
    return;
  }
  const closed = t.endsWith("*/") && t.length >= 4;
  if (/^\/\*[!*]+(?:\s|$)/.test(t) && !t.startsWith("/**/")) {
    let k = 2;
    while (t[k] === "*" || t[k] === "!") k++;
    const kind = "comment.block.documentation.c";
    out.emit(t.slice(0, k), kind + " punctuation.definition.comment.begin.documentation.c");
    let e = closed ? t.length - 2 : t.length;
    if (closed) while (e > k && (t[e - 1] === "*" || t[e - 1] === "!")) e--;
    cDoc(t.slice(k, e), kind, out, ".c");
    if (closed) out.emit(t.slice(e), kind + " punctuation.definition.comment.end.documentation.c");
    return;
  }
  out.emit("/*", "comment.block.c punctuation.definition.comment.begin.c");
  out.emit(t.slice(2, closed ? -2 : undefined), "comment.block.c");
  if (closed) out.emit("*/", "comment.block.c punctuation.definition.comment.end.c");
}
