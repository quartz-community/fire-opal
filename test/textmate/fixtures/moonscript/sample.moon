-- a class
class Thing
  new: (@name) =>
  greet: => print "hello #{@name}"

things = [Thing n for n in *{"a", "b"}]
for t in *things
  t\greet!
