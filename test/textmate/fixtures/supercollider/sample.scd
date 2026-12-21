// a sine tone
(
SynthDef(\sine, { |out = 0, freq = 440, amp = 0.1|
    var sig = SinOsc.ar(freq) * amp;
    Out.ar(out, sig ! 2);
}).add;
)
x = Synth(\sine, [\freq, 660]);
x.free;
