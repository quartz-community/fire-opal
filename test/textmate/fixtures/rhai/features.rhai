//! Rhai language features (Opal's own sample, MIT), after the examples of the Rhai book.
// A line comment.
/* A block comment /* nested */ still a comment. */

/// Doc comment for a function.
fn add(x, y) {
    x + y
}

private fn helper(list) {
    let total = 0;
    for item in list {
        total += item;
    }
    total
}

fn get_value() {
    this.value
}

const MAX_SIZE = 1_000;
let x = 42;
let y = 0x1F + 0o17 + 0b1010 + 1_234;
let pi = 3.14159;
let e = 1.5e-3;
let flag = true && !false;
let ch = 'a';
let nl = '\n';
let s = "Hello, World!\n\t\"quoted\" ❤ \x41";
let multi = "This is a \
             continued string";
let name = "Rhai";
let greeting = `Hello, ${name}! 1 + 1 = ${1 + 1}.
And a second line, ${if x > 1 { "big" } else { "small" }}.`;

let arr = [1, 2, 3, "four", 5.0];
arr.push(6);
arr += [7, 8];
let len = arr.len();
let first = arr[0];
let maybe = arr?[10] ?? 0;

let map = #{
    a: 1,
    "b c": 2,
    nested: #{ d: [true, ()] },
};
map.a = 100;
print(map.nested?.d);

if x > 10 {
    print("big");
} else if x > 5 {
    print(`medium: ${x}`);
} else {
    debug("small");
}

let kind = switch x {
    0 => "zero",
    1 | 2 | 3 => "small",
    4..10 => "medium",
    10..=99 if x % 2 == 0 => "even",
    _ => "large",
};

while x > 0 {
    x -= 1;
    if x == 5 { continue; }
    if x == 2 { break; }
}

loop {
    x += 1;
    if x >= 10 { break x * 2; }
}

do {
    x -= 2;
} until x <= 0;

for (value, index) in arr {
    print(`${index}: ${value}`);
}

for n in range(0, 10, 2) {
    print(n ** 2);
}

let r = 1..=5;
if 3 in r && 9 !in r { print("in range"); }

let f = |a, b| a * b + x;
let g = || 42;
let h = Fn("add");
print(h.call(1, 2));
let curried = f.curry(2);
print(type_of(curried));
print(is_def_var("x") && is_def_fn("add", 2));

try {
    throw "something went wrong";
} catch (err) {
    print(`Caught: ${err}`);
}

import "utils" as utils;
let result = utils::compute(x, y);
let max = math::max(1, 2);
export const VERSION = "1.0";
export let config as cfg;

let bits = (x << 2) | (y >> 1) & 0xff ^ 3;
x <<= 1;
let ok = x != y && x <= y || x >= y;
eval("print(42)");
global::MAX_SIZE;
