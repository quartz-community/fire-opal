#Requires AutoHotkey v2.0
#SingleInstance Force
#Include <JSON>
#Include %A_ScriptDir%\lib\helpers.ahk
; Opal's own sample (MIT): AutoHotkey v2 syntax, after the v2 documentation
; (https://www.autohotkey.com/docs/v2/).

/*
A block comment.
MsgBox "not code"
*/

;@Ahk2Exe-SetVersion 1.2.3

global Counter := 0
static_text := 'single quotes with "double" inside'
escaped := "Tab`tNewline`nQuote`" and backtick ``"
hex := 0xFF, float := 3.14, sci := 1.5e3, neg := -42

; hotkeys
^!a::MsgBox "You pressed Ctrl+Alt+A"
#n::Run "notepad.exe"
~LButton & RButton::
{
    ToolTip "Both buttons"
    SetTimer () => ToolTip(), -1000
}
Numpad0 up::Send "{Enter}"
F1::
{
    static presses := 0
    presses += 1
    MsgBox Format("Pressed {1} times", presses)
}

; hotstrings
::btw::by the way
:*:ahk::AutoHotkey  ; a comment after the replacement
:X:now::MsgBox FormatTime(, "HH:mm")
::sig::
(
Best regards,
Me
)

#HotIf WinActive("ahk_exe notepad.exe")
^s::SaveAll()
#HotIf

; continuation section in a string
query := "
(
SELECT *
FROM "table"
WHERE id = 1
)"

items := [1, 2, 3]
settings := Map("width", 800, "height", 600)
point := {x: 10, y: 20}
name := "World"
varName := "name"
MsgBox "Hello, " %varName% "!"
MsgBox point.x . ", " . point.y

Greet(who, greeting := "Hello", &result?, extras*) {
    result := greeting ", " who
    for index, value in extras
        result .= " " value
    return result
}

Square(x) => x * x

class Animal {
    static Count := 0
    name := ""

    __New(name) {
        this.name := name
        Animal.Count++
    }

    Speak() {
        throw Error("Not implemented")
    }

    Name {
        get => this.name
        set => this.name := value
    }

    Item[index] {
        get {
            return this.items[index]
        }
    }
}

class Dog extends Animal {
    Speak() => "Woof"
}

Loop 3 {
    if (A_Index = 2)
        continue
    else if A_Index > 2 && !IsSet(Counter)
        break
}

Loop Files A_Desktop "\*.txt", "R"
    total += FileGetSize(A_LoopFileFullPath)

try {
    result := Greet("you", , &out)
} catch ValueError as err {
    MsgBox err.Message
} finally {
    Counter := 0
}

switch Counter {
    case 0, 1:
        MsgBox "small"
    default:
        MsgBox "large"
}

while Counter < 10 && not (Counter is Integer = false)
    Counter++

Retry:
if FileExist("lock") {
    Sleep 100
    goto Retry
}
ExitApp
