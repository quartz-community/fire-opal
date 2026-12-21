// Rich tokens for Clojure (src/rich/lisp.ts): the refinements, the cases they must leave alone,
// that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/clojure-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: defn, fn, binding vectors, metadata, quotes. */
const RICH_PIECES = [
  ...PIECES,
  "(defn f [a b] ",
  '(defn f "doc" ([x] ',
  "(fn [x] ",
  "(fn self [x] ",
  "#(f % ",
  "(let [x 1 y ",
  "(for [x xs :let [y x] :when ",
  "[{:keys [a b] :as m} & more] ",
  "(defrecord R [a b] P (m [this] ",
  "(reify P (m [this x] ",
  "(defprotocol P (m [this]) ",
  "(catch Exception e ",
  "(case x (a b) 1 ",
  "^String ",
  "^:private ",
  "#^long ",
  "#?(:clj ",
  "#?@(:cljs [",
  "#_(x) ",
  "'(a b) ",
  "`(a ~b ~@c) ",
  "@x ",
  "(@f x) ",
  "java.util.Date ",
  "Math/PI ",
  "\\( ",
  "\\; ",
  "x ",
  "(",
  ")",
  "[",
  "]",
  " ",
  "\n",
];

supersetSuite("clojure", RICH_PIECES, corpus("clojure"), 10000);

describe("Clojure refinements", () => {
  const clj = (code: string) => refined("clojure", code);
  const p = (code: string) => params("clojure", code);
  it("defn: its name, parameters (destructured too) and their uses", () => {
    expect(clj("(defn add [a b] (+ a b))")).toEqual([
      "add:function",
      "a:parameter",
      "b:parameter",
      "a:parameter",
      "b:parameter",
    ]);
    expect(p('(defn f "doc" {:k 1} ([x] x) ([x y] (g x y)))')).toBe(
      '(defn f "doc" {:k 1} ([[x]] [x]) ([[x] [y]] (g [x] [y])))',
    );
    expect(p("(defn f [{:keys [a b] :or {a 1} :as m} [c & more]] (g a b m c more))")).toBe(
      "(defn f [{:keys [[a] [b]] :or {a 1} :as [m]} [[c] & [more]]] (g [a] [b] [m] [c] [more]))",
    );
    expect(p("(fn [x] (inc x))")).toBe("(fn [[x]] (inc [x]))");
    expect(p("(defmethod area :circle [c] (* c c))")).toBe(
      "(defmethod area :circle [[c]] (* [c] [c]))",
    );
  });
  it("types: hints and class names", () => {
    expect(clj("(defn ^String f [^long n] (instance? java.util.Date n))")).toEqual([
      "String:class-name",
      "f:function",
      "long:class-name",
      "n:parameter",
      "java.util.Date:class-name",
      "n:parameter",
    ]);
    expect(clj("(defrecord Point [x y] Shape (area [this] (* x y)))")).toEqual([
      "Point:class-name",
      "Shape:class-name",
      "this:parameter",
    ]);
    expect(clj("(try (f) (catch Exception e (g e)))")).toEqual(["Exception:class-name"]);
  });
  it("leaves alone: locals, quoted data, metadata keywords, namespaces' names", () => {
    expect(p("(defn f [x] (let [x (g x)] x) x)")).toBe("(defn f [[x]] (let [x (g [x])] x) [x])");
    expect(p("(defn f [x] (for [x xs :let [y x]] y) x)")).toBe(
      "(defn f [[x]] (for [x xs :let [y x]] y) [x])",
    );
    expect(p("(defn f [x] '(x) `(x ~x))")).toBe("(defn f [[x]] '(x) `(x ~[x]))");
    expect(clj("(def ^:private x 1) (ns a.b (:require [c.d :as e]))")).toEqual([]);
    expect(clj("Math/PI clojure.string/join")).toEqual([]);
    // (a `case`'s constants, not its default)
    expect(p("(defn f [x] (case x x 1 (g x)))")).toBe("(defn f [[x]] (case [x] x 1 (g [x])))");
  });
  it("reader conditionals and `#_`", () => {
    expect(clj("(deftype T [a] #?@(:cljs [Object (toString [this] a)]))")).toEqual([
      "T:class-name",
      "Object:class-name",
      "this:parameter",
    ]);
    expect(p("(defn f #_[y] [x] x)")).toBe("(defn f #_[y] [[x]] [x])");
  });
});

describe("Clojure rich tokens: linear time", () => {
  richGrowth("clojure", {
    "nested calls": "(f (g ",
    "unclosed brackets": "[",
    defns: "(defn f [a] (fn [b] (+ a b ",
    bindings: "(let [x (let [y ",
    destructuring: "(fn [{:keys [a] :as {:keys [",
    quotes: "'(a `(b ~(c ",
    "parameter uses": "(defn f [x] (g x x)) ",
  });
});
