; window demo
Procedure.i Add(a.i, b.i)
  ProcedureReturn a + b
EndProcedure

Define result.i = Add(2, 3)
If OpenWindow(0, 100, 100, 300, 200, "Hello")
  Debug "Result: " + Str(result)
EndIf
