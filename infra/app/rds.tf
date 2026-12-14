# ---------------------------------------------------------------------------------------------
# RDS PostgreSQL in the isolated data subnets.
# Two users:
#   cops_admin  RDS master user. Password created, stored and ROTATED automatically by RDS in
#               Secrets Manager (manage_master_user_password). Used only by the migrate container.
#   cops_app    Runtime user for the API (data only, no DDL). Password generated here, stored in
#               Secrets Manager, created/updated in the DB by the migrate container on every deploy.
# ---------------------------------------------------------------------------------------------

resource "aws_db_subnet_group" "main" {
  name       = "${local.name}-db"
  subnet_ids = aws_subnet.data[*].id
}

resource "aws_db_parameter_group" "main" {
  name   = "${local.name}-postgres16"
  family = "postgres16"

  parameter {
    name  = "rds.force_ssl" # refuse unencrypted connections
    value = "1"
  }

  parameter {
    name  = "log_min_duration_statement" # log queries slower than 500 ms (shows in CloudWatch Logs)
    value = "500"
  }
}

resource "aws_db_instance" "main" {
  identifier     = "${local.name}-db"
  engine         = "postgres"
  engine_version = var.db_engine_version
  instance_class = var.db_instance_class

  allocated_storage = var.db_allocated_storage
  storage_type      = "gp3"
  storage_encrypted = true # encryption at rest with the AWS-managed KMS key

  db_name                     = "cops"
  username                    = "cops_admin"
  manage_master_user_password = true # RDS generates + rotates it in Secrets Manager

  db_subnet_group_name   = aws_db_subnet_group.main.name
  vpc_security_group_ids = [aws_security_group.db.id]
  publicly_accessible    = false
  multi_az               = var.db_multi_az
  parameter_group_name   = aws_db_parameter_group.main.name

  backup_retention_period    = var.db_backup_retention_days
  backup_window              = "19:30-20:00"         # UTC (01:00 IST)
  maintenance_window         = "sun:20:30-sun:21:30" # UTC
  auto_minor_version_upgrade = true
  apply_immediately          = true
  copy_tags_to_snapshot      = true

  enabled_cloudwatch_logs_exports = ["postgresql"] # error + slow-query logs to CloudWatch

  deletion_protection = var.db_deletion_protection
  skip_final_snapshot = true # study setting: destroy without a snapshot. Production: false.
}

# ---------------- runtime app user credentials ----------------
resource "random_password" "db_app" {
  length  = 32
  special = false # avoid characters that need escaping in connection strings
}

resource "aws_secretsmanager_secret" "db_app" {
  name                    = "${local.name}/db-app"
  description             = "COPS API runtime database user"
  recovery_window_in_days = 0 # study: allow immediate re-create after destroy. Production: 7-30.
}

resource "aws_secretsmanager_secret_version" "db_app" {
  secret_id     = aws_secretsmanager_secret.db_app.id
  secret_string = jsonencode({ username = "cops_app", password = random_password.db_app.result })
}

locals {
  db_master_secret_arn = aws_db_instance.main.master_user_secret[0].secret_arn
}
