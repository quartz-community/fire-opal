%dw 2.0
output application/json
// map the orders
var rate = 1.1
fun total(items) = sum(items map $.price)
---
{
  orders: payload.orders map (o) -> {
    id: o.id as Number,
    total: total(o.items) * rate
  }
}
