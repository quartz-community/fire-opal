module example.com/hello

go 1.23

require (
	github.com/google/uuid v1.6.0
	golang.org/x/text v0.21.0 // indirect
)

replace example.com/old => ../old

exclude golang.org/x/net v0.1.0
