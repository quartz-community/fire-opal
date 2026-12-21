grammar Expr;

// parser rules
prog : stat+ EOF ;
stat : expr NEWLINE        # printExpr
     | ID '=' expr NEWLINE # assign
     ;
expr : expr ('*'|'/') expr
     | INT
     | '(' expr ')'
     ;

/* lexer rules */
ID      : [a-zA-Z]+ ;
INT     : [0-9]+ ;
NEWLINE : '\r'? '\n' ;
WS      : [ \t]+ -> skip ;
