! a word that squares
USING: kernel math prettyprint sequences ;
IN: demo

: square ( n -- n^2 ) dup * ;

{ 1 2 3 } [ square ] map .
"hello" print
