// a group
G := SymmetricGroup(5);
print Order(G);
f := function(n)
    if n le 1 then
        return 1;
    end if;
    return n * f(n - 1);
end function;
f(6);
