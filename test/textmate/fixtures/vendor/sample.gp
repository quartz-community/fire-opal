# plot a sine wave
set terminal pngcairo size 800,600 enhanced font 'Verdana,10'
set output "sine.png"
set title "Sine \"wave\"" 
set xlabel 'x'; set ylabel "sin(x)"
set xrange [-pi:pi]
set grid
f(x) = a*sin(b*x) + c
a = 1.5; b = 2; c = 0.25
fit f(x) 'data.dat' using 1:2 via a, b, c
plot f(x) with lines lw 2 lc rgb "#ff0000" title sprintf("a=%g", a), \
     'data.dat' using 1:($2*2) with points pt 7 notitle
do for [i=1:10] { print i**2 }
if (a > 1) { print "big" } else { print "small" }
unset key
splot x**2+y**2 with pm3d
