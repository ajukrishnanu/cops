variable "aws_region" {
  description = "Region for all resources."
  type        = string
  default     = "ap-south-1"
}

variable "project" {
  description = "Name prefix for resources."
  type        = string
  default     = "cops"
}

variable "ecr_keep_images" {
  description = "How many API images to keep in ECR (older ones are deleted)."
  type        = number
  default     = 15
}

variable "github_repo" {
  description = "GitHub repository allowed to deploy, as owner/name. Empty = do not create the CI role."
  type        = string
  default     = ""
}
