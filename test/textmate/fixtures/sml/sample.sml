(* list length *)
fun length [] = 0
  | length (_ :: xs) = 1 + length xs

val xs = [1, 2, 3]
val n = length xs
structure S = struct val name = "demo" end
