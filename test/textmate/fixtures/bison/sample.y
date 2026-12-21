%{
#include <stdio.h>
int yylex(void);
%}
%token NUM
%left '+' '-'
%%
/* grammar */
expr : expr '+' expr { $$ = $1 + $3; }
     | NUM
     ;
%%
int main(void) { return yyparse(); }
