// a simple interface
[Exposed=Window]
interface Greeter {
  constructor(DOMString name);
  readonly attribute DOMString name;
  Promise<undefined> greet(optional long times = 1);
};
dictionary Options {
  boolean loud = false;
};
