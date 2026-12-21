# count connections
global conns: table[addr] of count &default=0;

event connection_established(c: connection)
    {
    ++conns[c$id$orig_h];
    if ( conns[c$id$orig_h] > 100 )
        print fmt("busy host %s", c$id$orig_h);
    }
