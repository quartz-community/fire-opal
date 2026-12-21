% factorial
declare
fun {Fact N}
   if N == 0 then 1 else N * {Fact N-1} end
end
{Browse {Fact 10}}
local X Y in
   X = "a string"
   Y = [1 2 3]
end
