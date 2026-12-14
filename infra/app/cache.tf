# ---------------------------------------------------------------------------------------------
# ElastiCache for Valkey (open-source Redis fork; same protocol, ~20% cheaper than Redis OSS on AWS).
# Used for locks, reservation expiry (TTL), queues and rate limits in Parts 2-3.
# Encrypted in transit (TLS) and at rest; clients must send the AUTH token.
# Production: num_cache_clusters = 2 + automatic failover across AZs.
# ---------------------------------------------------------------------------------------------

resource "random_password" "cache_auth" {
  length  = 32
  special = false # AUTH tokens only allow some symbols; alphanumeric is always safe
}

resource "aws_secretsmanager_secret" "cache_auth" {
  name                    = "${local.name}/cache-auth-token"
  description             = "COPS ElastiCache AUTH token"
  recovery_window_in_days = 0
}

resource "aws_secretsmanager_secret_version" "cache_auth" {
  secret_id     = aws_secretsmanager_secret.cache_auth.id
  secret_string = random_password.cache_auth.result
}

resource "aws_elasticache_subnet_group" "main" {
  name       = "${local.name}-cache"
  subnet_ids = aws_subnet.data[*].id
}

resource "aws_elasticache_replication_group" "main" {
  replication_group_id = "${local.name}-cache"
  description          = "COPS locks, reservations, queues"

  engine               = "valkey"
  engine_version       = "8.0"
  parameter_group_name = "default.valkey8"
  node_type            = var.cache_node_type
  num_cache_clusters   = 1
  port                 = 6379

  subnet_group_name  = aws_elasticache_subnet_group.main.name
  security_group_ids = [aws_security_group.cache.id]

  at_rest_encryption_enabled = true
  transit_encryption_enabled = true
  auth_token                 = random_password.cache_auth.result

  automatic_failover_enabled = false
  multi_az_enabled           = false
  snapshot_retention_limit   = 0 # cache data is rebuildable; Postgres is the source of truth
  apply_immediately          = true
}
