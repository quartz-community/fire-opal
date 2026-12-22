/ trades table
trade:([] sym:`IBM`MSFT`IBM; price:101.5 42.1 102.0; size:100 200 150)
select avg price by sym from trade where size > 100
f:{[x;y] x + y * 2}
f[3;4]
"a string"
