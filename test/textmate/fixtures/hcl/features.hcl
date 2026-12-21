# HCL native syntax features (Opal's own sample, MIT).
// a line comment of the other kind
/* a block comment
   over two lines */

io_mode = "async"
retries = 3
ratio   = 0.75
big     = 1.5e10
enabled = true
nothing = null

service "http" "web_proxy" {
  listen_addr = "127.0.0.1:8080"
  timeout     = 30 * 2 + 1

  process "main" {
    command = ["/usr/local/bin/awesome-app", "server"]
  }

  process "mgmt" {
    command = ["/usr/local/bin/awesome-app", "mgmt"]
  }
}

job "docs" {
  datacenters = ["dc1"]
  type        = "service"

  group "example" {
    count = 3

    task "server" {
      driver = "docker"

      config {
        image = "hashicorp/http-echo"
        args  = ["-listen", ":5678", "-text", "hello world"]
      }

      resources { cpu = 500 }
    }
  }
}

settings {
  greeting = "Hello, ${name}! You are ${age >= 18 ? "an adult" : "a minor"}."
  escaped  = "literal $${not_interp} and %%{not_directive} and \"quotes\" é \n"
  listing  = "%{ for ip in addresses ~}server ${ip}\n%{ endfor ~}"
  cond     = "%{ if enabled }on%{ else }off%{ endif }"
  upper    = upper(lower("MiXeD"))
  joined   = join(", ", [for s in names : upper(s) if s != ""])
  mapping  = { for k, v in items : k => v.value... }
  splat    = instances[*].id
  attr     = instances.*.name
  first    = list[0].nested.field
  neg      = -counter % 4
  logic    = !a && (b || c)
  obj = {
    name  = "x"
    "quoted key" = 1
    other: 2
  }
}

script = <<EOT
#!/bin/sh
echo "Hello ${name}"
%{ if verbose }set -x%{ endif }
EOT

indented = <<-EOF
    indented heredoc
      keeps relative ${indent}
    EOF

source "amazon-ebs" "ubuntu" {
  ami_name      = "packer-${local.timestamp}"
  instance_type = var.instance_type
  region        = "us-west-2"
}

build {
  sources = ["source.amazon-ebs.ubuntu"]

  provisioner "shell" {
    inline = [
      "echo Installing Redis",
      "sudo apt-get install -y redis-server",
    ]
  }
}
