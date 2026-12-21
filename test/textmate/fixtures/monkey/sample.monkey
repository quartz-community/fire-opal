Strict
' a simple app
Import mojo

Class MyApp Extends App
    Field x:Float = 0.0
    Method OnUpdate:Int()
        x += 1.5
        Return 0
    End
End

Function Main:Int()
    New MyApp
    Return 0
End
