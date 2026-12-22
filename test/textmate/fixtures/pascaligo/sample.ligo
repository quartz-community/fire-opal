// a counter
type storage is int

type parameter is
  Increment of int
| Decrement of int

function main (const action : parameter; const store : storage) : list (operation) * storage is
  ((nil : list (operation)),
   case action of [
     Increment (n) -> store + n
   | Decrement (n) -> store - n
   ])
