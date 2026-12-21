\\ Test text written for Opal (MIT): a few GP functions.
\p 50
/* the sum of the primes up to n */
sumprimes(n) = my(s = 0); forprime(p = 2, n, s += p); s;

collatz(n, steps = 0) =
{
  while (n != 1,
    if (n % 2 == 0, n \= 2, n = 3*n + 1);
    steps++);
  return(steps);
}

sq = x -> x^2;
add = (a, b) -> a + b;
v = vector(10, i, sq(i));
M = [1, 2; 3, 4];
print("det = ", matdet(M), "\n");
E = ellinit([0, 0, 0, -1, 0]);
E.disc
f = Mod(3, 7)^-1;
for (k = 1, 5, if (isprime(2^k - 1), print1(k, " "), next));
x = 1.5e-3 + 0x1F - 0b101 + Pi * I;
%3 + %
iferr(1/0, err, print("error: ", err));
