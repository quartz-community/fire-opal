package authz

import rego.v1

default allow := false

# admins may do anything
allow if {
    input.user.role == "admin"
    count(input.path) > 0
}

deny contains msg if {
    not input.user
    msg := sprintf("no user for %v", [input.path])
}
