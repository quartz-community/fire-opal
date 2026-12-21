;~ say hello
#include <MsgBoxConstants.au3>
Global $sName = "World"
Local $iCount = 3
Func SayHello($sWho)
    For $i = 1 To $iCount
        MsgBox($MB_OK, "Hello", "Hello, " & $sWho & "!")
    Next
    Return True
EndFunc
SayHello($sName)
