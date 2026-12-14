output "state_bucket" {
  description = "Put this in infra/app/backend.hcl (bucket = ...) and the GitHub variable TF_STATE_BUCKET."
  value       = aws_s3_bucket.tfstate.bucket
}

output "ecr_repository_url" {
  description = "Where the API image is pushed."
  value       = aws_ecr_repository.api.repository_url
}

output "github_deploy_role_arn" {
  description = "Set as the GitHub repository variable AWS_DEPLOY_ROLE_ARN."
  value       = try(aws_iam_role.github_deploy[0].arn, null)
}
