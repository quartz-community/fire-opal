' Opal's own test text for the Xojo grammar (MIT, Opal contributors)
// A class with a few members
Protected Class Inventory Inherits Collection Implements Countable
	Private mItems() As String
	Const kMaxItems As Integer = &hFF

	Sub Constructor(name As String, Optional count As Integer = 10)
		Super.Constructor
		Var total As Double = 1.5e3 + .25
		Dim flags As UInt8 = &b1010 Or &o17
		Var tint As Color = &cFF000000
		Var tab As String = &u09
		Var greeting As String = "He said ""hello"" twice"
		REM an old-style comment
		Me.Add(name)
	End Sub

	Function Count() As Integer
		Return mItems.LastIndex + 1 Mod 3
	End Function

	Event Changed(index As Integer)

	Sub Process(values() As Double, ByRef result As Dictionary)
		For Each v As Double In values
			If v > 0 And Not (v = 3) Then
				result.Value(v) = v ^ 2 \ 1
			ElseIf v <= -1 Then
				Continue
			Else
				Exit For
			End If
		Next
		For i As Integer = 10 DownTo 1 Step 2
			System.DebugLog(i.ToString)
		Next
		While result.KeyCount < 5
			result.Value(result.KeyCount) = Nil
		Wend
		Do
			Var x As New Dictionary
		Loop Until True
		Select Case result
		Case IsA Dictionary
			Raise New UnsupportedOperationException
		Case Else
			RaiseEvent Changed(0)
		End Select
		Try
			AddHandler Timer1.Action, AddressOf HandleTimer
		Catch err As RuntimeException
			System.DebugLog(err.Message)
		Finally
			Return
		End Try
	End Sub

	#If TargetWindows Then
		Declare Function GetTickCount Lib "kernel32" () As Integer
	#ElseIf DebugBuild
		#Pragma BackgroundTasks False
	#EndIf
End Class
