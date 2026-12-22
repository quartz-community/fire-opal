module main

import os

struct Point {
mut:
	x int
	y int = 2
}

fn (p Point) str() string {
	return 'Point(${p.x}, ${p.y})'
}

fn main() {
	mut pts := []Point{len: 3}
	for i, mut p in pts {
		p.x = i * 10 // scale
	}
	println(pts.map(it.str()))
	if os.args.len > 1 { exit(1) }
}
