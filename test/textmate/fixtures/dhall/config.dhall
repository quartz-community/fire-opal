-- Opal's own test text for the Dhall grammar (MIT, Opal contributors)
{- A configuration,
   {- with a nested comment -} -}
let Prelude =
      https://prelude.dhall-lang.org/v23.0.0/package.dhall
        sha256:397ef8d5cf55e576eab4359c3ed36e8b8e4c4ac2bf1e46f7a2d5b9c4b0b8a6f1

let utils = ./utils.dhall ? ../shared/utils.dhall ? ~/defaults.dhall

let home = env:HOME as Text

let token = env:"API_TOKEN" ? "none"

let Mode = < Debug | Release : { level : Natural } >

let Config =
      { Type = { name : Text, port : Natural, mode : Mode, `max-conns` : Optional Natural }
      , default = { mode = Mode.Debug, `max-conns` = None Natural }
      }

let greet =
      λ(name : Text) →
        "Hello, ${name}! \"quoted\" \u00e9 \$literal"

let double = \(n : Natural) -> n * 2

let block =
      ''
      Multi-line text with ''${escaped} and ${Natural/show (double 21)}
      and a pair of quotes: '''
      ''

let checks =
      [ assert : Natural/even 4 === True
      , assert : (1 + 2) ≡ 3
      ]

let numbers = { a = +12, b = -3, c = 0x1F, d = 1.5e3, e = -Infinity, f = NaN }

let when = { date = 2024-03-15, time = 12:30:00, stamp = 2024-03-15T12:30:00Z }

let merged = { a = 1 } // { b = True } /\ { c = "x" } ∧ { d = 2 } ⫽ { e = 3 }

let Both = { x : Bool } //\\ { y : Text }

let render =
      λ(m : Mode) →
        merge { Debug = "debug", Release = λ(r : { level : Natural }) → "release" } m

let items = List/map Natural Text Natural/show [ 1, 2, 3 ] # ([] : List Text)

in  Config::{ name = "service", port = 8080 } with mode = Mode.Release { level = 2 }
  ∀(a : Type) → a
  if True && False || True then toMap { k = 1 } else Some 1
