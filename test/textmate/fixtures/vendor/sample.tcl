# a procedure
proc greet {name {greeting "Hello"}} {
    set msg "$greeting, $name!"
    puts $msg
    return [string length $msg]
}
foreach item {a b c} {
    if {$item eq "b"} { continue }
    greet $item
}
array set colors {red #f00 green #0f0}
