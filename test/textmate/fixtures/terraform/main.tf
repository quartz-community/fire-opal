# Terraform language features (Opal's own sample, MIT).
terraform {
  required_version = ">= 1.5.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }

  backend "s3" {
    bucket = "my-state"
    key    = "prod/terraform.tfstate"
    region = "eu-west-1"
  }
}

provider "aws" {
  region = var.region
  alias  = "primary"
}

variable "instance_count" {
  description = "How many instances to run."
  type        = number
  default     = 2

  validation {
    condition     = var.instance_count > 0 && var.instance_count <= 10
    error_message = "Must be between 1 and 10."
  }
}

variable "tags" {
  type    = map(string)
  default = {}
}

variable "settings" {
  type = object({
    name    = string
    enabled = optional(bool, true)
    ports   = list(number)
    extra   = any
  })
}

locals {
  name_prefix = "${var.project}-${terraform.workspace}"
  common_tags = merge(var.tags, { Environment = var.env })
  subnets     = cidrsubnets("10.0.0.0/16", 4, 4, 8)
  ids         = [for i in aws_instance.web : i.id]
  by_name     = { for k, v in var.users : lower(k) => v if v.active }
  config      = jsondecode(file("${path.module}/config.json"))
  arn         = provider::aws::arn_parse(var.role_arn)
}

data "aws_ami" "ubuntu" {
  most_recent = true
  owners      = ["099720109477"]

  filter {
    name   = "name"
    values = ["ubuntu/images/hvm-ssd/ubuntu-jammy-22.04-amd64-server-*"]
  }
}

resource "aws_instance" "web" {
  count         = var.instance_count
  ami           = data.aws_ami.ubuntu.id
  instance_type = "t3.micro"
  subnet_id     = element(module.vpc.private_subnets, count.index)

  user_data = <<-EOT
    #!/bin/bash
    echo "Instance ${count.index} of ${local.name_prefix}" > /tmp/hello
  EOT

  tags = merge(local.common_tags, {
    Name = format("%s-web-%02d", local.name_prefix, count.index + 1)
  })

  lifecycle {
    create_before_destroy = true
    ignore_changes        = [tags["LastUpdated"]]

    precondition {
      condition     = data.aws_ami.ubuntu.architecture == "x86_64"
      error_message = "The AMI must be for x86_64."
    }
  }

  depends_on = [aws_security_group.web]
}

resource "aws_security_group" "web" {
  name = "${local.name_prefix}-web"

  dynamic "ingress" {
    for_each = toset(var.ports)
    content {
      from_port   = ingress.value
      to_port     = ingress.value
      protocol    = "tcp"
      cidr_blocks = ["0.0.0.0/0"]
    }
  }
}

module "vpc" {
  source  = "terraform-aws-modules/vpc/aws"
  version = "5.1.2"

  for_each = var.vpcs
  name     = each.key
  cidr     = each.value.cidr
}

output "instance_ips" {
  value     = aws_instance.web[*].public_ip
  sensitive = false
}

moved {
  from = aws_instance.old
  to   = aws_instance.web
}

import {
  to = aws_s3_bucket.logs
  id = "my-logs-bucket"
}

check "health" {
  data "http" "site" {
    url = "https://${aws_instance.web[0].public_dns}"
  }

  assert {
    condition     = data.http.site.status_code == 200
    error_message = "Site returned ${data.http.site.status_code}."
  }
}

removed {
  from = aws_instance.legacy
  lifecycle {
    destroy = false
  }
}
