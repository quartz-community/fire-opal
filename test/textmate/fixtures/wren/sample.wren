// a counter
class Counter {
  construct new(start) {
    _count = start
  }
  increment() { _count = _count + 1 }
  count { _count }
}
var c = Counter.new(1)
c.increment()
System.print("count: %(c.count)")
