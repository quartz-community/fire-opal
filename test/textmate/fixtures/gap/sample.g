# symmetric group
G := SymmetricGroup(4);;
Size(G);
f := function(n)
    local i, s;
    s := 0;
    for i in [1..n] do
        s := s + i;
    od;
    return s;
end;
Print(f(10), "\n");
