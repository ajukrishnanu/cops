terraform {
  required_version = ">= 1.10"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }

  # Remote state in the S3 bucket made by infra/bootstrap. Settings come from backend.hcl:
  #   terraform init -backend-config=backend.hcl
  # use_lockfile = true gives S3-native state locking (no DynamoDB table needed, Terraform >= 1.10).
  backend "s3" {}
}

provider "aws" {
  region = var.aws_region

  # Every resource gets these tags: find, filter and cost-report everything belonging to COPS.
  default_tags {
    tags = {
      Project     = var.project
      Environment = var.environment
      Stack       = "app"
      ManagedBy   = "terraform"
    }
  }
}
