output "app_url" {
  description = "Open this in the browser."
  value       = "https://${aws_cloudfront_distribution.main.domain_name}"
}

output "cloudfront_distribution_id" {
  value = aws_cloudfront_distribution.main.id
}

output "web_bucket" {
  description = "S3 bucket the React build is uploaded to."
  value       = aws_s3_bucket.web.bucket
}

output "alb_dns_name" {
  description = "Direct ALB address. Returns 403 on purpose: only CloudFront may use it."
  value       = aws_lb.api.dns_name
}

output "ecs_cluster" {
  value = aws_ecs_cluster.main.name
}

output "ecs_service" {
  value = aws_ecs_service.api.name
}

output "log_group" {
  description = "aws logs tail <this> --follow"
  value       = aws_cloudwatch_log_group.api.name
}

output "db_endpoint" {
  value = aws_db_instance.main.address
}

output "db_master_secret_arn" {
  description = "RDS-managed admin credentials (rotated automatically)."
  value       = local.db_master_secret_arn
}

output "cache_endpoint" {
  value = aws_elasticache_replication_group.main.primary_endpoint_address
}

output "api_image" {
  value = local.api_image
}
