# ---------------------------------------------------------------------------------------------
# ECS on Fargate: AWS runs our containers; there are no servers to patch.
#   cluster  -> logical group of services
#   task definition -> "what to run": image, CPU/memory, env vars, secrets, logging, health check
#   service  -> "keep N copies running behind the ALB", rolling deploys, rollback, autoscaling
#
# Each task has two containers:
#   migrate (init container) runs DB migrations, then exits 0
#   api     starts only after migrate succeeded (dependsOn condition SUCCESS)
# ---------------------------------------------------------------------------------------------

resource "aws_ecs_cluster" "main" {
  name = local.name

  setting {
    name  = "containerInsights"
    value = var.container_insights ? "enhanced" : "disabled"
  }
}

resource "aws_ecs_cluster_capacity_providers" "main" {
  cluster_name       = aws_ecs_cluster.main.name
  capacity_providers = ["FARGATE", "FARGATE_SPOT"]

  default_capacity_provider_strategy {
    capacity_provider = "FARGATE"
    weight            = 1
  }
}

resource "aws_cloudwatch_log_group" "api" {
  name              = "/ecs/${local.name}-api"
  retention_in_days = var.log_retention_days
}

# ---------------- IAM ----------------
data "aws_iam_policy_document" "ecs_tasks_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}

# Execution role: used by the ECS agent BEFORE our code runs (pull image, write logs, read secrets).
resource "aws_iam_role" "execution" {
  name               = "${local.name}-ecs-execution"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json
}

resource "aws_iam_role_policy_attachment" "execution_managed" {
  role       = aws_iam_role.execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role_policy" "execution_secrets" {
  name = "read-cops-secrets"
  role = aws_iam_role.execution.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Action = ["secretsmanager:GetSecretValue"]
      Resource = [
        local.db_master_secret_arn,
        aws_secretsmanager_secret.db_app.arn,
        aws_secretsmanager_secret.cache_auth.arn,
      ]
    }]
  })
}

# Task role: the identity OUR code runs as. The API calls no AWS APIs yet, so it only gets the
# permissions ECS Exec needs (an interactive shell into a running task, like `docker exec`).
resource "aws_iam_role" "task" {
  name               = "${local.name}-api-task"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json
}

resource "aws_iam_role_policy" "task_ecs_exec" {
  name = "ecs-exec"
  role = aws_iam_role.task.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Action = [
        "ssmmessages:CreateControlChannel",
        "ssmmessages:CreateDataChannel",
        "ssmmessages:OpenControlChannel",
        "ssmmessages:OpenDataChannel",
      ]
      Resource = "*"
    }]
  })
}

# ---------------- task definition ----------------
locals {
  common_env = [
    { name = "NODE_ENV", value = "production" },
    { name = "APP_VERSION", value = var.api_image_tag },
    { name = "LOG_FORMAT", value = "json" },
    { name = "LOG_LEVEL", value = "info" },
    { name = "PORT", value = "3000" },
    { name = "SWAGGER_ENABLED", value = tostring(var.swagger_enabled) },
    { name = "DB_HOST", value = aws_db_instance.main.address },
    { name = "DB_PORT", value = tostring(aws_db_instance.main.port) },
    { name = "DB_NAME", value = aws_db_instance.main.db_name },
    { name = "DB_SSL", value = "true" },
    { name = "DB_POOL_MAX", value = "5" }, # db.t4g.micro allows ~80 connections; 3 tasks x 5 is safe
    { name = "REDIS_HOST", value = aws_elasticache_replication_group.main.primary_endpoint_address },
    { name = "REDIS_PORT", value = "6379" },
    { name = "REDIS_TLS", value = "true" },
  ]

  # "arn:key::" picks one JSON key out of a secret. Values are injected as env vars at task start
  # and never appear in the task definition, Terraform plan output or the console.
  migrate_secrets = [
    { name = "DB_USER", valueFrom = "${local.db_master_secret_arn}:username::" },
    { name = "DB_PASSWORD", valueFrom = "${local.db_master_secret_arn}:password::" },
    { name = "APP_DB_USER", valueFrom = "${aws_secretsmanager_secret.db_app.arn}:username::" },
    { name = "APP_DB_PASSWORD", valueFrom = "${aws_secretsmanager_secret.db_app.arn}:password::" },
    { name = "REDIS_PASSWORD", valueFrom = aws_secretsmanager_secret.cache_auth.arn },
  ]

  api_secrets = [
    { name = "DB_USER", valueFrom = "${aws_secretsmanager_secret.db_app.arn}:username::" },
    { name = "DB_PASSWORD", valueFrom = "${aws_secretsmanager_secret.db_app.arn}:password::" },
    { name = "REDIS_PASSWORD", valueFrom = aws_secretsmanager_secret.cache_auth.arn },
  ]

  log_options = {
    "awslogs-group"  = aws_cloudwatch_log_group.api.name
    "awslogs-region" = var.aws_region
  }
}

resource "aws_ecs_task_definition" "api" {
  family                   = "${local.name}-api"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc" # each task gets its own network interface + security group
  cpu                      = var.api_cpu
  memory                   = var.api_memory
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64" # images are built for linux/amd64
  }

  # Writable scratch space; the containers' root filesystems are read-only.
  volume { name = "tmp" }
  volume { name = "ssm-lib" } # ECS Exec agent needs these two paths writable
  volume { name = "ssm-log" }

  container_definitions = jsonencode([
    {
      name                   = "migrate"
      image                  = local.api_image
      essential              = false # allowed to exit; api depends on its success instead
      command                = ["node", "dist/libs/migrate.js"]
      environment            = local.common_env
      secrets                = local.migrate_secrets
      readonlyRootFilesystem = true
      logConfiguration = {
        logDriver = "awslogs"
        options   = merge(local.log_options, { "awslogs-stream-prefix" = "migrate" })
      }
    },
    {
      name                   = "api"
      image                  = local.api_image
      essential              = true
      portMappings           = [{ containerPort = 3000, protocol = "tcp" }]
      dependsOn              = [{ containerName = "migrate", condition = "SUCCESS" }]
      environment            = local.common_env
      secrets                = local.api_secrets
      readonlyRootFilesystem = true
      linuxParameters        = { initProcessEnabled = true } # init as PID 1; required by ECS Exec
      stopTimeout            = 30                            # seconds for graceful shutdown after SIGTERM
      mountPoints = [
        { sourceVolume = "tmp", containerPath = "/tmp" },
        { sourceVolume = "ssm-lib", containerPath = "/var/lib/amazon" },
        { sourceVolume = "ssm-log", containerPath = "/var/log/amazon" },
      ]
      healthCheck = {
        command     = ["CMD", "node", "dist/healthcheck.js"]
        interval    = 15
        timeout     = 5
        retries     = 3
        startPeriod = 30
      }
      logConfiguration = {
        logDriver = "awslogs"
        options   = merge(local.log_options, { "awslogs-stream-prefix" = "api" })
      }
    },
  ])
}

# ---------------- service ----------------
resource "aws_ecs_service" "api" {
  name                              = "${local.name}-api"
  cluster                           = aws_ecs_cluster.main.id
  task_definition                   = aws_ecs_task_definition.api.arn
  desired_count                     = var.api_desired_count
  enable_execute_command            = true
  propagate_tags                    = "SERVICE"
  health_check_grace_period_seconds = 90 # time for migrations + startup before ALB checks count

  capacity_provider_strategy {
    capacity_provider = var.use_fargate_spot ? "FARGATE_SPOT" : "FARGATE"
    weight            = 1
  }

  network_configuration {
    subnets          = aws_subnet.public[*].id
    security_groups  = [aws_security_group.api.id]
    assign_public_ip = true # reach ECR/Secrets Manager/CloudWatch without a NAT gateway (see network.tf)
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.api.arn
    container_name   = "api"
    container_port   = 3000
  }

  # Rolling deploy: start new tasks first (up to 200%), never drop below 100% healthy,
  # and if new tasks keep failing, roll back to the previous task definition automatically.
  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  # `terraform apply` waits until the new version is healthy (or fails if it never gets there).
  wait_for_steady_state = true

  lifecycle {
    ignore_changes = [desired_count] # autoscaling owns the running count after creation
  }

  depends_on = [aws_lb_listener_rule.from_cloudfront, aws_ecs_cluster_capacity_providers.main]
}

# ---------------- autoscaling ----------------
resource "aws_appautoscaling_target" "api" {
  service_namespace  = "ecs"
  resource_id        = "service/${aws_ecs_cluster.main.name}/${aws_ecs_service.api.name}"
  scalable_dimension = "ecs:service:DesiredCount"
  min_capacity       = var.api_min_count
  max_capacity       = var.api_max_count
}

# Add tasks when average CPU goes above 60%, remove them when it falls back.
resource "aws_appautoscaling_policy" "api_cpu" {
  name               = "${local.name}-api-cpu"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = aws_appautoscaling_target.api.service_namespace
  resource_id        = aws_appautoscaling_target.api.resource_id
  scalable_dimension = aws_appautoscaling_target.api.scalable_dimension

  target_tracking_scaling_policy_configuration {
    target_value       = 60
    scale_out_cooldown = 60
    scale_in_cooldown  = 180

    predefined_metric_specification {
      predefined_metric_type = "ECSServiceAverageCPUUtilization"
    }
  }
}
