# square the evens
square = (x) -> x * x
evens = [1 to 10] |> filter (% 2 == 0)
result = map square, evens
console.log "result: #{result}"
