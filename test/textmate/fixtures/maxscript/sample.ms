-- make a row of boxes
for i = 1 to 5 do
(
    b = box length:10 width:10 height:(i * 5)
    b.pos = [i * 20, 0, 0]
    b.name = "Box_" + i as string
)
fn double x = x * 2
print (double 21)
