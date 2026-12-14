# Shared lookups and names used by the other files in this stack.

data "aws_caller_identity" "current" {}

data "aws_availability_zones" "available" {
  state = "available"
}

# Created by infra/bootstrap so images outlive `terraform destroy` of this stack.
data "aws_ecr_repository" "api" {
  name = "${var.project}-api"
}

locals {
  name       = var.project
  account_id = data.aws_caller_identity.current.account_id
  azs        = slice(data.aws_availability_zones.available.names, 0, 2) # two AZs for high availability
  api_image  = "${data.aws_ecr_repository.api.repository_url}:${var.api_image_tag}"
}
