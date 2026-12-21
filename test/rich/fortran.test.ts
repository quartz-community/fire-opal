// Rich tokens for Fortran (src/rich/fortran.ts): the refinements, the cases they must leave
// alone, that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/fortran-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: units, declarations, types, calls. */
const RICH_PIECES = [
  ...PIECES,
  "subroutine s(a, b)\n",
  "function f(x) result(r)\n",
  "real function g(x)\n",
  "end subroutine s\n",
  "end function\n",
  "end\n",
  "module m\n",
  "program p\n",
  "contains\n",
  "integer, intent(in) :: n\n",
  "real :: x(n), y = 1.0\n",
  "REAL A(N), B\n",
  "type(point) :: p\n",
  "class(shape) :: s\n",
  "type, extends(a) :: b\n",
  "end type\n",
  "type is (t)\n",
  "external f\n",
  "parameter (n = 3)\n",
  "use m, only: a\n",
  "call s(a, n=3)\n",
  "x = sqrt(y) + f(y)\n",
  "p%x",
  "C comment\n",
  "* comment\n",
  "     $ ",
  "      ",
  "&\n",
  "(",
  ")",
  ",",
  "=",
  "::",
  "x",
  "\n",
];

supersetSuite("fortran", RICH_PIECES, corpus("fortran"), 10000);

describe("Fortran refinements", () => {
  const f90 = (code: string) => refined("fortran", code);
  it("calls: `call`, functions of the code, intrinsics; arrays stay plain", () => {
    expect(
      f90(
        "program p\nreal :: a(3), sum(2)\nx = sqrt(y) + g(y) + a(1) + sum(1)\ncall s(a, n=3)\nend\nfunction g(x)\nend function g",
      ),
    ).toEqual([
      "sqrt:function",
      "g:function",
      "s:function",
      "n:parameter",
      "g:function",
      "x:parameter",
      "g:function",
    ]);
    expect(f90("x = unknown(1) + p%x + p%norm()")).toEqual([
      "x:property-access",
      "norm:property-access",
    ]);
  });
  it("units: names, parameters and their declarations, results stay plain", () => {
    expect(
      f90(
        "subroutine s(a, n)\n  integer, intent(in) :: n\n  real :: a(n), t\n  t = a(1) * n\nend subroutine s",
      ),
    ).toEqual([
      "s:function",
      "a:parameter",
      "n:parameter",
      "n:parameter",
      "a:parameter",
      "n:parameter",
      "a:parameter",
      "n:parameter",
      "s:function",
    ]);
  });
  it("types and components", () => {
    expect(
      f90(
        "type, extends(shape) :: circle\n  real :: r, d\nend type circle\ntype(circle) :: c\nclass(shape), pointer :: s",
      ),
    ).toEqual([
      "shape:class-name",
      "circle:class-name",
      "r:property",
      "d:property",
      "circle:class-name",
      "circle:class-name",
      "shape:class-name",
    ]);
  });
  it("leaves alone: fixed-form comments, use lists, parameters' constants, implied loops", () => {
    expect(f90("C     CALL FOO(X)\n*     SQRT(X)\n      CALL BAR\n      END")).toEqual([
      "BAR:function",
    ]);
    expect(
      f90("use m, only: sqrt\nparameter (n = 3)\nx = sqrt(2.0)\nprint *, (a(i), i = 1, n)"),
    ).toEqual([]);
    expect(f90("c = 1\nc(2) = 3")).toEqual([]);
  });
});

describe("Fortran parameter uses", () => {
  const p = (code: string) => params("fortran", code);
  it("in the unit and the procedures it contains, case-insensitively", () => {
    expect(
      p(
        "subroutine s(N)\n  x = n\ncontains\n  subroutine t\n    y = N\n  end subroutine\nend subroutine\nn",
      ),
    ).toBe(
      "subroutine s([N])\n  x = [n]\ncontains\n  subroutine t\n    y = [N]\n  end subroutine\nend subroutine\nn",
    );
  });
  it("a contained procedure's declaration hides it", () => {
    expect(
      p(
        "subroutine s(n)\ncontains\n  subroutine t\n    integer :: n\n    y = n\n  end subroutine\nend subroutine",
      ),
    ).toBe(
      "subroutine s([n])\ncontains\n  subroutine t\n    integer :: n\n    y = n\n  end subroutine\nend subroutine",
    );
  });
});

describe("Fortran: linear time", () => {
  richGrowth("fortran", {
    "nested calls": "x = f(g(",
    "unclosed brackets": "(",
    units: "subroutine s(a)\n  a = 1\nend subroutine\n",
    "nested units": "subroutine s(a)\ncontains\n",
    declarations: "real :: a, b(n), ",
    members: "a%b%c ",
    "fixed form": "C comment\n      X = 1\n",
  });
});
