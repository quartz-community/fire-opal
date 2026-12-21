class
    ACCOUNT
create
    make
feature -- Access
    balance: INTEGER
    make
        do
            balance := 0
        end
    deposit (sum: INTEGER)
        require
            positive: sum > 0
        do
            balance := balance + sum
        end
end
