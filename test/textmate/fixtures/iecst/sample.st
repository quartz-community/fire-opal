(* motor control *)
FUNCTION_BLOCK FB_Motor
VAR_INPUT
    bStart : BOOL;
    rSpeed : REAL := 0.0;
END_VAR
VAR
    tDelay : TON;
END_VAR
IF bStart AND NOT bFault THEN
    tDelay(IN := TRUE, PT := T#2S);
    rSpeed := 1500.0; // rpm
END_IF;
END_FUNCTION_BLOCK
