# ---------------------------------------------------------------------------------------------
# BOOTSTRAP stack: long-lived, nearly free resources that the app stack depends on.
#   - S3 bucket for Terraform remote state of the app stack
#   - ECR repository for the API image (images survive `terraform destroy` of the app stack)
#   - GitHub Actions OIDC role (CI deploys without stored AWS keys)  [optional]
# Applied once by hand; its own state stays local (chicken-and-egg: it creates the state bucket).
# ---------------------------------------------------------------------------------------------

terraform {
  required_version = ">= 1.10"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

provider "aws" {
  region = var.aws_region
  default_tags {
    tags = { Project = var.project, Stack = "bootstrap", ManagedBy = "terraform" }
  }
}

data "aws_caller_identity" "current" {}

locals {
  account_id   = data.aws_caller_identity.current.account_id
  state_bucket = "${var.project}-tfstate-${local.account_id}" # bucket names are global: add account id
}

# ---------------- Terraform state bucket ----------------
resource "aws_s3_bucket" "tfstate" {
  bucket = local.state_bucket
  # Protects the state of everything else. Remove only when you are done with the project.
  force_destroy = false
}

resource "aws_s3_bucket_versioning" "tfstate" {
  bucket = aws_s3_bucket.tfstate.id
  versioning_configuration { status = "Enabled" } # recover from a corrupted/overwritten state
}

resource "aws_s3_bucket_server_side_encryption_configuration" "tfstate" {
  bucket = aws_s3_bucket.tfstate.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" }
  }
}

resource "aws_s3_bucket_public_access_block" "tfstate" {
  bucket                  = aws_s3_bucket.tfstate.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# Refuse any non-HTTPS access to the state (it can contain secrets).
resource "aws_s3_bucket_policy" "tfstate" {
  bucket = aws_s3_bucket.tfstate.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "DenyInsecureTransport"
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = [aws_s3_bucket.tfstate.arn, "${aws_s3_bucket.tfstate.arn}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }]
  })
}

# ---------------- ECR repository ----------------
resource "aws_ecr_repository" "api" {
  name                 = "${var.project}-api"
  image_tag_mutability = "IMMUTABLE" # a tag (git SHA) always means the same image -> safe rollbacks
  force_delete         = false

  image_scanning_configuration { scan_on_push = true } # basic CVE scan of every pushed image
  encryption_configuration { encryption_type = "AES256" }
}

resource "aws_ecr_lifecycle_policy" "api" {
  repository = aws_ecr_repository.api.name
  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Keep the last ${var.ecr_keep_images} images"
      selection = {
        tagStatus   = "any"
        countType   = "imageCountMoreThan"
        countNumber = var.ecr_keep_images
      }
      action = { type = "expire" }
    }]
  })
}

# ---------------- GitHub Actions OIDC (optional) ----------------
# GitHub proves "I am workflow X of repo Y on branch main" with a signed token; AWS trusts that
# token and hands out short-lived credentials. No AWS access keys stored in GitHub secrets.
resource "aws_iam_openid_connect_provider" "github" {
  count          = var.github_repo == "" ? 0 : 1
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

resource "aws_iam_role" "github_deploy" {
  count = var.github_repo == "" ? 0 : 1
  name  = "${var.project}-github-deploy"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Federated = aws_iam_openid_connect_provider.github[0].arn }
      Action    = "sts:AssumeRoleWithWebIdentity"
      Condition = {
        StringEquals = {
          "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
          # Only workflows running on the main branch of this one repository.
          "token.actions.githubusercontent.com:sub" = "repo:${var.github_repo}:ref:refs/heads/main"
        }
      }
    }]
  })
}

# The deploy job runs `terraform apply`, which creates IAM roles, VPCs, etc., so it needs broad rights.
# Study shortcut: AdministratorAccess, limited by the trust policy above to main-branch runs of one repo.
# Production: a scoped policy (or permission boundary) + a separate read-only role for `terraform plan` on PRs.
resource "aws_iam_role_policy_attachment" "github_deploy_admin" {
  count      = var.github_repo == "" ? 0 : 1
  role       = aws_iam_role.github_deploy[0].name
  policy_arn = "arn:aws:iam::aws:policy/AdministratorAccess"
}
