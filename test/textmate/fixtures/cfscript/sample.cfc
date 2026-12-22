component accessors="true" {
    property name="name" type="string";

    // greet someone
    public string function greet(required string who) {
        var msg = "Hello, " & arguments.who;
        if (len(msg) > 20) {
            return left(msg, 20);
        }
        return msg;
    }
}
