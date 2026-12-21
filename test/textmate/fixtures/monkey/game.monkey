' Opal's own test text for the Monkey grammar (MIT, Opal contributors)
Strict

#Rem
A block comment, with a nested one:
#If TARGET="html5"
  Print "never"
#End
still a comment
#End

Import mojo
Import brl.databuffer

#If TARGET="glfw" Or TARGET="html5"
#GLFW_WINDOW_WIDTH=640
#Else
#Print "other target"
#End

Const SPEED:Float = 2.5
Global count% = $FF
Global label$ = "~qHello~q~n~tWorld"

Interface Drawable
	Method Draw:Void()
End

Class Player Extends Actor Implements Drawable Final
	Field x#, y#
	Field name:String
	Field alive? = True
	Field items:Int[] = [1, 2, 3]

	Method New(name:String)
		Self.name = name
		Super.New()
	End

	Method Draw:Void()
		DrawText name, x, y
	End Method

	Method Health:Int() Property
		Return 100 Mod 7 Shl 1
	End
End Class

Function Main:Int()
	Local p := New Player("p1")
	Local total:Int = 0
	For Local i:Int = 0 Until 10 Step 2
		If i Mod 2 = 0 And Not p.alive Then Continue
		total += i * 3 / 1.5
	Next
	For Local item:= Eachin p.items
		Print item
	Next
	While total > 0
		total -= 1
	Wend
	Repeat
		total = total | 1 & ~2
	Until total >= 100 Or total <> -1
	Select total
	Case 1, 2
		Print "low"
	Default
		Print label[0..5]
	End Select
	Try
		Throw New Throwable
	Catch ex:Throwable
		Return -1
	End
	Return 0
End Function
