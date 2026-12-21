#!/usr/bin/env qore
%new-style
# a class
class Greeter {
    private { string name; }
    constructor(string n) { name = n; }
    string greet() { return sprintf("Hello, %s!", name); }
}
Greeter g("world");
printf("%s\n", g.greet());
