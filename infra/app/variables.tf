# ---------------- general ----------------
variable "aws_region" {
  type    = string
  default = "ap-south-1"
}

variable "project" {
  type    = string
  default = "cops"
}

variable "environment" {
  description = "Environment name used in tags (e.g. study, staging, prod)."
  type        = string
  default     = "study"
}

variable "vpc_cidr" {
  type    = string
  default = "10.20.0.0/16"
}

# ---------------- API (ECS Fargate) ----------------
variable "api_image_tag" {
  description = "Tag of the cops-api image in ECR to run (the git SHA). Set by scripts/deploy.sh."
  type        = string
}

variable "api_cpu" {
  description = "Fargate task CPU units (256 = 0.25 vCPU)."
  type        = number
  default     = 256
}

variable "api_memory" {
  description = "Fargate task memory in MiB."
  type        = number
  default     = 512
}

variable "api_desired_count" {
  description = "Tasks to start with. Autoscaling moves it between min and max afterwards."
  type        = number
  default     = 1
}

variable "api_min_count" {
  type    = number
  default = 1
}

variable "api_max_count" {
  type    = number
  default = 3
}

variable "use_fargate_spot" {
  description = "Run on Fargate Spot (~70% cheaper, AWS may stop tasks with 2 min notice)."
  type        = bool
  default     = false
}

variable "swagger_enabled" {
  description = "Serve Swagger UI at /api/docs."
  type        = bool
  default     = true
}

variable "container_insights" {
  description = "ECS Container Insights (detailed per-task metrics, extra CloudWatch cost)."
  type        = bool
  default     = false
}

# ---------------- database (RDS) ----------------
variable "db_engine_version" {
  description = "PostgreSQL major version; RDS picks the latest minor and upgrades it automatically."
  type        = string
  default     = "16"
}

variable "db_instance_class" {
  type    = string
  default = "db.t4g.micro"
}

variable "db_allocated_storage" {
  type    = number
  default = 20
}

variable "db_multi_az" {
  description = "Standby replica in a second AZ with automatic failover (doubles DB cost)."
  type        = bool
  default     = false
}

variable "db_backup_retention_days" {
  description = "Automated backup / point-in-time-restore window. Free-tier accounts may be limited to 1."
  type        = number
  default     = 1
}

variable "db_deletion_protection" {
  description = "Block `terraform destroy` of the database. Turn on for anything real."
  type        = bool
  default     = false
}

# ---------------- cache (ElastiCache) ----------------
variable "cache_node_type" {
  type    = string
  default = "cache.t4g.micro"
}

# ---------------- monitoring / cost ----------------
variable "alert_email" {
  description = "Email for CloudWatch alarms and budget alerts (you must confirm the subscription email). Empty = no alerts."
  type        = string
  default     = ""
}

variable "monthly_budget_usd" {
  type    = number
  default = 60
}

variable "log_retention_days" {
  type    = number
  default = 14
}
