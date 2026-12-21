// Rich tokens for Perl (src/rich/perl.ts): the refinements, the cases they must leave alone, that
// they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/perl-pieces";
import { refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: calls, methods, packages, heredocs. */
const RICH_PIECES = [
  ...PIECES,
  "foo(",
  "Foo::Bar",
  "Foo::bar(",
  "::",
  "->",
  "$o->m",
  "Foo->new",
  "package ",
  "use ",
  "no ",
  " isa ",
  "push @a, ",
  "shift",
  "croak ",
  "print STDERR ",
  "printf FH ",
  "=>",
  "{key}",
  "-key",
  "<<",
  "<<EOF",
  '<<"EOF"',
  "<<~'EOF'",
  "\nEOF\n",
  "EOF",
  "\n__END__\n",
  "__DATA__",
  "CORE::",
  "$x",
  '"s"',
  "\n",
  " ",
  "é",
];

supersetSuite("perl", RICH_PIECES, corpus("perl"), 10000);

describe("Perl refinements", () => {
  const r = (code: string) => refined("perl", code);
  it("calls: a name before `(`, qualified ones' last segment, builtins, a name before a value", () => {
    expect(r("helper($x); Foo::Bar::baz(1);")).toEqual(["helper:function", "baz:function"]);
    expect(r("push @a, shift; my $n = scalar @a; my @k = sort keys %h;")).toEqual([
      "push:function",
      "shift:function",
      "scalar:function",
      "sort:function",
      "keys:function",
    ]);
    expect(r('croak "bad" unless defined $x; ok $y, "name"; carp sprintf "x";')).toEqual([
      "croak:function",
      "defined:function",
      "ok:function",
      "carp:function",
      "sprintf:function",
    ]);
    expect(r("my $l = CORE::length $s; my $p = -pi();")).toEqual([
      "length:function",
      "pi:function",
    ]);
  });
  it("methods, class invocants, packages, `isa`", () => {
    expect(r("my $o = Foo::Bar->new(a => 1); $o->greet; $o->SUPER::init(@_);")).toEqual([
      "Foo:class-name",
      "Bar:class-name",
      "new:function",
      "greet:function",
      "init:function",
    ]);
    expect(r("package My::App;\nif ($o isa Foo) {}")).toEqual([
      "My:class-name",
      "App:class-name",
      "Foo:class-name",
    ]);
    // (`shift->m` is a builtin's call; `LIST->[0]` a constant's element)
    expect(r("my $s = shift->name; my $x = LIST->[0];")).toEqual([
      "shift:function",
      "name:function",
    ]);
  });
  it("leaves alone: hash keys, labels, filehandles, modules, constants, a call's package", () => {
    expect(r("my %h = (key => 1, -opt => 2); $h{name} = $h->{other}{deep};")).toEqual([]);
    expect(r("LINE: while (<STDIN>) { next LINE if $x; }")).toEqual([]);
    expect(r('print STDERR $x; printf OUT "%d", $n; close FH or die;')).toEqual([
      "printf:function",
      "close:function",
    ]);
    expect(r("use strict;\nuse POSIX qw(floor);\nno warnings 'once';\nrequire Foo::Bar;")).toEqual(
      [],
    );
    expect(r("my $x = MAX + PI;\ntry { f() } catch ($e) { }")).toEqual(["f:function"]);
  });
  it("leaves alone: heredocs' text and what follows `__END__`", () => {
    expect(r('print <<"EOF";\nhello $name, croak "x"\nEOF\nfoo($x);')).toEqual(["foo:function"]);
    expect(r("print <<~EOT, <<'.';\n  a f($x)\n  EOT\ng($y)\n.\nh(1);")).toEqual(["h:function"]);
    expect(r('foo(1);\n__END__\nbar "x"\n')).toEqual(["foo:function"]);
  });
});

describe("Perl: linear time", () => {
  richGrowth("perl", {
    calls: "f(g(",
    "qualified names": "A::B::C::",
    methods: "$o->m->n ",
    "builtins and values": 'croak "x"; push @a, shift; ',
    heredocs: "print <<EOF;\nf($x)\n",
    "unterminated heredoc": "print <<EOF;\n",
  });
});
