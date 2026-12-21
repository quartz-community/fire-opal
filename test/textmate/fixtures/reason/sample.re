/* a module */
module Greeting = {
  let hello = (name: string): string => "Hello, " ++ name;
};

type shape =
  | Circle(float)
  | Rect(float, float);

let area = s =>
  switch (s) {
  | Circle(r) => 3.14 *. r *. r
  | Rect(w, h) => w *. h
  };

Js.log(Greeting.hello("world"));
