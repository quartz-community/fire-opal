// Rich tokens for Perl: what Prism's Perl grammar leaves as plain text (it colours variables,
// `sub`'s names, strings, regexes and a few keywords, but no calls).
//
//   helper($x), Foo::bar($x)         helper, bar: function (a call: a name before `(`)
//   $obj->method, $obj->m(1)         method, m: function (a method's call, with or without `(`)
//   push @a, $x;  my $n = shift;     push, shift: function (Perl's builtin functions)
//   croak "bad", ok $x, 'name'       croak, ok: function (a name before a value: a call)
//   Foo::Bar->new, package Foo::Bar  Foo, Bar: class-name (a class invocant, a package)
//   $x isa Foo                       Foo: class-name
//
// Hash keys (`$h{key}`, `key => …`, `-key`), labels, filehandles (`print STDERR …`), constants,
// `use`/`no`/`require`'s modules, a call's package (`Foo::` in `Foo::bar(…)`), heredocs' text
// and the data after `__END__`/`__DATA__` stay plain.
//
// One pass over the units. A qualified name (`A::B::c`) is read whole at its first segment;
// every other lookahead is the next units: linear.
import type { TokenStream } from "../core/token";
import {
  asciiIdentifiers,
  glued,
  ID,
  identifier,
  isKeyword,
  isPunct,
  isText,
  isWord,
  type Lexicon,
  refiner,
  TOKEN,
  TokenKind,
  tokenOf,
  tokenText,
  type Unit,
} from "./engine";

const LEXICON: Lexicon = {
  ascii: asciiIdentifiers(),
  hash: false,
  // (POD's comments span lines: `Space` keeps their line breaks)
  tokens: {
    comment: TokenKind.Space,
  },
};

/** Perl's builtin functions that Prism leaves plain (perlfunc; `print`, `die`, … are keywords). */
const BUILTINS = new Set(
  (
    "abs accept alarm atan2 bind binmode bless caller chdir chmod chomp chop chown chr chroot " +
    "close closedir connect cos crypt dbmclose dbmopen defined each eof exec exists exit exp " +
    "fc fcntl fileno flock fork getc getlogin getpeername getpgrp getppid getpriority glob " +
    "gmtime grep hex index int ioctl join keys kill lc lcfirst length link listen localtime " +
    "log lstat map mkdir msgctl msgget msgrcv msgsnd oct open opendir ord pack pipe pop pos " +
    "printf prototype push quotemeta rand read readdir readline readlink readpipe recv ref " +
    "rename reverse rewinddir rindex rmdir scalar seek seekdir select semctl semget semop send " +
    "setpgrp setpriority shift shutdown sin sleep socket socketpair sort splice split sprintf " +
    "sqrt srand stat substr symlink syscall sysopen sysread sysseek system syswrite tell " +
    "telldir tie tied time times truncate uc ucfirst umask unlink unpack unshift untie utime " +
    "values vec wait waitpid wantarray warn"
  ).split(" "),
);

/** Names that are no calls before a value or `(`: newer Perl's and modules' syntax. */
const SYNTAX = new Set(
  "try catch finally defer class method field role async await ADJUST no isa".split(" "),
);

/** The token types that are a value (a call's argument after a name: `croak "x"`, `ok $x`). */
function value(u: Unit | undefined): boolean {
  if (u === undefined || u.kind !== TOKEN || u.nl) return false;
  const t = u.type;
  return t === "variable" || t === "string" || t === "number" || t === "v-string";
}

/** The units of `::` (two `:` punctuation tokens, touching) at `i`. */
function colons(units: Unit[], i: number): boolean {
  const a = units[i];
  const b = units[i + 1];
  return isPunct(a, ":") && isPunct(b, ":") && a!.at + 1 === b!.at && !b!.nl;
}

/** Whether an identifier unit is a builtin's name (no slicing for most names). */
function builtin(u: Unit, host: TokenStream): boolean {
  const len = u.end - u.offset;
  if (len < 2 || len > 10) return false;
  const c = (host[u.at] as string).charCodeAt(u.offset);
  if (c < 0x61 || c > 0x7a) return false;
  return BUILTINS.has(identifier(u, host));
}

function syntax(u: Unit, host: TokenStream): boolean {
  const len = u.end - u.offset;
  return len >= 2 && len <= 7 && SYNTAX.has(identifier(u, host));
}

/** Whether a text has a line that is this text (not its first line). */
function hasLine(text: string, line: string): boolean {
  for (let k = text.indexOf("\n" + line); k >= 0; k = text.indexOf("\n" + line, k + 1)) {
    const end = k + 1 + line.length;
    if (end === text.length || text.charCodeAt(end) === 0x0a || text.charCodeAt(end) === 0x0d)
      return true;
  }
  return false;
}

/** A heredoc's terminator after `<<` (`<<EOF`, `<<"EOF"`, `<<~'EOF'`), or undefined. */
function terminator(units: Unit[], i: number, host: TokenStream): string | undefined {
  let k = i + 1;
  let u = units[k];
  if (u !== undefined && u.kind !== ID && u.text === "~" && !u.nl) u = units[++k];
  if (u === undefined || u.nl) return undefined;
  if (u.kind === ID) {
    // `<<EOF`: the name touches the `<<`
    if (u.offset !== 0 || units[i]!.at + 1 !== u.at) return undefined;
    return identifier(u, host);
  }
  if (u.kind === TOKEN && u.type === "string") {
    const s = tokenText(tokenOf(u, host));
    if (s.length < 2) return undefined;
    const q = s.charCodeAt(0);
    if (q !== 0x22 && q !== 0x27) return undefined;
    return s.slice(1, -1);
  }
  return undefined;
}

function classify(units: Unit[], _partner: Int32Array, host: TokenStream): void {
  const n = units.length;
  /** Heredocs whose text starts on the next line, and the one being skipped. */
  const heredocs: string[] = [];
  let skipping: string | undefined;
  let prev: Unit | undefined;

  for (let i = 0; i < n; i++) {
    const u = units[i]!;

    // ---- heredocs' text: the lines up to the one that is its terminator
    if (u.nl && skipping === undefined && heredocs.length > 0) skipping = heredocs.shift();
    if (skipping !== undefined) {
      if (u.nl) {
        // the line's text (its units', to the terminator's length): the terminator ends it
        let text = "";
        let k = i;
        while (
          k < n &&
          (k === i || !units[k]!.nl) &&
          text.length <= skipping.length &&
          k - i <= skipping.length
        ) {
          const w = units[k]!;
          text += w.kind === ID ? identifier(w, host) : w.text;
          k++;
        }
        if (text === skipping && (k >= n || units[k]!.nl)) {
          skipping = heredocs.length > 0 ? heredocs.shift() : undefined;
          i = k - 1;
          prev = units[i];
          continue;
        }
      }
      if (u.kind === TOKEN && u.text.length > skipping.length && hasLine(u.text, skipping))
        // (a quote in the heredoc's text started a string (or a regex) that ends after the
        // terminator: the code goes on after it)
        skipping = heredocs.length > 0 ? heredocs.shift() : undefined;
      prev = u;
      continue;
    }

    if (u.kind !== ID) {
      if (u.kind === TOKEN && u.type === "operator" && u.text === "<<") {
        const name = terminator(units, i, host);
        if (name !== undefined) heredocs.push(name);
      }
      prev = u;
      continue;
    }
    // `__END__`, `__DATA__`: the rest is data
    if ((u.nl || i === 0) && (isWord(u, host, "__END__") || isWord(u, host, "__DATA__"))) return;

    // ---- a name, maybe qualified: its segments `i` to `last`
    let last = i;
    while (colons(units, last + 1) && units[last + 3]?.kind === ID && !units[last + 3]!.nl)
      last += 3;
    const next = units[last + 1];
    const qualified = last > i;
    let cls: string | undefined;
    /** The class of every segment (else only the last one's). */
    let all = false;
    if (glued(u, host) || glued(units[last]!, host) || (qualified && colons(units, last + 1))) {
      // a piece of a name, a name ending in `::`
    } else if (isText(prev, "->")) {
      // a method
      cls = "function";
    } else if (isKeyword(prev, "package")) {
      cls = "class-name";
      all = true;
    } else if (
      isKeyword(prev, "use") ||
      isKeyword(prev, "require") ||
      (prev !== undefined && prev.kind === ID && syntax(prev, host)) ||
      isText(next, "=>") ||
      (isPunct(prev, "{") && isPunct(next, "}")) ||
      (isText(prev, "-") && prev!.at + 1 === u.at && u.offset === 0 && !isPunct(next, "("))
    ) {
      // a module, a hash key, `-key`; after `no`, `class`, …: plain (`isa`'s type below)
      if (prev !== undefined && prev.kind === ID && isWord(prev, host, "isa")) {
        cls = "class-name";
        all = true;
      }
    } else if (last === i + 3 && isWord(u, host, "CORE") && builtin(units[last]!, host)) {
      // `CORE::length $s`
      cls = "function";
    } else if (!qualified && syntax(u, host)) {
      // `try`, `catch`, `class`: no calls
    } else if (isPunct(next, "(") && !next!.nl) {
      cls = "function";
    } else if (
      isText(next, "->") &&
      (units[last + 2]?.kind === ID || units[last + 2]?.type === "variable") &&
      !(!qualified && builtin(u, host))
    ) {
      // a class invocant: `Foo->new`, `Foo->$m` (`shift->m` is a call's, `LIST->[0]` a constant's)
      cls = "class-name";
      all = true;
    } else if (!qualified && builtin(u, host)) {
      cls = "function";
    } else if (
      (value(next) ||
        (next !== undefined &&
          next.kind === ID &&
          !next.nl &&
          (builtin(next, host) || (isPunct(units[last + 2], "(") && !units[last + 2]!.nl)))) &&
      !isKeyword(prev, "print") &&
      !isKeyword(prev, "say") &&
      !(prev !== undefined && prev.kind === ID && builtin(prev, host))
    ) {
      // `croak "x"`, `ok $x`, `croak join …`: a call (not `print STDERR $x`'s or `printf FH
      // "…"`'s filehandle)
      cls = "function";
    }
    if (cls !== undefined) {
      if (all) for (let k = i; k <= last; k += 3) units[k]!.cls = cls;
      else units[last]!.cls = cls;
    }
    prev = units[last]!;
    i = last;
  }
}

export const perl = refiner(LEXICON, classify);
