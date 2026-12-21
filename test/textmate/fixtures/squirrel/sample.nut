// a class
class Counter {
    count = 0;
    constructor(start) { count = start; }
    function inc() { return ++count; }
}
local c = Counter(5);
print("count: " + c.inc() + "\n");
