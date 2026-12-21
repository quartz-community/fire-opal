' main entry
sub Main()
    screen = CreateObject("roSGScreen")
    m.port = CreateObject("roMessagePort")
    count% = 10
    if count% > 5 and not done then
        print "big"
    end if
    for each item in [1, 2, 3]
        print item
    end for
end sub
