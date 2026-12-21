% Opal's own test text for the LilyPond grammar (MIT, Opal contributors)
\version "2.24.0"
\include "english.ly"

%{
  A two-voice minuet sketch,
  with lyrics and some Scheme.
%}

\header {
  title = "Minuet"
  composer = "Anon."
  tagline = ##f
}

#(set-global-staff-size 18)
#(define (average a b c) (/ (+ a b c) 3))

melody = \relative c'' {
  \clef treble
  \key g \major
  \time 3/4
  \tempo "Allegretto" 4 = 120
  \partial 4 d4 |
  g,8( a b c d4) e8-. fis-> g4\fermata |
  <c e g>2.~ <c e g>4 r r |
  bes'16[ as g f] es4-- d^\markup { \italic "dolce" } |
  \tuplet 3/2 { c8 d e } f2\p\< g4\! |
  \repeat volta 2 { a4 b c | }
  \alternative { { d2. } { e2 R2.*2 } }
  \bar "|."
}

words = \lyricmode {
  Hap -- py birth -- day __ to you
}

\score {
  <<
    \new Staff = "upper" \with { instrumentName = "Violin" } {
      \override Staff.TimeSignature.color = #red
      \set Staff.midiInstrument = #"violin"
      \once \override Stem.direction = #UP
      \melody
    }
    \new Lyrics \lyricsto "upper" \words
    \new Staff {
      \clef bass
      \override Score.Stem.beamlet-max-length-proportion = #'(0.5 . 0.5)
      \transpose c d { g,2 s4 | q2. }
    }
  >>
  \layout {
    \context { \Staff \consists "Ambitus_engraver" }
  }
  \midi { }
}

#(define-music-function (notes) (ly:music?)
   #{ \tweak color #blue $notes #})
