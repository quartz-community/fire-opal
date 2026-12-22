include "console.iol"

interface HelloIface {
    RequestResponse: hello(string)(string)
}

service Main {
    // greet
    main {
        println@Console( "Hello, world!" )()
    }
}
