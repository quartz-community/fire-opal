// an account
Account := Object clone do(
    balance := 0
    deposit := method(v, balance = balance + v; self)
)
a := Account clone
a deposit(10)
"balance: " print
a balance println
